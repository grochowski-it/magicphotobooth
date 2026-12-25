mod archive;
mod camera;
mod diagnostics;
mod error;
mod orchestrator;
mod printer;
mod remote;

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

use crate::archive::{
    ArchivePaths, DEFAULT_ARCHIVE_ROOT, ensure_archive_dirs, resolve_archive_paths,
    save_archive_jpeg, today_date_prefix,
};
use crate::camera::{CameraClient, CameraStatus, DEFAULT_CAMERA_BASE_URL};
use crate::diagnostics::{DiagnosticBuffer, DiagnosticEntry, DiagnosticLevel};
use crate::error::CommandError;
use crate::orchestrator::{
    OrchestrationReport, ensure_camera_backend_ready, get_windows_autostart,
    kill_camera_sidecar_sync, set_windows_autostart, shutdown_camera_backend,
    soft_restart_camera_backend,
};
use crate::printer::{
    DEFAULT_PRINTER_QUEUE_NAME, DirectPrinterStatus, HfpFolderStatus, HfpFolders, PrintJobResult,
    PrintLayout, decode_sheet_jpeg, inspect_direct_printer, inspect_hfp_folders,
    print_direct_to_queue, write_print_copies,
};
use crate::remote::{
    ActionHandler, KioskSyncPayload, REMOTE_ACTION_EVENT, REMOTE_PORT, REMOTE_TRIGGER_EVENT,
    RemoteServerInfo, RemoteState, TriggerHandler, run_server,
};

/// Distinct managed state wrappers (Tauri keys state by concrete Rust type).
struct PrinterQueueState(Mutex<String>);
struct ArchiveEventState(Mutex<String>);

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
async fn camera_start_live_view(
    app: AppHandle,
    camera: State<'_, CameraClient>,
) -> Result<(), CommandError> {
    camera.start_live_view().await?;
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_focus();
    }
    Ok(())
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
async fn camera_capture(
    camera: State<'_, CameraClient>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    use_autofocus: Option<bool>,
) -> Result<String, CommandError> {
    let res = camera.capture_with_af(use_autofocus.unwrap_or(true)).await;
    if let Err(ref err) = res {
        diagnostics
            .lock()
            .await
            .push(DiagnosticLevel::Error, "camera", err.to_string());
    }
    res
}

#[tauri::command]
async fn camera_autofocus(
    camera: State<'_, CameraClient>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<(), CommandError> {
    let res = camera.autofocus().await;
    if let Err(ref err) = res {
        diagnostics
            .lock()
            .await
            .push(DiagnosticLevel::Warn, "camera-af", err.to_string());
    }
    res
}

#[tauri::command]
async fn camera_set_af_mode(
    camera: State<'_, CameraClient>,
    mode: String,
) -> Result<String, CommandError> {
    camera.set_af_mode(&mode).await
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
    archive_event: State<'_, ArchiveEventState>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    filename: String,
) -> Result<Response, CommandError> {
    let bytes = camera.fetch_captured_image(&filename).await?;
    let event_name = archive_event.0.lock().await.clone();
    let paths = resolve_archive_paths(
        &PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        &today_date_prefix(),
        &event_name,
    );
    // Archive full-res original camera JPEG into C:\Zapisy z fotobudki\<date>\RAW\ and surface any error.
    if let Err(err) = save_archive_jpeg(
        PathBuf::from(paths.raw_dir),
        "raw".to_owned(),
        bytes.clone(),
    )
    .await
    {
        diagnostics.lock().await.push(
            DiagnosticLevel::Error,
            "archive",
            format!("Nie udało się zapisać zdjęcia RAW w archiwum: {err}"),
        );
    }
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn camera_minimize_windows(camera: State<'_, CameraClient>) -> Result<(), CommandError> {
    camera.minimize_windows().await
}

#[tauri::command]
async fn printer_get_status(
    queue_name: State<'_, PrinterQueueState>,
) -> Result<DirectPrinterStatus, CommandError> {
    let name = queue_name.0.lock().await.clone();
    inspect_direct_printer(name).await
}

#[tauri::command]
async fn printer_set_queue_name(
    queue_name: State<'_, PrinterQueueState>,
    name: String,
) -> Result<DirectPrinterStatus, CommandError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(CommandError::PrinterInvalidInput(
            "Printer queue name must not be empty".to_owned(),
        ));
    }
    {
        let mut guard = queue_name.0.lock().await;
        *guard = trimmed.to_owned();
    }
    inspect_direct_printer(trimmed.to_owned()).await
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

/// Primary ADR-0004 print command: ZERO-GUI direct print to Windows `DS-RX1` via `PrintTicket`
/// + automatic archival of composed framed sheet into `C:\Zapisy z fotobudki\<date>\Wydruki\`.
#[tauri::command]
async fn printer_submit_sheet(
    queue_name: State<'_, PrinterQueueState>,
    archive_event: State<'_, ArchiveEventState>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    layout: PrintLayout,
    copies: u8,
    sheet_jpeg_base64: String,
) -> Result<PrintJobResult, CommandError> {
    let queue = queue_name.0.lock().await.clone();
    let event_name = archive_event.0.lock().await.clone();
    let jpeg_bytes = decode_sheet_jpeg(&sheet_jpeg_base64)?;

    let paths = resolve_archive_paths(
        &PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        &today_date_prefix(),
        &event_name,
    );
    if let Err(err) = save_archive_jpeg(
        PathBuf::from(paths.prints_dir),
        format!("wydruk_{}", layout.file_slug()),
        jpeg_bytes.clone(),
    )
    .await
    {
        diagnostics.lock().await.push(
            DiagnosticLevel::Error,
            "archive",
            format!("Nie udało się zapisać arkusza w archiwum Wydruki: {err}"),
        );
    }

    let res = print_direct_to_queue(queue.clone(), layout, jpeg_bytes, copies).await;
    match &res {
        Ok(job) => {
            diagnostics.lock().await.push(
                DiagnosticLevel::Info,
                "printer",
                format!(
                    "Wysłano {} kopii ({}) bezpośrednio na {}",
                    job.copies_written,
                    layout.file_slug(),
                    queue
                ),
            );
        }
        Err(err) => {
            diagnostics
                .lock()
                .await
                .push(DiagnosticLevel::Error, "printer", err.to_string());
        }
    }
    res
}

/// Legacy HFP folder submit kept solely as an explicit operator fallback.
#[tauri::command]
async fn printer_submit_hfp_sheet(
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
async fn remote_regenerate_token(
    remote: State<'_, Arc<Mutex<RemoteState>>>,
) -> Result<RemoteServerInfo, CommandError> {
    let mut guard = remote.lock().await;
    let _ = guard.regenerate_token();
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

#[tauri::command]
async fn remote_sync_state(
    remote: State<'_, Arc<Mutex<RemoteState>>>,
    payload: KioskSyncPayload,
) -> Result<(), CommandError> {
    let mut guard = remote.lock().await;
    guard.kiosk_ready = payload.ready;
    guard.session_kind = payload.session_kind;
    guard.selected_layout = payload.selected_layout;
    guard.shot_index = payload.shot_index;
    guard.total_shots = payload.total_shots;
    guard.copies = payload.copies;
    guard.countdown_delay_ms = payload.countdown_delay_ms;
    guard.camera_connected = payload.camera_connected;
    guard.printer_ready = payload.printer_ready;
    guard.printer_detail = payload.printer_detail;
    drop(guard);
    Ok(())
}

#[tauri::command]
async fn remote_publish_test_shot(
    remote: State<'_, Arc<Mutex<RemoteState>>>,
    jpeg_base64: String,
    label: String,
) -> Result<(), CommandError> {
    let bytes = decode_sheet_jpeg(&jpeg_base64)?;
    let mut guard = remote.lock().await;
    guard.last_test_shot_jpeg = Some(bytes);
    guard.last_test_shot_label = Some(label);
    drop(guard);
    Ok(())
}

#[tauri::command]
async fn diagnostics_get_logs(
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<Vec<DiagnosticEntry>, CommandError> {
    Ok(diagnostics.lock().await.snapshot())
}

#[tauri::command]
async fn diagnostics_push(
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    level: String,
    source: String,
    message: String,
) -> Result<(), CommandError> {
    let parsed_level = match level.as_str() {
        "error" => DiagnosticLevel::Error,
        "warn" => DiagnosticLevel::Warn,
        _ => DiagnosticLevel::Info,
    };
    diagnostics.lock().await.push(parsed_level, source, message);
    Ok(())
}

#[tauri::command]
async fn diagnostics_clear_alert(
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<(), CommandError> {
    diagnostics.lock().await.clear_alert();
    Ok(())
}

#[tauri::command]
async fn diagnostics_resolve_entry(
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    id: String,
) -> Result<bool, CommandError> {
    Ok(diagnostics.lock().await.resolve_entry(&id))
}

#[tauri::command]
async fn orchestrator_ensure_camera(
    app: AppHandle,
    camera: State<'_, CameraClient>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<OrchestrationReport, CommandError> {
    let report = ensure_camera_backend_ready(&camera).await;
    diagnostics.lock().await.push(
        if report.dcc_reachable {
            DiagnosticLevel::Info
        } else {
            DiagnosticLevel::Warn
        },
        "orchestrator",
        report.detail.clone(),
    );
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_focus();
    }
    Ok(report)
}

#[tauri::command]
async fn orchestrator_soft_restart_camera(
    app: AppHandle,
    camera: State<'_, CameraClient>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<OrchestrationReport, CommandError> {
    diagnostics.lock().await.push(
        DiagnosticLevel::Warn,
        "orchestrator",
        "Operator uruchomił miękki restart aparatu (bezokienkowy demon WPD)".to_owned(),
    );
    let report = soft_restart_camera_backend(&camera).await;
    diagnostics.lock().await.push(
        if report.dcc_reachable {
            DiagnosticLevel::Info
        } else {
            DiagnosticLevel::Error
        },
        "orchestrator",
        report.detail.clone(),
    );
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_focus();
    }
    Ok(report)
}

#[tauri::command]
async fn orchestrator_get_autostart() -> Result<bool, CommandError> {
    get_windows_autostart().await
}

#[tauri::command]
async fn orchestrator_set_autostart(enabled: bool) -> Result<bool, CommandError> {
    set_windows_autostart(enabled).await
}

#[tauri::command]
async fn archive_get_paths(
    archive_event: State<'_, ArchiveEventState>,
) -> Result<ArchivePaths, CommandError> {
    let event_name = archive_event.0.lock().await.clone();
    ensure_archive_dirs(
        PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        today_date_prefix(),
        event_name,
    )
    .await
}

#[tauri::command]
async fn archive_set_event_name(
    archive_event: State<'_, ArchiveEventState>,
    event_name: String,
) -> Result<ArchivePaths, CommandError> {
    {
        let mut guard = archive_event.0.lock().await;
        *guard = event_name.clone();
    }
    ensure_archive_dirs(
        PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        today_date_prefix(),
        event_name,
    )
    .await
}

#[tauri::command]
async fn orchestrator_exit_to_desktop(
    app: AppHandle,
    camera: State<'_, CameraClient>,
) -> Result<(), CommandError> {
    shutdown_camera_backend(&camera).await;
    app.exit(0);
    Ok(())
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

    let camera_for_boot = camera_client.clone();
    let printer_queue = PrinterQueueState(Mutex::new(DEFAULT_PRINTER_QUEUE_NAME.to_owned()));
    let archive_event = ArchiveEventState(Mutex::new(String::new()));
    let printer_folders = Mutex::new(HfpFolders::default());
    let remote_state = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
    let remote_state_for_setup = Arc::clone(&remote_state);
    let diagnostics = Arc::new(Mutex::new(DiagnosticBuffer::new()));
    let diagnostics_for_server = Arc::clone(&diagnostics);
    let diagnostics_for_boot = Arc::clone(&diagnostics);

    let builder = tauri::Builder::default()
        .manage(camera_client)
        .manage(printer_queue)
        .manage(archive_event)
        .manage(printer_folders)
        .manage(remote_state)
        .manage(diagnostics)
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let trigger_handle = app.handle().clone();
            let on_trigger: TriggerHandler = Arc::new(move |payload| {
                trigger_handle
                    .emit(REMOTE_TRIGGER_EVENT, payload)
                    .map_err(|err| err.to_string())
            });

            let action_handle = app.handle().clone();
            let on_action: ActionHandler = Arc::new(move |payload| {
                action_handle
                    .emit(REMOTE_ACTION_EVENT, payload)
                    .map_err(|err| err.to_string())
            });

            tauri::async_runtime::spawn(run_server(
                remote_state_for_setup,
                diagnostics_for_server,
                REMOTE_PORT,
                on_trigger,
                on_action,
            ));

            // ZERO-GUI background boot: ensure digiCamControl starts silently in tray & keep focus.
            let boot_app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let report = ensure_camera_backend_ready(&camera_for_boot).await;
                diagnostics_for_boot.lock().await.push(
                    if report.dcc_reachable {
                        DiagnosticLevel::Info
                    } else {
                        DiagnosticLevel::Warn
                    },
                    "boot",
                    report.detail,
                );
                if let Some(win) = boot_app_handle.get_webview_window("main") {
                    let _ = win.set_focus();
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            health_check,
            camera_check_status,
            camera_start_live_view,
            camera_live_view_frame,
            camera_stop_live_view,
            camera_capture,
            camera_autofocus,
            camera_set_af_mode,
            camera_last_captured,
            camera_preview_image,
            camera_captured_image,
            camera_minimize_windows,
            printer_get_status,
            printer_set_queue_name,
            printer_get_folders,
            printer_set_folders,
            printer_submit_sheet,
            printer_submit_hfp_sheet,
            remote_server_info,
            remote_regenerate_token,
            remote_set_kiosk_ready,
            remote_sync_state,
            remote_publish_test_shot,
            diagnostics_get_logs,
            diagnostics_push,
            diagnostics_clear_alert,
            diagnostics_resolve_entry,
            orchestrator_ensure_camera,
            orchestrator_soft_restart_camera,
            orchestrator_get_autostart,
            orchestrator_set_autostart,
            archive_get_paths,
            archive_set_event_name,
            orchestrator_exit_to_desktop,
        ]);

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(err) => {
            eprintln!("fatal tauri runtime error: {err}");
            std::process::exit(1);
        }
    };

    app.run(|_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            kill_camera_sidecar_sync();
        }
    });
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
