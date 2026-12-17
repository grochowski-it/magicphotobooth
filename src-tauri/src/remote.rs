use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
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

/// Detects the preferred outbound LAN IPv4 address via OS routing table without sending packets.
pub fn detect_local_ipv4() -> Ipv4Addr {
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) else {
        return Ipv4Addr::LOCALHOST;
    };
    if socket.connect("192.0.2.1:80").is_err() {
        return Ipv4Addr::LOCALHOST;
    }
    match socket.local_addr() {
        Ok(SocketAddr::V4(v4)) if !v4.ip().is_unspecified() => *v4.ip(),
        _ => Ipv4Addr::LOCALHOST,
    }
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
        }
        (guard.kiosk_ready, layout)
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
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(TriggerResponse {
                ok: false,
                layout: effective_layout,
                message: format!("Nie udało się uruchomić sesji: {err}"),
            }),
        ),
    }
}

fn current_unix_ms() -> u64 {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    u64::try_from(millis).unwrap_or(u64::MAX)
}

const MOBILE_REMOTE_HTML: &str = r#"<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Magiczny Moment — Pilot LAN</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0E1729;
      --surface: #162033;
      --muted: #1F2B42;
      --border: rgba(214, 186, 115, 0.2);
      --gold: #D6BA73;
      --gold-heading: #DFC88A;
      --text: #F1EFEA;
      --text-muted: #B6B9C2;
      --ok: #4CC38A;
      --ok-bg: #102422;
      --err: #E5484D;
      --err-bg: #2A1520;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      background: var(--bg);
      color: var(--text);
      font-family: Lora, Georgia, "Times New Roman", serif;
      display: flex;
      justify-content: center;
      padding: 20px;
    }
    main {
      width: 100%;
      max-width: 420px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    header {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-top: 8px;
    }
    h1 {
      margin: 0;
      font-size: 28px;
      font-weight: 600;
      color: var(--gold-heading);
    }
    .meta {
      margin: 0;
      font-size: 14px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
    .pill-status {
      align-self: flex-start;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 16px;
      border-radius: 9999px;
      font-size: 14px;
      font-weight: 600;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text-muted);
    }
    .pill-status.ready {
      background: var(--ok-bg);
      color: var(--ok);
      border-color: rgba(76, 195, 138, 0.35);
    }
    .pill-status.busy {
      background: var(--err-bg);
      color: var(--err);
      border-color: rgba(229, 72, 77, 0.35);
    }
    .modes {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .mode-btn {
      width: 100%;
      min-height: 68px;
      padding: 14px 24px;
      border-radius: 9999px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-family: inherit;
      text-align: left;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 2px;
      cursor: pointer;
    }
    .mode-btn.active {
      border-color: var(--gold);
      background: var(--muted);
    }
    .mode-title {
      font-size: 18px;
      font-weight: 600;
      color: var(--text);
    }
    .mode-desc {
      font-size: 13px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
    .trigger-btn {
      width: 100%;
      min-height: 128px;
      border-radius: 9999px;
      border: none;
      background: var(--gold);
      color: var(--bg);
      font-family: inherit;
      font-size: 26px;
      font-weight: 700;
      letter-spacing: 0.04em;
      cursor: pointer;
    }
    .trigger-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .feedback {
      min-height: 24px;
      margin: 0;
      text-align: center;
      font-size: 15px;
      color: var(--text-muted);
    }
    .card-info {
      margin-top: auto;
      padding: 16px 20px;
      border-radius: 20px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-size: 14px;
      color: var(--text-muted);
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Magiczny Moment</h1>
      <p class="meta">Pilot LAN · port 3000</p>
      <div id="statusPill" class="pill-status">Sprawdzanie kiosku</div>
    </header>

    <section class="modes" aria-label="Wybór formatu">
      <button type="button" class="mode-btn active" data-layout="portrait_4x6">
        <span class="mode-title">Portret 10×15</span>
        <span class="mode-desc">1 ujęcie · 4x6 Default · bez cięcia</span>
      </button>
      <button type="button" class="mode-btn" data-layout="strips_2x6">
        <span class="mode-title">Dwa paski 5×15 (x2)</span>
        <span class="mode-desc">3 ujęcia · 2x6 Default (DriverCut)</span>
      </button>
    </section>

    <button id="triggerBtn" type="button" class="trigger-btn">START SESJI</button>
    <p id="feedback" class="feedback" role="status" aria-live="polite"></p>

    <section class="card-info">
      Ustaw się przed obiektywem, wybierz format i naciśnij START SESJI. Kiosk natychmiast uruchomi podgląd i odliczanie.
    </section>
  </main>

  <script>
    let selectedLayout = "portrait_4x6";
    let kioskReady = false;
    const statusPill = document.getElementById("statusPill");
    const triggerBtn = document.getElementById("triggerBtn");
    const feedback = document.getElementById("feedback");
    const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

    function renderModes() {
      modeButtons.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.layout === selectedLayout);
      });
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
        statusPill.textContent = kioskReady ? "Kiosk gotowy" : "Sesja w toku";
        statusPill.className = "pill-status " + (kioskReady ? "ready" : "busy");
        triggerBtn.disabled = !kioskReady;
      } catch (_err) {
        kioskReady = false;
        statusPill.textContent = "Brak połączenia z kioskiem";
        statusPill.className = "pill-status busy";
        triggerBtn.disabled = true;
      }
    }

    triggerBtn.addEventListener("click", async () => {
      if (!kioskReady) return;
      triggerBtn.disabled = true;
      feedback.textContent = "Wysyłanie sygnału startu";
      try {
        const res = await fetch("/api/trigger", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ layout: selectedLayout })
        });
        const data = await res.json();
        feedback.textContent = data.message || (res.ok ? "Sesja uruchomiona" : "Nie można uruchomić sesji");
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
"#;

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
        assert!(html.contains("START SESJI"));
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
