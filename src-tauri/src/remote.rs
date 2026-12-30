use std::collections::BTreeSet;
use std::net::{Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::{RawQuery, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, head, post};
use axum::{Json, Router};
use hyper::server::conn::http1;
use hyper_util::rt::TokioIo;
use hyper_util::service::TowerToHyperService;
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::{Mutex, Notify};
use tokio_rustls::TlsAcceptor;
use uuid::Uuid;

use crate::diagnostics::{DiagnosticBuffer, DiagnosticEntry, DiagnosticLevel};
use crate::mdns::MdnsAdvertiser;
use crate::printer::PrintLayout;
use crate::tls::{HTTPS_PORT, MDNS_HOSTNAME, TlsManager, collect_local_ipv4s};

/// Frozen Snapshot v8 HTTP port for the mobile LAN operator pilot server.
pub const REMOTE_PORT: u16 = 3000;

/// Tauri event emitted when the operator triggers a session start from mobile pilot.
pub const REMOTE_TRIGGER_EVENT: &str = "remote-trigger";

/// Tauri event emitted for all operator pilot actions (`ADR-0004`).
pub const REMOTE_ACTION_EVENT: &str = "remote-operator-action";

/// Callback invoked whenever the operator triggers a session start.
pub type TriggerHandler =
    Arc<dyn Fn(RemoteTriggerPayload) -> Result<(), String> + Send + Sync + 'static>;

/// Callback invoked whenever the operator dispatches a control action from phone pilot.
pub type ActionHandler =
    Arc<dyn Fn(RemoteOperatorAction) -> Result<(), String> + Send + Sync + 'static>;

/// Event payload emitted to the frontend when the mobile remote triggers a session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTriggerPayload {
    pub layout: PrintLayout,
    pub triggered_at_ms: u64,
}

/// Operator control command dispatched from the authenticated phone pilot (`POST /api/action`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteOperatorAction {
    pub action: String,
    pub layout: Option<PrintLayout>,
    pub copies: Option<u8>,
    pub delta_ms: Option<i32>,
    pub issued_at_ms: u64,
}

/// Public snapshot of the LAN operator pilot server returned to `OperatorDrawer`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerInfo {
    pub active: bool,
    pub lan_available: bool,
    pub port: u16,
    pub url: String,
    pub operator_url: String,
    pub token: String,
    pub error: Option<String>,
    pub https_active: bool,
    pub https_port: u16,
    pub https_hostname: String,
    pub https_url: String,
    pub https_operator_url: String,
    pub https_ip_operator_url: String,
    pub ca_setup_url: String,
    pub ca_cert_url: String,
    pub mdns_active: bool,
    pub https_error: Option<String>,
}

/// Live kiosk & hardware state synchronized from frontend/backend into the phone pilot.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KioskSyncPayload {
    pub ready: bool,
    pub session_kind: String,
    pub selected_layout: PrintLayout,
    pub shot_index: u8,
    pub total_shots: u8,
    pub copies: u8,
    pub countdown_delay_ms: u32,
    pub camera_connected: bool,
    #[serde(default)]
    pub camera_warning: Option<String>,
    pub printer_ready: bool,
    pub printer_detail: String,
}

/// Mutable kiosk state shared between Tauri commands and the `axum` LAN router.
#[derive(Debug, Clone)]
pub struct RemoteState {
    pub kiosk_ready: bool,
    pub session_kind: String,
    pub selected_layout: PrintLayout,
    pub shot_index: u8,
    pub total_shots: u8,
    pub copies: u8,
    pub countdown_delay_ms: u32,
    pub camera_connected: bool,
    pub camera_warning: Option<String>,
    pub printer_ready: bool,
    pub printer_detail: String,
    pub active: bool,
    pub port: u16,
    pub https_active: bool,
    pub https_port: u16,
    pub mdns_active: bool,
    pub https_error: Option<String>,
    pub preferred_ip: Option<Ipv4Addr>,
    pub operator_token: String,
    pub bind_error: Option<String>,
    pub last_test_shot_jpeg: Option<Vec<u8>>,
    pub last_test_shot_label: Option<String>,
}

impl RemoteState {
    pub fn new(port: u16) -> Self {
        Self {
            kiosk_ready: true,
            session_kind: "idle".to_owned(),
            selected_layout: PrintLayout::Strips2x6,
            shot_index: 0,
            total_shots: 3,
            copies: 1,
            countdown_delay_ms: 120,
            camera_connected: false,
            camera_warning: None,
            printer_ready: false,
            printer_detail: "Sprawdzanie drukarki…".to_owned(),
            active: false,
            port,
            https_active: false,
            https_port: HTTPS_PORT,
            mdns_active: false,
            https_error: None,
            preferred_ip: None,
            operator_token: generate_operator_token(),
            bind_error: None,
            last_test_shot_jpeg: None,
            last_test_shot_label: None,
        }
    }

    pub fn regenerate_token(&mut self) -> String {
        self.operator_token = generate_operator_token();
        self.operator_token.clone()
    }

    pub fn info(&self) -> RemoteServerInfo {
        let ip = self.preferred_ip.unwrap_or_else(detect_local_ipv4);
        let lan_available = ip != Ipv4Addr::LOCALHOST;
        let url = format!("http://{ip}:{}", self.port);
        let operator_url = format!("{url}/?token={}", self.operator_token);
        let https_url = format!("https://{MDNS_HOSTNAME}:{}", self.https_port);
        let https_operator_url = format!("{https_url}/?token={}", self.operator_token);
        let https_ip_operator_url = format!(
            "https://{ip}:{}/?token={}",
            self.https_port, self.operator_token
        );
        let ca_setup_url = format!("{url}/setup");
        let ca_cert_url = format!("{url}/ca.crt");
        RemoteServerInfo {
            active: self.active,
            lan_available,
            port: self.port,
            url,
            operator_url,
            token: self.operator_token.clone(),
            error: self.bind_error.clone(),
            https_active: self.https_active,
            https_port: self.https_port,
            https_hostname: MDNS_HOSTNAME.to_owned(),
            https_url,
            https_operator_url,
            https_ip_operator_url,
            ca_setup_url,
            ca_cert_url,
            mdns_active: self.mdns_active,
            https_error: self.https_error.clone(),
        }
    }
}

fn generate_operator_token() -> String {
    Uuid::new_v4().simple().to_string()
}

#[derive(Clone)]
struct RouterState {
    shared: Arc<Mutex<RemoteState>>,
    diagnostics: Arc<Mutex<DiagnosticBuffer>>,
    ca_cert_pem: Option<Arc<String>>,
    on_trigger: TriggerHandler,
    on_action: ActionHandler,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteApiStatus {
    ready: bool,
    session_kind: String,
    selected_layout: PrintLayout,
    shot_index: u8,
    total_shots: u8,
    copies: u8,
    countdown_delay_ms: u32,
    camera_connected: bool,
    camera_warning: Option<String>,
    printer_ready: bool,
    printer_detail: String,
    has_test_shot: bool,
    last_test_shot_label: Option<String>,
    last_alert: Option<DiagnosticEntry>,
    port: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TriggerRequest {
    layout: Option<PrintLayout>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionRequest {
    action: String,
    layout: Option<PrintLayout>,
    copies: Option<u8>,
    delta_ms: Option<i32>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TriggerResponse {
    ok: bool,
    layout: PrintLayout,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ActionResponse {
    ok: bool,
    message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveDiagnosticRequest {
    id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticsResponse {
    last_alert: Option<DiagnosticEntry>,
    entries: Vec<DiagnosticEntry>,
    formatted_text: String,
}

/// Builds the authenticated LAN `axum` operator pilot router without CA PEM (test helper).
#[cfg(test)]
pub fn build_router(
    shared: Arc<Mutex<RemoteState>>,
    diagnostics: Arc<Mutex<DiagnosticBuffer>>,
    on_trigger: TriggerHandler,
    on_action: ActionHandler,
) -> Router {
    build_router_with_ca(shared, diagnostics, None, on_trigger, on_action)
}

/// Builds the operator pilot router with optional public Root CA PEM for `/ca.crt` & `/setup`.
pub fn build_router_with_ca(
    shared: Arc<Mutex<RemoteState>>,
    diagnostics: Arc<Mutex<DiagnosticBuffer>>,
    ca_cert_pem: Option<Arc<String>>,
    on_trigger: TriggerHandler,
    on_action: ActionHandler,
) -> Router {
    let router_state = RouterState {
        shared,
        diagnostics,
        ca_cert_pem,
        on_trigger,
        on_action,
    };
    Router::new()
        .route("/", get(serve_mobile_page))
        .route("/ca.crt", get(serve_ca_cert))
        .route("/setup", get(serve_ca_setup_page))
        .route("/manifest.webmanifest", get(serve_pwa_manifest))
        .route("/sw.js", get(serve_pwa_sw))
        .route("/icon.svg", get(serve_pwa_icon))
        .route("/icon-192.png", get(serve_pwa_icon_192))
        .route("/icon-512.png", get(serve_pwa_icon_512))
        .route("/apple-touch-icon.png", get(serve_pwa_icon_192))
        .route("/api/ping", head(handle_ping).options(handle_ping))
        .route("/api/status", get(handle_status))
        .route("/api/trigger", post(handle_trigger))
        .route("/api/action", post(handle_action))
        .route("/api/diagnostics", get(handle_diagnostics))
        .route("/api/diagnostics/resolve", post(handle_resolve_diagnostic))
        .route("/api/test-shot.jpg", get(handle_test_shot_image))
        .with_state(router_state)
}

/// Binds and serves dual-stack HTTP (`:3000`) + HTTPS (`:3443`, `ADR-0006`) + mDNS (`fotobudka.local`).
#[allow(clippy::too_many_arguments)]
pub async fn run_server(
    shared: Arc<Mutex<RemoteState>>,
    diagnostics: Arc<Mutex<DiagnosticBuffer>>,
    port: u16,
    https_port: u16,
    tls_dir: PathBuf,
    network_refresh: Arc<Notify>,
    mdns_slot: Arc<StdMutex<Option<MdnsAdvertiser>>>,
    on_trigger: TriggerHandler,
    on_action: ActionHandler,
) {
    // 1. Initialize persistent Root CA + dynamic leaf certificate without blocking Tokio.
    let tls_init = tokio::task::spawn_blocking(move || TlsManager::init(&tls_dir)).await;
    let tls_manager: Option<Arc<TlsManager>> = match tls_init {
        Ok(Ok(mgr)) => Some(Arc::new(mgr)),
        Ok(Err(err)) => {
            let msg = format!("Błąd inicjalizacji lokalnego HTTPS/CA: {err}");
            {
                let mut guard = shared.lock().await;
                guard.https_active = false;
                guard.https_error = Some(msg.clone());
            }
            diagnostics
                .lock()
                .await
                .push(DiagnosticLevel::Warn, "tls", msg);
            None
        }
        Err(err) => {
            let msg = format!("Błąd wątku inicjalizacji TLS: {err}");
            {
                let mut guard = shared.lock().await;
                guard.https_active = false;
                guard.https_error = Some(msg.clone());
            }
            diagnostics
                .lock()
                .await
                .push(DiagnosticLevel::Warn, "tls", msg);
            None
        }
    };

    let ca_cert_pem = tls_manager
        .as_ref()
        .map(|mgr| Arc::new(mgr.ca_cert_pem().to_owned()));

    let app = build_router_with_ca(
        Arc::clone(&shared),
        Arc::clone(&diagnostics),
        ca_cert_pem,
        on_trigger,
        on_action,
    );

    // 2. Start HTTPS :3443 + mDNS `fotobudka.local.` + dynamic IP/SoftAP watcher (non-fatal if failed).
    if let Some(mgr) = tls_manager {
        match mgr.build_server_config() {
            Ok(server_config) => {
                let https_addr = SocketAddr::from(([0, 0, 0, 0], https_port));
                match TcpListener::bind(https_addr).await {
                    Ok(https_listener) => {
                        {
                            let mut guard = shared.lock().await;
                            guard.https_active = true;
                            guard.https_port = https_port;
                            guard.https_error = None;
                        }

                        let https_app = app.clone();
                        tokio::spawn(async move {
                            let acceptor = TlsAcceptor::from(server_config);
                            loop {
                                let (tcp_stream, _peer) = match https_listener.accept().await {
                                    Ok(conn) => conn,
                                    Err(err) => {
                                        log::warn!("HTTPS accept error: {err}");
                                        tokio::time::sleep(Duration::from_millis(50)).await;
                                        continue;
                                    }
                                };
                                let _ = tcp_stream.set_nodelay(true);
                                let acceptor = acceptor.clone();
                                let router = https_app.clone();
                                tokio::spawn(async move {
                                    let Ok(Ok(tls_stream)) = tokio::time::timeout(
                                        Duration::from_secs(10),
                                        acceptor.accept(tcp_stream),
                                    )
                                    .await
                                    else {
                                        return;
                                    };
                                    let io = TokioIo::new(tls_stream);
                                    let service = TowerToHyperService::new(router);
                                    let _ =
                                        http1::Builder::new().serve_connection(io, service).await;
                                });
                            }
                        });

                        // Background network watcher: starts mDNS without blocking HTTP :3000, refreshes leaf SAN,
                        // and restarts mDNS whenever real OS IPv4s or SoftAP pinning change (independent of TlsManager::active_ips).
                        let watcher_mgr = Arc::clone(&mgr);
                        let watcher_shared = Arc::clone(&shared);
                        let watcher_mdns = Arc::clone(&mdns_slot);
                        let watcher_diag = Arc::clone(&diagnostics);
                        tokio::spawn(async move {
                            let mut watcher_state = NetworkWatcherState::default();
                            let mut last_mdns_error: Option<String> = None;
                            let mut first_pass = true;

                            loop {
                                let triggered_explicitly = if first_pass {
                                    first_pass = false;
                                    true
                                } else {
                                    tokio::select! {
                                        () = tokio::time::sleep(Duration::from_secs(8)) => false,
                                        () = network_refresh.notified() => true,
                                    }
                                };

                                let preferred_ip = watcher_shared.lock().await.preferred_ip;
                                let prev_state = watcher_state.clone();
                                let mgr_step = Arc::clone(&watcher_mgr);
                                let mdns_step = Arc::clone(&watcher_mdns);

                                let step_res = tokio::task::spawn_blocking(move || {
                                    let os_ips = collect_local_ipv4s();
                                    let extra_ips: Vec<Ipv4Addr> =
                                        preferred_ip.into_iter().collect();
                                    let _ = mgr_step.refresh_if_ips_changed(&extra_ips)?;

                                    let decision = evaluate_mdns_refresh(
                                        &prev_state,
                                        &os_ips,
                                        preferred_ip,
                                        triggered_explicitly,
                                    );
                                    let mdns_outcome = if decision.should_restart_mdns {
                                        let mut guard =
                                            mdns_step.lock().unwrap_or_else(|e| e.into_inner());
                                        let res = if let Some(adv) = guard.as_mut() {
                                            adv.restart_with_mode(&os_ips, decision.mdns_pinned)
                                        } else {
                                            match MdnsAdvertiser::start_with_mode(
                                                https_port,
                                                &os_ips,
                                                decision.mdns_pinned,
                                            ) {
                                                Ok(adv) => {
                                                    *guard = Some(adv);
                                                    Ok(())
                                                }
                                                Err(err) => Err(err),
                                            }
                                        };
                                        Some(res)
                                    } else {
                                        None
                                    };

                                    let next_state = NetworkWatcherState {
                                        last_os_ips: os_ips,
                                        last_mdns_pinned: decision.mdns_pinned,
                                        mdns_initialized: true,
                                    };

                                    Ok::<
                                        (NetworkWatcherState, Option<Result<(), String>>),
                                        crate::tls::TlsError,
                                    >((
                                        next_state,
                                        mdns_outcome,
                                    ))
                                })
                                .await;

                                match step_res {
                                    Ok(Ok((next_state, mdns_outcome))) => {
                                        watcher_state = next_state;
                                        match mdns_outcome {
                                            Some(Ok(())) => {
                                                watcher_shared.lock().await.mdns_active = true;
                                                last_mdns_error = None;
                                            }
                                            Some(Err(err)) => {
                                                watcher_shared.lock().await.mdns_active = false;
                                                if last_mdns_error.as_deref() != Some(err.as_str())
                                                {
                                                    last_mdns_error = Some(err.clone());
                                                    watcher_diag.lock().await.push(
                                                        DiagnosticLevel::Warn,
                                                        "mdns",
                                                        err,
                                                    );
                                                }
                                            }
                                            None => {}
                                        }
                                    }
                                    Ok(Err(err)) => {
                                        watcher_diag.lock().await.push(
                                            DiagnosticLevel::Warn,
                                            "tls",
                                            format!(
                                                "Nie udało się odświeżyć certyfikatu TLS: {err}"
                                            ),
                                        );
                                    }
                                    Err(err) => {
                                        watcher_shared.lock().await.mdns_active = false;
                                        watcher_diag.lock().await.push(
                                            DiagnosticLevel::Warn,
                                            "mdns",
                                            format!("Błąd wątku watchera sieci/mDNS: {err}"),
                                        );
                                    }
                                }
                            }
                        });
                    }
                    Err(err) => {
                        let msg =
                            format!("Nie można uruchomić HTTPS na porcie {https_port}: {err}");
                        {
                            let mut guard = shared.lock().await;
                            guard.https_active = false;
                            guard.https_error = Some(msg.clone());
                        }
                        diagnostics
                            .lock()
                            .await
                            .push(DiagnosticLevel::Warn, "tls", msg);
                    }
                }
            }
            Err(err) => {
                let msg = format!("Błąd konfiguracji serwera TLS: {err}");
                {
                    let mut guard = shared.lock().await;
                    guard.https_active = false;
                    guard.https_error = Some(msg.clone());
                }
                diagnostics
                    .lock()
                    .await
                    .push(DiagnosticLevel::Warn, "tls", msg);
            }
        }
    }

    // 3. Always serve HTTP :3000 (CA onboarding `/ca.crt`, `/setup`, ping & Plan B fallback).
    let bind_addr = SocketAddr::from(([0, 0, 0, 0], port));
    match TcpListener::bind(bind_addr).await {
        Ok(listener) => {
            {
                let mut guard = shared.lock().await;
                guard.active = true;
                guard.bind_error = None;
            }

            if let Err(err) = axum::serve(listener, app).await {
                let mut guard = shared.lock().await;
                guard.active = false;
                guard.bind_error = Some(format!("remote server stopped: {err}"));
            }
        }
        Err(err) => {
            let mut guard = shared.lock().await;
            guard.active = false;
            guard.bind_error = Some(format!("cannot bind LAN port {port}: {err}"));
        }
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct NetworkWatcherState {
    last_os_ips: BTreeSet<Ipv4Addr>,
    last_mdns_pinned: Option<Ipv4Addr>,
    mdns_initialized: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct MdnsRefreshDecision {
    should_restart_mdns: bool,
    mdns_pinned: Option<Ipv4Addr>,
}

/// Decides whether `MdnsAdvertiser` must restart and whether it should pin exclusively to SoftAP IPv4.
/// Operates solely on real OS interface IPs (`os_ips`) so synthetic TLS `extra_ips` never mask adapter changes.
fn evaluate_mdns_refresh(
    prev: &NetworkWatcherState,
    os_ips: &BTreeSet<Ipv4Addr>,
    preferred_ip: Option<Ipv4Addr>,
    triggered_explicitly: bool,
) -> MdnsRefreshDecision {
    let mdns_pinned = preferred_ip.filter(|ip| os_ips.contains(ip));
    let should_restart_mdns = !prev.mdns_initialized
        || *os_ips != prev.last_os_ips
        || mdns_pinned != prev.last_mdns_pinned
        || triggered_explicitly;

    MdnsRefreshDecision {
        should_restart_mdns,
        mdns_pinned,
    }
}

/// Detects a usable LAN IPv4 address from the virtual-adapter-filtered list (`tls::collect_local_ipv4s`),
/// ensuring dead hypervisor/WSL switches (e.g. `172.27.96.1` on `vEthernet Default Switch`) are never selected.
pub fn detect_local_ipv4() -> Ipv4Addr {
    let safe_ips = collect_local_ipv4s();
    if let Some(ip) = detect_ipv4_from_hostname(&safe_ips) {
        return ip;
    }
    if let Some(ip) = select_best_lan_ipv4(&safe_ips) {
        return ip;
    }
    Ipv4Addr::LOCALHOST
}

fn detect_ipv4_from_hostname(safe_ips: &BTreeSet<Ipv4Addr>) -> Option<Ipv4Addr> {
    if safe_ips.is_empty() {
        return None;
    }

    let host = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()?;
    let trimmed = host.trim();
    if trimmed.is_empty() {
        return None;
    }

    let addrs = (trimmed, 0_u16).to_socket_addrs().ok()?;
    let matching: BTreeSet<Ipv4Addr> = addrs
        .filter_map(|addr| match addr {
            SocketAddr::V4(v4) if safe_ips.contains(v4.ip()) => Some(*v4.ip()),
            _ => None,
        })
        .collect();

    select_best_lan_ipv4(&matching)
}

fn select_best_lan_ipv4(safe_ips: &BTreeSet<Ipv4Addr>) -> Option<Ipv4Addr> {
    let mut best_192_168: Option<Ipv4Addr> = None;
    let mut best_10: Option<Ipv4Addr> = None;
    let mut best_172: Option<Ipv4Addr> = None;
    let mut best_other: Option<Ipv4Addr> = None;

    for &ip in safe_ips {
        if !is_usable_lan_ipv4(ip) {
            continue;
        }
        let [a, b, _, _] = ip.octets();
        if a == 192 && b == 168 {
            if best_192_168.is_none() {
                best_192_168 = Some(ip);
            }
        } else if a == 10 {
            if best_10.is_none() {
                best_10 = Some(ip);
            }
        } else if a == 172 && (16..=31).contains(&b) {
            if best_172.is_none() {
                best_172 = Some(ip);
            }
        } else if best_other.is_none() {
            best_other = Some(ip);
        }
    }

    best_192_168.or(best_10).or(best_172).or(best_other)
}

fn is_usable_lan_ipv4(ip: Ipv4Addr) -> bool {
    !ip.is_unspecified() && !ip.is_loopback() && !ip.is_link_local() && !ip.is_multicast()
}

fn extract_query_token(raw_query: Option<&str>) -> Option<&str> {
    let query = raw_query?;
    for pair in query.split('&') {
        if let Some((key, val)) = pair.split_once('=')
            && key == "token"
        {
            return Some(val);
        }
    }
    None
}

async fn is_authorized(state: &RouterState, raw_query: Option<&str>, headers: &HeaderMap) -> bool {
    let expected = state.shared.lock().await.operator_token.clone();
    if let Some(q_token) = extract_query_token(raw_query)
        && q_token == expected
    {
        return true;
    }
    if let Some(h_val) = headers
        .get("x-operator-token")
        .and_then(|v| v.to_str().ok())
        && h_val == expected
    {
        return true;
    }
    false
}

fn unauthorized_json() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(ActionResponse {
            ok: false,
            message: "Brak autoryzacji operatora — zeskanuj kod QR z panelu budki".to_owned(),
        }),
    )
        .into_response()
}

async fn serve_pwa_manifest() -> Response {
    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            "application/manifest+json; charset=utf-8",
        )],
        PWA_MANIFEST_JSON,
    )
        .into_response()
}

async fn serve_pwa_sw() -> Response {
    (
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                "application/javascript; charset=utf-8",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        PWA_SW_JS,
    )
        .into_response()
}

const PWA_ICON_192_PNG: &[u8] = include_bytes!("../icons/pwa-192.png");
const PWA_ICON_512_PNG: &[u8] = include_bytes!("../icons/pwa-512.png");

async fn serve_pwa_icon() -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "image/svg+xml; charset=utf-8")],
        PWA_ICON_SVG,
    )
        .into_response()
}

async fn serve_pwa_icon_192() -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "image/png")],
        PWA_ICON_192_PNG,
    )
        .into_response()
}

async fn serve_pwa_icon_512() -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "image/png")],
        PWA_ICON_512_PNG,
    )
        .into_response()
}

async fn handle_ping() -> StatusCode {
    StatusCode::NO_CONTENT
}

async fn serve_ca_cert(State(state): State<RouterState>) -> Response {
    let Some(pem) = state.ca_cert_pem.as_ref() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "Lokalny certyfikat CA nie jest jeszcze gotowy.",
        )
            .into_response();
    };
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "application/x-x509-ca-cert"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"MagicznyMoment-CA.crt\"",
            ),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        pem.as_str().to_owned(),
    )
        .into_response()
}

async fn serve_ca_setup_page(State(state): State<RouterState>) -> Response {
    let info = state.shared.lock().await.info();
    let html = CA_SETUP_HTML
        .replace("__HTTPS_URL__", &info.https_url)
        .replace(
            "__HTTPS_IP_URL__",
            info.https_ip_operator_url
                .split('?')
                .next()
                .unwrap_or(&info.https_url),
        );
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        html,
    )
        .into_response()
}

async fn serve_mobile_page(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return (StatusCode::UNAUTHORIZED, Html(UNAUTHORIZED_HTML)).into_response();
    }
    Html(MOBILE_REMOTE_HTML).into_response()
}

async fn handle_status(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return unauthorized_json();
    }

    let last_alert = state.diagnostics.lock().await.last_alert();
    let guard = state.shared.lock().await;
    let payload = RemoteApiStatus {
        ready: guard.kiosk_ready,
        session_kind: guard.session_kind.clone(),
        selected_layout: guard.selected_layout,
        shot_index: guard.shot_index,
        total_shots: guard.total_shots,
        copies: guard.copies,
        countdown_delay_ms: guard.countdown_delay_ms,
        camera_connected: guard.camera_connected,
        camera_warning: guard.camera_warning.clone(),
        printer_ready: guard.printer_ready,
        printer_detail: guard.printer_detail.clone(),
        has_test_shot: guard.last_test_shot_jpeg.is_some(),
        last_test_shot_label: guard.last_test_shot_label.clone(),
        last_alert,
        port: guard.port,
    };
    drop(guard);
    Json(payload).into_response()
}

async fn handle_trigger(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    payload: Option<Json<TriggerRequest>>,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return unauthorized_json();
    }

    let requested_layout = payload.and_then(|Json(req)| req.layout);

    let (ready, effective_layout) = {
        let mut guard = state.shared.lock().await;
        let layout = requested_layout.unwrap_or(guard.selected_layout);
        if guard.kiosk_ready {
            guard.selected_layout = layout;
            guard.kiosk_ready = false;
            (true, layout)
        } else {
            (false, layout)
        }
    };

    if !ready {
        return (
            StatusCode::CONFLICT,
            Json(TriggerResponse {
                ok: false,
                layout: effective_layout,
                message: "Sesja jest już w toku".to_owned(),
            }),
        )
            .into_response();
    }

    let triggered_at_ms = current_unix_ms();
    let event = RemoteTriggerPayload {
        layout: effective_layout,
        triggered_at_ms,
    };

    match (state.on_trigger)(event) {
        Ok(()) => (
            StatusCode::OK,
            Json(TriggerResponse {
                ok: true,
                layout: effective_layout,
                message: "Wysłano sygnał startu sesji".to_owned(),
            }),
        )
            .into_response(),
        Err(err) => {
            let mut guard = state.shared.lock().await;
            guard.kiosk_ready = true;
            drop(guard);
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(TriggerResponse {
                    ok: false,
                    layout: effective_layout,
                    message: format!("Nie udało się uruchomić sesji: {err}"),
                }),
            )
                .into_response()
        }
    }
}

async fn handle_action(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    Json(req): Json<ActionRequest>,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return unauthorized_json();
    }

    let action_name = req.action.trim().to_owned();
    if action_name.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ActionResponse {
                ok: false,
                message: "Brak nazwy akcji".to_owned(),
            }),
        )
            .into_response();
    }

    let payload = RemoteOperatorAction {
        action: action_name.clone(),
        layout: req.layout,
        copies: req.copies,
        delta_ms: req.delta_ms,
        issued_at_ms: current_unix_ms(),
    };

    match (state.on_action)(payload) {
        Ok(()) => (
            StatusCode::OK,
            Json(ActionResponse {
                ok: true,
                message: format!("Wysłano polecenie: {action_name}"),
            }),
        )
            .into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ActionResponse {
                ok: false,
                message: format!("Błąd wysyłki polecenia: {err}"),
            }),
        )
            .into_response(),
    }
}

async fn handle_diagnostics(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return unauthorized_json();
    }

    let guard = state.diagnostics.lock().await;
    let payload = DiagnosticsResponse {
        last_alert: guard.last_alert(),
        entries: guard.snapshot(),
        formatted_text: guard.format_text(),
    };
    drop(guard);
    Json(payload).into_response()
}

async fn handle_resolve_diagnostic(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    Json(req): Json<ResolveDiagnosticRequest>,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return unauthorized_json();
    }

    let resolved = state.diagnostics.lock().await.resolve_entry(req.id.trim());
    Json(ActionResponse {
        ok: resolved,
        message: if resolved {
            "Oznaczono powiadomienie jako wykonane".to_owned()
        } else {
            "Nie znaleziono wskazanego powiadomienia".to_owned()
        },
    })
    .into_response()
}

async fn handle_test_shot_image(
    State(state): State<RouterState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&state, query.as_deref(), &headers).await {
        return unauthorized_json();
    }

    let maybe_bytes = state.shared.lock().await.last_test_shot_jpeg.clone();
    match maybe_bytes {
        Some(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "image/jpeg"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        None => (StatusCode::NOT_FOUND, "Brak próbnego zdjęcia").into_response(),
    }
}

fn current_unix_ms() -> u64 {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    u64::try_from(millis).unwrap_or(u64::MAX)
}

const PWA_MANIFEST_JSON: &str = r##"{
  "name": "Magiczny Moment — Pilot operatora",
  "short_name": "Pilot Budki",
  "description": "Zdalny pilot operatora fotobudki MagicPhotobooth",
  "start_url": "/",
  "scope": "/",
  "display": "fullscreen",
  "display_override": ["fullscreen", "standalone"],
  "orientation": "portrait",
  "background_color": "#0B1220",
  "theme_color": "#0E1729",
  "icons": [
    {
      "src": "/icon-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "any maskable"
    },
    {
      "src": "/icon-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "any maskable"
    },
    {
      "src": "/icon.svg",
      "sizes": "any",
      "type": "image/svg+xml"
    }
  ]
}"##;

const PWA_SW_JS: &str = r##"self.addEventListener("install", (event) => {
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", (event) => {
  event.respondWith(
    fetch(event.request).catch(() => {
      if (event.request.mode === "navigate") {
        return new Response(
          '<!doctype html><html lang="pl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Pilot — brak połączenia</title><style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#0B1220;color:#F1EFEA;font-family:Georgia,serif;padding:24px;text-align:center}.c{max-width:360px;padding:24px;border-radius:18px;background:#111B2E;border:1px solid rgba(214,186,115,.35)}h1{margin:0 0 10px;font-size:20px;color:#DFC88A}p{margin:0 0 16px;font-size:14px;color:#A9B0BE;line-height:1.5}button{width:100%;min-height:48px;border-radius:999px;border:none;background:#D6BA73;color:#0E1729;font-size:15px;font-weight:700;cursor:pointer}</style></head><body><div class="c"><h1>Czekam na budkę…</h1><p>Aplikacja MagicPhotobooth na komputerze jest chwilowo niedostępna. Automatycznie sprawdzam połączenie co 4 s (lekki ping 0 B) i od razu wrócę po wznowieniu.</p><button onclick="location.reload()">Spróbuj teraz</button></div><script>setInterval(async()=>{if(document.visibilityState!=="visible")return;try{const c=new AbortController();const t=setTimeout(()=>c.abort(),2000);const r=await fetch("/api/ping",{method:"HEAD",cache:"no-store",signal:c.signal});clearTimeout(t);if(r.ok)location.reload();}catch(_e){}},4000);</script></body></html>',
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
        );
      }
      return new Response(JSON.stringify({ ok: false, message: "Offline" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    })
  );
});
"##;

const PWA_ICON_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#0E1729"/>
  <rect x="28" y="28" width="456" height="456" rx="72" fill="none" stroke="#D6BA73" stroke-width="10" stroke-opacity="0.65"/>
  <circle cx="256" cy="256" r="128" fill="none" stroke="#D6BA73" stroke-width="18"/>
  <circle cx="256" cy="256" r="52" fill="#D6BA73"/>
  <path d="M256 128 L310 218 M366 192 L288 262 M366 320 L256 308 M256 384 L202 294 M146 320 L224 250 M146 192 L256 204" stroke="#D6BA73" stroke-width="10" stroke-linecap="round"/>
</svg>"##;

const UNAUTHORIZED_HTML: &str = r##"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0E1729" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Pilot Budki" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" sizes="192x192" href="/apple-touch-icon.png" />
  <link rel="icon" href="/icon-192.png" type="image/png" />
  <title>Magiczny Moment — Parowanie pilota QR</title>
  <style>
    * { box-sizing: border-box; }
    html, body { overscroll-behavior-y: contain; }
    body { margin: 0; min-height: 100dvh; display: flex; align-items: center; justify-content: center; background: #0B1220; color: #F1EFEA; font-family: Lora, Georgia, serif; padding: 20px; text-align: center; }
    .card { width: 100%; max-width: 390px; padding: 26px 22px; border-radius: 20px; background: #111B2E; border: 1px solid rgba(214,186,115,0.32); display: flex; flex-direction: column; gap: 14px; }
    h1 { margin: 0; font-size: 22px; color: #DFC88A; }
    p { margin: 0; font-size: 14px; line-height: 1.5; color: #A9B0BE; }
    .btn { width: 100%; min-height: 50px; border-radius: 999px; border: 1px solid rgba(214,186,115,0.4); background: #1A263D; color: #F1EFEA; font-family: inherit; font-size: 15px; font-weight: 600; cursor: pointer; padding: 12px 18px; }
    .btn.primary { background: #D6BA73; color: #0E1729; border-color: #D6BA73; }
    .scanner-wrap { display: none; flex-direction: column; gap: 10px; }
    .scanner-wrap.show { display: flex; }
    .video-box { position: relative; width: 100%; aspect-ratio: 1 / 1; border-radius: 16px; overflow: hidden; background: #050912; border: 2px solid rgba(214,186,115,0.65); }
    video { width: 100%; height: 100%; object-fit: cover; display: block; }
    .reticle { position: absolute; inset: 18%; border: 2px dashed rgba(214,186,115,0.85); border-radius: 12px; pointer-events: none; }
    .status { font-size: 13px; color: #DFC88A; min-height: 18px; }
    .file-fallback { display: none; flex-direction: column; gap: 8px; }
    .file-fallback.show { display: flex; }
    input[type="file"] { display: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Ponowne parowanie pilota</h1>
    <p>Token sesji wygasł, został użyty albo strona została odświeżona. Kliknij <strong>„Zatwierdzam”</strong>, aby uruchomić czytnik QR i zeskanować aktualny kod z ekranu fotobudki.</p>

    <button id="confirmBtn" type="button" class="btn primary">Zatwierdzam — otwórz czytnik QR</button>

    <div id="scannerWrap" class="scanner-wrap">
      <div class="video-box">
        <video id="qrVideo" playsinline autoplay muted></video>
        <div class="reticle"></div>
      </div>
      <p id="scanStatus" class="status">Skieruj kamerę telefonu na kod QR w Panelu Operatora…</p>
    </div>

    <div id="fileFallback" class="file-fallback">
      <label class="btn" for="qrPhotoInput">Zrób zdjęcie kodu QR aparatem</label>
      <input id="qrPhotoInput" type="file" accept="image/*" capture="environment" />
    </div>

    <button id="installPwaBtn" type="button" class="btn" style="display:none;">Zainstaluj pilota jako aplikację (PWA)</button>
  </div>

  <script>
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    // Auto-resume saved token (with platform biometric WebAuthn verification when available on Secure Context)
    (async function tryResumeSavedToken() {
      const urlToken = new URLSearchParams(window.location.search).get("token") || "";
      const saved = localStorage.getItem("mpb_operator_token") || "";
      if (!saved || saved === urlToken) return;

      const bioCredB64 = localStorage.getItem("mpb_bio_cred_id") || "";
      if (bioCredB64 && window.PublicKeyCredential && window.isSecureContext) {
        try {
          const rawId = Uint8Array.from(atob(bioCredB64), (c) => c.charCodeAt(0));
          const challenge = new Uint8Array(16);
          crypto.getRandomValues(challenge);
          const assertion = await navigator.credentials.get({
            publicKey: {
              challenge,
              allowCredentials: [{ id: rawId, type: "public-key" }],
              userVerification: "required",
              timeout: 20000,
            },
          });
          if (!assertion) return;
        } catch (_bioErr) {
          return;
        }
      }

      try {
        const res = await fetch("/api/status?token=" + encodeURIComponent(saved), { cache: "no-store" });
        if (res.ok) {
          window.location.replace("/?token=" + encodeURIComponent(saved));
        }
      } catch (_e) {}
    })();

    let deferredInstallPrompt = null;
    const installBtn = document.getElementById("installPwaBtn");
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      installBtn.style.display = "block";
    });
    installBtn.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      installBtn.style.display = "none";
    });

    const confirmBtn = document.getElementById("confirmBtn");
    const scannerWrap = document.getElementById("scannerWrap");
    const qrVideo = document.getElementById("qrVideo");
    const scanStatus = document.getElementById("scanStatus");
    const fileFallback = document.getElementById("fileFallback");
    const qrPhotoInput = document.getElementById("qrPhotoInput");
    let mediaStream = null;
    let scanning = false;

    function extractTokenFromQr(rawValue) {
      const text = (rawValue || "").trim();
      if (!text) return null;
      try {
        const parsed = new URL(text);
        const t = parsed.searchParams.get("token");
        if (t) return t;
      } catch (_e) {}
      const m = text.match(/token=([A-Za-z0-9_-]+)/);
      return m ? m[1] : null;
    }

    function applyTokenAndRedirect(token) {
      scanning = false;
      if (mediaStream) {
        mediaStream.getTracks().forEach((tr) => tr.stop());
      }
      localStorage.setItem("mpb_operator_token", token);
      scanStatus.textContent = "Kod QR odczytany! Łączę z budką…";
      window.location.replace("/?token=" + encodeURIComponent(token));
    }

    confirmBtn.addEventListener("click", async () => {
      confirmBtn.style.display = "none";
      scannerWrap.classList.add("show");
      scanStatus.textContent = "Uruchamiam kamerę telefonu…";

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        scanStatus.textContent = "Przeglądarka blokuje podgląd kamery przez HTTP — użyj przycisku aparatu poniżej lub zeskanuj QR aparatem telefonu.";
        fileFallback.classList.add("show");
        return;
      }

      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        qrVideo.srcObject = mediaStream;
        await qrVideo.play();
      } catch (_err) {
        scanStatus.textContent = "Brak dostępu do kamery — użyj aparatu poniżej lub zeskanuj QR aparatem telefonu.";
        fileFallback.classList.add("show");
        return;
      }

      if (!("BarcodeDetector" in window)) {
        scanStatus.textContent = "Kamera aktywna, ale przeglądarka nie ma wbudowanego dekodera QR — zeskanuj QR natywnym aparatem telefonu.";
        fileFallback.classList.add("show");
        return;
      }

      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      scanning = true;
      scanStatus.textContent = "Skieruj kamerę na kod QR z ekranu fotobudki…";

      async function scanLoop() {
        if (!scanning) return;
        try {
          if (qrVideo.readyState >= 2) {
            const codes = await detector.detect(qrVideo);
            for (const code of codes) {
              const token = extractTokenFromQr(code.rawValue);
              if (token) {
                applyTokenAndRedirect(token);
                return;
              }
            }
          }
        } catch (_e) {}
        setTimeout(scanLoop, 250);
      }
      scanLoop();
    });

    qrPhotoInput.addEventListener("change", async () => {
      const file = qrPhotoInput.files && qrPhotoInput.files[0];
      if (!file) return;
      if (!("BarcodeDetector" in window)) {
        scanStatus.textContent = "Otwórz natywny aparat telefonu i zeskanuj kod QR bezpośrednio z ekranu budki.";
        return;
      }
      try {
        const bitmap = await createImageBitmap(file);
        const detector = new BarcodeDetector({ formats: ["qr_code"] });
        const codes = await detector.detect(bitmap);
        for (const code of codes) {
          const token = extractTokenFromQr(code.rawValue);
          if (token) {
            applyTokenAndRedirect(token);
            return;
          }
        }
        scanStatus.textContent = "Nie wykryto kodu QR na zdjęciu — spróbuj zbliżyć telefon do ekranu.";
      } catch (_e) {
        scanStatus.textContent = "Nie udało się odczytać zdjęcia QR — spróbuj ponownie.";
      }
    });
  </script>
</body>
</html>
"##;

const MOBILE_REMOTE_HTML: &str = r##"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0E1729" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Pilot Budki" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" sizes="192x192" href="/apple-touch-icon.png" />
  <link rel="icon" href="/icon-192.png" type="image/png" />
  <title>Magiczny Moment — Pilot operatora</title>
  <style>
    :root {
      color-scheme: dark;
      --surface-deep: #0B1220;
      --bg: #0E1729;
      --panel: #111B2E;
      --active: #1A263D;
      --border: rgba(214, 186, 115, 0.18);
      --border-active: rgba(214, 186, 115, 0.55);
      --gold: #D6BA73;
      --gold-hover: #E2C988;
      --gold-heading: #DFC88A;
      --text: #F1EFEA;
      --text-secondary: #A9B0BE;
      --text-meta: #7D8698;
      --ok: #4CC38A;
      --ok-bg: #102422;
      --err: #E5484D;
      --err-bg: #2A1520;
    }
    * { box-sizing: border-box; }
    html, body { overscroll-behavior-y: contain; }
    body {
      margin: 0;
      min-height: 100dvh;
      background: var(--surface-deep);
      color: var(--text);
      font-family: Lora, Georgia, serif;
      display: flex;
      justify-content: center;
      padding: max(16px, env(safe-area-inset-top, 16px)) 16px env(safe-area-inset-bottom, 20px);
      -webkit-font-smoothing: antialiased;
    }
    main { width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 14px; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    h1 { margin: 0; font-size: 20px; color: var(--gold-heading); }
    .meta { margin: 2px 0 0; font-size: 12px; color: var(--text-meta); }
    .pill-status { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid var(--border); background: var(--panel); color: var(--text-secondary); }
    .pill-status .dot { width: 7px; height: 7px; border-radius: 999px; background: var(--text-meta); }
    .pill-status.ready { background: var(--ok-bg); color: var(--ok); border-color: rgba(76,195,138,0.35); }
    .pill-status.ready .dot { background: var(--ok); }
    .pill-status.busy { background: var(--err-bg); color: var(--err); border-color: rgba(229,72,77,0.4); }
    .pill-status.busy .dot { background: var(--err); }

    .alert-banner { display: none; padding: 12px 14px; border-radius: 12px; background: var(--err-bg); border: 1px solid rgba(229,72,77,0.5); color: #FFB4B7; font-size: 13px; line-height: 1.4; }
    .alert-banner.show { display: block; }
    .warn-banner { display: none; padding: 12px 14px; border-radius: 12px; background: #2A2110; border: 1px solid rgba(245,166,35,0.55); color: #FFE2A8; font-size: 13px; line-height: 1.4; font-weight: 600; }
    .warn-banner.show { display: block; }

    .tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; padding: 5px; border-radius: 14px; background: var(--panel); border: 1px solid var(--border); }
    .tab-btn { padding: 10px 6px; border-radius: 10px; border: 1px solid transparent; background: transparent; color: var(--text-secondary); font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
    .tab-btn.active { background: var(--active); border-color: var(--border-active); color: var(--gold-heading); }
    .tab-pane { display: none; flex-direction: column; gap: 14px; }
    .tab-pane.active { display: flex; }

    .card { border-radius: 16px; background: var(--bg); border: 1px solid var(--border); padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .card-title { font-size: 14px; font-weight: 600; color: var(--gold-heading); margin: 0; }
    .segmented { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .mode-btn { padding: 12px; border-radius: 12px; border: 1px solid var(--border); background: var(--panel); color: var(--text); font-family: inherit; text-align: left; cursor: pointer; }
    .mode-btn.active { background: var(--active); border-color: var(--border-active); }
    .mode-btn strong { display: block; font-size: 14px; color: var(--gold-heading); }
    .mode-btn span { font-size: 12px; color: var(--text-secondary); }

    .stage { align-items: center; text-align: center; padding: 24px 16px; }
    .shutter-btn { width: 172px; height: 172px; border-radius: 999px; border: 2px solid rgba(214,186,115,0.65); background: var(--surface-deep); display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }
    .shutter-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .shutter-core { width: 136px; height: 136px; border-radius: 999px; background: var(--gold); color: var(--bg); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font-weight: 700; font-size: 15px; }

    .btn { width: 100%; min-height: 48px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel); color: var(--text); font-family: inherit; font-size: 15px; font-weight: 600; cursor: pointer; padding: 10px 18px; }
    .btn.primary { background: var(--gold); color: var(--bg); border-color: var(--gold); }
    .btn.danger { background: var(--err-bg); color: #FFB4B7; border-color: rgba(229,72,77,0.45); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .row3 { display: grid; grid-template-columns: 1fr auto 1fr; gap: 10px; align-items: center; }

    .stepper-val { font-size: 24px; font-weight: 700; text-align: center; min-width: 44px; font-variant-numeric: tabular-nums; }
    .num-input { width: 100%; min-height: 48px; border-radius: 12px; border: 1px solid var(--border-active); background: #070C17; color: var(--gold-heading); font-family: inherit; font-size: 18px; font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; padding: 6px 8px; }
    .notif-list { display: flex; flex-direction: column; gap: 8px; }
    .notif-card { border-radius: 12px; border: 1px solid rgba(229,72,77,0.45); background: var(--err-bg); padding: 12px; display: flex; flex-direction: column; gap: 6px; }
    .notif-card.resolved { border-color: var(--border); background: #0A101D; opacity: 0.78; }
    .notif-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 700; color: #FFB4B7; }
    .notif-card.resolved .notif-head { color: var(--ok); }
    .notif-msg { margin: 0; font-size: 13px; color: var(--text); }
    .notif-inst { margin: 0; font-size: 12px; line-height: 1.4; color: var(--gold-heading); }
    .notif-btn { align-self: flex-start; min-height: 36px; padding: 6px 14px; border-radius: 999px; border: 1px solid rgba(76,195,138,0.5); background: var(--ok-bg); color: var(--ok); font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
    .test-img { width: 100%; border-radius: 12px; border: 1px solid var(--border); display: none; }
    .test-img.show { display: block; }
    .log-box { max-height: 220px; overflow-y: auto; font-family: ui-monospace, Consolas, monospace; font-size: 11px; line-height: 1.45; background: #070C17; border: 1px solid var(--border); border-radius: 10px; padding: 10px; white-space: pre-wrap; color: var(--text-secondary); }
    .feedback { margin: 0; font-size: 13px; color: var(--text-secondary); text-align: center; min-height: 20px; }
    .pwa-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-radius: 14px; background: var(--panel); border: 1px solid var(--border); font-size: 12px; color: var(--text-secondary); }
    .pwa-btn { min-height: 36px; padding: 6px 14px; border-radius: 999px; border: 1px solid var(--border-active); background: var(--active); color: var(--gold-heading); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .reauth-modal { position: fixed; inset: 0; z-index: 99; background: rgba(5, 9, 18, 0.94); display: none; align-items: center; justify-content: center; padding: 20px; text-align: center; }
    .reauth-modal.show { display: flex; }
    .reauth-card { width: 100%; max-width: 390px; padding: 24px 20px; border-radius: 20px; background: var(--panel); border: 1px solid var(--border-active); display: flex; flex-direction: column; gap: 14px; }
    .qr-box { position: relative; width: 100%; aspect-ratio: 1 / 1; border-radius: 16px; overflow: hidden; background: #050912; border: 2px solid var(--border-active); display: none; }
    .qr-box.show { display: block; }
    .qr-box video { width: 100%; height: 100%; object-fit: cover; }
    .qr-reticle { position: absolute; inset: 18%; border: 2px dashed rgba(214,186,115,0.85); border-radius: 12px; pointer-events: none; }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>Magiczny Moment</h1>
        <p class="meta">Pilot operatora</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button id="fullscreenBtn" type="button" class="pwa-btn" title="Pełny ekran" style="min-height:32px;padding:4px 10px;">⛶</button>
        <div id="statusPill" class="pill-status">
          <span class="dot"></span>
          <span id="statusText">Łączenie</span>
        </div>
      </div>
    </header>

    <div id="alertBanner" class="alert-banner"></div>
    <div id="cameraWarnBanner" class="warn-banner"></div>

    <nav class="tabs">
      <button type="button" class="tab-btn active" data-tab="session">Sesja</button>
      <button type="button" class="tab-btn" data-tab="calibrate">Kalibracja i test</button>
      <button type="button" class="tab-btn" data-tab="diag">Diagnostyka</button>
    </nav>

    <!-- TAB 1: SESJA -->
    <section id="tab-session" class="tab-pane active">
      <div class="card">
        <p class="card-title">Format wydruku</p>
        <div class="segmented">
          <button type="button" class="mode-btn" data-layout="portrait_4x6">
            <strong>Zdjęcie 15×10</strong><span>15×10 cm · 1 zdjęcie</span>
          </button>
          <button type="button" class="mode-btn" data-layout="strips_2x6">
            <strong>Dwa paski</strong><span>5×15 cm ×2 · 3 zdjęcia</span>
          </button>
        </div>
      </div>

      <div id="idleBox" class="card stage">
        <button id="triggerBtn" type="button" class="shutter-btn">
          <span class="shutter-core"><span id="shutterLabel">Zrób zdjęcie</span></span>
        </button>
        <p id="feedback" class="feedback">Gotowy do rozpoczęcia sesji</p>
      </div>

      <div id="reviewBox" class="card" style="display:none;">
        <p id="reviewTitle" class="card-title">Podgląd zdjęcia</p>
        <button type="button" class="btn primary" data-action="accept_shot">Akceptuj i przejdź dalej</button>
        <div class="row2">
          <button type="button" class="btn" data-action="retake_shot">Powtórz ujęcie</button>
          <button type="button" class="btn danger" data-action="cancel_session">Anuluj sesję</button>
        </div>
      </div>

      <div id="printBox" class="card" style="display:none;">
        <p class="card-title">Wydruk dla gości</p>
        <div class="row3">
          <button id="decCopiesBtn" type="button" class="btn">−1 kopia</button>
          <div id="copiesVal" class="stepper-val">1</div>
          <button id="incCopiesBtn" type="button" class="btn">+1 kopia</button>
        </div>
        <button type="button" class="btn primary" data-action="print_sheet">Drukuj teraz</button>
        <div class="row2">
          <button type="button" class="btn" data-action="restart_series">Powtórz serię</button>
          <button type="button" class="btn" data-action="cancel_session">Nowa sesja</button>
        </div>
      </div>
    </section>

    <!-- TAB 2: KALIBRACJA I TEST -->
    <section id="tab-calibrate" class="tab-pane">
      <div class="card">
        <p class="card-title">Synchronizacja migawki</p>
        <p class="meta">Domyślnie 120 ms dla Canon EOS 1300D (autofokus działa równolegle podczas odliczania). +50 ms = strzał wcześniej, −50 ms = strzał później.</p>
        <div class="row3">
          <button type="button" class="btn" data-delay="-50">−50 ms</button>
          <input id="delayInput" type="number" min="0" max="3000" step="10" value="120" class="num-input" aria-label="Opóźnienie w milisekundach" />
          <button type="button" class="btn" data-delay="50">+50 ms</button>
        </div>
        <p class="meta">Możesz też skorygować ręcznie w ms lub przyciskami ±50 ms — zapisuje się automatycznie.</p>
      </div>

      <div class="card">
        <p class="card-title">Próbne zdjęcie (światło, kadr i ostrość)</p>
        <div class="row2">
          <button type="button" class="btn primary" data-action="test_shot">Zrób próbne zdjęcie</button>
          <button type="button" class="btn" data-action="test_print">Wydruk próbny (1 szt.)</button>
        </div>
        <p id="testShotLabel" class="meta"></p>
        <img id="testShotImg" class="test-img" alt="Podgląd próbnego zdjęcia" />
      </div>
    </section>

    <!-- TAB 3: DIAGNOSTYKA -->
    <section id="tab-diag" class="tab-pane">
      <div class="card">
        <p class="card-title">Stan sprzętu i powiadomienia</p>
        <p id="hwSummary" class="meta">Ładowanie statusu…</p>
        <div id="activeNotifs" class="notif-list"></div>
        <div class="row2">
          <button id="copyLogsBtn" type="button" class="btn primary">Kopiuj logi</button>
          <button id="waLogsBtn" type="button" class="btn">Wyślij WhatsApp</button>
        </div>
        <button id="softRestartBtn" type="button" class="btn danger">Miękki restart sesji i aparatu</button>
      </div>
      <div class="card">
        <p class="card-title">Wykonane / Archiwum powiadomień</p>
        <div id="archivedNotifs" class="notif-list"></div>
        <div id="logBox" class="log-box">Ładowanie logów…</div>
      </div>
    </section>

    <div id="pwaBar" class="pwa-bar">
      <span id="pwaHint">Zainstaluj pilota (Android / Safari iOS) jako aplikację pełnoekranową</span>
      <button id="installPwaBtn" type="button" class="pwa-btn">Zainstaluj PWA</button>
    </div>

    <div id="bioBar" class="pwa-bar" style="display:none;">
      <span id="bioHint">Odblokowanie biometrią (Face ID / Odcisk palca) do auto-łączenia po hotspocie</span>
      <button id="enableBioBtn" type="button" class="pwa-btn">Włącz biometrię</button>
    </div>
  </main>

  <!-- Monit ponownego parowania QR przy odświeżeniu / wygaśnięciu tokena -->
  <div id="reauthModal" class="reauth-modal">
    <div class="reauth-card">
      <h1 style="margin:0;font-size:20px;color:var(--gold-heading);">Odświeżono lub wygasł token</h1>
      <p style="margin:0;font-size:13px;line-height:1.5;color:var(--text-secondary);">Kliknij <strong>„Zatwierdzam”</strong>, aby otworzyć czytnik QR z kamerą telefonu i ponownie połączyć się z fotobudką.</p>
      <button id="reauthConfirmBtn" type="button" class="btn primary">Zatwierdzam — otwórz czytnik QR</button>
      <div id="reauthQrBox" class="qr-box">
        <video id="reauthVideo" playsinline autoplay muted></video>
        <div class="qr-reticle"></div>
      </div>
      <p id="reauthStatus" class="meta" style="color:var(--gold-heading);"></p>
      <label id="reauthPhotoLabel" class="btn" for="reauthPhotoInput" style="display:none;">Zrób zdjęcie kodu QR aparatem</label>
      <input id="reauthPhotoInput" type="file" accept="image/*" capture="environment" style="display:none;" />
    </div>
  </div>

  <script>
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const params = new URLSearchParams(window.location.search);
    const TOKEN = params.get("token") || localStorage.getItem("mpb_operator_token") || "";
    if (TOKEN) {
      localStorage.setItem("mpb_operator_token", TOKEN);
    }
    const authHeaders = { "Content-Type": "application/json", "x-operator-token": TOKEN };

    // Fullscreen API toggle (Android Chrome/Edge + Safari PWA standalone)
    const fullscreenBtn = document.getElementById("fullscreenBtn");
    if (!document.documentElement.requestFullscreen) {
      fullscreenBtn.style.display = "none";
    } else {
      fullscreenBtn.addEventListener("click", () => {
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {});
        } else {
          document.exitFullscreen().catch(() => {});
        }
      });
    }

    // PWA install prompt handler (Android Chrome beforeinstallprompt + iOS Safari guide)
    let deferredInstallPrompt = null;
    const pwaBar = document.getElementById("pwaBar");
    const pwaHint = document.getElementById("pwaHint");
    const installPwaBtn = document.getElementById("installPwaBtn");
    const isStandalone =
      (window.matchMedia && (window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches)) ||
      window.navigator.standalone === true;
    if (isStandalone) {
      pwaBar.style.display = "none";
    } else if (!window.isSecureContext) {
      const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
      pwaHint.textContent = isIos
        ? "Połączenie LAN HTTP — Safari iOS: Udostępnij (↑) → „Do ekranu początkowego”."
        : "Połączenie LAN HTTP (bez HTTPS) — Brave/Chrome blokuje automatyczne okno PWA. Użyj menu (⋮) → „Dodaj do ekranu głównego” lub trybu pełnego ekranu.";
      if (document.documentElement.requestFullscreen) {
        installPwaBtn.textContent = "Pełny ekran ⛶";
      }
    }
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      installPwaBtn.textContent = "Zainstaluj PWA";
      pwaHint.textContent = "Możesz zainstalować pilota jako natywną aplikację pełnoekranową.";
    });
    installPwaBtn.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") pwaBar.style.display = "none";
        deferredInstallPrompt = null;
        return;
      }
      if (!window.isSecureContext && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
        return;
      }
      const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
      pwaHint.textContent = isIos
        ? "Safari iOS: przycisk Udostępnij (↑) → „Do ekranu początkowego”"
        : "Android Chrome/Brave: menu (⋮) → „Dodaj do ekranu głównego”";
    });

    // Platform biometric enrollment (WebAuthn Face ID / Touch ID / Android Fingerprint on Secure Context)
    const bioBar = document.getElementById("bioBar");
    const bioHint = document.getElementById("bioHint");
    const enableBioBtn = document.getElementById("enableBioBtn");
    (async function initBiometrics() {
      if (!window.PublicKeyCredential || !window.isSecureContext) return;
      try {
        const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
        if (!available) return;
        bioBar.style.display = "flex";
        if (localStorage.getItem("mpb_bio_cred_id")) {
          bioHint.textContent = "Biometria aktywna — automatyczne łączenie z budką włączone";
          enableBioBtn.textContent = "Wyłącz";
        }
      } catch (_e) {}
    })();
    enableBioBtn.addEventListener("click", async () => {
      if (localStorage.getItem("mpb_bio_cred_id")) {
        localStorage.removeItem("mpb_bio_cred_id");
        bioHint.textContent = "Biometria wyłączona";
        enableBioBtn.textContent = "Włącz biometrię";
        return;
      }
      try {
        const challenge = new Uint8Array(16);
        const userId = new Uint8Array(16);
        crypto.getRandomValues(challenge);
        crypto.getRandomValues(userId);
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge,
            rp: { name: "Magiczny Moment Fotobudka" },
            user: { id: userId, name: "operator@magicphotobooth", displayName: "Operator Fotobudki" },
            pubKeyCredParams: [{ alg: -7, type: "public-key" }, { alg: -257, type: "public-key" }],
            authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
            timeout: 30000,
          },
        });
        if (cred && cred.rawId) {
          const b64 = btoa(String.fromCharCode(...new Uint8Array(cred.rawId)));
          localStorage.setItem("mpb_bio_cred_id", b64);
          bioHint.textContent = "Biometria aktywna — automatyczne łączenie z budką włączone";
          enableBioBtn.textContent = "Wyłącz";
        }
      } catch (_e) {
        bioHint.textContent = "Nie udało się aktywować biometrii na tym połączeniu";
      }
    });

    // Re-auth modal with live QR camera scanner when token expires or reloads invalid
    const reauthModal = document.getElementById("reauthModal");
    const reauthConfirmBtn = document.getElementById("reauthConfirmBtn");
    const reauthQrBox = document.getElementById("reauthQrBox");
    const reauthVideo = document.getElementById("reauthVideo");
    const reauthStatus = document.getElementById("reauthStatus");
    const reauthPhotoLabel = document.getElementById("reauthPhotoLabel");
    const reauthPhotoInput = document.getElementById("reauthPhotoInput");
    let reauthShown = false;
    let reauthStream = null;
    let reauthScanning = false;

    function extractTokenFromQr(rawValue) {
      const text = (rawValue || "").trim();
      if (!text) return null;
      try {
        const parsed = new URL(text);
        const t = parsed.searchParams.get("token");
        if (t) return t;
      } catch (_e) {}
      const m = text.match(/token=([A-Za-z0-9_-]+)/);
      return m ? m[1] : null;
    }

    function openReauthPrompt() {
      if (reauthShown) return;
      reauthShown = true;
      reauthModal.classList.add("show");
    }

    function finishReauth(nextToken) {
      reauthScanning = false;
      if (reauthStream) reauthStream.getTracks().forEach((t) => t.stop());
      localStorage.setItem("mpb_operator_token", nextToken);
      window.location.replace("/?token=" + encodeURIComponent(nextToken));
    }

    reauthConfirmBtn.addEventListener("click", async () => {
      reauthConfirmBtn.style.display = "none";
      reauthQrBox.classList.add("show");
      reauthStatus.textContent = "Uruchamiam kamerę telefonu…";
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        reauthStatus.textContent = "Brak podglądu kamery przez HTTP — kliknij przycisk aparatu poniżej.";
        reauthPhotoLabel.style.display = "block";
        return;
      }
      try {
        reauthStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        reauthVideo.srcObject = reauthStream;
        await reauthVideo.play();
      } catch (_e) {
        reauthStatus.textContent = "Brak dostępu do kamery — użyj aparatu poniżej.";
        reauthPhotoLabel.style.display = "block";
        return;
      }
      if (!("BarcodeDetector" in window)) {
        reauthStatus.textContent = "Zeskanuj kod QR aparatem telefonu z ekranu fotobudki.";
        reauthPhotoLabel.style.display = "block";
        return;
      }
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      reauthScanning = true;
      reauthStatus.textContent = "Skieruj kamerę na kod QR w Panelu Operatora…";
      (async function loop() {
        if (!reauthScanning) return;
        try {
          if (reauthVideo.readyState >= 2) {
            const codes = await detector.detect(reauthVideo);
            for (const c of codes) {
              const t = extractTokenFromQr(c.rawValue);
              if (t) { finishReauth(t); return; }
            }
          }
        } catch (_e) {}
        setTimeout(loop, 250);
      })();
    });

    reauthPhotoInput.addEventListener("change", async () => {
      const f = reauthPhotoInput.files && reauthPhotoInput.files[0];
      if (!f || !("BarcodeDetector" in window)) return;
      try {
        const bmp = await createImageBitmap(f);
        const det = new BarcodeDetector({ formats: ["qr_code"] });
        const codes = await det.detect(bmp);
        for (const c of codes) {
          const t = extractTokenFromQr(c.rawValue);
          if (t) { finishReauth(t); return; }
        }
        reauthStatus.textContent = "Nie wykryto kodu QR na zdjęciu — spróbuj ponownie.";
      } catch (_e) {}
    });

    let currentStatus = null;
    let formattedLogs = "";
    let restartConfirmArmed = false;

    const statusPill = document.getElementById("statusPill");
    const statusText = document.getElementById("statusText");
    const alertBanner = document.getElementById("alertBanner");
    const cameraWarnBanner = document.getElementById("cameraWarnBanner");
    const triggerBtn = document.getElementById("triggerBtn");
    const shutterLabel = document.getElementById("shutterLabel");
    const feedback = document.getElementById("feedback");
    const idleBox = document.getElementById("idleBox");
    const reviewBox = document.getElementById("reviewBox");
    const reviewTitle = document.getElementById("reviewTitle");
    const printBox = document.getElementById("printBox");
    const copiesVal = document.getElementById("copiesVal");
    const delayInput = document.getElementById("delayInput");
    const testShotImg = document.getElementById("testShotImg");
    const testShotLabel = document.getElementById("testShotLabel");
    const hwSummary = document.getElementById("hwSummary");
    const activeNotifs = document.getElementById("activeNotifs");
    const archivedNotifs = document.getElementById("archivedNotifs");
    const logBox = document.getElementById("logBox");

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
        if (btn.dataset.tab === "diag") refreshDiagnostics();
      });
    });

    async function sendAction(action, extra = {}) {
      try {
        const res = await fetch("/api/action?token=" + encodeURIComponent(TOKEN), {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action, ...extra }),
        });
        const data = await res.json();
        feedback.textContent = data.message || "Wysłano";
        setTimeout(refreshStatus, 250);
      } catch (_e) {
        feedback.textContent = "Brak połączenia z komputerem budki";
      }
    }

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => sendAction("set_layout", { layout: btn.dataset.layout }));
    });
    document.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => sendAction(btn.dataset.action));
    });
    document.querySelectorAll("[data-delay]").forEach((btn) => {
      btn.addEventListener("click", () => sendAction("adjust_delay", { deltaMs: Number(btn.dataset.delay) }));
    });
    delayInput.addEventListener("change", () => {
      const val = Number(delayInput.value);
      if (Number.isFinite(val)) sendAction("set_delay", { deltaMs: Math.round(val) });
    });
    document.getElementById("decCopiesBtn").addEventListener("click", () => {
      const next = Math.max(1, ((currentStatus && currentStatus.copies) || 1) - 1);
      sendAction("set_copies", { copies: next });
    });
    document.getElementById("incCopiesBtn").addEventListener("click", () => {
      const next = Math.min(6, ((currentStatus && currentStatus.copies) || 1) + 1);
      sendAction("set_copies", { copies: next });
    });

    triggerBtn.addEventListener("click", async () => {
      if (!currentStatus || !currentStatus.ready) return;
      triggerBtn.disabled = true;
      shutterLabel.textContent = "Start…";
      try {
        const res = await fetch("/api/trigger?token=" + encodeURIComponent(TOKEN), {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ layout: currentStatus.selectedLayout }),
        });
        const data = await res.json();
        feedback.textContent = data.message || "Uruchomiono sesję";
      } catch (_e) {
        feedback.textContent = "Brak połączenia z komputerem budki";
      } finally {
        refreshStatus();
      }
    });

    document.getElementById("copyLogsBtn").addEventListener("click", async () => {
      await refreshDiagnostics();
      try {
        await navigator.clipboard.writeText(formattedLogs);
        feedback.textContent = "Skopiowano logi do schowka";
      } catch (_e) {
        feedback.textContent = "Zaznacz i skopiuj logi z pola poniżej";
      }
    });
    document.getElementById("waLogsBtn").addEventListener("click", async () => {
      await refreshDiagnostics();
      window.open("https://wa.me/?text=" + encodeURIComponent(formattedLogs.slice(0, 1800)), "_blank");
    });

    const softRestartBtn = document.getElementById("softRestartBtn");
    softRestartBtn.addEventListener("click", () => {
      if (!restartConfirmArmed) {
        restartConfirmArmed = true;
        softRestartBtn.textContent = "Kliknij ponownie, aby zrestartować aparat i sesję";
        setTimeout(() => {
          restartConfirmArmed = false;
          softRestartBtn.textContent = "Miękki restart sesji i aparatu";
        }, 5000);
        return;
      }
      restartConfirmArmed = false;
      softRestartBtn.textContent = "Miękki restart sesji i aparatu";
      sendAction("soft_restart_camera");
    });

    async function resolveNotification(id) {
      try {
        await fetch("/api/diagnostics/resolve?token=" + encodeURIComponent(TOKEN), {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ id }),
        });
        await refreshDiagnostics();
        await refreshStatus();
      } catch (_e) {}
    }

    function formatTimestamp(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return "";
      const d = new Date(ms);
      const p = (n) => String(n).padStart(2, "0");
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }

    function renderNotifList(container, items, isArchive) {
      container.innerHTML = "";
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "meta";
        empty.textContent = isArchive ? "Brak zarchiwizowanych powiadomień." : "Brak aktywnych alertów — wszystko działa prawidłowo.";
        container.appendChild(empty);
        return;
      }
      items.forEach((item) => {
        const card = document.createElement("div");
        card.className = "notif-card" + (item.resolved ? " resolved" : "");
        const head = document.createElement("div");
        head.className = "notif-head";
        const ts = formatTimestamp(item.timestampMs);
        head.textContent = (item.resolved ? "✓ WYKONANE · " : "● AKTYWNE · ") + item.source + (ts ? " · " + ts : "");
        const msg = document.createElement("p");
        msg.className = "notif-msg";
        msg.textContent = item.message;
        card.appendChild(head);
        card.appendChild(msg);
        if (item.instruction) {
          const inst = document.createElement("p");
          inst.className = "notif-inst";
          inst.textContent = item.instruction;
          card.appendChild(inst);
        }
        if (!item.resolved) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "notif-btn";
          btn.textContent = "✓ Oznacz jako wykonane";
          btn.addEventListener("click", () => resolveNotification(item.id));
          card.appendChild(btn);
        }
        container.appendChild(card);
      });
    }

    async function refreshDiagnostics() {
      try {
        const res = await fetch("/api/diagnostics?token=" + encodeURIComponent(TOKEN), { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        formattedLogs = data.formattedText || "";
        logBox.textContent = formattedLogs;
        const entries = Array.isArray(data.entries) ? data.entries : [];
        renderNotifList(activeNotifs, entries.filter((e) => !e.resolved), false);
        renderNotifList(archivedNotifs, entries.filter((e) => e.resolved).slice(0, 15), true);
      } catch (_e) {}
    }

    let lastTestLabel = "";
    let isOfflineMode = false;
    let pollTimerId = 0;

    async function lightweightPing() {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2000);
      try {
        const res = await fetch("/api/ping", {
          method: "HEAD",
          cache: "no-store",
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        return res.ok;
      } catch (_e) {
        clearTimeout(timer);
        return false;
      }
    }

    function scheduleNextPoll() {
      clearTimeout(pollTimerId);
      if (document.visibilityState !== "visible") return;
      const intervalMs = isOfflineMode ? 4000 : 1500;
      pollTimerId = setTimeout(async () => {
        if (document.visibilityState !== "visible") return;
        if (isOfflineMode) {
          const alive = await lightweightPing();
          if (alive) {
            isOfflineMode = false;
            await refreshStatus();
          }
        } else {
          await refreshStatus();
        }
        scheduleNextPoll();
      }, intervalMs);
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        refreshStatus().finally(scheduleNextPoll);
      } else {
        clearTimeout(pollTimerId);
      }
    });

    async function refreshStatus() {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      try {
        const res = await fetch("/api/status?token=" + encodeURIComponent(TOKEN), {
          cache: "no-store",
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (res.status === 401) {
          isOfflineMode = false;
          openReauthPrompt();
          return;
        }
        if (!res.ok) throw new Error("HTTP " + res.status);
        isOfflineMode = false;
        const data = await res.json();
        currentStatus = data;

        const kind = data.sessionKind || "idle";
        statusText.textContent = kind === "idle" ? "Gotowy" : kind === "review" ? "Podgląd" : kind === "summary" || kind === "printed" ? "Wydruk" : kind === "error" ? "Uwaga!" : "W trakcie";
        statusPill.className = "pill-status " + (kind === "idle" ? "ready" : "busy");

        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.layout === data.selectedLayout));

        idleBox.style.display = kind === "idle" || kind === "countdown" || kind === "shutter_iris" || kind === "capturing" || kind === "error" ? "flex" : "none";
        reviewBox.style.display = kind === "review" ? "flex" : "none";
        printBox.style.display = kind === "summary" || kind === "printing" || kind === "printed" ? "flex" : "none";

        triggerBtn.disabled = !data.ready;
        shutterLabel.textContent = data.ready ? "Zrób zdjęcie" : kind === "error" ? "Sprawdź alert" : "Sesja trwa";
        reviewTitle.textContent = "Podgląd zdjęcia (" + (data.shotIndex + 1) + "/" + data.totalShots + ")";
        copiesVal.textContent = String(data.copies || 1);
        if (document.activeElement !== delayInput) {
          delayInput.value = String(data.countdownDelayMs);
        }
        const camWarn = typeof data.cameraWarning === "string" ? data.cameraWarning.trim() : "";
        hwSummary.textContent =
          "Aparat: " +
          (data.cameraConnected ? "Połączony" : "OFFLINE") +
          (camWarn ? " (⚠ " + camWarn + ")" : "") +
          " · Drukarka: " +
          (data.printerReady ? "Gotowa" : data.printerDetail);

        if (camWarn) {
          cameraWarnBanner.textContent = "⚠ " + camWarn;
          cameraWarnBanner.classList.add("show");
        } else {
          cameraWarnBanner.textContent = "";
          cameraWarnBanner.classList.remove("show");
        }

        if (data.lastAlert) {
          alertBanner.textContent = "ALERT [" + data.lastAlert.source + "]: " + data.lastAlert.message;
          alertBanner.classList.add("show");
        } else {
          alertBanner.classList.remove("show");
        }

        if (data.hasTestShot && data.lastTestShotLabel && data.lastTestShotLabel !== lastTestLabel) {
          lastTestLabel = data.lastTestShotLabel;
          testShotLabel.textContent = data.lastTestShotLabel;
          testShotImg.src = "/api/test-shot.jpg?token=" + encodeURIComponent(TOKEN) + "&t=" + Date.now();
          testShotImg.classList.add("show");
        }
      } catch (_e) {
        clearTimeout(timer);
        isOfflineMode = true;
        statusText.textContent = "Offline (ping 4s)";
        statusPill.className = "pill-status busy";
        triggerBtn.disabled = true;
      }
    }

    refreshStatus().finally(scheduleNextPoll);
  </script>
</body>
</html>
"##;

const CA_SETUP_HTML: &str = r##"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0B1220" />
  <title>Magiczny Moment — Certyfikat HTTPS (jednorazowa konfiguracja)</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100dvh; background: #0B1220; color: #F1EFEA; font-family: Georgia, serif; padding: 20px 16px 36px; display: flex; justify-content: center; }
    .wrap { width: 100%; max-width: 460px; display: flex; flex-direction: column; gap: 14px; }
    .card { background: #111B2E; border: 1px solid rgba(214,186,115,0.28); border-radius: 18px; padding: 18px; display: flex; flex-direction: column; gap: 10px; }
    h1 { margin: 0; font-size: 22px; color: #DFC88A; }
    h2 { margin: 0; font-size: 16px; color: #DFC88A; }
    p, li { margin: 0; font-size: 14px; line-height: 1.5; color: #C5CBD6; }
    ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; }
    strong { color: #F1EFEA; }
    .btn { display: flex; align-items: center; justify-content: center; text-decoration: none; min-height: 52px; border-radius: 999px; font-weight: 700; font-size: 15px; padding: 12px 18px; text-align: center; }
    .btn-primary { background: #D6BA73; color: #0E1729; }
    .btn-secondary { background: #1A263D; color: #F1EFEA; border: 1px solid rgba(214,186,115,0.35); }
    .badge { display: inline-block; align-self: flex-start; font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; color: #4CC38A; background: rgba(76,195,138,0.12); border: 1px solid rgba(76,195,138,0.35); border-radius: 999px; padding: 4px 10px; }
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <span class="badge">100% offline · 0 zł · raz na zawsze</span>
      <h1>Zaufany certyfikat HTTPS fotobudki</h1>
      <p>Zainstaluj ten lokalny certyfikat <strong>tylko raz</strong> na swoim telefonie operatora, aby odblokować zieloną kłódkę HTTPS, natywną instalację aplikacji <strong>PWA</strong> oraz biometrię na każdym weselu bez internetu.</p>
      <a class="btn btn-primary" href="/ca.crt" download="MagicznyMoment-CA.crt">1. Pobierz certyfikat MagicznyMoment-CA.crt</a>
    </section>

    <section class="card">
      <h2>Android (Chrome / Brave, Android 10–15)</h2>
      <ol>
        <li>Pobierz plik przyciskiem powyżej.</li>
        <li>Otwórz <strong>Ustawienia → Bezpieczeństwo → Szyfrowanie i dane logowania → Zainstaluj certyfikat → Certyfikat CA</strong> <em>(WAŻNE: wybierz „Certyfikat CA”, NIE „VPN i aplikacje”!)</em>.</li>
        <li>Wybierz pobrany plik <strong>MagicznyMoment-CA.crt</strong> i potwierdź instalację.</li>
      </ol>
    </section>

    <section class="card">
      <h2>iPhone / iPad (Safari, iOS 13–18)</h2>
      <ol>
        <li>Otwórz tę stronę w <strong>Safari</strong> i pobierz certyfikat → stuknij <strong>Pozwól</strong>.</li>
        <li>Wejdź w <strong>Ustawienia → Pobrano profil → Instaluj</strong>.</li>
        <li><strong>KRYTYCZNE:</strong> wejdź w <strong>Ustawienia → Ogólne → To urządzenie → Ustawienia zaufania certyfikatów</strong> i włącz przełącznik przy <strong>Magiczny Moment Local CA</strong>.</li>
      </ol>
    </section>

    <section class="card">
      <h2>2. Gotowe — zeskanuj główny QR Pilota</h2>
      <p>Po zainstalowaniu certyfikatu wróć na panel operatora fotobudki i zeskanuj główny kod QR Pilota (HTTPS). Możesz też sprawdzić połączenie poniżej:</p>
      <a class="btn btn-secondary" href="__HTTPS_URL__">Sprawdź __HTTPS_URL__</a>
      <a class="btn btn-secondary" href="__HTTPS_IP_URL__">Fallback po IP: __HTTPS_IP_URL__</a>
    </section>
  </main>
</body>
</html>
"##;

#[cfg(test)]
mod tests {
    use super::*;

    async fn spawn_test_remote(
        shared: Arc<Mutex<RemoteState>>,
    ) -> (String, String, Arc<Mutex<Vec<RemoteTriggerPayload>>>) {
        let token = shared.lock().await.operator_token.clone();
        let captured = Arc::new(Mutex::new(Vec::<RemoteTriggerPayload>::new()));
        let captured_clone = Arc::clone(&captured);
        let diag = Arc::new(Mutex::new(DiagnosticBuffer::new()));

        let trigger_handler: TriggerHandler = Arc::new(move |payload| {
            let captured_inner = Arc::clone(&captured_clone);
            if let Ok(mut guard) = captured_inner.try_lock() {
                guard.push(payload);
            }
            Ok(())
        });
        let action_handler: ActionHandler = Arc::new(|_action| Ok(()));

        let app = build_router(shared, diag, trigger_handler, action_handler);
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        (format!("http://{addr}"), token, captured)
    }

    #[tokio::test]
    async fn blocks_unauthenticated_guests_and_triggers_for_authenticated_operator() {
        let shared = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
        let (base_url, token, captured) = spawn_test_remote(Arc::clone(&shared)).await;
        let client = reqwest::Client::new();

        // Zero-payload lightweight HEAD & OPTIONS /api/ping endpoints for low-power PWA reconnect.
        let ping_head = client
            .head(format!("{base_url}/api/ping"))
            .send()
            .await
            .expect("HEAD /api/ping");
        assert_eq!(ping_head.status(), StatusCode::NO_CONTENT);

        let ping_opt = client
            .request(reqwest::Method::OPTIONS, format!("{base_url}/api/ping"))
            .send()
            .await
            .expect("OPTIONS /api/ping");
        assert_eq!(ping_opt.status(), StatusCode::NO_CONTENT);

        // Guest without token must get 401 Unauthorized on both HTML and API,
        // with interactive "Zatwierdzam" QR camera re-pairing prompt + PWA manifest.
        let unauth_html = client
            .get(format!("{base_url}/"))
            .send()
            .await
            .expect("GET / without token");
        assert_eq!(unauth_html.status(), StatusCode::UNAUTHORIZED);
        let unauth_body = unauth_html.text().await.expect("unauth html body");
        assert!(unauth_body.contains("Zatwierdzam"));
        assert!(unauth_body.contains("manifest.webmanifest"));

        // PWA assets (Android + Safari PNG icons, fullscreen manifest, SW) are publicly reachable.
        let manifest_res = client
            .get(format!("{base_url}/manifest.webmanifest"))
            .send()
            .await
            .expect("GET manifest");
        assert_eq!(manifest_res.status(), StatusCode::OK);
        let manifest_text = manifest_res.text().await.expect("manifest body");
        assert!(manifest_text.contains("fullscreen"));
        assert!(manifest_text.contains("/icon-192.png"));

        let sw_res = client
            .get(format!("{base_url}/sw.js"))
            .send()
            .await
            .expect("GET sw.js");
        assert_eq!(sw_res.status(), StatusCode::OK);

        for icon_path in [
            "/icon.svg",
            "/icon-192.png",
            "/icon-512.png",
            "/apple-touch-icon.png",
        ] {
            let icon_res = client
                .get(format!("{base_url}{icon_path}"))
                .send()
                .await
                .expect("GET icon");
            assert_eq!(icon_res.status(), StatusCode::OK);
        }

        let unauth_api = client
            .get(format!("{base_url}/api/status"))
            .send()
            .await
            .expect("GET /api/status without token");
        assert_eq!(unauth_api.status(), StatusCode::UNAUTHORIZED);

        // Authenticated operator with QR token succeeds.
        let html = client
            .get(format!("{base_url}/?token={token}"))
            .send()
            .await
            .expect("GET / with token")
            .text()
            .await
            .expect("read html");
        assert!(html.contains("Pilot operatora"));
        assert!(html.contains("Synchronizacja migawki"));
        assert!(html.contains("Domyślnie 120 ms dla Canon EOS 1300D"));
        assert!(html.contains("Próbne zdjęcie (światło, kadr i ostrość)"));
        assert!(html.contains("cameraWarnBanner"));
        assert!(html.contains("data.cameraWarning"));
        assert!(!html.contains("HUMAN_REACTION_MS"));
        assert!(!html.contains("stopwatchDisplay"));

        shared.lock().await.camera_warning = Some("Flash Off · 1/15 s".to_owned());

        let status_body: RemoteApiStatus = serde_json::from_str(
            &client
                .get(format!("{base_url}/api/status?token={token}"))
                .send()
                .await
                .expect("GET /api/status")
                .text()
                .await
                .expect("status text"),
        )
        .expect("parse status json");
        assert!(status_body.ready);
        assert_eq!(status_body.countdown_delay_ms, 120);
        assert_eq!(status_body.port, REMOTE_PORT);
        assert_eq!(
            status_body.camera_warning.as_deref(),
            Some("Flash Off · 1/15 s")
        );

        let trigger_res = client
            .post(format!("{base_url}/api/trigger?token={token}"))
            .header("content-type", "application/json")
            .body(r#"{"layout":"strips_2x6"}"#)
            .send()
            .await
            .expect("POST /api/trigger");
        assert_eq!(trigger_res.status(), StatusCode::OK);

        let events = captured.lock().await.clone();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].layout, PrintLayout::Strips2x6);

        // Rapid double-tap immediately receives 409 Conflict.
        let second_trigger = client
            .post(format!("{base_url}/api/trigger?token={token}"))
            .header("content-type", "application/json")
            .body(r#"{"layout":"strips_2x6"}"#)
            .send()
            .await
            .expect("second POST /api/trigger");
        assert_eq!(second_trigger.status(), StatusCode::CONFLICT);
        assert_eq!(captured.lock().await.len(), 1);
    }

    #[tokio::test]
    async fn rejects_trigger_with_conflict_when_kiosk_is_busy() {
        let shared = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
        shared.lock().await.kiosk_ready = false;

        let (base_url, token, captured) = spawn_test_remote(shared).await;
        let client = reqwest::Client::new();

        let res = client
            .post(format!("{base_url}/api/trigger?token={token}"))
            .header("content-type", "application/json")
            .body(r#"{"layout":"portrait_4x6"}"#)
            .send()
            .await
            .expect("POST /api/trigger");
        assert_eq!(res.status(), StatusCode::CONFLICT);
        assert!(captured.lock().await.is_empty());
    }

    #[tokio::test]
    async fn ca_crt_and_setup_endpoints_are_public_with_exact_headers() {
        let shared = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
        let diag = Arc::new(Mutex::new(DiagnosticBuffer::new()));
        let fake_ca_pem = Arc::new(
            "-----BEGIN CERTIFICATE-----\nMIIBTEST\n-----END CERTIFICATE-----\n".to_owned(),
        );

        let app = build_router_with_ca(
            shared,
            diag,
            Some(fake_ca_pem),
            Arc::new(|_| Ok(())),
            Arc::new(|_| Ok(())),
        );
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let base_url = format!("http://{addr}");

        let ca_res = client
            .get(format!("{base_url}/ca.crt"))
            .send()
            .await
            .expect("GET /ca.crt");
        assert_eq!(ca_res.status(), StatusCode::OK);
        assert_eq!(
            ca_res
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("application/x-x509-ca-cert")
        );
        assert_eq!(
            ca_res
                .headers()
                .get(header::CONTENT_DISPOSITION)
                .and_then(|v| v.to_str().ok()),
            Some("attachment; filename=\"MagicznyMoment-CA.crt\"")
        );
        let ca_body = ca_res.text().await.expect("ca body");
        assert!(ca_body.starts_with("-----BEGIN CERTIFICATE-----"));
        assert!(!ca_body.contains("PRIVATE KEY"));

        let setup_res = client
            .get(format!("{base_url}/setup"))
            .send()
            .await
            .expect("GET /setup");
        assert_eq!(setup_res.status(), StatusCode::OK);
        assert_eq!(
            setup_res
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("text/html; charset=utf-8")
        );
        let setup_body = setup_res.text().await.expect("setup body");
        assert!(setup_body.contains("/ca.crt"));
        assert!(setup_body.contains("Certyfikat CA"));
        assert!(setup_body.contains("Ustawienia zaufania certyfikatów"));
    }

    #[test]
    fn watcher_restarts_mdns_when_os_ips_gain_softap_even_after_synthetic_extra_ip() {
        let lan_ip = Ipv4Addr::new(192, 168, 1, 50);
        let softap_ip = Ipv4Addr::new(192, 168, 137, 1);

        let mut os_lan_only = BTreeSet::new();
        os_lan_only.insert(lan_ip);

        // 1. Initial boot on LAN only.
        let mut state = NetworkWatcherState::default();
        let boot = evaluate_mdns_refresh(&state, &os_lan_only, None, true);
        assert!(boot.should_restart_mdns);
        assert_eq!(boot.mdns_pinned, None);
        state = NetworkWatcherState {
            last_os_ips: os_lan_only.clone(),
            last_mdns_pinned: boot.mdns_pinned,
            mdns_initialized: true,
        };

        // 2. SoftAP starts (`preferred_ip = Some(192.168.137.1)`), TLS already inserts 192.168.137.1
        //    via `extra_ips`, but OS adapter hasn't brought up 192.168.137.1 yet.
        let softap_boot = evaluate_mdns_refresh(&state, &os_lan_only, Some(softap_ip), true);
        assert!(softap_boot.should_restart_mdns);
        assert_eq!(softap_boot.mdns_pinned, None);
        state = NetworkWatcherState {
            last_os_ips: os_lan_only.clone(),
            last_mdns_pinned: softap_boot.mdns_pinned,
            mdns_initialized: true,
        };

        // 3. Steady tick without OS adapter change -> no needless restart.
        let steady = evaluate_mdns_refresh(&state, &os_lan_only, Some(softap_ip), false);
        assert!(!steady.should_restart_mdns);
        assert_eq!(steady.mdns_pinned, None);

        // 4. 1st phone connects: OS brings up 192.168.137.1 on virtual adapter.
        //    Even on a background tick (`triggered_explicitly = false`) and despite TLS `extra_ips`
        //    already containing 192.168.137.1, watcher MUST restart mDNS and pin to SoftAP IP!
        let mut os_with_softap = os_lan_only.clone();
        os_with_softap.insert(softap_ip);
        let softap_ready = evaluate_mdns_refresh(&state, &os_with_softap, Some(softap_ip), false);
        assert!(softap_ready.should_restart_mdns);
        assert_eq!(softap_ready.mdns_pinned, Some(softap_ip));
        state = NetworkWatcherState {
            last_os_ips: os_with_softap,
            last_mdns_pinned: softap_ready.mdns_pinned,
            mdns_initialized: true,
        };

        // 5. SoftAP stops (`preferred_ip = None`) -> watcher unpins and restarts mDNS for LAN.
        let softap_stopped = evaluate_mdns_refresh(&state, &os_lan_only, None, false);
        assert!(softap_stopped.should_restart_mdns);
        assert_eq!(softap_stopped.mdns_pinned, None);
    }

    #[test]
    fn select_best_lan_ipv4_prefers_192_168_over_other_subnets() {
        let mut ips = BTreeSet::new();
        ips.insert(Ipv4Addr::new(172, 20, 10, 2));
        ips.insert(Ipv4Addr::new(10, 0, 0, 8));
        ips.insert(Ipv4Addr::new(192, 168, 50, 12));

        assert_eq!(
            select_best_lan_ipv4(&ips),
            Some(Ipv4Addr::new(192, 168, 50, 12))
        );

        ips.remove(&Ipv4Addr::new(192, 168, 50, 12));
        assert_eq!(select_best_lan_ipv4(&ips), Some(Ipv4Addr::new(10, 0, 0, 8)));

        ips.clear();
        assert_eq!(select_best_lan_ipv4(&ips), None);
    }
}
