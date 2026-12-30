mod archive;
mod camera;
mod diagnostics;
mod error;
mod hotspot;
mod mdns;
mod orchestrator;
mod printer;
mod remote;
mod tls;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{Mutex, Notify};

use crate::archive::{
    ArchivePaths, DEFAULT_ARCHIVE_ROOT, delete_custom_frame, ensure_archive_dirs,
    list_archive_jpegs, load_custom_frame, read_archive_jpeg, resolve_archive_paths,
    save_archive_jpeg, save_custom_frame, save_frame_template, today_date_prefix,
};
use crate::camera::{
    CameraClient, CameraPreflightSeverity, CameraPreflightWarning, CameraStatus,
    DEFAULT_CAMERA_BASE_URL,
};
use crate::diagnostics::{DiagnosticBuffer, DiagnosticEntry, DiagnosticLevel};
use crate::error::CommandError;
use crate::hotspot::{HotspotController, HotspotStatus};
use crate::mdns::MdnsAdvertiser;
use crate::orchestrator::{
    OrchestrationReport, SidecarSupervisor, get_windows_autostart, set_windows_autostart,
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
use crate::tls::HTTPS_PORT;

/// Pinned local date + event name for the active session so late-night weddings crossing midnight
/// never split RAW/Wydruki across two folders mid-party.
struct ArchiveSession {
    date_prefix: String,
    event_name: String,
}

/// Distinct managed state wrappers (Tauri keys state by concrete Rust type).
struct PrinterQueueState(Mutex<String>);
struct ArchiveEventState(Mutex<ArchiveSession>);
struct AppDataDirState(PathBuf);
struct NetworkRefreshState(Arc<Notify>);
struct MdnsSlotState(Arc<StdMutex<Option<MdnsAdvertiser>>>);
struct CameraPreflightAlertState(Mutex<HashSet<String>>);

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

async fn sync_preflight_warnings(
    warnings: &[CameraPreflightWarning],
    active_codes: &Mutex<HashSet<String>>,
    diagnostics: &Arc<Mutex<DiagnosticBuffer>>,
) {
    let current_codes: HashSet<&str> = warnings.iter().map(|w| w.code.as_str()).collect();
    let newly_triggered: Vec<&CameraPreflightWarning> = {
        let mut active = active_codes.lock().await;
        active.retain(|code| current_codes.contains(code.as_str()));
        let mut added = Vec::new();
        for warning in warnings {
            if active.insert(warning.code.clone()) {
                added.push(warning);
            }
        }
        added
    };

    if newly_triggered.is_empty() {
        return;
    }

    let mut diag = diagnostics.lock().await;
    for warning in newly_triggered {
        let level = match warning.severity {
            CameraPreflightSeverity::Error => DiagnosticLevel::Error,
            CameraPreflightSeverity::Warn => DiagnosticLevel::Warn,
        };
        diag.push_with_instruction(
            level,
            "camera-preflight",
            warning.message.clone(),
            Some(warning.action.clone()),
        );
    }
}

#[tauri::command]
async fn camera_check_status(
    camera: State<'_, CameraClient>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    preflight_alerts: State<'_, CameraPreflightAlertState>,
) -> Result<CameraStatus, CommandError> {
    let status = camera.check_status().await;
    sync_preflight_warnings(&status.warnings, &preflight_alerts.0, &diagnostics).await;
    Ok(status)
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
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    mode: String,
) -> Result<String, CommandError> {
    let res = camera.set_af_mode(&mode).await;
    if let Err(ref err) = res {
        diagnostics.lock().await.push_with_instruction(
            DiagnosticLevel::Error,
            "camera-preflight",
            format!("Nie udało się zmienić trybu AF ({mode}): {err}"),
            Some("Sprawdź pokrętło trybów (M/Tv/Av) i przełącznik AF na obiektywie.".to_owned()),
        );
    }
    res
}

#[tauri::command]
async fn camera_set_tv(
    camera: State<'_, CameraClient>,
    tv: String,
) -> Result<String, CommandError> {
    camera.set_tv(&tv).await
}

#[tauri::command]
async fn camera_set_iso(
    camera: State<'_, CameraClient>,
    iso: String,
) -> Result<String, CommandError> {
    camera.set_iso(&iso).await
}

#[tauri::command]
async fn camera_set_ev(
    camera: State<'_, CameraClient>,
    ev: String,
) -> Result<String, CommandError> {
    camera.set_ev(&ev).await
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
    _auto_denoise: Option<bool>,
) -> Result<Response, CommandError> {
    let bytes = camera.fetch_captured_image(&filename).await?;
    let (date_prefix, event_name) = {
        let guard = archive_event.0.lock().await;
        (guard.date_prefix.clone(), guard.event_name.clone())
    };
    let paths = resolve_archive_paths(
        &PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        &date_prefix,
        &event_name,
    );

    // Archive untouched full-resolution 5184×3456 RAW JPEG directly without lossy re-encoding.
    let archive_res = save_archive_jpeg(
        PathBuf::from(paths.raw_dir),
        "raw".to_owned(),
        bytes.clone(),
    )
    .await;

    if let Err(err) = archive_res {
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
    let (date_prefix, event_name) = {
        let guard = archive_event.0.lock().await;
        (guard.date_prefix.clone(), guard.event_name.clone())
    };
    let jpeg_bytes = decode_sheet_jpeg(&sheet_jpeg_base64)?;

    let paths = resolve_archive_paths(
        &PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        &date_prefix,
        &event_name,
    );

    // Archive composed sheet to Wydruki/ concurrently with native Win32 direct printing.
    let (archive_res, res) = tokio::join!(
        save_archive_jpeg(
            PathBuf::from(paths.prints_dir),
            format!("wydruk_{}", layout.file_slug()),
            jpeg_bytes.clone(),
        ),
        print_direct_to_queue(queue.clone(), layout, jpeg_bytes, copies),
    );

    if let Err(err) = archive_res {
        diagnostics.lock().await.push(
            DiagnosticLevel::Error,
            "archive",
            format!("Nie udało się zapisać arkusza w archiwum Wydruki: {err}"),
        );
    }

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
    guard.camera_warning = payload.camera_warning;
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
    sidecar: State<'_, Arc<SidecarSupervisor>>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<OrchestrationReport, CommandError> {
    let report = sidecar.ensure_ready(&camera).await;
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
    sidecar: State<'_, Arc<SidecarSupervisor>>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<OrchestrationReport, CommandError> {
    diagnostics.lock().await.push(
        DiagnosticLevel::Warn,
        "orchestrator",
        "Operator uruchomił miękki restart aparatu (bezokienkowy demon WPD)".to_owned(),
    );
    let report = sidecar.soft_restart(&camera).await;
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
    let (date_prefix, event_name) = {
        let guard = archive_event.0.lock().await;
        (guard.date_prefix.clone(), guard.event_name.clone())
    };
    ensure_archive_dirs(PathBuf::from(DEFAULT_ARCHIVE_ROOT), date_prefix, event_name).await
}

#[tauri::command]
async fn archive_set_event_name(
    archive_event: State<'_, ArchiveEventState>,
    event_name: String,
) -> Result<ArchivePaths, CommandError> {
    let date_prefix = {
        let mut guard = archive_event.0.lock().await;
        guard.event_name = event_name.clone();
        guard.date_prefix.clone()
    };
    ensure_archive_dirs(PathBuf::from(DEFAULT_ARCHIVE_ROOT), date_prefix, event_name).await
}

#[tauri::command]
async fn archive_list_raw_photos(
    archive_event: State<'_, ArchiveEventState>,
) -> Result<Vec<String>, CommandError> {
    let (date_prefix, event_name) = {
        let guard = archive_event.0.lock().await;
        (guard.date_prefix.clone(), guard.event_name.clone())
    };
    let paths = resolve_archive_paths(
        &PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        &date_prefix,
        &event_name,
    );
    list_archive_jpegs(PathBuf::from(paths.raw_dir)).await
}

#[tauri::command]
async fn archive_read_raw_photo(
    archive_event: State<'_, ArchiveEventState>,
    filename: String,
) -> Result<Response, CommandError> {
    let (date_prefix, event_name) = {
        let guard = archive_event.0.lock().await;
        (guard.date_prefix.clone(), guard.event_name.clone())
    };
    let paths = resolve_archive_paths(
        &PathBuf::from(DEFAULT_ARCHIVE_ROOT),
        &date_prefix,
        &event_name,
    );
    let bytes = read_archive_jpeg(PathBuf::from(paths.raw_dir), filename).await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn archive_save_frame_template(
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
    filename: String,
    png_bytes: Vec<u8>,
) -> Result<String, CommandError> {
    let saved_path =
        save_frame_template(PathBuf::from(DEFAULT_ARCHIVE_ROOT), filename, png_bytes).await?;
    diagnostics.lock().await.push(
        DiagnosticLevel::Info,
        "archive",
        format!("Zapisano szablon ramki PNG: {saved_path}"),
    );
    Ok(saved_path)
}

#[tauri::command]
async fn archive_save_custom_frame(
    app_data_dir: State<'_, AppDataDirState>,
    slot: String,
    png_base64: String,
) -> Result<String, CommandError> {
    save_custom_frame(app_data_dir.0.clone(), slot, png_base64).await
}

#[tauri::command]
async fn archive_load_custom_frame(
    app_data_dir: State<'_, AppDataDirState>,
    slot: String,
) -> Result<Option<String>, CommandError> {
    load_custom_frame(app_data_dir.0.clone(), slot).await
}

#[tauri::command]
async fn archive_delete_custom_frame(
    app_data_dir: State<'_, AppDataDirState>,
    slot: String,
) -> Result<(), CommandError> {
    delete_custom_frame(app_data_dir.0.clone(), slot).await
}

async fn sync_hotspot_into_remote(
    hotspot: &HotspotController,
    remote_state: &Arc<Mutex<RemoteState>>,
    network_refresh: &Arc<Notify>,
) {
    let active_ip = hotspot.active_ipv4();
    {
        let mut guard = remote_state.lock().await;
        guard.preferred_ip = active_ip;
    }
    network_refresh.notify_one();
}

#[tauri::command]
async fn hotspot_get_status(
    hotspot: State<'_, Arc<HotspotController>>,
    remote_state: State<'_, Arc<Mutex<RemoteState>>>,
    network_refresh: State<'_, NetworkRefreshState>,
) -> Result<HotspotStatus, CommandError> {
    let hotspot_clone = Arc::clone(&hotspot);
    let status = tokio::task::spawn_blocking(move || hotspot_clone.status())
        .await
        .map_err(|err| CommandError::Internal(format!("hotspot status task failed: {err}")))?;
    let active_ip = if status.active {
        status
            .adapter_ip
            .as_deref()
            .and_then(|s| s.parse::<std::net::Ipv4Addr>().ok())
            .or(Some(crate::hotspot::DEFAULT_HOTSPOT_IPV4))
    } else {
        None
    };
    let changed = {
        let mut guard = remote_state.lock().await;
        if guard.preferred_ip != active_ip {
            guard.preferred_ip = active_ip;
            true
        } else {
            false
        }
    };
    if changed {
        network_refresh.0.notify_one();
    }
    Ok(status)
}

#[tauri::command]
async fn hotspot_start(
    hotspot: State<'_, Arc<HotspotController>>,
    remote_state: State<'_, Arc<Mutex<RemoteState>>>,
    network_refresh: State<'_, NetworkRefreshState>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<HotspotStatus, CommandError> {
    let res = hotspot.start().await;
    sync_hotspot_into_remote(&hotspot, &remote_state, &network_refresh.0).await;
    match &res {
        Ok(status) => {
            diagnostics.lock().await.push(
                DiagnosticLevel::Info,
                "hotspot",
                format!(
                    "Uruchomiono offline hotspot Wi-Fi '{}' ({})",
                    status.ssid,
                    status.adapter_ip.as_deref().unwrap_or(&status.expected_ip)
                ),
            );
        }
        Err(err) => {
            diagnostics
                .lock()
                .await
                .push(DiagnosticLevel::Error, "hotspot", err.to_string());
        }
    }
    res
}

#[tauri::command]
async fn hotspot_stop(
    hotspot: State<'_, Arc<HotspotController>>,
    remote_state: State<'_, Arc<Mutex<RemoteState>>>,
    network_refresh: State<'_, NetworkRefreshState>,
    diagnostics: State<'_, Arc<Mutex<DiagnosticBuffer>>>,
) -> Result<HotspotStatus, CommandError> {
    let res = hotspot.stop().await;
    sync_hotspot_into_remote(&hotspot, &remote_state, &network_refresh.0).await;
    if res.is_ok() {
        diagnostics.lock().await.push(
            DiagnosticLevel::Info,
            "hotspot",
            "Wyłączono offline hotspot Wi-Fi laptopa".to_owned(),
        );
    }
    res
}

#[tauri::command]
async fn hotspot_update_config(
    hotspot: State<'_, Arc<HotspotController>>,
    remote_state: State<'_, Arc<Mutex<RemoteState>>>,
    network_refresh: State<'_, NetworkRefreshState>,
    ssid: Option<String>,
    passphrase: Option<String>,
    auto_start: Option<bool>,
) -> Result<HotspotStatus, CommandError> {
    let res = hotspot.update_config(ssid, passphrase, auto_start).await;
    sync_hotspot_into_remote(&hotspot, &remote_state, &network_refresh.0).await;
    res
}

#[tauri::command]
async fn hotspot_regenerate_passphrase(
    hotspot: State<'_, Arc<HotspotController>>,
    remote_state: State<'_, Arc<Mutex<RemoteState>>>,
    network_refresh: State<'_, NetworkRefreshState>,
) -> Result<HotspotStatus, CommandError> {
    let res = hotspot.regenerate_passphrase().await;
    sync_hotspot_into_remote(&hotspot, &remote_state, &network_refresh.0).await;
    res
}

#[tauri::command]
async fn orchestrator_exit_to_desktop(
    app: AppHandle,
    camera: State<'_, CameraClient>,
    sidecar: State<'_, Arc<SidecarSupervisor>>,
    hotspot: State<'_, Arc<HotspotController>>,
) -> Result<(), CommandError> {
    let _ = hotspot.stop().await;
    sidecar.shutdown(&camera).await;
    app.exit(0);
    Ok(())
}

fn fallback_app_data_dir() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("com.magicznymomentevent.magicphotobooth")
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
    let archive_event = ArchiveEventState(Mutex::new(ArchiveSession {
        date_prefix: today_date_prefix(),
        event_name: String::new(),
    }));
    let printer_folders = Mutex::new(HfpFolders::default());
    let remote_state = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
    let remote_state_for_setup = Arc::clone(&remote_state);
    let remote_state_for_hotspot = Arc::clone(&remote_state);
    let diagnostics = Arc::new(Mutex::new(DiagnosticBuffer::new()));
    let diagnostics_for_server = Arc::clone(&diagnostics);
    let diagnostics_for_boot = Arc::clone(&diagnostics);
    let diagnostics_for_hotspot = Arc::clone(&diagnostics);
    let network_refresh = Arc::new(Notify::new());
    let network_refresh_for_server = Arc::clone(&network_refresh);
    let network_refresh_for_hotspot = Arc::clone(&network_refresh);
    let network_refresh_for_controller = Arc::clone(&network_refresh);
    let mdns_slot: Arc<StdMutex<Option<MdnsAdvertiser>>> = Arc::new(StdMutex::new(None));
    let mdns_slot_for_server = Arc::clone(&mdns_slot);
    let preflight_alerts = CameraPreflightAlertState(Mutex::new(HashSet::new()));

    let builder = tauri::Builder::default()
        .manage(camera_client)
        .manage(printer_queue)
        .manage(archive_event)
        .manage(printer_folders)
        .manage(remote_state)
        .manage(diagnostics)
        .manage(NetworkRefreshState(network_refresh))
        .manage(MdnsSlotState(mdns_slot))
        .manage(preflight_alerts)
        .setup(move |app| {
            let mut log_builder = tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .clear_targets()
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("magicphotobooth".to_owned()),
                    },
                ));
            if cfg!(debug_assertions) {
                log_builder = log_builder.target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Stdout,
                ));
            }
            app.handle().plugin(log_builder.build())?;

            let app_data_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| fallback_app_data_dir());
            app.manage(AppDataDirState(app_data_dir.clone()));
            let sidecar_log_dir = app
                .path()
                .app_log_dir()
                .unwrap_or_else(|_| app_data_dir.join("logs"));
            let sidecar_supervisor = Arc::new(SidecarSupervisor::new(Some(sidecar_log_dir)));
            let sidecar_for_boot = Arc::clone(&sidecar_supervisor);
            app.manage(sidecar_supervisor);

            let tls_dir = app_data_dir.join("tls");
            let hotspot_controller = Arc::new(HotspotController::new(
                app_data_dir.join("hotspot.json"),
                network_refresh_for_controller,
            ));
            let hotspot_for_autostart = Arc::clone(&hotspot_controller);
            app.manage(hotspot_controller);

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
                HTTPS_PORT,
                tls_dir,
                network_refresh_for_server,
                mdns_slot_for_server,
                on_trigger,
                on_action,
            ));

            // Optional offline Wi-Fi Direct SoftAP auto-start (`ADR-0007`, non-blocking).
            if hotspot_for_autostart.status().auto_start {
                tauri::async_runtime::spawn(async move {
                    match hotspot_for_autostart.start().await {
                        Ok(status) => {
                            sync_hotspot_into_remote(
                                &hotspot_for_autostart,
                                &remote_state_for_hotspot,
                                &network_refresh_for_hotspot,
                            )
                            .await;
                            diagnostics_for_hotspot.lock().await.push(
                                DiagnosticLevel::Info,
                                "hotspot",
                                format!("Autostart hotspota Wi-Fi '{}' aktywny", status.ssid),
                            );
                        }
                        Err(err) => {
                            diagnostics_for_hotspot.lock().await.push(
                                DiagnosticLevel::Warn,
                                "hotspot",
                                format!("Autostart hotspota Wi-Fi nie powiódł się: {err}"),
                            );
                        }
                    }
                });
            }

            // ZERO-GUI background boot: ensure headless WPD camera sidecar starts silently & keep focus.
            let boot_app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let report = sidecar_for_boot.ensure_ready(&camera_for_boot).await;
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
            camera_set_tv,
            camera_set_iso,
            camera_set_ev,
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
            hotspot_get_status,
            hotspot_start,
            hotspot_stop,
            hotspot_update_config,
            hotspot_regenerate_passphrase,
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
            archive_list_raw_photos,
            archive_read_raw_photo,
            archive_save_frame_template,
            archive_save_custom_frame,
            archive_load_custom_frame,
            archive_delete_custom_frame,
            orchestrator_exit_to_desktop,
        ]);

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(err) => {
            eprintln!("fatal tauri runtime error: {err}");
            std::process::exit(1);
        }
    };

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(hotspot) = app_handle.try_state::<Arc<HotspotController>>() {
                hotspot.shutdown_sync();
            }
            if let Some(mdns_state) = app_handle.try_state::<MdnsSlotState>()
                && let Ok(mut guard) = mdns_state.0.try_lock()
                && let Some(mut adv) = guard.take()
            {
                adv.shutdown();
            }
            if let Some(sidecar) = app_handle.try_state::<Arc<SidecarSupervisor>>() {
                sidecar.shutdown_sync();
            }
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

    #[tokio::test]
    async fn sync_preflight_warnings_deduplicates_and_rearms_after_clear() {
        let active_codes = Mutex::new(HashSet::new());
        let diagnostics = Arc::new(Mutex::new(DiagnosticBuffer::new()));

        let warning = CameraPreflightWarning {
            code: "slow_shutter".to_owned(),
            severity: CameraPreflightSeverity::Error,
            message: "Czas migawki 1/15 s — wysokie ryzyko poruszenia pozujących gości!".to_owned(),
            action: "Ustaw czas ≥ 1/125 s (tryb Tv/M) albo doświetl scenę lampą.".to_owned(),
        };

        // First occurrence pushes diagnostic entry with explicit instruction.
        sync_preflight_warnings(std::slice::from_ref(&warning), &active_codes, &diagnostics).await;
        let first_snap = diagnostics.lock().await.snapshot();
        assert_eq!(first_snap.len(), 1);
        assert_eq!(first_snap[0].source, "camera-preflight");
        assert_eq!(first_snap[0].level, DiagnosticLevel::Error);
        assert_eq!(
            first_snap[0].instruction.as_deref(),
            Some(warning.action.as_str())
        );

        // Repeated poll with the same code must not spam diagnostics.
        sync_preflight_warnings(std::slice::from_ref(&warning), &active_codes, &diagnostics).await;
        assert_eq!(diagnostics.lock().await.snapshot().len(), 1);

        // Clearing warnings removes active code so a recurrence alerts again.
        sync_preflight_warnings(&[], &active_codes, &diagnostics).await;
        assert!(active_codes.lock().await.is_empty());

        sync_preflight_warnings(&[warning], &active_codes, &diagnostics).await;
        assert_eq!(diagnostics.lock().await.snapshot().len(), 2);
    }
}
