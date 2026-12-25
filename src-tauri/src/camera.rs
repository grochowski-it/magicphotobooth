use std::time::Duration;

use serde::Serialize;

use crate::error::CommandError;

/// Frozen Snapshot v8 digiCamControl local HTTP server base URL.
/// Uses explicit IPv4 `127.0.0.1` instead of `localhost` to avoid Windows IPv6 `::1` 2-second fallback lag.
pub const DEFAULT_CAMERA_BASE_URL: &str = "http://127.0.0.1:5513";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(5);
const LIVEVIEW_START_TIMEOUT: Duration = Duration::from_secs(8);
const AF_TIMEOUT: Duration = Duration::from_secs(10);
const CAPTURE_TIMEOUT: Duration = Duration::from_secs(15);
const STATUS_TIMEOUT: Duration = Duration::from_secs(2);
const JPEG_SOI_PREFIX: [u8; 2] = [0xFF, 0xD8];

/// Readiness snapshot of the local digiCamControl HTTP server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraStatus {
    pub connected: bool,
    pub base_url: String,
    pub last_captured: Option<String>,
}

/// Async HTTP client for digiCamControl's local web server (`:5513`).
#[derive(Debug, Clone)]
pub struct CameraClient {
    http: reqwest::Client,
    base_url: String,
}

impl CameraClient {
    /// Creates a client bound to the given base URL (without trailing slash).
    pub fn new(base_url: impl Into<String>) -> Result<Self, CommandError> {
        let http = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .map_err(|err| CommandError::Internal(format!("failed to build http client: {err}")))?;

        let normalized = base_url.into().trim_end_matches('/').to_owned();
        Ok(Self {
            http,
            base_url: normalized,
        })
    }

    /// Probes the headless camera sidecar `/health` endpoint (returns `true` whenever the
    /// daemon process is up on `:5513`, even if the USB camera is currently unplugged).
    pub async fn is_daemon_alive(&self) -> bool {
        self.get_text("/health", STATUS_TIMEOUT).await.is_ok()
    }

    /// Requests graceful shutdown of the headless camera sidecar (`GET /shutdown`).
    pub async fn request_shutdown(&self) -> Result<(), CommandError> {
        let _ = self.get_text("/shutdown", STATUS_TIMEOUT).await?;
        Ok(())
    }

    /// Probes the local camera server without failing when the camera or daemon is offline.
    pub async fn check_status(&self) -> CameraStatus {
        match self
            .get_text("/?slc=get&param1=lastcaptured&param2=", STATUS_TIMEOUT)
            .await
        {
            Ok(raw) => {
                let trimmed = raw.trim();
                let last_captured = if trimmed.is_empty() || trimmed == "-" || trimmed == "?" {
                    None
                } else {
                    Some(trimmed.to_owned())
                };
                CameraStatus {
                    connected: true,
                    base_url: self.base_url.clone(),
                    last_captured,
                }
            }
            Err(_) => CameraStatus {
                connected: false,
                base_url: self.base_url.clone(),
                last_captured: None,
            },
        }
    }

    /// Opens Live View (`/?CMD=LiveViewWnd_Show`) and sends `All_Minimize` (no-op on WPD sidecar).
    pub async fn start_live_view(&self) -> Result<(), CommandError> {
        let _ = self
            .get_text("/?CMD=LiveViewWnd_Show", LIVEVIEW_START_TIMEOUT)
            .await?;
        let _ = self.minimize_windows().await;
        Ok(())
    }

    /// Fetches a single Live View JPEG frame (`/liveview.jpg`).
    pub async fn fetch_live_view_frame(&self) -> Result<Vec<u8>, CommandError> {
        self.get_jpeg("/liveview.jpg", COMMAND_TIMEOUT).await
    }

    /// Closes Live View in digiCamControl (`/?CMD=LiveViewWnd_Hide`).
    pub async fn stop_live_view(&self) -> Result<(), CommandError> {
        let _ = self
            .get_text("/?CMD=LiveViewWnd_Hide", COMMAND_TIMEOUT)
            .await?;
        Ok(())
    }

    /// Triggers shutter capture (`/?CMD=Capture` vs `CaptureNoAf`) and returns the newly saved
    /// filename reported directly by the WPD sidecar (or an empty string for legacy `"OK"` responses).
    pub async fn capture_with_af(&self, use_autofocus: bool) -> Result<String, CommandError> {
        let cmd = if use_autofocus {
            "/?CMD=Capture"
        } else {
            "/?CMD=CaptureNoAf"
        };
        let raw = self.get_text(cmd, CAPTURE_TIMEOUT).await?;
        let trimmed = raw.trim();
        if trimmed.is_empty()
            || trimmed.eq_ignore_ascii_case("OK")
            || trimmed == "-"
            || trimmed == "?"
        {
            Ok(String::new())
        } else {
            Ok(trimmed.to_owned())
        }
    }

    /// Triggers native Live View autofocus (`/?CMD=LiveView_Focus`) when lens switch is on `AF`.
    pub async fn autofocus(&self) -> Result<(), CommandError> {
        let _ = self.get_text("/?CMD=LiveView_Focus", AF_TIMEOUT).await?;
        Ok(())
    }

    /// Switches Canon EOS Live View AF system (`quick` | `live_face` | `manual`) over USB WPD.
    pub async fn set_af_mode(&self, mode: &str) -> Result<String, CommandError> {
        let normalized = mode.trim().to_ascii_lowercase();
        if !matches!(normalized.as_str(), "quick" | "live_face" | "manual") {
            return Err(CommandError::CameraRequestFailed(format!(
                "unsupported camera AF mode: {mode}"
            )));
        }
        let path = format!("/?CMD=SetAfMode&param1={normalized}");
        let body = self.get_text(&path, COMMAND_TIMEOUT).await?;
        let trimmed = body.trim();
        if matches!(trimmed, "quick" | "live_face" | "manual") {
            Ok(trimmed.to_owned())
        } else {
            Ok(normalized)
        }
    }

    /// Reads the last captured filename (`/?slc=get&param1=lastcaptured&param2=`).
    pub async fn last_captured(&self) -> Result<String, CommandError> {
        let body = self
            .get_text("/?slc=get&param1=lastcaptured&param2=", COMMAND_TIMEOUT)
            .await?;
        Ok(body.trim().to_owned())
    }

    /// Fetches the last captured preview JPEG (`/preview.jpg`).
    pub async fn fetch_preview(&self) -> Result<Vec<u8>, CommandError> {
        self.get_jpeg("/preview.jpg", COMMAND_TIMEOUT).await
    }

    /// Fetches the full-resolution captured JPEG (`/image/<basename>`) directly from
    /// digiCamControl's session directory, falling back to `/preview.jpg` if unavailable.
    pub async fn fetch_captured_image(&self, filename: &str) -> Result<Vec<u8>, CommandError> {
        if let Some(encoded) = sanitize_and_encode_filename(filename) {
            let path = format!("/image/{encoded}");
            if let Ok(bytes) = self.get_jpeg(&path, CAPTURE_TIMEOUT).await {
                return Ok(bytes);
            }
        }
        self.fetch_preview().await
    }

    /// Minimizes camera server windows (`/?CMD=All_Minimize` — no-op on headless WPD sidecar).
    pub async fn minimize_windows(&self) -> Result<(), CommandError> {
        let _ = self.get_text("/?CMD=All_Minimize", COMMAND_TIMEOUT).await?;
        Ok(())
    }

    async fn get_text(
        &self,
        path_and_query: &str,
        timeout: Duration,
    ) -> Result<String, CommandError> {
        let response = self.send_get(path_and_query, timeout).await?;
        response.text().await.map_err(|err| {
            CommandError::CameraRequestFailed(format!(
                "failed to read response body from {path_and_query}: {err}"
            ))
        })
    }

    async fn get_jpeg(&self, path: &str, timeout: Duration) -> Result<Vec<u8>, CommandError> {
        let response = self.send_get(path, timeout).await?;
        let bytes = response.bytes().await.map_err(|err| {
            CommandError::CameraRequestFailed(format!(
                "failed to read image bytes from {path}: {err}"
            ))
        })?;

        if bytes.len() < JPEG_SOI_PREFIX.len() || bytes[..2] != JPEG_SOI_PREFIX {
            return Err(CommandError::CameraRequestFailed(format!(
                "endpoint {path} did not return a valid JPEG payload ({} bytes)",
                bytes.len()
            )));
        }

        Ok(bytes.to_vec())
    }

    async fn send_get(
        &self,
        path_and_query: &str,
        timeout: Duration,
    ) -> Result<reqwest::Response, CommandError> {
        let url = format!("{}{}", self.base_url, path_and_query);
        let response = self
            .http
            .get(&url)
            .timeout(timeout)
            .send()
            .await
            .map_err(|err| {
                CommandError::CameraUnreachable(format!("could not reach {url}: {err}"))
            })?;

        if !response.status().is_success() {
            let status_code = response.status().as_u16();
            let body = response.text().await.unwrap_or_default();
            let detail = body.trim();
            let msg = if detail.is_empty() {
                format!("endpoint {path_and_query} returned HTTP {status_code}")
            } else {
                let short: String = detail.chars().take(240).collect();
                format!("endpoint {path_and_query} returned HTTP {status_code}: {short}")
            };
            return Err(CommandError::CameraRequestFailed(msg));
        }

        Ok(response)
    }
}

fn sanitize_and_encode_filename(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "-" || trimmed == "?" {
        return None;
    }
    let basename = trimmed.rsplit(['/', '\\']).next()?.trim();
    if basename.is_empty() || basename == "." || basename == ".." {
        return None;
    }

    let mut encoded = String::with_capacity(basename.len());
    for byte in basename.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(char::from(byte));
        } else {
            use std::fmt::Write;
            let _ = write!(&mut encoded, "%{byte:02X}");
        }
    }
    Some(encoded)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::Router;
    use axum::extract::{RawQuery, State};
    use axum::http::StatusCode;
    use axum::routing::get;
    use tokio::net::TcpListener;
    use tokio::sync::Mutex;

    use super::*;

    const MINIMAL_JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0xFF, 0xD9];

    async fn spawn_mock_dcc() -> (String, Arc<Mutex<Vec<String>>>) {
        let recorded = Arc::new(Mutex::new(Vec::<String>::new()));
        let state = Arc::clone(&recorded);

        let app = Router::new()
            .route(
                "/",
                get(
                    |State(log): State<Arc<Mutex<Vec<String>>>>, RawQuery(query): RawQuery| async move {
                        let q = query.unwrap_or_default();
                        log.lock().await.push(q.clone());
                        if q == "slc=get&param1=lastcaptured&param2=" {
                            (StatusCode::OK, "DSC_0042.JPG\r\n")
                        } else if q == "CMD=Capture" || q == "CMD=CaptureNoAf" {
                            (StatusCode::OK, "DSC_0042.JPG")
                        } else if let Some(mode) = q.strip_prefix("CMD=SetAfMode&param1=") {
                            match mode {
                                "quick" => (StatusCode::OK, "quick"),
                                "live_face" => (StatusCode::OK, "live_face"),
                                "manual" => (StatusCode::OK, "manual"),
                                _ => (StatusCode::BAD_REQUEST, "invalid AF mode"),
                            }
                        } else {
                            (StatusCode::OK, "OK")
                        }
                    },
                ),
            )
            .route("/liveview.jpg", get(|| async { (StatusCode::OK, MINIMAL_JPEG) }))
            .route("/preview.jpg", get(|| async { (StatusCode::OK, MINIMAL_JPEG) }))
            .route(
                "/image/DSC_0042.JPG",
                get(|| async {
                    (
                        StatusCode::OK,
                        &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0xAA, 0xBB, 0xFF, 0xD9][..],
                    )
                }),
            )
            .with_state(state);

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("ephemeral test listener should bind");
        let addr = listener
            .local_addr()
            .expect("ephemeral listener should have local addr");

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        (format!("http://{addr}"), recorded)
    }

    #[tokio::test]
    async fn exercises_all_snapshot_v8_digicamcontrol_endpoints() {
        let (base_url, recorded) = spawn_mock_dcc().await;
        let client = CameraClient::new(&base_url).expect("camera client builds");

        let status = client.check_status().await;
        assert!(status.connected);
        assert_eq!(status.last_captured.as_deref(), Some("DSC_0042.JPG"));

        client.start_live_view().await.expect("start_live_view ok");
        let lv = client
            .fetch_live_view_frame()
            .await
            .expect("liveview jpeg ok");
        assert_eq!(lv, MINIMAL_JPEG);

        client.stop_live_view().await.expect("stop_live_view ok");
        let captured_name = client.capture_with_af(false).await.expect("capture ok");
        assert_eq!(captured_name, "DSC_0042.JPG");

        let last = client.last_captured().await.expect("last_captured ok");
        assert_eq!(last, "DSC_0042.JPG");

        let preview = client.fetch_preview().await.expect("preview jpeg ok");
        assert_eq!(preview, MINIMAL_JPEG);

        let full_res = client
            .fetch_captured_image(r"C:\Photos\DSC_0042.JPG")
            .await
            .expect("full-res /image/<basename> ok");
        assert_eq!(full_res.len(), 10);

        let fallback = client
            .fetch_captured_image("MISSING_FILE.JPG")
            .await
            .expect("fallback to /preview.jpg ok");
        assert_eq!(fallback, MINIMAL_JPEG);

        client
            .minimize_windows()
            .await
            .expect("minimize_windows ok");

        assert_eq!(
            client.set_af_mode("quick").await.expect("set quick ok"),
            "quick"
        );
        assert_eq!(
            client
                .set_af_mode("live_face")
                .await
                .expect("set live_face ok"),
            "live_face"
        );
        assert_eq!(
            client.set_af_mode("manual").await.expect("set manual ok"),
            "manual"
        );
        let invalid_af = client
            .set_af_mode("invalid_mode")
            .await
            .expect_err("invalid AF mode must fail");
        assert!(matches!(invalid_af, CommandError::CameraRequestFailed(_)));

        let queries = recorded.lock().await.clone();
        assert_eq!(
            queries,
            vec![
                "slc=get&param1=lastcaptured&param2=",
                "CMD=LiveViewWnd_Show",
                "CMD=All_Minimize",
                "CMD=LiveViewWnd_Hide",
                "CMD=CaptureNoAf",
                "slc=get&param1=lastcaptured&param2=",
                "CMD=All_Minimize",
                "CMD=SetAfMode&param1=quick",
                "CMD=SetAfMode&param1=live_face",
                "CMD=SetAfMode&param1=manual",
            ]
        );
    }

    #[tokio::test]
    async fn rejects_non_jpeg_image_payloads() {
        let app = Router::new().route(
            "/liveview.jpg",
            get(|| async { (StatusCode::OK, "not-a-jpeg") }),
        );
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("ephemeral test listener should bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = CameraClient::new(format!("http://{addr}")).expect("client");
        let err = client
            .fetch_live_view_frame()
            .await
            .expect_err("non-jpeg should error");
        assert!(matches!(err, CommandError::CameraRequestFailed(_)));
    }

    #[tokio::test]
    async fn check_status_reports_disconnected_when_server_unreachable() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let unused_addr = listener.local_addr().expect("addr");
        drop(listener);

        let client = CameraClient::new(format!("http://{unused_addr}")).expect("client");
        let status = client.check_status().await;
        assert!(!status.connected);
        assert_eq!(status.last_captured, None);
    }
}
