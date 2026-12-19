use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use serde::Serialize;
use serde_json::Value;

use crate::camera::CameraClient;
use crate::error::CommandError;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const DCC_SETTINGS_PATH: &str = r"C:\ProgramData\digiCamControl\settings.json";
const DCC_EXE_CANDIDATES: [&str; 2] = [
    r"C:\Program Files (x86)\digiCamControl\CameraControl.exe",
    r"C:\Program Files\digiCamControl\CameraControl.exe",
];
const AUTOSTART_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const AUTOSTART_VALUE_NAME: &str = "MagicPhotobooth";

/// Summary of the background ZERO-GUI orchestration step at app startup or recovery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrchestrationReport {
    pub dcc_settings_patched: bool,
    pub dcc_spawned: bool,
    pub dcc_reachable: bool,
    pub jpeg_quality_configured: bool,
    pub detail: String,
}

/// Ensures `C:\ProgramData\digiCamControl\settings.json` starts minimized in tray with webserver `:5513`.
pub fn ensure_dcc_tray_settings(settings_path: &Path) -> Result<bool, CommandError> {
    if !settings_path.exists() {
        return Ok(false);
    }

    let raw = fs::read_to_string(settings_path).map_err(|err| {
        CommandError::Internal(format!(
            "cannot read digiCamControl settings {}: {err}",
            settings_path.display()
        ))
    })?;

    let mut json: Value = serde_json::from_str(&raw).map_err(|err| {
        CommandError::Internal(format!(
            "invalid JSON in digiCamControl settings {}: {err}",
            settings_path.display()
        ))
    })?;

    let Some(obj) = json.as_object_mut() else {
        return Err(CommandError::Internal(
            "digiCamControl settings.json root is not a JSON object".to_owned(),
        ));
    };

    let mut changed = false;
    let bool_overrides = [
        ("StartMinimized", true),
        ("MinimizeToTrayIcon", true),
        ("HideTrayNotifications", true),
        ("UseWebserver", true),
        ("AllowWebserverActions", true),
    ];

    for (key, target) in bool_overrides {
        let current = obj.get(key).and_then(Value::as_bool);
        if current != Some(target) {
            obj.insert(key.to_owned(), Value::Bool(target));
            changed = true;
        }
    }

    if obj.get("WebserverPort").and_then(Value::as_u64) != Some(5513) {
        obj.insert("WebserverPort".to_owned(), Value::from(5513_u64));
        changed = true;
    }

    if changed {
        let serialized = serde_json::to_string_pretty(&json).map_err(|err| {
            CommandError::Internal(format!("failed serializing digiCamControl settings: {err}"))
        })?;
        fs::write(settings_path, serialized).map_err(|err| {
            CommandError::Internal(format!(
                "failed writing digiCamControl settings {}: {err}",
                settings_path.display()
            ))
        })?;
    }

    Ok(changed)
}

fn find_dcc_executable() -> Option<PathBuf> {
    DCC_EXE_CANDIDATES
        .iter()
        .map(PathBuf::from)
        .find(|path| path.is_file())
}

/// Ensures digiCamControl is running silently in tray and responds on `:5513`.
pub async fn ensure_camera_backend_ready(camera: &CameraClient) -> OrchestrationReport {
    let settings_patched = tokio::task::spawn_blocking(|| {
        ensure_dcc_tray_settings(Path::new(DCC_SETTINGS_PATH)).unwrap_or(false)
    })
    .await
    .unwrap_or(false);

    let initial = camera.check_status().await;
    let mut spawned = false;

    if !initial.connected {
        let spawn_result = tokio::task::spawn_blocking(|| -> Result<bool, String> {
            let Some(exe) = find_dcc_executable() else {
                return Ok(false);
            };
            let mut cmd = Command::new(&exe);
            if let Some(parent) = exe.parent() {
                cmd.current_dir(parent);
            }
            cmd.spawn()
                .map(|_| true)
                .map_err(|err| format!("failed spawning {}: {err}", exe.display()))
        })
        .await;

        if let Ok(Ok(true)) = spawn_result {
            spawned = true;
        }
    }

    // Wait up to 14 seconds for digiCamControl :5513 to finish booting (~6s typical).
    let mut reachable = initial.connected;
    if !reachable {
        for _ in 0..28 {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if camera.check_status().await.connected {
                reachable = true;
                break;
            }
        }
    }

    let mut jpeg_configured = false;
    if reachable {
        let _ = camera.minimize_windows().await;
        jpeg_configured = camera.set_large_fine_jpeg().await.is_ok();
    }

    let detail = if reachable {
        "digiCamControl :5513 aktywny i zminimalizowany w trayu".to_owned()
    } else if spawned {
        "Uruchomiono digiCamControl w tle, ale port :5513 jeszcze nie odpowiada".to_owned()
    } else {
        "Nie znaleziono CameraControl.exe albo serwer :5513 jest niedostępny".to_owned()
    };

    OrchestrationReport {
        dcc_settings_patched: settings_patched,
        dcc_spawned: spawned,
        dcc_reachable: reachable,
        jpeg_quality_configured: jpeg_configured,
        detail,
    }
}

/// Soft-restarts `CameraControl.exe` cleanly in tray (never reboots Windows).
pub async fn soft_restart_camera_backend(camera: &CameraClient) -> OrchestrationReport {
    let _ = tokio::task::spawn_blocking(|| {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/IM", "CameraControl.exe", "/F"]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    })
    .await;

    tokio::time::sleep(Duration::from_millis(800)).await;
    ensure_camera_backend_ready(camera).await
}

/// Reads whether `MagicPhotobooth` is registered in `HKCU\...\Run` Windows Autostart.
pub async fn get_windows_autostart() -> Result<bool, CommandError> {
    tokio::task::spawn_blocking(|| {
        let mut cmd = Command::new("reg");
        cmd.args(["query", AUTOSTART_REG_KEY, "/v", AUTOSTART_VALUE_NAME]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = cmd.output().map_err(|err| {
            CommandError::Internal(format!("failed querying Windows autostart registry: {err}"))
        })?;
        Ok(output.status.success())
    })
    .await
    .map_err(|err| CommandError::Internal(format!("autostart query task failed: {err}")))?
}

/// Enables or disables `MagicPhotobooth` in `HKCU\...\Run` (zero UAC required).
pub async fn set_windows_autostart(enabled: bool) -> Result<bool, CommandError> {
    tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("reg");
        if enabled {
            let exe = std::env::current_exe().map_err(|err| {
                CommandError::Internal(format!("cannot resolve current executable path: {err}"))
            })?;
            let quoted = format!("\"{}\"", exe.display());
            cmd.args([
                "add",
                AUTOSTART_REG_KEY,
                "/v",
                AUTOSTART_VALUE_NAME,
                "/t",
                "REG_SZ",
                "/d",
                &quoted,
                "/f",
            ]);
        } else {
            cmd.args([
                "delete",
                AUTOSTART_REG_KEY,
                "/v",
                AUTOSTART_VALUE_NAME,
                "/f",
            ]);
        }

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = cmd.output().map_err(|err| {
            CommandError::Internal(format!("failed updating Windows autostart registry: {err}"))
        })?;

        if !enabled || output.status.success() {
            Ok(enabled)
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr);
            Err(CommandError::Internal(format!(
                "reg.exe autostart update failed: {}",
                stderr.trim()
            )))
        }
    })
    .await
    .map_err(|err| CommandError::Internal(format!("autostart update task failed: {err}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn patches_dcc_settings_json_for_zero_gui_tray_mode() {
        let path = std::env::temp_dir().join(format!("dcc_settings_{}.json", Uuid::new_v4()));
        fs::write(
            &path,
            r#"{"StartMinimized": false, "MinimizeToTrayIcon": false, "WebserverPort": 8080, "CustomKey": 42}"#,
        )
        .expect("write temp settings");

        let changed = ensure_dcc_tray_settings(&path).expect("patch succeeds");
        assert!(changed);

        let updated: Value =
            serde_json::from_str(&fs::read_to_string(&path).expect("read patched"))
                .expect("valid json");
        assert_eq!(updated["StartMinimized"], Value::Bool(true));
        assert_eq!(updated["MinimizeToTrayIcon"], Value::Bool(true));
        assert_eq!(updated["HideTrayNotifications"], Value::Bool(true));
        assert_eq!(updated["UseWebserver"], Value::Bool(true));
        assert_eq!(updated["AllowWebserverActions"], Value::Bool(true));
        assert_eq!(updated["WebserverPort"], Value::from(5513));
        assert_eq!(updated["CustomKey"], Value::from(42));

        // Second pass should be a no-op.
        let changed_again = ensure_dcc_tray_settings(&path).expect("idempotent");
        assert!(!changed_again);

        let _ = fs::remove_file(&path);
    }
}
