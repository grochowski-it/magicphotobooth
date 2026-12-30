use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::CommandError;

/// Local HTTP base URL for the headless Canon WPD camera sidecar (`ADR-0005`).
/// Uses explicit IPv4 `127.0.0.1` instead of `localhost` to avoid Windows IPv6 `::1` 2-second fallback lag.
pub const DEFAULT_CAMERA_BASE_URL: &str = "http://127.0.0.1:5513";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(5);
const LIVEVIEW_START_TIMEOUT: Duration = Duration::from_secs(10);
const AF_TIMEOUT: Duration = Duration::from_secs(10);
const CAPTURE_TIMEOUT: Duration = Duration::from_secs(15);
const STATUS_TIMEOUT: Duration = Duration::from_secs(2);
const JPEG_SOI_PREFIX: [u8; 2] = [0xFF, 0xD8];

/// Severity level for deterministic camera focus/exposure preflight checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CameraPreflightSeverity {
    Error,
    Warn,
}

/// Operator-facing warning computed from Canon EOS sidecar `/health` telemetry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraPreflightWarning {
    pub code: String,
    pub severity: CameraPreflightSeverity,
    pub message: String,
    pub action: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SidecarHealthPayload {
    #[serde(default)]
    connected: bool,
    #[serde(default)]
    model: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_battery")]
    battery: Option<String>,
    #[serde(default)]
    af_mode: Option<String>,
    #[serde(default)]
    effective_af_system: Option<String>,
    #[serde(default)]
    af_apply_error: Option<String>,
    #[serde(default)]
    ae_mode_code: Option<u32>,
    #[serde(default)]
    ae_mode_label: Option<String>,
    #[serde(default)]
    is_basic_zone: Option<bool>,
    #[serde(default)]
    shutter_speed: Option<String>,
    #[serde(default)]
    shutter_speed_us: Option<u64>,
    #[serde(default)]
    shutter_source: Option<String>,
    #[serde(default)]
    aperture: Option<String>,
    #[serde(default)]
    iso: Option<u32>,
    #[serde(default)]
    exposure_compensation: Option<String>,
    #[serde(default)]
    lens_manual_focus: Option<bool>,
    #[serde(default)]
    last_af_in_focus: Option<bool>,
    #[serde(default)]
    last_af_elapsed_ms: Option<u64>,
    #[serde(default)]
    last_captured: Option<String>,
    #[serde(default)]
    last_error: Option<String>,
}

/// Readiness & exposure/focus preflight snapshot of the local camera server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraStatus {
    pub connected: bool,
    pub base_url: String,
    pub last_captured: Option<String>,
    pub last_error: Option<String>,
    pub model: Option<String>,
    pub battery: Option<String>,
    pub ae_mode: Option<String>,
    pub is_basic_zone: Option<bool>,
    pub shutter_speed: Option<String>,
    pub shutter_speed_us: Option<u64>,
    pub shutter_source: Option<String>,
    pub aperture: Option<String>,
    pub iso: Option<u32>,
    pub exposure_compensation: Option<String>,
    pub lens_manual_focus: Option<bool>,
    pub af_mode: Option<String>,
    pub effective_af_system: Option<String>,
    pub af_apply_error: Option<String>,
    pub last_af_in_focus: Option<bool>,
    pub last_af_elapsed_ms: Option<u64>,
    pub warnings: Vec<CameraPreflightWarning>,
}

impl CameraStatus {
    fn empty(
        connected: bool,
        base_url: String,
        last_captured: Option<String>,
        last_error: Option<String>,
    ) -> Self {
        Self {
            connected,
            base_url,
            last_captured,
            last_error,
            model: None,
            battery: None,
            ae_mode: None,
            is_basic_zone: None,
            shutter_speed: None,
            shutter_speed_us: None,
            shutter_source: None,
            aperture: None,
            iso: None,
            exposure_compensation: None,
            lens_manual_focus: None,
            af_mode: None,
            effective_af_system: None,
            af_apply_error: None,
            last_af_in_focus: None,
            last_af_elapsed_ms: None,
            warnings: Vec::new(),
        }
    }

    fn from_health_payload(base_url: String, payload: SidecarHealthPayload) -> Self {
        let ae_mode = clean_optional_text(payload.ae_mode_label)
            .or_else(|| payload.ae_mode_code.map(|code| format!("0x{code:02X}")));
        let mut status = Self {
            connected: payload.connected,
            base_url,
            last_captured: clean_last_captured(payload.last_captured.as_deref()),
            last_error: clean_optional_text(payload.last_error),
            model: clean_optional_text(payload.model),
            battery: clean_optional_text(payload.battery),
            ae_mode,
            is_basic_zone: payload.is_basic_zone,
            shutter_speed: clean_optional_text(payload.shutter_speed),
            shutter_speed_us: payload.shutter_speed_us,
            shutter_source: clean_optional_text(payload.shutter_source),
            aperture: clean_optional_text(payload.aperture),
            iso: payload.iso,
            exposure_compensation: clean_optional_text(payload.exposure_compensation),
            lens_manual_focus: payload.lens_manual_focus,
            af_mode: clean_optional_text(payload.af_mode),
            effective_af_system: clean_optional_text(payload.effective_af_system),
            af_apply_error: clean_optional_text(payload.af_apply_error),
            last_af_in_focus: payload.last_af_in_focus,
            last_af_elapsed_ms: payload.last_af_elapsed_ms,
            warnings: Vec::new(),
        };
        status.warnings = evaluate_camera_preflight(&status);
        status
    }
}

/// Evaluates deterministic exposure and autofocus preflight checks for a connected camera.
pub fn evaluate_camera_preflight(status: &CameraStatus) -> Vec<CameraPreflightWarning> {
    if !status.connected {
        return Vec::new();
    }

    let mut warnings = Vec::new();

    if status.is_basic_zone == Some(true) {
        let ae = status.ae_mode.as_deref().unwrap_or("Auto");
        warnings.push(CameraPreflightWarning {
            code: "basic_zone_dial".to_owned(),
            severity: CameraPreflightSeverity::Warn,
            message: format!(
                "Tryb Auto/Easy ({ae}) blokuje część automatycznej konfiguracji aparatu po USB."
            ),
            action: "Dla barów LED ustaw pokrętło Canona na P (Program AE) — aparat sam dobierze jasność, otworzy obiektyw i włączy Portrait + ISO Auto."
                .to_owned(),
        });
    }

    if let Some(us) = status.shutter_speed_us {
        if us > 25_000 {
            let speed = status
                .shutter_speed
                .as_deref()
                .map(str::to_owned)
                .unwrap_or_else(|| format_shutter_us_fallback(us));
            warnings.push(CameraPreflightWarning {
                code: "slow_shutter".to_owned(),
                severity: CameraPreflightSeverity::Error,
                message: format!(
                    "Czas migawki {speed} — wysokie ryzyko rozmazania poruszających się gości!"
                ),
                action: "Doświetl twarze barami LED (lub ustaw ogniskową bliżej 18–24 mm na trybie P), aby migawka skróciła się do co najmniej 1/60 s."
                    .to_owned(),
            });
        } else if us > 17_000 {
            let speed = status
                .shutter_speed
                .as_deref()
                .map(str::to_owned)
                .unwrap_or_else(|| format_shutter_us_fallback(us));
            warnings.push(CameraPreflightWarning {
                code: "slow_shutter".to_owned(),
                severity: CameraPreflightSeverity::Warn,
                message: format!("Czas migawki {speed} — lekkie ryzyko poruszenia gości."),
                action:
                    "Zwiększ moc / przysuń bary LED albo zejdź ogniskową bliżej 18–24 mm (tryb P)."
                        .to_owned(),
            });
        }
    }

    if let Some(err) = status
        .af_apply_error
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        warnings.push(CameraPreflightWarning {
            code: "af_mode_rejected".to_owned(),
            severity: CameraPreflightSeverity::Error,
            message: format!("Korpus odrzucił zmianę trybu AF: {err}"),
            action: "Sprawdź pokrętło trybów (P/Av/Tv/M) i przełącznik AF na obiektywie."
                .to_owned(),
        });
    }

    let is_manual_panel_mode = status.af_mode.as_deref() == Some("manual");

    if status.lens_manual_focus == Some(true) && !is_manual_panel_mode {
        warnings.push(CameraPreflightWarning {
            code: "lens_manual_focus".to_owned(),
            severity: CameraPreflightSeverity::Warn,
            message: "Przełącznik na obiektywie stoi w pozycji MF (ręczne ostrzenie)."
                .to_owned(),
            action: "Przełącz suwak na tubusie obiektywu w pozycję AF, aby aparat ostrzył automatycznie."
                .to_owned(),
        });
    }

    if status.last_af_in_focus == Some(false) && !is_manual_panel_mode {
        warnings.push(CameraPreflightWarning {
            code: "af_missed_focus".to_owned(),
            severity: CameraPreflightSeverity::Warn,
            message: "Ostatni autofokus nie potwierdził ostrości (timeout).".to_owned(),
            action:
                "Doświetl twarze gości barami LED i sprawdź, czy goście stoją w odległości min. 1 m od obiektywu."
                    .to_owned(),
        });
    }

    warnings
}

fn deserialize_optional_battery<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum BatteryValue {
        Unsigned(u64),
        Signed(i64),
        Text(String),
    }

    let raw = Option::<BatteryValue>::deserialize(deserializer)?;
    Ok(match raw {
        None => None,
        Some(BatteryValue::Unsigned(n)) => Some(format!("{n}%")),
        Some(BatteryValue::Signed(n)) if n >= 0 => Some(format!("{n}%")),
        Some(BatteryValue::Signed(_)) => None,
        Some(BatteryValue::Text(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_owned())
            }
        }
    })
}

fn clean_optional_text(raw: Option<String>) -> Option<String> {
    raw.and_then(|value| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_owned())
        }
    })
}

fn clean_last_captured(raw: Option<&str>) -> Option<String> {
    raw.and_then(|value| {
        let trimmed = value.trim();
        if trimmed.is_empty() || trimmed == "-" || trimmed == "?" {
            None
        } else {
            Some(trimmed.to_owned())
        }
    })
}

fn format_shutter_us_fallback(us: u64) -> String {
    if us >= 1_000_000 {
        let secs = us as f64 / 1_000_000.0;
        format!("{secs:.1} s")
    } else if let Some(denom) = us
        .saturating_div(2)
        .saturating_add(1_000_000)
        .checked_div(us)
    {
        format!("1/{denom} s")
    } else {
        "nieznany".to_owned()
    }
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

    /// Probes the local camera sidecar `/health` endpoint without failing when offline.
    pub async fn check_status(&self) -> CameraStatus {
        match self.get_text("/health", STATUS_TIMEOUT).await {
            Ok(raw_health) => match serde_json::from_str::<SidecarHealthPayload>(&raw_health) {
                Ok(payload) => CameraStatus::from_health_payload(self.base_url.clone(), payload),
                Err(err) => {
                    log::warn!("camera /health returned invalid JSON: {err}");
                    CameraStatus::empty(
                        false,
                        self.base_url.clone(),
                        None,
                        Some(format!("Invalid sidecar /health JSON: {err}")),
                    )
                }
            },
            Err(CommandError::CameraUnreachable(msg)) => {
                CameraStatus::empty(false, self.base_url.clone(), None, Some(msg))
            }
            Err(err) => {
                log::warn!("camera /health request failed: {err}");
                CameraStatus::empty(false, self.base_url.clone(), None, Some(err.to_string()))
            }
        }
    }

    /// Opens Live View (`/?CMD=LiveViewWnd_Show`) on the headless WPD sidecar.
    pub async fn start_live_view(&self) -> Result<(), CommandError> {
        let _ = self
            .get_text("/?CMD=LiveViewWnd_Show", LIVEVIEW_START_TIMEOUT)
            .await?;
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

    /// Sets Canon EOS shutter speed (`Tv`, e.g. `1/40`, `1/60`, `1/80`, `1/125`) over USB WPD.
    pub async fn set_tv(&self, tv: &str) -> Result<String, CommandError> {
        let normalized = tv.trim().to_ascii_lowercase();
        if !matches!(
            normalized.as_str(),
            "1/30" | "1/40" | "1/50" | "1/60" | "1/80" | "1/100" | "1/125" | "1/160" | "1/200"
        ) {
            return Err(CommandError::CameraRequestFailed(format!(
                "unsupported camera shutter speed: {tv}"
            )));
        }
        let encoded = normalized.replace('/', "%2F");
        let path = format!("/?CMD=SetTv&param1={encoded}");
        let body = self.get_text(&path, COMMAND_TIMEOUT).await?;
        let trimmed = body.trim();
        if trimmed.is_empty() {
            Ok(normalized)
        } else {
            Ok(trimmed.to_owned())
        }
    }

    /// Sets Canon EOS ISO sensitivity (`auto` | `100`..`6400`) over USB WPD.
    pub async fn set_iso(&self, iso: &str) -> Result<String, CommandError> {
        let normalized = iso.trim().to_ascii_lowercase();
        if !matches!(
            normalized.as_str(),
            "auto" | "100" | "200" | "400" | "800" | "1600" | "3200" | "6400"
        ) {
            return Err(CommandError::CameraRequestFailed(format!(
                "unsupported camera ISO value: {iso}"
            )));
        }
        let path = format!("/?CMD=SetIso&param1={normalized}");
        let body = self.get_text(&path, COMMAND_TIMEOUT).await?;
        let trimmed = body.trim();
        if trimmed.is_empty() {
            Ok(normalized)
        } else {
            Ok(trimmed.to_owned())
        }
    }

    /// Sets Canon EOS Exposure Compensation (`0xD104`, `-2.0`..`+2.0` in 1/3 EV steps) over USB WPD.
    pub async fn set_ev(&self, ev: &str) -> Result<String, CommandError> {
        let normalized = ev.trim().replace(',', ".");
        let canonical = match normalized.as_str() {
            "-2" | "-2.0" => "-2.0",
            "-1.7" => "-1.7",
            "-1.3" => "-1.3",
            "-1" | "-1.0" => "-1.0",
            "-0.7" => "-0.7",
            "-0.3" => "-0.3",
            "0" | "0.0" | "+0" | "+0.0" => "0",
            "0.3" | "+0.3" => "+0.3",
            "0.7" | "+0.7" => "+0.7",
            "1" | "1.0" | "+1" | "+1.0" => "+1.0",
            "1.3" | "+1.3" => "+1.3",
            "1.7" | "+1.7" => "+1.7",
            "2" | "2.0" | "+2" | "+2.0" => "+2.0",
            _ => {
                return Err(CommandError::CameraRequestFailed(format!(
                    "unsupported camera exposure compensation: {ev}"
                )));
            }
        };
        let encoded = canonical.replace('+', "%2B");
        let path = format!("/?CMD=SetEv&param1={encoded}");
        let body = self.get_text(&path, COMMAND_TIMEOUT).await?;
        let trimmed = body.trim();
        if trimmed.is_empty() {
            Ok(canonical.to_owned())
        } else {
            Ok(trimmed.to_owned())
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

    /// Fetches the full-resolution captured JPEG (`/image/<basename>`) directly from the sidecar.
    /// Never silently substitutes `/preview.jpg` on failure so a previous guest's photo can never
    /// overwrite or be printed in place of the current shot.
    pub async fn fetch_captured_image(&self, filename: &str) -> Result<Vec<u8>, CommandError> {
        let encoded = sanitize_and_encode_filename(filename).ok_or_else(|| {
            CommandError::CameraRequestFailed(format!(
                "invalid captured filename requested: '{filename}'"
            ))
        })?;
        let path = format!("/image/{encoded}");
        self.get_jpeg(&path, CAPTURE_TIMEOUT).await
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
            .route(
                "/health",
                get(|| async {
                    (
                        StatusCode::OK,
                        r#"{"connected":true,"model":"Canon EOS 1300D","lastCaptured":"DSC_0042.JPG"}"#,
                    )
                }),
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

        let missing_err = client
            .fetch_captured_image("MISSING_FILE.JPG")
            .await
            .expect_err("missing captured file must error instead of substituting /preview.jpg");
        assert!(matches!(missing_err, CommandError::CameraRequestFailed(_)));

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
                "CMD=LiveViewWnd_Show",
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
        assert!(status.warnings.is_empty());
    }

    #[test]
    fn preflight_flags_basic_zone_slow_shutter_rejected_af_lens_mf_and_missed_focus() {
        let mut problematic =
            CameraStatus::empty(true, DEFAULT_CAMERA_BASE_URL.to_owned(), None, None);
        problematic.ae_mode = Some("Flash Off".to_owned());
        problematic.is_basic_zone = Some(true);
        problematic.shutter_speed = Some("1/15 s".to_owned());
        problematic.shutter_speed_us = Some(66_667);
        problematic.af_mode = Some("live_face".to_owned());
        problematic.af_apply_error = Some("PTP 0x2019 DeviceBusy".to_owned());
        problematic.lens_manual_focus = Some(true);
        problematic.last_af_in_focus = Some(false);

        let warnings = evaluate_camera_preflight(&problematic);
        assert_eq!(warnings.len(), 5);
        assert_eq!(warnings[0].code, "basic_zone_dial");
        assert_eq!(warnings[0].severity, CameraPreflightSeverity::Warn);
        assert!(warnings[0].message.contains("Flash Off"));
        assert!(warnings[0].action.contains("LED"));

        assert_eq!(warnings[1].code, "slow_shutter");
        assert_eq!(warnings[1].severity, CameraPreflightSeverity::Error);
        assert!(warnings[1].message.contains("1/15 s"));
        assert!(warnings[1].message.contains("wysokie ryzyko rozmazania"));
        assert!(warnings[1].action.contains("LED"));

        assert_eq!(warnings[2].code, "af_mode_rejected");
        assert_eq!(warnings[2].severity, CameraPreflightSeverity::Error);
        assert!(warnings[2].message.contains("PTP 0x2019 DeviceBusy"));

        assert_eq!(warnings[3].code, "lens_manual_focus");
        assert_eq!(warnings[3].severity, CameraPreflightSeverity::Warn);

        assert_eq!(warnings[4].code, "af_missed_focus");
        assert_eq!(warnings[4].severity, CameraPreflightSeverity::Warn);

        // LED-only green threshold: 1/60 s (16_667 us <= 17_000 us) produces zero warnings.
        let mut ok_shutter =
            CameraStatus::empty(true, DEFAULT_CAMERA_BASE_URL.to_owned(), None, None);
        ok_shutter.shutter_speed = Some("1/60 s".to_owned());
        ok_shutter.shutter_speed_us = Some(16_667);
        assert!(evaluate_camera_preflight(&ok_shutter).is_empty());

        // Borderline slow shutter (1/50 s = 20_000 us, between 17_000 and 25_000 us) produces Warn.
        let mut warn_shutter =
            CameraStatus::empty(true, DEFAULT_CAMERA_BASE_URL.to_owned(), None, None);
        warn_shutter.shutter_speed = Some("1/50 s".to_owned());
        warn_shutter.shutter_speed_us = Some(20_000);
        let warn_only = evaluate_camera_preflight(&warn_shutter);
        assert_eq!(warn_only.len(), 1);
        assert_eq!(warn_only[0].code, "slow_shutter");
        assert_eq!(warn_only[0].severity, CameraPreflightSeverity::Warn);
        assert!(warn_only[0].message.contains("1/50 s"));
        assert!(warn_only[0].action.contains("LED"));

        // Clearly slow shutter (1/30 s = 33_333 us > 25_000 us) produces Error.
        let mut err_shutter =
            CameraStatus::empty(true, DEFAULT_CAMERA_BASE_URL.to_owned(), None, None);
        err_shutter.shutter_speed = Some("1/30 s".to_owned());
        err_shutter.shutter_speed_us = Some(33_333);
        let err_only = evaluate_camera_preflight(&err_shutter);
        assert_eq!(err_only.len(), 1);
        assert_eq!(err_only[0].code, "slow_shutter");
        assert_eq!(err_only[0].severity, CameraPreflightSeverity::Error);
        assert!(err_only[0].message.contains("1/30 s"));

        // Clean creative-zone setup (Tv, 1/80 s, AF OK) yields zero warnings.
        let mut clean = CameraStatus::empty(true, DEFAULT_CAMERA_BASE_URL.to_owned(), None, None);
        clean.ae_mode = Some("Tv".to_owned());
        clean.is_basic_zone = Some(false);
        clean.shutter_speed = Some("1/80 s".to_owned());
        clean.shutter_speed_us = Some(12_500);
        clean.af_mode = Some("quick".to_owned());
        clean.lens_manual_focus = Some(false);
        clean.last_af_in_focus = Some(true);
        assert!(evaluate_camera_preflight(&clean).is_empty());

        // Intentional panel `manual` mode must NOT produce false lens_manual_focus or af_missed_focus.
        let mut manual_ok = clean.clone();
        manual_ok.af_mode = Some("manual".to_owned());
        manual_ok.lens_manual_focus = Some(true);
        manual_ok.last_af_in_focus = Some(false);
        assert!(evaluate_camera_preflight(&manual_ok).is_empty());

        // Disconnected camera yields zero preflight warnings.
        let mut offline = problematic;
        offline.connected = false;
        assert!(evaluate_camera_preflight(&offline).is_empty());
    }

    #[tokio::test]
    async fn check_status_parses_rich_health_telemetry_and_evaluates_warnings() {
        let health_json = r#"{
            "connected": true,
            "model": "Canon EOS 1300D",
            "battery": 85,
            "afMode": "live_face",
            "effectiveAfSystem": "Live+Face",
            "afApplyError": null,
            "aeModeCode": 7,
            "aeModeLabel": "Flash Off",
            "isBasicZone": true,
            "shutterSpeed": "1/15 s",
            "shutterSpeedUs": 66667,
            "shutterSource": "exif",
            "aperture": "f/5.6",
            "iso": 800,
            "lensManualFocus": false,
            "lastAfInFocus": true,
            "lastAfElapsedMs": 420,
            "lastCaptured": "IMG_0099.JPG",
            "lastError": null
        }"#;

        let app = Router::new().route(
            "/health",
            get(move || async move { (StatusCode::OK, health_json) }),
        );
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("ephemeral test listener should bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = CameraClient::new(format!("http://{addr}")).expect("client");
        let status = client.check_status().await;

        assert!(status.connected);
        assert_eq!(status.model.as_deref(), Some("Canon EOS 1300D"));
        assert_eq!(status.battery.as_deref(), Some("85%"));
        assert_eq!(status.ae_mode.as_deref(), Some("Flash Off"));
        assert_eq!(status.is_basic_zone, Some(true));
        assert_eq!(status.shutter_speed.as_deref(), Some("1/15 s"));
        assert_eq!(status.shutter_speed_us, Some(66_667));
        assert_eq!(status.shutter_source.as_deref(), Some("exif"));
        assert_eq!(status.aperture.as_deref(), Some("f/5.6"));
        assert_eq!(status.iso, Some(800));
        assert_eq!(status.lens_manual_focus, Some(false));
        assert_eq!(status.af_mode.as_deref(), Some("live_face"));
        assert_eq!(status.effective_af_system.as_deref(), Some("Live+Face"));
        assert_eq!(status.af_apply_error, None);
        assert_eq!(status.last_af_in_focus, Some(true));
        assert_eq!(status.last_af_elapsed_ms, Some(420));
        assert_eq!(status.last_captured.as_deref(), Some("IMG_0099.JPG"));

        let codes: Vec<(&str, CameraPreflightSeverity)> = status
            .warnings
            .iter()
            .map(|w| (w.code.as_str(), w.severity))
            .collect();
        assert_eq!(
            codes,
            vec![
                ("basic_zone_dial", CameraPreflightSeverity::Warn),
                ("slow_shutter", CameraPreflightSeverity::Error),
            ]
        );
    }

    #[test]
    fn health_payload_deserializes_battery_from_integer_string_and_null() {
        let int_payload: SidecarHealthPayload =
            serde_json::from_str(r#"{"connected":true,"battery":85}"#)
                .expect("numeric battery parses");
        assert_eq!(int_payload.battery.as_deref(), Some("85%"));

        let str_payload: SidecarHealthPayload =
            serde_json::from_str(r#"{"connected":true,"battery":"75%"}"#)
                .expect("string battery parses");
        assert_eq!(str_payload.battery.as_deref(), Some("75%"));

        let null_payload: SidecarHealthPayload =
            serde_json::from_str(r#"{"connected":true,"battery":null}"#)
                .expect("null battery parses");
        assert_eq!(null_payload.battery, None);
    }
}
