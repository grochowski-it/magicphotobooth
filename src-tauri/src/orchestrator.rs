use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use serde::Serialize;

use crate::camera::CameraClient;
use crate::error::CommandError;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const SIDECAR_BASENAME: &str = "magicphotobooth-camera.exe";
const SIDECAR_TARGET_EXE: &str = "magicphotobooth-camera-x86_64-pc-windows-msvc.exe";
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

/// Resolves the headless Canon WPD camera sidecar binary (`ADR-0005`).
/// Checks installed MSI layout (`<app-dir>/magicphotobooth-camera.exe`) first,
/// then Tauri dev target-triple layout and local `camera-cli` build outputs.
pub fn find_camera_sidecar_executable(current_exe: Option<&Path>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(exe) = current_exe
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join(SIDECAR_BASENAME));
        candidates.push(dir.join(SIDECAR_TARGET_EXE));
        // Walk up to workspace root in `tauri dev` (`src-tauri/target/debug/magicphotobooth.exe`).
        for ancestor in dir.ancestors().take(5) {
            candidates.push(ancestor.join("binaries").join(SIDECAR_TARGET_EXE));
            candidates.push(
                ancestor
                    .join("src-tauri")
                    .join("binaries")
                    .join(SIDECAR_TARGET_EXE),
            );
            candidates.push(
                ancestor
                    .join("camera-cli")
                    .join("bin")
                    .join("Release")
                    .join("net10.0-windows")
                    .join("win-x64")
                    .join("publish")
                    .join(SIDECAR_BASENAME),
            );
        }
    }

    candidates.into_iter().find(|path| path.is_file())
}

/// Ensures the headless WPD camera sidecar (`magicphotobooth-camera.exe serve --port 5513`)
/// is running with `CREATE_NO_WINDOW` and reports camera readiness.
pub async fn ensure_camera_backend_ready(camera: &CameraClient) -> OrchestrationReport {
    let already_alive = camera.is_daemon_alive().await || camera.check_status().await.connected;
    let mut spawned = false;
    let mut spawn_error: Option<String> = None;

    if !already_alive {
        let spawn_result = tokio::task::spawn_blocking(|| -> Result<bool, String> {
            let current = std::env::current_exe().ok();
            let Some(exe) = find_camera_sidecar_executable(current.as_deref()) else {
                return Err(format!(
                    "Nie znaleziono binarium sidecara {SIDECAR_BASENAME} / {SIDECAR_TARGET_EXE}"
                ));
            };

            let mut cmd = Command::new(&exe);
            cmd.args(["serve", "--port", "5513"]);
            cmd.current_dir(std::env::temp_dir());
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);

            cmd.spawn()
                .map(|_| true)
                .map_err(|err| format!("Nie udało się uruchomić {}: {err}", exe.display()))
        })
        .await;

        match spawn_result {
            Ok(Ok(true)) => spawned = true,
            Ok(Err(msg)) => spawn_error = Some(msg),
            Err(err) => spawn_error = Some(format!("Błąd wątku startu sidecara: {err}")),
            _ => {}
        }
    }

    // NativeAOT sidecar binds :5513 in <200 ms; poll up to 5 s for both daemon and USB camera.
    let mut daemon_up = already_alive;
    let mut camera_connected = camera.check_status().await.connected;

    if !camera_connected && spawn_error.is_none() {
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if camera.check_status().await.connected {
                daemon_up = true;
                camera_connected = true;
                break;
            }
            if !daemon_up && camera.is_daemon_alive().await {
                daemon_up = true;
            }
        }
    }

    let detail = if camera_connected {
        "Bezokienkowy demon aparatu WPD (:5513) połączony z Canon EOS 1300D".to_owned()
    } else if daemon_up {
        "Demon aparatu WPD (:5513) działa w tle, ale Canon EOS 1300D jest odłączony lub wyłączony"
            .to_owned()
    } else if let Some(err) = spawn_error {
        err
    } else {
        "Demon aparatu WPD (:5513) nie odpowiada po uruchomieniu".to_owned()
    };

    OrchestrationReport {
        dcc_settings_patched: false,
        dcc_spawned: spawned,
        dcc_reachable: camera_connected,
        jpeg_quality_configured: camera_connected,
        detail,
    }
}

/// Fast synchronous cleanup of any remaining sidecar process (safe to call from `RunEvent::Exit`).
pub fn kill_camera_sidecar_sync() {
    for image_name in [SIDECAR_BASENAME, SIDECAR_TARGET_EXE] {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/IM", image_name, "/F"]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    }
}

/// Gracefully shuts down the headless WPD camera sidecar so the Canon USB session closes cleanly.
pub async fn shutdown_camera_backend(camera: &CameraClient) {
    let _ = camera.request_shutdown().await;
    tokio::time::sleep(Duration::from_millis(350)).await;

    let _ = tokio::task::spawn_blocking(kill_camera_sidecar_sync).await;
}

/// Soft-restarts the headless WPD camera sidecar cleanly (never reboots Windows).
pub async fn soft_restart_camera_backend(camera: &CameraClient) -> OrchestrationReport {
    shutdown_camera_backend(camera).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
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
    use std::fs;
    use uuid::Uuid;

    use super::*;

    #[test]
    fn resolves_installed_sidecar_next_to_current_exe() {
        let dir = std::env::temp_dir().join(format!("mpb_sidecar_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        let fake_app = dir.join("MagicPhotobooth.exe");
        let fake_sidecar = dir.join(SIDECAR_BASENAME);
        fs::write(&fake_app, b"app").expect("write app");
        fs::write(&fake_sidecar, b"sidecar").expect("write sidecar");

        let found = find_camera_sidecar_executable(Some(&fake_app));
        assert_eq!(found.as_deref(), Some(fake_sidecar.as_path()));

        let _ = fs::remove_dir_all(&dir);
    }
}
