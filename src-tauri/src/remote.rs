use std::net::{Ipv4Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{RawQuery, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::diagnostics::{DiagnosticBuffer, DiagnosticEntry};
use crate::printer::PrintLayout;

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
    pub printer_ready: bool,
    pub printer_detail: String,
    pub active: bool,
    pub port: u16,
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
            countdown_delay_ms: 450,
            camera_connected: false,
            printer_ready: false,
            printer_detail: "Sprawdzanie drukarki…".to_owned(),
            active: false,
            port,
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
        let ip = detect_local_ipv4();
        let lan_available = ip != Ipv4Addr::LOCALHOST;
        let url = format!("http://{ip}:{}", self.port);
        let operator_url = format!("{url}/?token={}", self.operator_token);
        RemoteServerInfo {
            active: self.active,
            lan_available,
            port: self.port,
            url,
            operator_url,
            token: self.operator_token.clone(),
            error: self.bind_error.clone(),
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

/// Builds the authenticated LAN `axum` operator pilot router (`ADR-0004`).
pub fn build_router(
    shared: Arc<Mutex<RemoteState>>,
    diagnostics: Arc<Mutex<DiagnosticBuffer>>,
    on_trigger: TriggerHandler,
    on_action: ActionHandler,
) -> Router {
    let router_state = RouterState {
        shared,
        diagnostics,
        on_trigger,
        on_action,
    };
    Router::new()
        .route("/", get(serve_mobile_page))
        .route("/api/status", get(handle_status))
        .route("/api/trigger", post(handle_trigger))
        .route("/api/action", post(handle_action))
        .route("/api/diagnostics", get(handle_diagnostics))
        .route("/api/diagnostics/resolve", post(handle_resolve_diagnostic))
        .route("/api/test-shot.jpg", get(handle_test_shot_image))
        .with_state(router_state)
}

/// Binds and serves the LAN operator pilot server on `0.0.0.0:<port>`.
pub async fn run_server(
    shared: Arc<Mutex<RemoteState>>,
    diagnostics: Arc<Mutex<DiagnosticBuffer>>,
    port: u16,
    on_trigger: TriggerHandler,
    on_action: ActionHandler,
) {
    let bind_addr = SocketAddr::from(([0, 0, 0, 0], port));
    match TcpListener::bind(bind_addr).await {
        Ok(listener) => {
            {
                let mut guard = shared.lock().await;
                guard.active = true;
                guard.bind_error = None;
            }

            let app = build_router(Arc::clone(&shared), diagnostics, on_trigger, on_action);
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

/// Detects a usable LAN IPv4 address even in an offline Wi-Fi network without an internet gateway.
pub fn detect_local_ipv4() -> Ipv4Addr {
    if let Some(ip) = detect_ipv4_from_hostname() {
        return ip;
    }

    const PROBE_TARGETS: [&str; 5] = [
        "192.168.1.1:80",
        "192.168.0.1:80",
        "10.0.0.1:80",
        "172.16.0.1:80",
        "192.0.2.1:80",
    ];

    if let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) {
        for target in PROBE_TARGETS {
            if socket.connect(target).is_ok()
                && let Ok(SocketAddr::V4(v4)) = socket.local_addr()
            {
                let ip = *v4.ip();
                if is_usable_lan_ipv4(ip) {
                    return ip;
                }
            }
        }
    }

    Ipv4Addr::LOCALHOST
}

fn detect_ipv4_from_hostname() -> Option<Ipv4Addr> {
    let host = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()?;
    let trimmed = host.trim();
    if trimmed.is_empty() {
        return None;
    }

    let addrs = (trimmed, 0_u16).to_socket_addrs().ok()?;
    let mut best_private: Option<Ipv4Addr> = None;
    let mut best_other: Option<Ipv4Addr> = None;

    for addr in addrs {
        if let SocketAddr::V4(v4) = addr {
            let ip = *v4.ip();
            if !is_usable_lan_ipv4(ip) {
                continue;
            }
            if is_preferred_rfc1918(ip) {
                if ip.octets()[0] == 192 && ip.octets()[1] == 168 {
                    return Some(ip);
                }
                if best_private.is_none() {
                    best_private = Some(ip);
                }
            } else if best_other.is_none() {
                best_other = Some(ip);
            }
        }
    }

    best_private.or(best_other)
}

fn is_usable_lan_ipv4(ip: Ipv4Addr) -> bool {
    !ip.is_unspecified() && !ip.is_loopback() && !ip.is_link_local() && !ip.is_multicast()
}

fn is_preferred_rfc1918(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    (a == 192 && b == 168) || a == 10 || (a == 172 && (16..=31).contains(&b))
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

const UNAUTHORIZED_HTML: &str = r##"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Magiczny Moment — Panel operatora</title>
  <style>
    body { margin: 0; min-height: 100dvh; display: flex; align-items: center; justify-content: center; background: #0B1220; color: #F1EFEA; font-family: Georgia, serif; padding: 24px; text-align: center; }
    .card { max-width: 360px; padding: 28px; border-radius: 18px; background: #111B2E; border: 1px solid rgba(214,186,115,0.28); }
    h1 { margin: 0 0 12px; font-size: 22px; color: #DFC88A; }
    p { margin: 0; font-size: 14px; line-height: 1.5; color: #A9B0BE; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Pilot wyłącznie dla operatora</h1>
    <p>Zeskanuj aktualny kod QR w panelu operatora na ekranie fotobudki, aby uzyskać dostęp.</p>
  </div>
</body>
</html>
"##;

const MOBILE_REMOTE_HTML: &str = r##"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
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
    body {
      margin: 0;
      min-height: 100dvh;
      background: var(--surface-deep);
      color: var(--text);
      font-family: Lora, Georgia, serif;
      display: flex;
      justify-content: center;
      padding: 16px 16px env(safe-area-inset-bottom, 20px);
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
    .stopwatch { font-size: 46px; font-weight: 700; text-align: center; color: var(--gold-heading); font-variant-numeric: tabular-nums; padding: 14px; border-radius: 14px; background: #050912; border: 1px solid var(--border); }
    .test-img { width: 100%; border-radius: 12px; border: 1px solid var(--border); display: none; }
    .test-img.show { display: block; }
    .log-box { max-height: 220px; overflow-y: auto; font-family: ui-monospace, Consolas, monospace; font-size: 11px; line-height: 1.45; background: #070C17; border: 1px solid var(--border); border-radius: 10px; padding: 10px; white-space: pre-wrap; color: var(--text-secondary); }
    .feedback { margin: 0; font-size: 13px; color: var(--text-secondary); text-align: center; min-height: 20px; }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>Magiczny Moment</h1>
        <p class="meta">Pilot operatora</p>
      </div>
      <div id="statusPill" class="pill-status">
        <span class="dot"></span>
        <span id="statusText">Łączenie</span>
      </div>
    </header>

    <div id="alertBanner" class="alert-banner"></div>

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
            <strong>Portret</strong><span>10×15 cm · 1 zdjęcie</span>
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
        <p class="card-title">Stoper do kalibracji migawki</p>
        <div id="stopwatchDisplay" class="stopwatch">00:00.000</div>
        <div class="row2">
          <button id="swToggleBtn" type="button" class="btn primary">Start stopera</button>
          <button id="swResetBtn" type="button" class="btn">Zeruj</button>
        </div>
        <div class="row3">
          <button type="button" class="btn" data-delay="-50">−50 ms</button>
          <input id="delayInput" type="number" min="0" max="3000" step="50" value="550" class="num-input" aria-label="Opóźnienie w milisekundach" />
          <button type="button" class="btn" data-delay="50">+50 ms</button>
        </div>
        <p class="meta">Wpisz opóźnienie w ms lub użyj ±50 ms — zapisuje się automatycznie. Jeśli zdjęcie łapie czas po zerze, zwiększ wartość.</p>
      </div>

      <div class="card">
        <p class="card-title">Próbne zdjęcie (światło, kadr i tło)</p>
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
  </main>

  <script>
    const params = new URLSearchParams(window.location.search);
    const TOKEN = params.get("token") || "";
    const authHeaders = { "Content-Type": "application/json", "x-operator-token": TOKEN };

    let currentStatus = null;
    let formattedLogs = "";
    let restartConfirmArmed = false;

    const statusPill = document.getElementById("statusPill");
    const statusText = document.getElementById("statusText");
    const alertBanner = document.getElementById("alertBanner");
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

    // Built-in calibration stopwatch
    let swRunning = false, swStart = 0, swElapsed = 0, swRaf = 0;
    const swDisplay = document.getElementById("stopwatchDisplay");
    const swToggleBtn = document.getElementById("swToggleBtn");
    function formatSw(ms) {
      const m = Math.floor(ms / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      const rem = Math.floor(ms % 1000);
      return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + String(rem).padStart(3, "0");
    }
    function tickSw() {
      if (!swRunning) return;
      swDisplay.textContent = formatSw(swElapsed + (performance.now() - swStart));
      swRaf = requestAnimationFrame(tickSw);
    }
    swToggleBtn.addEventListener("click", () => {
      if (swRunning) {
        swElapsed += performance.now() - swStart;
        swRunning = false;
        cancelAnimationFrame(swRaf);
        swToggleBtn.textContent = "Wznów stoper";
      } else {
        swStart = performance.now();
        swRunning = true;
        swToggleBtn.textContent = "Zatrzymaj";
        tickSw();
      }
    });
    document.getElementById("swResetBtn").addEventListener("click", () => {
      swRunning = false;
      swElapsed = 0;
      cancelAnimationFrame(swRaf);
      swDisplay.textContent = "00:00.000";
      swToggleBtn.textContent = "Start stopera";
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
        head.textContent = (item.resolved ? "✓ WYKONANE · " : "● AKTYWNE · ") + item.source;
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
    async function refreshStatus() {
      try {
        const res = await fetch("/api/status?token=" + encodeURIComponent(TOKEN), { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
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
        hwSummary.textContent = "Aparat: " + (data.cameraConnected ? "Połączony" : "OFFLINE") + " · Drukarka: " + (data.printerReady ? "Gotowa" : data.printerDetail);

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
        statusText.textContent = "Offline";
        statusPill.className = "pill-status busy";
        triggerBtn.disabled = true;
      }
    }

    refreshStatus();
    setInterval(refreshStatus, 1500);
  </script>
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

        // Guest without token must get 401 Unauthorized on both HTML and API.
        let unauth_html = client
            .get(format!("{base_url}/"))
            .send()
            .await
            .expect("GET / without token");
        assert_eq!(unauth_html.status(), StatusCode::UNAUTHORIZED);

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
        assert!(html.contains("Stoper do kalibracji"));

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
        assert_eq!(status_body.port, REMOTE_PORT);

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
}
