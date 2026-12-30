use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex as StdMutex;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use serde::Serialize;
use tokio::sync::Mutex;

use crate::camera::CameraClient;
use crate::error::CommandError;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const SIDECAR_BASENAME: &str = "magicphotobooth-camera.exe";
const SIDECAR_TARGET_EXE: &str = "magicphotobooth-camera-x86_64-pc-windows-msvc.exe";
const SIDECAR_PORT: u16 = 5513;
const AUTOSTART_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const AUTOSTART_VALUE_NAME: &str = "MagicPhotobooth";
const GRACEFUL_SHUTDOWN_WAIT: Duration = Duration::from_millis(2000);
const SIDECAR_LOG_FILENAME: &str = "camera-sidecar.log";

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

/// Serializes all camera sidecar lifecycle operations (start, soft restart, graceful exit)
/// so concurrent callers can never dual-spawn competing processes onto Canon's exclusive WPD handle.
pub struct SidecarSupervisor {
    op_lock: Mutex<()>,
    child: StdMutex<Option<Child>>,
    log_dir: Option<PathBuf>,
}

impl SidecarSupervisor {
    pub fn new(log_dir: Option<PathBuf>) -> Self {
        Self {
            op_lock: Mutex::new(()),
            child: StdMutex::new(None),
            log_dir,
        }
    }

    /// Ensures the headless WPD camera sidecar (`magicphotobooth-camera.exe serve --port 5513`)
    /// is running with `CREATE_NO_WINDOW` and reports camera readiness.
    pub async fn ensure_ready(&self, camera: &CameraClient) -> OrchestrationReport {
        let _guard = self.op_lock.lock().await;
        self.ensure_ready_locked(camera).await
    }

    /// Gracefully shuts down the headless WPD camera sidecar so Canon's PTP session closes cleanly.
    pub async fn shutdown(&self, camera: &CameraClient) {
        let _guard = self.op_lock.lock().await;
        self.shutdown_locked(camera).await;
    }

    /// Soft-restarts the headless WPD camera sidecar atomically under the single-flight lock.
    pub async fn soft_restart(&self, camera: &CameraClient) -> OrchestrationReport {
        let _guard = self.op_lock.lock().await;
        self.shutdown_locked(camera).await;
        tokio::time::sleep(Duration::from_millis(350)).await;
        self.ensure_ready_locked(camera).await
    }

    /// Synchronous graceful shutdown safe to call from `RunEvent::Exit`.
    /// Sends `GET /shutdown` over loopback first so the Canon PTP session & mirror close cleanly,
    /// then waits up to 1.8 s before falling back to process termination.
    pub fn shutdown_sync(&self) {
        let tracked = self.take_tracked_child();
        let has_live_tracked = tracked.is_some();

        let requested = send_sync_loopback_shutdown(SIDECAR_PORT);
        if !requested && !has_live_tracked {
            // Sidecar already shut down (e.g. by `orchestrator_exit_to_desktop`).
            return;
        }

        if let Some(mut child) = tracked {
            let deadline = Instant::now() + Duration::from_millis(1800);
            while Instant::now() < deadline {
                match child.try_wait() {
                    Ok(Some(_)) => return,
                    Ok(None) => std::thread::sleep(Duration::from_millis(75)),
                    Err(_) => break,
                }
            }
            let _ = child.kill();
            let _ = child.wait();
            return;
        }

        // Orphaned sidecar from an earlier run: give it a brief window after `/shutdown`, then kill.
        std::thread::sleep(Duration::from_millis(800));
        kill_camera_sidecar_sync();
    }

    fn has_live_tracked_child(&self) -> bool {
        let mut guard = match self.child.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        if let Some(child) = guard.as_mut() {
            match child.try_wait() {
                Ok(None) => return true,
                Ok(Some(_)) | Err(_) => {
                    *guard = None;
                }
            }
        }
        false
    }

    fn store_tracked_child(&self, child: Child) {
        let mut guard = match self.child.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        *guard = Some(child);
    }

    fn take_tracked_child(&self) -> Option<Child> {
        let mut guard = match self.child.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard.take()
    }

    async fn ensure_ready_locked(&self, camera: &CameraClient) -> OrchestrationReport {
        let already_alive = self.has_live_tracked_child() || camera.is_daemon_alive().await;
        let mut spawned = false;
        let mut spawn_error: Option<String> = None;

        if !already_alive {
            let log_dir = self.log_dir.clone();
            let spawn_result = tokio::task::spawn_blocking(move || -> Result<Child, String> {
                let current = std::env::current_exe().ok();
                let Some(exe) = find_camera_sidecar_executable(current.as_deref()) else {
                    return Err(format!(
                        "Nie znaleziono binarium sidecara {SIDECAR_BASENAME} / {SIDECAR_TARGET_EXE}"
                    ));
                };

                let mut cmd = Command::new(&exe);
                cmd.args(["serve", "--port", &SIDECAR_PORT.to_string()]);
                cmd.current_dir(std::env::temp_dir());
                configure_sidecar_stdio(&mut cmd, log_dir.as_deref());
                #[cfg(windows)]
                cmd.creation_flags(CREATE_NO_WINDOW);

                cmd.spawn()
                    .map_err(|err| format!("Nie udało się uruchomić {}: {err}", exe.display()))
            })
            .await;

            match spawn_result {
                Ok(Ok(child)) => {
                    self.store_tracked_child(child);
                    spawned = true;
                }
                Ok(Err(msg)) => spawn_error = Some(msg),
                Err(err) => spawn_error = Some(format!("Błąd wątku startu sidecara: {err}")),
            }
        }

        // NativeAOT sidecar binds :5513 immediately before WPD connect; poll up to 5 s for USB readiness.
        let mut daemon_up = already_alive;
        let mut status = camera.check_status().await;

        if !status.connected && spawn_error.is_none() {
            for _ in 0..20 {
                tokio::time::sleep(Duration::from_millis(250)).await;
                status = camera.check_status().await;
                if status.connected {
                    daemon_up = true;
                    break;
                }
                if !daemon_up && camera.is_daemon_alive().await {
                    daemon_up = true;
                }
            }
        }

        let camera_connected = status.connected;
        let detail = if camera_connected {
            "Bezokienkowy demon aparatu WPD (:5513) połączony z Canon EOS 1300D".to_owned()
        } else if daemon_up {
            match status.last_error.as_deref() {
                Some(reason) => format!(
                    "Demon aparatu WPD (:5513) działa, ale Canon EOS 1300D nie jest gotowy: {reason}"
                ),
                None => "Demon aparatu WPD (:5513) działa w tle, ale Canon EOS 1300D jest odłączony lub wyłączony".to_owned(),
            }
        } else if let Some(err) = spawn_error {
            err
        } else {
            "Demon aparatu WPD (:5513) nie odpowiada po uruchomieniu".to_owned()
        };

        log::info!(
            "orchestrator: spawned={spawned} daemon_up={daemon_up} connected={camera_connected} detail={detail}"
        );

        OrchestrationReport {
            dcc_settings_patched: false,
            dcc_spawned: spawned,
            dcc_reachable: camera_connected,
            jpeg_quality_configured: camera_connected,
            detail,
        }
    }

    async fn shutdown_locked(&self, camera: &CameraClient) {
        let tracked = self.take_tracked_child();
        let _ = camera.request_shutdown().await;

        if let Some(mut child) = tracked {
            let _ = tokio::task::spawn_blocking(move || {
                let deadline = Instant::now() + GRACEFUL_SHUTDOWN_WAIT;
                while Instant::now() < deadline {
                    match child.try_wait() {
                        Ok(Some(_)) => return,
                        Ok(None) => std::thread::sleep(Duration::from_millis(80)),
                        Err(_) => break,
                    }
                }
                log::warn!("sidecar did not exit cleanly within 2s; terminating child PID");
                let _ = child.kill();
                let _ = child.wait();
            })
            .await;
            return;
        }

        // Orphaned sidecar from a previous process: wait briefly for `/shutdown`, then kill only if still alive.
        let deadline = Instant::now() + GRACEFUL_SHUTDOWN_WAIT;
        while Instant::now() < deadline {
            if !camera.is_daemon_alive().await {
                return;
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        let _ = tokio::task::spawn_blocking(kill_camera_sidecar_sync).await;
    }
}

fn configure_sidecar_stdio(cmd: &mut Command, log_dir: Option<&Path>) {
    cmd.stdin(Stdio::null());
    if let Some(dir) = log_dir
        && fs::create_dir_all(dir).is_ok()
    {
        let log_path = dir.join(SIDECAR_LOG_FILENAME);
        if let Ok(file) = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&log_path)
            && let Ok(stderr_file) = file.try_clone()
        {
            cmd.stdout(Stdio::from(file));
            cmd.stderr(Stdio::from(stderr_file));
            return;
        }
    }
    cmd.stdout(Stdio::null());
    cmd.stderr(Stdio::null());
}

fn send_sync_loopback_shutdown(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) else {
        return false;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1000)));
    let req =
        format!("GET /shutdown HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let _ = stream.flush();
    let mut buf = [0u8; 64];
    let _ = std::io::Read::read(&mut stream, &mut buf);
    true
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

/// Fallback synchronous cleanup of any orphaned sidecar process.
pub fn kill_camera_sidecar_sync() {
    for image_name in [SIDECAR_BASENAME, SIDECAR_TARGET_EXE] {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/IM", image_name, "/F"]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    }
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

        if output.status.success() {
            return Ok(enabled);
        }

        let stderr = String::from_utf8_lossy(&output.stderr);
        if !enabled
            && (stderr.contains("unable to find")
                || stderr.contains("Nie można odnaleźć")
                || output.status.code() == Some(1))
        {
            return Ok(false);
        }

        Err(CommandError::Internal(format!(
            "reg.exe autostart update failed: {}",
            stderr.trim()
        )))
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
