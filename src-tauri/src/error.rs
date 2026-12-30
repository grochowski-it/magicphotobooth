use serde::Serialize;
use thiserror::Error;

/// Structured command error returned across the Tauri IPC bridge.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "snake_case")]
pub enum CommandError {
    /// Failed to connect to or communicate with digiCamControl on localhost:5513.
    #[error("camera unreachable: {0}")]
    CameraUnreachable(String),

    /// digiCamControl returned a non-success HTTP status or unexpected body.
    #[error("camera request failed: {0}")]
    CameraRequestFailed(String),

    /// Target DNP Hot Folder Print directory does not exist or is not accessible.
    #[error("invalid printer hot folder: {0}")]
    PrinterInvalidFolder(String),

    /// Invalid print payload (empty/corrupt JPEG or out-of-range copy count).
    #[error("invalid print input: {0}")]
    PrinterInvalidInput(String),

    /// Filesystem I/O failure while writing print copies to the hot folder or spooler.
    #[error("printer file write failed: {0}")]
    PrinterIo(String),

    /// Invalid archive filename, slot, or media payload.
    #[error("invalid archive input: {0}")]
    ArchiveInvalidInput(String),

    /// Filesystem I/O failure while reading or writing event archive / custom frames.
    #[error("archive I/O failed: {0}")]
    ArchiveIo(String),

    /// Invalid hotspot SSID or WPA2 passphrase configuration (`ADR-0007`).
    #[error("invalid hotspot configuration: {0}")]
    HotspotInvalidConfig(String),

    /// Windows Wi-Fi Direct SoftAP operation failed (`ADR-0007`).
    #[error("hotspot failed: {0}")]
    HotspotFailed(String),

    /// Unexpected runtime failure while handling a command.
    #[error("internal error: {0}")]
    Internal(String),
}
