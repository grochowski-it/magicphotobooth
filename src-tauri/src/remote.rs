use std::net::{Ipv4Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{Html, IntoResponse};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::Mutex;

use crate::printer::PrintLayout;

/// Frozen Snapshot v8 HTTP port for the mobile LAN remote trigger server.
pub const REMOTE_PORT: u16 = 3000;

/// Tauri event emitted to the main window when a mobile client triggers a session.
pub const REMOTE_TRIGGER_EVENT: &str = "remote-trigger";

/// Callback invoked whenever a phone successfully triggers a session start.
pub type TriggerHandler =
    Arc<dyn Fn(RemoteTriggerPayload) -> Result<(), String> + Send + Sync + 'static>;

/// Event payload emitted to the frontend when the mobile remote triggers a session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTriggerPayload {
    pub layout: PrintLayout,
    pub triggered_at_ms: u64,
}

/// Public snapshot of the LAN remote trigger server returned to OperatorDrawer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerInfo {
    pub active: bool,
    pub port: u16,
    pub url: String,
    pub error: Option<String>,
}

/// Mutable kiosk state shared between Tauri commands and the `axum` LAN router.
#[derive(Debug, Clone)]
pub struct RemoteState {
    pub kiosk_ready: bool,
    pub selected_layout: PrintLayout,
    pub active: bool,
    pub port: u16,
    pub bind_error: Option<String>,
}

impl RemoteState {
    pub fn new(port: u16) -> Self {
        Self {
            kiosk_ready: true,
            selected_layout: PrintLayout::default(),
            active: false,
            port,
            bind_error: None,
        }
    }

    pub fn info(&self) -> RemoteServerInfo {
        let ip = detect_local_ipv4();
        RemoteServerInfo {
            active: self.active,
            port: self.port,
            url: format!("http://{ip}:{}", self.port),
            error: self.bind_error.clone(),
        }
    }
}

#[derive(Clone)]
struct RouterState {
    shared: Arc<Mutex<RemoteState>>,
    on_trigger: TriggerHandler,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteApiStatus {
    ready: bool,
    selected_layout: PrintLayout,
    port: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TriggerRequest {
    layout: Option<PrintLayout>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TriggerResponse {
    ok: bool,
    layout: PrintLayout,
    message: String,
}

/// Builds the lightweight LAN `axum` router (`GET /`, `GET /api/status`, `POST /api/trigger`).
pub fn build_router(shared: Arc<Mutex<RemoteState>>, on_trigger: TriggerHandler) -> Router {
    let router_state = RouterState { shared, on_trigger };
    Router::new()
        .route("/", get(serve_mobile_page))
        .route("/api/status", get(handle_status))
        .route("/api/trigger", post(handle_trigger))
        .with_state(router_state)
}

/// Binds and serves the LAN remote trigger server on `0.0.0.0:<port>`.
pub async fn run_server(shared: Arc<Mutex<RemoteState>>, port: u16, on_trigger: TriggerHandler) {
    let bind_addr = SocketAddr::from(([0, 0, 0, 0], port));
    match TcpListener::bind(bind_addr).await {
        Ok(listener) => {
            {
                let mut guard = shared.lock().await;
                guard.active = true;
                guard.bind_error = None;
            }

            let app = build_router(Arc::clone(&shared), on_trigger);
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

async fn serve_mobile_page() -> Html<&'static str> {
    Html(MOBILE_REMOTE_HTML)
}

async fn handle_status(State(state): State<RouterState>) -> Json<RemoteApiStatus> {
    let guard = state.shared.lock().await;
    let payload = RemoteApiStatus {
        ready: guard.kiosk_ready,
        selected_layout: guard.selected_layout,
        port: guard.port,
    };
    drop(guard);
    Json(payload)
}

async fn handle_trigger(
    State(state): State<RouterState>,
    payload: Option<Json<TriggerRequest>>,
) -> impl IntoResponse {
    let requested_layout = payload.and_then(|Json(req)| req.layout);

    let (ready, effective_layout) = {
        let mut guard = state.shared.lock().await;
        let layout = requested_layout.unwrap_or(guard.selected_layout);
        if guard.kiosk_ready {
            guard.selected_layout = layout;
            // Atomically claim the kiosk slot inside the lock to prevent double-tap races.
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
        );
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
        ),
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
        }
    }
}

fn current_unix_ms() -> u64 {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    u64::try_from(millis).unwrap_or(u64::MAX)
}

const MOBILE_REMOTE_HTML: &str = r##"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Magiczny Moment — Pilot LAN</title>
  <style>
    :root {
      color-scheme: dark;
      --surface-deep: #0B1220;
      --bg: #0E1729;
      --panel: #111B2E;
      --active: #1A263D;
      --border: rgba(214, 186, 115, 0.16);
      --border-active: rgba(214, 186, 115, 0.48);
      --gold: #D6BA73;
      --gold-hover: #E2C988;
      --gold-heading: #DFC88A;
      --text: #F1EFEA;
      --text-secondary: #A9B0BE;
      --text-meta: #7D8698;
      --paper: #F7F5EF;
      --paper-slot: #1F2B42;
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
      font-family: Lora, Georgia, "Times New Roman", serif;
      display: flex;
      justify-content: center;
      padding: 20px 18px env(safe-area-inset-bottom, 20px);
      -webkit-font-smoothing: antialiased;
    }
    main {
      width: 100%;
      max-width: 390px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-top: 4px;
    }
    .brand {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    h1 {
      margin: 0;
      font-size: 21px;
      font-weight: 600;
      letter-spacing: -0.015em;
      color: var(--gold-heading);
      line-height: 1.2;
    }
    .meta {
      margin: 0;
      font-size: 12px;
      letter-spacing: 0.015em;
      color: var(--text-meta);
      font-variant-numeric: tabular-nums;
    }
    .pill-status {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 12px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 500;
      border: 1px solid var(--border);
      background: var(--panel);
      color: var(--text-secondary);
      white-space: nowrap;
    }
    .pill-status .dot {
      width: 7px;
      height: 7px;
      border-radius: 9999px;
      background: var(--text-meta);
    }
    .pill-status.ready {
      background: var(--ok-bg);
      color: var(--ok);
      border-color: rgba(76, 195, 138, 0.3);
    }
    .pill-status.ready .dot { background: var(--ok); }
    .pill-status.busy {
      background: var(--err-bg);
      color: var(--err);
      border-color: rgba(229, 72, 77, 0.35);
    }
    .pill-status.busy .dot { background: var(--err); }

    .mode-block {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .mode-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 2px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .mode-head-label { color: var(--text-meta); }
    .mode-head-meta { color: var(--text-secondary); }

    .segmented {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      padding: 6px;
      border-radius: 16px;
      background: var(--panel);
      border: 1px solid var(--border);
    }
    .mode-btn {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 11px 12px;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text);
      font-family: inherit;
      text-align: left;
      cursor: pointer;
      transition: background-color 180ms ease, border-color 180ms ease;
    }
    .mode-btn.active {
      background: var(--active);
      border-color: var(--border-active);
    }
    .mode-text {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }
    .mode-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
      line-height: 1.25;
    }
    .mode-btn.active .mode-title { color: var(--gold-heading); }
    .mode-desc {
      font-size: 12px;
      color: var(--text-meta);
      font-variant-numeric: tabular-nums;
    }
    .mode-btn.active .mode-desc { color: var(--text-secondary); }

    .paper-mini {
      width: 26px;
      height: 38px;
      flex-shrink: 0;
      border-radius: 3px;
      background: var(--paper);
      padding: 2.5px;
      display: flex;
      gap: 2px;
    }
    .paper-single {
      width: 100%;
      height: 100%;
      border-radius: 1px;
      background: var(--paper-slot);
    }
    .paper-col {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .paper-cell {
      flex: 1;
      border-radius: 1px;
      background: var(--paper-slot);
    }

    .stage {
      position: relative;
      flex: 1;
      min-height: 380px;
      border-radius: 16px;
      background: var(--bg);
      border: 1px solid var(--border);
      padding: 28px 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 22px;
    }
    .crop {
      position: absolute;
      width: 16px;
      height: 16px;
      pointer-events: none;
    }
    .crop.tl { top: 14px; left: 14px; border-top: 1px solid rgba(214, 186, 115, 0.45); border-left: 1px solid rgba(214, 186, 115, 0.45); }
    .crop.tr { top: 14px; right: 14px; border-top: 1px solid rgba(214, 186, 115, 0.45); border-right: 1px solid rgba(214, 186, 115, 0.45); }
    .crop.bl { bottom: 14px; left: 14px; border-bottom: 1px solid rgba(214, 186, 115, 0.45); border-left: 1px solid rgba(214, 186, 115, 0.45); }
    .crop.br { bottom: 14px; right: 14px; border-bottom: 1px solid rgba(214, 186, 115, 0.45); border-right: 1px solid rgba(214, 186, 115, 0.45); }

    .stage-spec {
      font-size: 12px;
      letter-spacing: 0.04em;
      color: var(--text-meta);
      font-variant-numeric: tabular-nums;
    }

    .shutter-btn {
      position: relative;
      width: 184px;
      height: 184px;
      padding: 0;
      border: none;
      border-radius: 9999px;
      background: transparent;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }
    .shutter-btn:disabled {
      opacity: 0.42;
      cursor: not-allowed;
    }
    .shutter-dial-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
    .shutter-bezel {
      width: 148px;
      height: 148px;
      border-radius: 9999px;
      background: var(--surface-deep);
      border: 1.5px solid rgba(214, 186, 115, 0.62);
      display: flex;
      align-items: center;
      justify-content: center;
      transition: border-color 200ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .shutter-core {
      width: 122px;
      height: 122px;
      border-radius: 9999px;
      background: var(--gold);
      color: var(--bg);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.32) inset, 0 10px 24px rgba(5, 9, 18, 0.58);
      transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms ease;
    }
    .shutter-btn:not(:disabled):hover .shutter-bezel {
      border-color: rgba(214, 186, 115, 0.92);
    }
    .shutter-btn:not(:disabled):hover .shutter-core {
      background: var(--gold-hover);
    }
    .shutter-btn:not(:disabled):active .shutter-core {
      transform: scale(0.94);
    }
    .shutter-label {
      font-family: inherit;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }

    .feedback-group {
      text-align: center;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .feedback {
      margin: 0;
      min-height: 21px;
      font-size: 14px;
      font-weight: 500;
      color: var(--text);
    }
    .feedback-hint {
      margin: 0;
      font-size: 12px;
      color: var(--text-meta);
      font-variant-numeric: tabular-nums;
    }
    footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--text-meta);
      font-variant-numeric: tabular-nums;
      padding: 0 2px;
    }
  </style>
</head>
<body>
  <main>
    <header>
      <div class="brand">
        <h1>Magiczny Moment</h1>
        <p class="meta">Pilot LAN · :3000</p>
      </div>
      <div id="statusPill" class="pill-status">
        <span class="dot" aria-hidden="true"></span>
        <span id="statusText">Łączenie</span>
      </div>
    </header>

    <section class="mode-block" aria-label="Format wydruku">
      <div class="mode-head">
        <span class="mode-head-label">Format wydruku</span>
        <span id="formatMeta" class="mode-head-meta">1 ujęcie · 4×6 bez cięcia</span>
      </div>
      <div class="segmented">
        <button type="button" class="mode-btn active" data-layout="portrait_4x6">
          <span class="paper-mini" aria-hidden="true"><span class="paper-single"></span></span>
          <span class="mode-text">
            <span class="mode-title">Portret</span>
            <span class="mode-desc">10×15 cm</span>
          </span>
        </button>
        <button type="button" class="mode-btn" data-layout="strips_2x6">
          <span class="paper-mini" aria-hidden="true">
            <span class="paper-col"><span class="paper-cell"></span><span class="paper-cell"></span><span class="paper-cell"></span></span>
            <span class="paper-col"><span class="paper-cell"></span><span class="paper-cell"></span><span class="paper-cell"></span></span>
          </span>
          <span class="mode-text">
            <span class="mode-title">Dwa paski</span>
            <span class="mode-desc">5×15 ×2</span>
          </span>
        </button>
      </div>
    </section>

    <section class="stage">
      <span class="crop tl" aria-hidden="true"></span>
      <span class="crop tr" aria-hidden="true"></span>
      <span class="crop bl" aria-hidden="true"></span>
      <span class="crop br" aria-hidden="true"></span>

      <span class="stage-spec">EOS 1300D · 300 DPI</span>

      <button id="triggerBtn" type="button" class="shutter-btn" aria-label="Zrób zdjęcie">
        <svg class="shutter-dial-svg" viewBox="0 0 184 184" fill="none" aria-hidden="true">
          <circle cx="92" cy="92" r="90" stroke="#D6BA73" stroke-opacity="0.22" stroke-width="1" />
          <line x1="92" y1="2" x2="92" y2="9" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
          <line x1="92" y1="175" x2="92" y2="182" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
          <line x1="2" y1="92" x2="9" y2="92" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
          <line x1="175" y1="92" x2="182" y2="92" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
        </svg>
        <span class="shutter-bezel">
          <span class="shutter-core">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="14.31" y1="8" x2="20.05" y2="17.94" />
              <line x1="9.69" y1="8" x2="21.17" y2="8" />
              <line x1="7.38" y1="12" x2="13.12" y2="2.06" />
              <line x1="9.69" y1="16" x2="3.95" y2="6.06" />
              <line x1="14.31" y1="16" x2="2.83" y2="16" />
              <line x1="16.62" y1="12" x2="10.88" y2="21.94" />
            </svg>
            <span id="shutterLabel" class="shutter-label">Zrób zdjęcie</span>
          </span>
        </span>
      </button>

      <div class="feedback-group">
        <p id="feedback" class="feedback" role="status" aria-live="polite">Ustaw się przed obiektywem i dotknij spustu</p>
        <p class="feedback-hint">Odliczanie 4 · 3 · 2 · 1 pojawi się na ekranie budki</p>
      </div>
    </section>

    <footer>
      <span>Sieć lokalna Wi-Fi</span>
      <span>Bez internetu</span>
    </footer>
  </main>

  <script>
    let selectedLayout = "portrait_4x6";
    let kioskReady = false;
    const statusPill = document.getElementById("statusPill");
    const statusText = document.getElementById("statusText");
    const formatMeta = document.getElementById("formatMeta");
    const triggerBtn = document.getElementById("triggerBtn");
    const shutterLabel = document.getElementById("shutterLabel");
    const feedback = document.getElementById("feedback");
    const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

    function renderModes() {
      modeButtons.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.layout === selectedLayout);
      });
      formatMeta.textContent = selectedLayout === "strips_2x6"
        ? "3 ujęcia · 2×6 cięcie"
        : "1 ujęcie · 4×6 bez cięcia";
    }

    modeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedLayout = btn.dataset.layout;
        renderModes();
      });
    });

    async function refreshStatus() {
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        kioskReady = Boolean(data.ready);
        statusText.textContent = kioskReady ? "Gotowy" : "W trakcie";
        statusPill.className = "pill-status " + (kioskReady ? "ready" : "busy");
        shutterLabel.textContent = kioskReady ? "Zrób zdjęcie" : "Sesja trwa";
        triggerBtn.disabled = !kioskReady;
      } catch (_err) {
        kioskReady = false;
        statusText.textContent = "Offline";
        statusPill.className = "pill-status busy";
        shutterLabel.textContent = "Brak połączenia";
        triggerBtn.disabled = true;
      }
    }

    triggerBtn.addEventListener("click", async () => {
      if (!kioskReady) return;
      triggerBtn.disabled = true;
      shutterLabel.textContent = "Start…";
      feedback.textContent = "Wysyłanie sygnału startu";
      try {
        const res = await fetch("/api/trigger", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ layout: selectedLayout })
        });
        const data = await res.json();
        feedback.textContent = data.message || (res.ok ? "Spójrz w obiektyw" : "Nie można uruchomić sesji");
      } catch (_err) {
        feedback.textContent = "Błąd połączenia z serwerem LAN";
      } finally {
        await refreshStatus();
      }
    });

    renderModes();
    refreshStatus();
    setInterval(refreshStatus, 2000);
  </script>
</body>
</html>
"##;

#[cfg(test)]
mod tests {
    use super::*;

    async fn spawn_test_remote(
        shared: Arc<Mutex<RemoteState>>,
    ) -> (String, Arc<Mutex<Vec<RemoteTriggerPayload>>>) {
        let captured = Arc::new(Mutex::new(Vec::<RemoteTriggerPayload>::new()));
        let captured_clone = Arc::clone(&captured);

        let handler: TriggerHandler = Arc::new(move |payload| {
            let captured_inner = Arc::clone(&captured_clone);
            // Safe in unit tests: try_lock succeeds because test invokes sequentially.
            if let Ok(mut guard) = captured_inner.try_lock() {
                guard.push(payload);
            }
            Ok(())
        });

        let app = build_router(shared, handler);
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        (format!("http://{addr}"), captured)
    }

    #[tokio::test]
    async fn serves_mobile_page_and_triggers_when_kiosk_ready() {
        let shared = Arc::new(Mutex::new(RemoteState::new(REMOTE_PORT)));
        let (base_url, captured) = spawn_test_remote(Arc::clone(&shared)).await;
        let client = reqwest::Client::new();

        let html = client
            .get(format!("{base_url}/"))
            .send()
            .await
            .expect("GET / ok")
            .text()
            .await
            .expect("read html");
        assert!(html.contains("Zrób zdjęcie"));
        assert!(html.contains("Pilot LAN"));

        let status_body: RemoteApiStatus = serde_json::from_str(
            &client
                .get(format!("{base_url}/api/status"))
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
            .post(format!("{base_url}/api/trigger"))
            .header("content-type", "application/json")
            .body(r#"{"layout":"strips_2x6"}"#)
            .send()
            .await
            .expect("POST /api/trigger");
        assert_eq!(trigger_res.status(), StatusCode::OK);

        let events = captured.lock().await.clone();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].layout, PrintLayout::Strips2x6);

        // Rapid double-tap must immediately receive 409 Conflict because kiosk_ready was claimed atomically.
        let second_trigger = client
            .post(format!("{base_url}/api/trigger"))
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

        let (base_url, captured) = spawn_test_remote(shared).await;
        let client = reqwest::Client::new();

        let res = client
            .post(format!("{base_url}/api/trigger"))
            .header("content-type", "application/json")
            .body(r#"{"layout":"portrait_4x6"}"#)
            .send()
            .await
            .expect("POST /api/trigger");
        assert_eq!(res.status(), StatusCode::CONFLICT);
        assert!(captured.lock().await.is_empty());
    }
}
