mod camera;
mod error;
mod printer;
mod remote;

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{Emitter, State};
use tokio::sync::Mutex;

use crate::camera::{CameraClient, CameraStatus, DEFAULT_CAMERA_BASE_URL};
use crate::error::CommandError;
use crate::printer::{
    HfpFolderStatus, HfpFolders, PrintJobResult, PrintLayout, decode_sheet_jpeg,
    inspect_hfp_folders, write_print_copies,
};
use crate::remote::{
    REMOTE_PORT, REMOTE_TRIGGER_EVENT, RemoteServerInfo, RemoteState, TriggerHandler, run_server,
};

/// Minimal backend readiness payload for Tauri IPC verification.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendHealth {
    status: &'static str,
    app_version: &'static str,
}

fn current_health() -> BackendHealth {
    BackendHealth {
        status: "ready",
        app_version: env!("CARGO_PKG_VERSION"),
    }
}

#[tauri::command]
async fn health_check() -> Result<BackendHealth, CommandError> {
    Ok(current_health())
}

#[tauri::command]
async fn camera_check_status(
    camera: State<'_, CameraClient>,
) -> Result<CameraStatus, CommandError> {
    Ok(camera.check_status().await)
}

#[tauri::command]
async fn camera_start_live_view(camera: State<'_, CameraClient>) -> Result<(), CommandError> {
    camera.start_live_view().await
}

#[tauri::command]
async fn camera_live_view_frame(camera: State<'_, CameraClient>) -> Result<Response, CommandError> {
    let bytes = camera.fetch_live_view_frame().await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn camera_stop_live_view(camera: State<'_, CameraClient>) -> Result<(), CommandError> {
    camera.stop_live_view().await
}

#[tauri::command]
async fn camera_capture(camera: State<'_, CameraClient>) -> Result<(), CommandError> {
    camera.capture().await
}

#[tauri::command]
async fn camera_last_captured(camera: State<'_, CameraClient>) -> Result<String, CommandError> {
    camera.last_captured().await
}

#[tauri::command]
async fn camera_preview_image(camera: State<'_, CameraClient>) -> Result<Response, CommandError> {
    let bytes = camera.fetch_preview().await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn camera_captured_image(
    camera: State<'_, CameraClient>,
    filename: String,
) -> Result<Response, CommandError> {
    let bytes = camera.fetch_captured_image(&filename).await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn camera_minimize_windows(camera: State<'_, CameraClient>) -> Result<(), CommandError> {
    camera.minimize_windows().await
}

#[tauri::command]
async fn printer_get_folders(
    folders: State<'_, Mutex<HfpFolders>>,
) -> Result<HfpFolderStatus, CommandError> {
    let snapshot = folders.lock().await.clone();
    inspect_hfp_folders(snapshot).await
}

#[tauri::command]
async fn printer_set_folders(
    folders: State<'_, Mutex<HfpFolders>>,
    folder_4x6: String,
    folder_2x6: String,
) -> Result<HfpFolderStatus, CommandError> {
    let trimmed_4x6 = folder_4x6.trim();
    let trimmed_2x6 = folder_2x6.trim();

    if trimmed_4x6.is_empty() || trimmed_2x6.is_empty() {
        return Err(CommandError::PrinterInvalidFolder(
            "DNP Hot Folder paths must not be empty".to_owned(),
        ));
    }

    let updated = HfpFolders {
        folder_4x6: PathBuf::from(trimmed_4x6),
        folder_2x6: PathBuf::from(trimmed_2x6),
    };

    {
        let mut guard = folders.lock().await;
        *guard = updated.clone();
    }

    inspect_hfp_folders(updated).await
}

#[tauri::command]
async fn printer_submit_sheet(
    folders: State<'_, Mutex<HfpFolders>>,
    layout: PrintLayout,
    copies: u8,
    sheet_jpeg_base64: String,
) -> Result<PrintJobResult, CommandError> {
    let target_dir = {
        let guard = folders.lock().await;
        guard.folder_for(layout).to_path_buf()
    };

    let jpeg_bytes = decode_sheet_jpeg(&sheet_jpeg_base64)?;
    write_print_copies(target_dir, layout, jpeg_bytes, copies).await
}

#[tauri::command]
async fn remote_server_info(
    remote: State<'_, Arc<Mutex<RemoteState>>>,
) -> Result<RemoteServerInfo, CommandError> {
    let guard = remote.lock().await;
    let info = guard.info();
    drop(guard);
    Ok(info)
}

#[tauri::command]
async fn remote_set_kiosk_ready(
    remote: State<'_, Arc<Mutex<RemoteState>>>,
    ready: bool,
    selected_layout: PrintLayout,
) -> Result<RemoteServerInfo, CommandError> {
    let mut guard = remote.lock().await;
    guard.kiosk_ready = ready;
    guard.selected_layout = selected_layout;
    let info = guard.info();
    drop(guard);
    Ok(info)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let camera_client = match CameraClient::new(DEFAULT_CAMERA_BASE_URL) {
        Ok(client) => client,
        Err(err) => {
            eprintln!("fatal camera client initialization error: {err}");
            std::process::exit(1);
        }
    };

    let printer_folders = Mutex::new(HfpFolders::default());
    let remote_state = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
    let remote_state_for_setup = Arc::clone(&remote_state);

    let builder = tauri::Builder::default()
        .manage(camera_client)
        .manage(printer_folders)
        .manage(remote_state)
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let app_handle = app.handle().clone();
            let on_trigger: TriggerHandler = Arc::new(move |payload| {
                app_handle
                    .emit(REMOTE_TRIGGER_EVENT, payload)
                    .map_err(|err| err.to_string())
            });

            tauri::async_runtime::spawn(run_server(
                remote_state_for_setup,
                REMOTE_PORT,
                on_trigger,
            ));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            health_check,
            camera_check_status,
            camera_start_live_view,
            camera_live_view_frame,
            camera_stop_live_view,
            camera_capture,
            camera_last_captured,
            camera_preview_image,
            camera_captured_image,
            camera_minimize_windows,
            printer_get_folders,
            printer_set_folders,
            printer_submit_sheet,
            remote_server_info,
            remote_set_kiosk_ready,
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("fatal tauri runtime error: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_health_reports_ready_status_and_crate_version() {
        let health = current_health();
        assert_eq!(health.status, "ready");
        assert_eq!(health.app_version, env!("CARGO_PKG_VERSION"));
    }
}
