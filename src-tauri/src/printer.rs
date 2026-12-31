use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::CommandError;

/// Default Windows spooler queue name for DNP DS-RX1HS direct ZERO-GUI printing (`ADR-0004`).
pub const DEFAULT_PRINTER_QUEUE_NAME: &str = "DS-RX1";

/// Maximum number of copies allowed in a single print submission.
pub const MAX_COPIES: u8 = 6;

/// Default Windows DNP Hot Folder Print v3.4.60 path for Scenario 1 (`15x10` landscape, no cut).
pub const DEFAULT_HFP_4X6_DIR: &str = r"C:\DNP\HotFolderPrint\Prints\s4x6";

/// Default Windows DNP Hot Folder Print v3.4.60 path for Scenario 2 (`5x15` dual strips, auto-cut `CutterMode: 120`).
pub const DEFAULT_HFP_2X6_DIR: &str = r"C:\DNP\HotFolderPrint\Prints\s6x2_2";

const JPEG_MAGIC_PREFIX: [u8; 3] = [0xFF, 0xD8, 0xFF];
const INSPECT_TIMEOUT: Duration = Duration::from_secs(5);
const DIRECT_PRINT_TIMEOUT: Duration = Duration::from_secs(30);
const TFSM_MAGIC: [u8; 8] = [0x7C, 0x00, 0x00, 0x00, b'T', b'F', b'S', b'M'];
const TFSM_STRUCT_LEN: usize = 0x7C;
const TFSM_CUTTER_OFFSET: usize = 0x78;
const DEVMODEW_DMSIZE_OFFSET: usize = 68;
/// DNP DS-RX1 / DS-RX1HS firmware reports `MQTY` and `MQTY_DEFAULT` with a +50 print offset
/// (e.g. `MDEF0750` = 700-print 4×6 roll, `MQTY0050` = 0 prints remaining).
const DNP_RX1_MEDIA_OFFSET: u32 = 50;
/// Total wall-clock budget for a full 5-command DNP USBPRINT telemetry session (well under 5 s inspect timeout).
const USBPRINT_SESSION_BUDGET: Duration = Duration::from_millis(2500);

/// Serializes Win32 USBPRINT raw telemetry I/O against direct GDI printing (`spawn_blocking` only, never held across `.await`).
static USBPRINT_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LAST_DNP_TELEMETRY: OnceLock<Mutex<Option<DnpUsbTelemetry>>> = OnceLock::new();

fn usbprint_io_lock() -> &'static Mutex<()> {
    USBPRINT_IO_LOCK.get_or_init(|| Mutex::new(()))
}

fn last_telemetry_store() -> &'static Mutex<Option<DnpUsbTelemetry>> {
    LAST_DNP_TELEMETRY.get_or_init(|| Mutex::new(None))
}

fn read_cached_telemetry() -> Option<DnpUsbTelemetry> {
    last_telemetry_store()
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

fn write_cached_telemetry(next: Option<DnpUsbTelemetry>) {
    if let Ok(mut guard) = last_telemetry_store().lock() {
        *guard = next;
    }
}

/// Live telemetry read directly from DNP DS-RX1 / DS-RX1HS over Win32 USBPRINT (`ESC P`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DnpUsbTelemetry {
    pub status_code: Option<String>,
    pub status_label: Option<String>,
    pub firmware_version: Option<String>,
    pub media_type: Option<String>,
    pub media_remaining: Option<u32>,
    pub media_capacity: Option<u32>,
    pub is_out_of_paper: bool,
    pub is_out_of_ribbon: bool,
    pub is_door_opened: bool,
    pub is_paper_jammed: bool,
    pub is_in_error: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DnpFirmwareStatus {
    pub code: String,
    pub label: String,
    pub is_out_of_paper: bool,
    pub is_out_of_ribbon: bool,
    pub is_door_opened: bool,
    pub is_paper_jammed: bool,
    pub is_in_error: bool,
}

/// Builds a 32-byte DNP `ESC P` query command packet (`arg3` = 8 ASCII spaces for read-only queries).
pub fn build_dnp_query_cmd(arg1: &str, arg2: &str) -> [u8; 32] {
    let mut buf = [0x20u8; 32];
    buf[0] = 0x1B;
    buf[1] = 0x50;
    let a1 = arg1.as_bytes();
    let len1 = a1.len().min(6);
    buf[2..2 + len1].copy_from_slice(&a1[..len1]);
    let a2 = arg2.as_bytes();
    let len2 = a2.len().min(16);
    buf[8..8 + len2].copy_from_slice(&a2[..len2]);
    buf
}

fn clean_dnp_ascii(bytes: &[u8]) -> String {
    let end = bytes
        .iter()
        .position(|&b| b == 0x00 || b == b'\r' || b == b'\n')
        .unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).trim().to_owned()
}

/// Parses DNP `INFO MQTY` (`MQTY0696\r`) or `INFO MQTY_DEFAULT` (`MDEF0750\r`) with RX1 offset subtraction.
pub fn parse_dnp_media_count(payload: &[u8], prefix: &str, offset: u32) -> Option<u32> {
    let cleaned = clean_dnp_ascii(payload);
    let digits = cleaned.strip_prefix(prefix).unwrap_or(&cleaned).trim();
    let raw: u32 = digits.parse().ok()?;
    Some(raw.saturating_sub(offset))
}

/// Parses DNP `INFO MEDIA` (`MT00301\r`) into a clear Polish label for OperatorDrawer.
pub fn parse_dnp_media_type(payload: &[u8]) -> Option<String> {
    let cleaned = clean_dnp_ascii(payload);
    if cleaned.is_empty() {
        return None;
    }
    let code = cleaned
        .strip_prefix("MT")
        .unwrap_or(&cleaned)
        .trim_start_matches('0');
    let label = match code {
        "200" => "9×13 cm (3.5×5)".to_owned(),
        "210" => "13×18 cm (5×7)".to_owned(),
        "300" | "301" => "10×15 cm (4×6)".to_owned(),
        "310" => "13×18 cm (5×7)".to_owned(),
        "400" | "401" => "15×20 cm (6×8)".to_owned(),
        "410" => "15×23 cm (6×9)".to_owned(),
        _ => format!("Nośnik {cleaned}"),
    };
    Some(label)
}

/// Parses DNP `STATUS` firmware code (`00000`, `01000`, `01010`, etc.) into human-readable state and flags.
pub fn parse_dnp_status_code(payload: &[u8]) -> Option<DnpFirmwareStatus> {
    let code = clean_dnp_ascii(payload);
    if code.is_empty() {
        return None;
    }

    let (label, paper, ribbon, door, jam, err) = match code.as_str() {
        "00000" => ("Gotowa", false, false, false, false, false),
        "00001" => ("Drukowanie", false, false, false, false, false),
        "00500" | "00510" => ("Chłodzenie głowicy", false, false, false, false, false),
        "00900" => ("Czuwanie", false, false, false, false, false),
        "01000" => ("Brak papieru", true, false, false, false, true),
        "01010" => ("Brak folii barwiącej", false, true, false, false, true),
        "01020" => ("Otwarta pokrywa", false, false, true, false, true),
        "01030" => ("Błąd czujnika głowicy", false, false, false, false, true),
        "01040" => ("Zacięcie papieru", false, false, false, true, true),
        "01050" => ("Błąd folii barwiącej", false, true, false, false, true),
        "01060" => ("Niezgodny papier", false, false, false, false, true),
        "01070" => ("Niezgodna folia", false, true, false, false, true),
        "01080" => ("Brak pojemnika na ścinki", false, false, false, false, true),
        "01090" => ("Błąd gilotyny", false, false, false, false, true),
        "01100" => ("Błąd ładowania papieru", true, false, false, false, true),
        _ => {
            let numeric = code.parse::<u32>().unwrap_or(0);
            if numeric >= 1000 {
                ("Błąd drukarki", false, false, false, false, true)
            } else {
                ("Aktywna", false, false, false, false, false)
            }
        }
    };

    Some(DnpFirmwareStatus {
        code,
        label: label.to_owned(),
        is_out_of_paper: paper,
        is_out_of_ribbon: ribbon,
        is_door_opened: door,
        is_paper_jammed: jam,
        is_in_error: err,
    })
}

/// Applies live DNP USBPRINT telemetry onto the base Win32 spooler status.
pub fn apply_dnp_telemetry(status: &mut DirectPrinterStatus, telemetry: &DnpUsbTelemetry) {
    status.media_remaining = telemetry.media_remaining;
    status.media_capacity = telemetry.media_capacity;
    status.media_type = telemetry.media_type.clone();
    status.firmware_version = telemetry.firmware_version.clone();
    status.printer_status_code = telemetry.status_code.clone();
    status.printer_status_label = telemetry.status_label.clone();

    if telemetry.is_out_of_paper {
        status.is_out_of_paper = true;
    }
    if telemetry.is_out_of_ribbon {
        status.is_out_of_ribbon = true;
    }
    if telemetry.is_door_opened {
        status.is_door_opened = true;
    }
    if telemetry.is_paper_jammed {
        status.is_paper_jammed = true;
    }
    if telemetry.is_in_error {
        status.is_in_error = true;
    }

    let depleted = telemetry.media_remaining == Some(0);
    if depleted {
        status.is_out_of_paper = true;
        status.is_out_of_ribbon = true;
    }

    status.ready = status.found
        && !status.is_offline
        && !status.is_in_error
        && !status.is_out_of_paper
        && !status.is_out_of_ribbon
        && !status.is_paper_jammed
        && !status.is_door_opened;

    if !status.ready {
        if status.is_out_of_ribbon && !status.is_out_of_paper {
            status.detail = "Brak folii barwiącej w drukarce DNP".to_owned();
        } else if depleted {
            status.detail =
                "Koniec papieru i folii w drukarce DNP (0 szt.) — wymień rolkę".to_owned();
        } else if status.is_out_of_paper {
            status.detail = "Brak papieru w drukarce DNP".to_owned();
        } else if status.is_paper_jammed {
            status.detail = "Zacięcie papieru w drukarce DNP".to_owned();
        } else if status.is_door_opened {
            status.detail = "Otwarta pokrywa drukarki DNP".to_owned();
        } else if let Some(label) = &telemetry.status_label {
            status.detail = format!("Drukarka DNP: {label}");
        }
    }
}

/// Print layout (`1844 x 1240 px` landscape for `portrait_4x6`, `1240 x 1844 px` for `strips_2x6` @ 300 DPI).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum PrintLayout {
    /// Scenario 1: full `15x10 cm` landscape (`1844 x 1240 px` @ 300 DPI, `PC`, no cut).
    #[default]
    #[serde(rename = "portrait_4x6")]
    Portrait4x6,
    /// Scenario 2: two identical `5x15 cm` strips (`1240 x 1844 px` @ 300 DPI, `PR_4x6`, auto-cut).
    #[serde(rename = "strips_2x6")]
    Strips2x6,
}

impl PrintLayout {
    /// Short ASCII slug embedded into print filenames for easy operator auditing.
    pub const fn file_slug(self) -> &'static str {
        match self {
            Self::Portrait4x6 => "4x6",
            Self::Strips2x6 => "2x6",
        }
    }
}

/// Configured DNP Hot Folder Print destination directories (Plan B emergency fallback).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HfpFolders {
    pub folder_4x6: PathBuf,
    pub folder_2x6: PathBuf,
}

impl Default for HfpFolders {
    fn default() -> Self {
        Self {
            folder_4x6: PathBuf::from(DEFAULT_HFP_4X6_DIR),
            folder_2x6: PathBuf::from(DEFAULT_HFP_2X6_DIR),
        }
    }
}

impl HfpFolders {
    /// Resolves the destination HFP directory for the given print layout.
    pub fn folder_for(&self, layout: PrintLayout) -> &Path {
        match layout {
            PrintLayout::Portrait4x6 => &self.folder_4x6,
            PrintLayout::Strips2x6 => &self.folder_2x6,
        }
    }
}

/// Readiness report for both configured DNP HFP directories.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HfpFolderStatus {
    pub folder_4x6: String,
    pub folder_4x6_ready: bool,
    pub folder_2x6: String,
    pub folder_2x6_ready: bool,
}

/// Live status of the Windows direct printer queue (`DS-RX1`, ZERO-GUI per `ADR-0004`),
/// enriched with real-time DNP USBPRINT paper/ribbon telemetry when idle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPrinterStatus {
    pub queue_name: String,
    pub found: bool,
    pub ready: bool,
    pub is_offline: bool,
    pub is_in_error: bool,
    pub is_out_of_paper: bool,
    pub is_out_of_ribbon: bool,
    pub is_paper_jammed: bool,
    pub is_door_opened: bool,
    pub jobs: u32,
    pub media_remaining: Option<u32>,
    pub media_capacity: Option<u32>,
    pub media_type: Option<String>,
    pub firmware_version: Option<String>,
    pub printer_status_code: Option<String>,
    pub printer_status_label: Option<String>,
    pub detail: String,
}

impl DirectPrinterStatus {
    fn unavailable(queue_name: String, detail: String) -> Self {
        Self {
            queue_name,
            found: false,
            ready: false,
            is_offline: true,
            is_in_error: true,
            is_out_of_paper: false,
            is_out_of_ribbon: false,
            is_paper_jammed: false,
            is_door_opened: false,
            jobs: 0,
            media_remaining: None,
            media_capacity: None,
            media_type: None,
            firmware_version: None,
            printer_status_code: None,
            printer_status_label: None,
            detail,
        }
    }
}

/// Summary returned after sending `N` copies to the printer (direct queue or HFP).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJobResult {
    pub layout: PrintLayout,
    pub target_folder: String,
    pub copies_written: u8,
    pub written_files: Vec<String>,
}

/// Decodes a raw base64 string or `data:image/jpeg;base64,...` data URL into JPEG bytes.
pub fn decode_sheet_jpeg(encoded: &str) -> Result<Vec<u8>, CommandError> {
    let trimmed = encoded.trim();
    let payload = trimmed
        .strip_prefix("data:image/jpeg;base64,")
        .or_else(|| trimmed.strip_prefix("data:image/jpg;base64,"))
        .unwrap_or(trimmed);

    if payload.is_empty() {
        return Err(CommandError::PrinterInvalidInput(
            "sheet JPEG payload is empty".to_owned(),
        ));
    }

    STANDARD.decode(payload).map_err(|err| {
        CommandError::PrinterInvalidInput(format!("invalid base64 JPEG payload: {err}"))
    })
}

/// Extracts the OEM XML namespace `(prefix, uri)` from a Windows PrintCapabilities document.
/// Prefers `xmlns:ns0000` when present, and falls back to any non-standard `xmlns:<prefix>`
/// namespace declaring `DocumentCUTTERCONTROL` or `DocumentPrintMargin` so driver updates never break.
pub fn extract_oem_namespace(caps_xml: &str) -> Option<(String, String)> {
    const PSF_URI: &str =
        "http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework";
    const PSK_URI: &str =
        "http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords";
    const XSI_URI: &str = "http://www.w3.org/2001/XMLSchema-instance";
    const XSD_URI: &str = "http://www.w3.org/2001/XMLSchema";

    let mut fallback: Option<(String, String)> = None;
    let mut rest = caps_xml;
    while let Some(idx) = rest.find("xmlns:") {
        let after = &rest[idx + 6..];
        let Some(eq_idx) = after.find('=') else {
            break;
        };
        let prefix = after[..eq_idx].trim();
        let after_eq = after[eq_idx + 1..].trim_start();
        let Some(quote) = after_eq.chars().next().filter(|&c| c == '"' || c == '\'') else {
            rest = after;
            continue;
        };
        let val_start = &after_eq[1..];
        let Some(end_q) = val_start.find(quote) else {
            break;
        };
        let uri = val_start[..end_q].trim();
        rest = &val_start[end_q + 1..];

        if prefix.is_empty()
            || uri.is_empty()
            || matches!(uri, PSF_URI | PSK_URI | XSI_URI | XSD_URI)
            || !prefix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            continue;
        }

        let cutter_needle = format!("{prefix}:DocumentCUTTERCONTROL");
        let margin_needle = format!("{prefix}:DocumentPrintMargin");
        if caps_xml.contains(&cutter_needle) || caps_xml.contains(&margin_needle) {
            return Some((prefix.to_owned(), uri.to_owned()));
        }

        if prefix == "ns0000" || fallback.is_none() {
            fallback = Some((prefix.to_owned(), uri.to_owned()));
        }
    }

    fallback
}

/// Builds the DNP `DS-RX1` PrintTicket XML using the discovered OEM namespace prefix & URI.
fn build_dnp_print_ticket_xml(
    oem_prefix: &str,
    oem_uri: &str,
    media_size: &str,
    cutter_option: &str,
) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><psf:PrintTicket xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" xmlns:{oem_prefix}="{oem_uri}" version="1"><psf:Feature name="psk:PageMediaSize"><psf:Option name="{oem_prefix}:{media_size}" /></psf:Feature><psf:Feature name="psk:PageOrientation"><psf:Option name="psk:Portrait" /></psf:Feature><psf:Feature name="{oem_prefix}:DocumentPrintMargin"><psf:Option name="{oem_prefix}:MarginOff" /></psf:Feature><psf:Feature name="{oem_prefix}:DocumentCUTTERCONTROL"><psf:Option name="{oem_prefix}:{cutter_option}" /></psf:Feature></psf:PrintTicket>"#
    )
}

/// Patches DNP's private `TFSM+0x78` guillotine cutter flag inside a `DEVMODEW` buffer.
/// Scans starting from `DEVMODEW.dmSize` (offset 68) so public header bytes are never misidentified.
/// Fails loudly when `cutter_flag == 1` (`strips_2x6`) and the `'TFSM'` signature is absent so
/// uncut strip media is never silently wasted.
pub fn patch_tfsm_cutter_flag(devmode: &mut [u8], cutter_flag: u8) -> Result<bool, CommandError> {
    let start_offset = devmode
        .get(DEVMODEW_DMSIZE_OFFSET..DEVMODEW_DMSIZE_OFFSET + 2)
        .map(|b| usize::from(u16::from_le_bytes([b[0], b[1]])))
        .filter(|&dm_size| dm_size > 0 && dm_size < devmode.len())
        .unwrap_or(0);

    let tfsm_base = devmode
        .get(start_offset..)
        .and_then(|private_area| {
            private_area
                .windows(TFSM_MAGIC.len())
                .position(|w| w == TFSM_MAGIC)
                .map(|rel| start_offset + rel)
        })
        .filter(|&base| base + TFSM_STRUCT_LEN <= devmode.len());

    match tfsm_base {
        Some(base) => {
            devmode[base + TFSM_CUTTER_OFFSET] = cutter_flag;
            devmode[base + TFSM_CUTTER_OFFSET + 1] = 0;
            devmode[base + TFSM_CUTTER_OFFSET + 2] = 0;
            devmode[base + TFSM_CUTTER_OFFSET + 3] = 0;
            Ok(true)
        }
        None if cutter_flag != 0 => Err(CommandError::PrinterIo(
            "Sterownik drukarki nie zawiera bloku OEMDEV 'TFSM' — przerwano druk pasków 2×6, aby nie zmarnować niepociętego papieru."
                .to_owned(),
        )),
        None => {
            log::warn!(
                "DNP TFSM OEMDEV block not found in DEVMODE (len={}); continuing for uncut 4x6 print",
                devmode.len()
            );
            Ok(false)
        }
    }
}

/// Decodes Win32 `PRINTER_INFO_2W` `Status` & `Attributes` bitmasks into `DirectPrinterStatus`.
pub fn build_printer_status_from_flags(
    queue_name: String,
    status_flags: u32,
    attributes: u32,
    jobs: u32,
) -> DirectPrinterStatus {
    const STATUS_ERROR: u32 = 0x0000_0002;
    const STATUS_PAPER_JAM: u32 = 0x0000_0008;
    const STATUS_PAPER_OUT: u32 = 0x0000_0010;
    const STATUS_OFFLINE: u32 = 0x0000_0080;
    const STATUS_DOOR_OPEN: u32 = 0x0040_0000;
    const ATTRIBUTE_WORK_OFFLINE: u32 = 0x0000_0400;

    let is_offline =
        (status_flags & STATUS_OFFLINE) != 0 || (attributes & ATTRIBUTE_WORK_OFFLINE) != 0;
    let is_in_error = (status_flags & STATUS_ERROR) != 0;
    let is_out_of_paper = (status_flags & STATUS_PAPER_OUT) != 0;
    let is_paper_jammed = (status_flags & STATUS_PAPER_JAM) != 0;
    let is_door_opened = (status_flags & STATUS_DOOR_OPEN) != 0;
    let ready =
        !is_offline && !is_in_error && !is_out_of_paper && !is_paper_jammed && !is_door_opened;

    let detail = if ready {
        "Drukarka gotowa (natywny Win32 ZERO-GUI)".to_owned()
    } else if is_out_of_paper {
        "Brak papieru w drukarce DNP".to_owned()
    } else if is_paper_jammed {
        "Zacięcie papieru w drukarce DNP".to_owned()
    } else if is_door_opened {
        "Otwarta pokrywa drukarki DNP".to_owned()
    } else if is_offline {
        "Drukarka jest offline (sprawdź kabel USB i zasilanie)".to_owned()
    } else {
        "Drukarka zgłasza błąd (sprawdź stan papieru/pokrywy/USB)".to_owned()
    };

    DirectPrinterStatus {
        queue_name,
        found: true,
        ready,
        is_offline,
        is_in_error,
        is_out_of_paper,
        is_out_of_ribbon: false,
        is_paper_jammed,
        is_door_opened,
        jobs,
        media_remaining: None,
        media_capacity: None,
        media_type: None,
        firmware_version: None,
        printer_status_code: None,
        printer_status_label: None,
        detail,
    }
}

/// Inspects live readiness of the Windows printer queue (`DS-RX1`) via native Win32 `OpenPrinterW` +
/// `GetPrinterW` and enriches it with live DNP USBPRINT paper/ribbon count when idle.
pub async fn inspect_direct_printer(
    queue_name: String,
) -> Result<DirectPrinterStatus, CommandError> {
    let queue_for_timeout = queue_name.clone();
    let task = tokio::task::spawn_blocking(move || inspect_direct_printer_sync(queue_name));

    match tokio::time::timeout(INSPECT_TIMEOUT, task).await {
        Ok(Ok(status)) => Ok(status),
        Ok(Err(err)) => Err(CommandError::Internal(format!(
            "direct printer inspect task failed: {err}"
        ))),
        Err(_) => Ok(DirectPrinterStatus::unavailable(
            queue_for_timeout,
            "Przekroczono czas odpowiedzi bufora wydruku Windows (5 s)".to_owned(),
        )),
    }
}

/// Prints `copies` full-bleed 300 DPI JPEG sheets directly to the Windows `DS-RX1` print queue
/// via native Win32 `PTOpenProvider` + `PTConvertPrintTicketToDevMode` + `TFSM+0x78` + WIC +
/// GDI `CreateDCW`/`StartDocW`/`StretchDIBits` with zero `powershell.exe`, zero `csc.exe`, and
/// zero temp files on disk (`ADR-0004`).
pub async fn print_direct_to_queue(
    queue_name: String,
    layout: PrintLayout,
    jpeg_bytes: Vec<u8>,
    copies: u8,
) -> Result<PrintJobResult, CommandError> {
    validate_print_input(&jpeg_bytes, copies)?;

    let queue_for_timeout = queue_name.clone();
    let task = tokio::task::spawn_blocking(move || {
        print_direct_to_queue_sync(queue_name, layout, jpeg_bytes, copies)
    });

    match tokio::time::timeout(DIRECT_PRINT_TIMEOUT, task).await {
        Ok(Ok(result)) => result,
        Ok(Err(err)) => Err(CommandError::Internal(format!(
            "direct print task failed: {err}"
        ))),
        Err(_) => Err(CommandError::PrinterIo(format!(
            "Przekroczono limit czasu wysyłki druku na '{queue_for_timeout}' (30 s) — sprawdź bufor wydruku i kabel USB."
        ))),
    }
}

#[cfg(not(windows))]
fn inspect_direct_printer_sync(queue_name: String) -> DirectPrinterStatus {
    DirectPrinterStatus::unavailable(
        queue_name,
        "Natywny druk Win32 jest obsługiwany wyłącznie na Windows".to_owned(),
    )
}

#[cfg(not(windows))]
fn print_direct_to_queue_sync(
    _queue_name: String,
    _layout: PrintLayout,
    _jpeg_bytes: Vec<u8>,
    _copies: u8,
) -> Result<PrintJobResult, CommandError> {
    Err(CommandError::PrinterIo(
        "Natywny druk Win32 jest obsługiwany wyłącznie na Windows".to_owned(),
    ))
}

#[cfg(windows)]
mod win32_print {
    use std::ffi::c_void;
    use std::ptr;

    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        DIGCF_DEVICEINTERFACE, DIGCF_PRESENT, HDEVINFO, SP_DEVICE_INTERFACE_DATA,
        SP_DEVICE_INTERFACE_DETAIL_DATA_W, SetupDiDestroyDeviceInfoList,
        SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW, SetupDiGetDeviceInterfaceDetailW,
    };
    use windows::Win32::Foundation::{
        CloseHandle, ERROR_INSUFFICIENT_BUFFER, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE,
        GlobalFree, HANDLE, HGLOBAL, INVALID_HANDLE_VALUE, RPC_E_CHANGED_MODE, WAIT_OBJECT_0,
    };
    use windows::Win32::Graphics::Gdi::{
        BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateDCW, DEVMODEW, DIB_RGB_COLORS, DeleteDC,
        GDI_ERROR, GetDeviceCaps, HALFTONE, HDC, HORZRES, SRCCOPY, SetBrushOrgEx,
        SetStretchBltMode, StretchDIBits, VERTRES,
    };
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppBGRA, IWICImagingFactory,
        WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::Graphics::Printing::PrintTicket::{
        HPTPROVIDER, PTCloseProvider, PTConvertPrintTicketToDevMode, PTGetPrintCapabilities,
        PTOpenProvider, PTReleaseMemory, kPTJobScope, kPrinterDefaultDevmode,
    };
    use windows::Win32::Graphics::Printing::{
        ClosePrinter, GetPrinterW, OpenPrinterW, PRINTER_HANDLE, PRINTER_INFO_2W,
    };
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
        ReadFile, WriteFile,
    };
    use windows::Win32::Storage::Xps::{AbortDoc, DOCINFOW, EndDoc, EndPage, StartDocW, StartPage};
    use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
        CoUninitialize, IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
    };
    use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
    use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};
    use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
    use windows::core::{BSTR, GUID, PCWSTR};

    use super::*;

    struct ComGuard {
        should_uninit: bool,
    }

    impl ComGuard {
        fn init_sta() -> Result<Self, CommandError> {
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            if hr.is_ok() {
                Ok(Self {
                    should_uninit: true,
                })
            } else if hr == RPC_E_CHANGED_MODE {
                Ok(Self {
                    should_uninit: false,
                })
            } else {
                Err(CommandError::PrinterIo(format!(
                    "CoInitializeEx failed: {hr:?}"
                )))
            }
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct PrinterHandleGuard(PRINTER_HANDLE);

    impl Drop for PrinterHandleGuard {
        fn drop(&mut self) {
            if !self.0.Value.is_null() {
                let _ = unsafe { ClosePrinter(self.0) };
            }
        }
    }

    struct PtProviderGuard(HPTPROVIDER);

    impl Drop for PtProviderGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                let _ = unsafe { PTCloseProvider(self.0) };
            }
        }
    }

    struct PtMemoryGuard(*mut c_void);

    impl Drop for PtMemoryGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                let _ = unsafe { PTReleaseMemory(self.0) };
            }
        }
    }

    struct DeviceContextGuard(HDC);

    impl Drop for DeviceContextGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                let _ = unsafe { DeleteDC(self.0) };
            }
        }
    }

    struct DevInfoGuard(HDEVINFO);

    impl Drop for DevInfoGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                let _ = unsafe { SetupDiDestroyDeviceInfoList(self.0) };
            }
        }
    }

    struct HandleGuard(HANDLE);

    impl Drop for HandleGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() && !self.0.0.is_null() {
                let _ = unsafe { CloseHandle(self.0) };
            }
        }
    }

    /// Standard Windows USB Printer Class Device Interface GUID (`usbprint.sys`).
    const GUID_DEVINTERFACE_USBPRINT: GUID =
        GUID::from_u128(0x28d78fad_5a12_11d1_ae5b_0000f803a8c2);
    const USBPRINT_IO_TIMEOUT_MS: u32 = 1200;

    fn find_dnp_usbprint_device_path() -> Option<String> {
        let dev_info = unsafe {
            SetupDiGetClassDevsW(
                Some(&GUID_DEVINTERFACE_USBPRINT),
                PCWSTR::null(),
                None,
                DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
            )
        }
        .ok()?;
        let _guard = DevInfoGuard(dev_info);

        let mut index = 0u32;
        loop {
            let mut iface_data = SP_DEVICE_INTERFACE_DATA {
                cbSize: u32::try_from(std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>()).ok()?,
                ..Default::default()
            };
            if unsafe {
                SetupDiEnumDeviceInterfaces(
                    dev_info,
                    None,
                    &GUID_DEVINTERFACE_USBPRINT,
                    index,
                    &mut iface_data,
                )
            }
            .is_err()
            {
                break;
            }
            index = index.saturating_add(1);

            let mut required_size = 0u32;
            let _ = unsafe {
                SetupDiGetDeviceInterfaceDetailW(
                    dev_info,
                    &iface_data,
                    None,
                    0,
                    Some(&mut required_size),
                    None,
                )
            };
            let cb_size =
                u32::try_from(std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>()).ok()?;
            if required_size < cb_size || required_size > 16 * 1024 {
                continue;
            }

            let words = (required_size as usize).div_ceil(std::mem::size_of::<u32>());
            let mut detail_buf = vec![0u32; words];
            let detail_ptr = detail_buf
                .as_mut_ptr()
                .cast::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>();
            unsafe {
                (*detail_ptr).cbSize = cb_size;
            }

            if unsafe {
                SetupDiGetDeviceInterfaceDetailW(
                    dev_info,
                    &iface_data,
                    Some(detail_ptr),
                    required_size,
                    None,
                    None,
                )
            }
            .is_err()
            {
                continue;
            }

            // DevicePath starts immediately after the 4-byte `cbSize` field as a null-terminated UTF-16 string.
            let path_bytes_len = (required_size as usize).saturating_sub(4);
            let max_u16s = path_bytes_len / 2;
            let wide_slice = unsafe {
                std::slice::from_raw_parts(
                    detail_buf.as_ptr().cast::<u8>().add(4).cast::<u16>(),
                    max_u16s,
                )
            };
            let null_pos = wide_slice.iter().position(|&c| c == 0).unwrap_or(max_u16s);
            let path = String::from_utf16_lossy(&wide_slice[..null_pos]);
            let lower = path.to_ascii_lowercase();
            // DNP DS-RX1/RX1HS uses Citizen/DNP USB VID 1343 (PID 0005) or DNP VID 1452.
            if lower.contains("vid_1343") || lower.contains("vid_1452") {
                return Some(path);
            }
        }
        None
    }

    fn remaining_timeout_ms(deadline: Instant) -> Option<u32> {
        let remaining = deadline.checked_duration_since(Instant::now())?;
        let ms = u32::try_from(
            remaining
                .as_millis()
                .min(u128::from(USBPRINT_IO_TIMEOUT_MS)),
        )
        .unwrap_or(USBPRINT_IO_TIMEOUT_MS);
        (ms > 0).then_some(ms)
    }

    fn usbprint_write_all(handle: HANDLE, data: &[u8], timeout_ms: u32) -> Result<(), ()> {
        let ev = unsafe { CreateEventW(None, true, false, PCWSTR::null()) }.map_err(|_| ())?;
        let _ev_guard = HandleGuard(ev);

        let mut ov = Box::new(OVERLAPPED {
            hEvent: ev,
            ..Default::default()
        });
        let mut written = 0u32;
        // Win32 requires lpNumberOfBytesWritten = None when writing with FILE_FLAG_OVERLAPPED.
        match unsafe { WriteFile(handle, Some(data), None, Some(&mut *ov)) } {
            Ok(()) => {
                unsafe { GetOverlappedResult(handle, &*ov, &mut written, false) }
                    .map_err(|_| ())?;
            }
            Err(err) => {
                if err.code() != ERROR_IO_PENDING.to_hresult() {
                    return Err(());
                }
                let wait = unsafe { WaitForSingleObject(ev, timeout_ms) };
                if wait != WAIT_OBJECT_0 {
                    let _ = unsafe { CancelIoEx(handle, Some(&*ov)) };
                    let mut dummy = 0u32;
                    let _ = unsafe { GetOverlappedResult(handle, &*ov, &mut dummy, true) };
                    return Err(());
                }
                unsafe { GetOverlappedResult(handle, &*ov, &mut written, true) }.map_err(|_| ())?;
            }
        }
        if written as usize == data.len() {
            Ok(())
        } else {
            Err(())
        }
    }

    fn usbprint_read_chunk(handle: HANDLE, buf: &mut [u8], timeout_ms: u32) -> Result<usize, ()> {
        let ev = unsafe { CreateEventW(None, true, false, PCWSTR::null()) }.map_err(|_| ())?;
        let _ev_guard = HandleGuard(ev);

        let mut ov = Box::new(OVERLAPPED {
            hEvent: ev,
            ..Default::default()
        });
        let mut read = 0u32;
        // Win32 requires lpNumberOfBytesRead = None when reading with FILE_FLAG_OVERLAPPED.
        match unsafe { ReadFile(handle, Some(buf), None, Some(&mut *ov)) } {
            Ok(()) => {
                unsafe { GetOverlappedResult(handle, &*ov, &mut read, false) }.map_err(|_| ())?;
            }
            Err(err) => {
                if err.code() != ERROR_IO_PENDING.to_hresult() {
                    return Err(());
                }
                let wait = unsafe { WaitForSingleObject(ev, timeout_ms) };
                if wait != WAIT_OBJECT_0 {
                    let _ = unsafe { CancelIoEx(handle, Some(&*ov)) };
                    let mut dummy = 0u32;
                    let _ = unsafe { GetOverlappedResult(handle, &*ov, &mut dummy, true) };
                    return Err(());
                }
                unsafe { GetOverlappedResult(handle, &*ov, &mut read, true) }.map_err(|_| ())?;
            }
        }
        Ok(read as usize)
    }

    fn query_dnp_command(
        handle: HANDLE,
        arg1: &str,
        arg2: &str,
        deadline: Instant,
    ) -> Option<Vec<u8>> {
        let cmd = build_dnp_query_cmd(arg1, arg2);
        usbprint_write_all(handle, &cmd, remaining_timeout_ms(deadline)?).ok()?;

        // DNP 2-phase response: first 8 ASCII bytes = payload length (e.g. "00000012"), then payload bytes.
        let mut hdr_buf = [0u8; 64];
        let hdr_len =
            usbprint_read_chunk(handle, &mut hdr_buf, remaining_timeout_ms(deadline)?).ok()?;
        if hdr_len == 0 {
            return None;
        }
        let hdr_str = std::str::from_utf8(&hdr_buf[..hdr_len]).ok()?.trim();
        let expected_len: usize = hdr_str.parse().ok()?;
        if expected_len == 0 || expected_len > 4096 {
            return None;
        }

        let mut payload = vec![0u8; expected_len];
        let mut offset = 0usize;
        while offset < expected_len {
            let n = usbprint_read_chunk(
                handle,
                &mut payload[offset..],
                remaining_timeout_ms(deadline)?,
            )
            .ok()?;
            if n == 0 {
                return None;
            }
            offset += n;
        }
        Some(payload)
    }

    pub(super) fn query_dnp_usbprint_telemetry() -> Option<DnpUsbTelemetry> {
        let deadline = Instant::now() + USBPRINT_SESSION_BUDGET;
        let device_path = find_dnp_usbprint_device_path()?;
        let wide_path = to_wide_null(&device_path);
        let handle = unsafe {
            CreateFileW(
                PCWSTR(wide_path.as_ptr()),
                GENERIC_READ.0 | GENERIC_WRITE.0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                None,
            )
        }
        .ok()?;
        if handle == INVALID_HANDLE_VALUE {
            return None;
        }
        let _handle_guard = HandleGuard(handle);

        let status_bytes = query_dnp_command(handle, "STATUS", "", deadline);
        let fw_bytes = query_dnp_command(handle, "INFO", "FVER", deadline);
        let media_bytes = query_dnp_command(handle, "INFO", "MEDIA", deadline);
        let mqty_bytes = query_dnp_command(handle, "INFO", "MQTY", deadline);
        let mdef_bytes = query_dnp_command(handle, "INFO", "MQTY_DEFAULT", deadline);

        let parsed_status = status_bytes.as_deref().and_then(parse_dnp_status_code);
        let firmware_version = fw_bytes
            .as_deref()
            .map(clean_dnp_ascii)
            .filter(|s| !s.is_empty());
        let media_type = media_bytes.as_deref().and_then(parse_dnp_media_type);

        // Apply RX1/RX1HS +50 offset when firmware identifies DS-RX1 (or default fallback for this printer).
        let is_rx1 = firmware_version
            .as_deref()
            .map(|fw| fw.to_ascii_uppercase().contains("RX1"))
            .unwrap_or(true);
        let media_offset = if is_rx1 { DNP_RX1_MEDIA_OFFSET } else { 0 };

        let media_remaining = mqty_bytes
            .as_deref()
            .and_then(|b| parse_dnp_media_count(b, "MQTY", media_offset));
        let media_capacity = mdef_bytes
            .as_deref()
            .and_then(|b| parse_dnp_media_count(b, "MDEF", media_offset));

        if parsed_status.is_none() && media_remaining.is_none() && media_type.is_none() {
            return None;
        }

        Some(DnpUsbTelemetry {
            status_code: parsed_status.as_ref().map(|s| s.code.clone()),
            status_label: parsed_status.as_ref().map(|s| s.label.clone()),
            firmware_version,
            media_type,
            media_remaining,
            media_capacity,
            is_out_of_paper: parsed_status
                .as_ref()
                .map(|s| s.is_out_of_paper)
                .unwrap_or(false),
            is_out_of_ribbon: parsed_status
                .as_ref()
                .map(|s| s.is_out_of_ribbon)
                .unwrap_or(false),
            is_door_opened: parsed_status
                .as_ref()
                .map(|s| s.is_door_opened)
                .unwrap_or(false),
            is_paper_jammed: parsed_status
                .as_ref()
                .map(|s| s.is_paper_jammed)
                .unwrap_or(false),
            is_in_error: parsed_status
                .as_ref()
                .map(|s| s.is_in_error)
                .unwrap_or(false),
        })
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn create_istream_from_bytes(bytes: &[u8]) -> Result<IStream, CommandError> {
        if bytes.is_empty() {
            return unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true) }.map_err(|err| {
                CommandError::PrinterIo(format!("CreateStreamOnHGlobal(empty) failed: {err}"))
            });
        }

        let hmem = unsafe { GlobalAlloc(GMEM_MOVEABLE, bytes.len()) }
            .map_err(|err| CommandError::PrinterIo(format!("GlobalAlloc failed: {err}")))?;

        let ptr = unsafe { GlobalLock(hmem) };
        if ptr.is_null() {
            let _ = unsafe { GlobalFree(Some(hmem)) };
            return Err(CommandError::PrinterIo(
                "GlobalLock returned null".to_owned(),
            ));
        }

        unsafe {
            ptr::copy_nonoverlapping(bytes.as_ptr(), ptr.cast::<u8>(), bytes.len());
            let _ = GlobalUnlock(hmem);
        }

        match unsafe { CreateStreamOnHGlobal(hmem, true) } {
            Ok(stm) => Ok(stm),
            Err(err) => {
                let _ = unsafe { GlobalFree(Some(hmem)) };
                Err(CommandError::PrinterIo(format!(
                    "CreateStreamOnHGlobal failed: {err}"
                )))
            }
        }
    }

    fn read_istream_to_vec(stream: &IStream) -> Result<Vec<u8>, CommandError> {
        let mut stat = STATSTG::default();
        unsafe { stream.Stat(&mut stat, STATFLAG_NONAME) }
            .map_err(|err| CommandError::PrinterIo(format!("IStream::Stat failed: {err}")))?;
        let size = usize::try_from(stat.cbSize).map_err(|_| {
            CommandError::PrinterIo("PrintCapabilities stream size overflow".to_owned())
        })?;
        if size > 16 * 1024 * 1024 {
            return Err(CommandError::PrinterIo(format!(
                "PrintCapabilities stream unexpectedly large ({size} bytes)"
            )));
        }

        let mut new_pos = 0u64;
        unsafe { stream.Seek(0, STREAM_SEEK_SET, Some(&mut new_pos)) }
            .map_err(|err| CommandError::PrinterIo(format!("IStream::Seek failed: {err}")))?;

        let mut out = vec![0u8; size];
        let mut offset = 0usize;
        while offset < size {
            let remaining = u32::try_from(size - offset).unwrap_or(u32::MAX);
            let mut read = 0u32;
            let hr = unsafe {
                stream.Read(
                    out[offset..].as_mut_ptr().cast::<c_void>(),
                    remaining,
                    Some(&mut read),
                )
            };
            if hr.is_err() {
                return Err(CommandError::PrinterIo(format!(
                    "IStream::Read failed: {hr:?}"
                )));
            }
            if read == 0 {
                break;
            }
            offset += read as usize;
        }
        out.truncate(offset);
        Ok(out)
    }

    pub(super) struct DecodedBgra {
        pub width: u32,
        pub height: u32,
        pub pixels: Vec<u8>,
    }

    pub(super) fn decode_jpeg_to_bgra_wic(jpeg_bytes: &[u8]) -> Result<DecodedBgra, CommandError> {
        const MAX_DECODED_RGBA_BYTES: usize = 256 * 1024 * 1024;
        if jpeg_bytes.len() > MAX_DECODED_RGBA_BYTES || u32::try_from(jpeg_bytes.len()).is_err() {
            return Err(CommandError::PrinterInvalidInput(format!(
                "JPEG payload exceeds maximum supported print size ({} bytes)",
                jpeg_bytes.len()
            )));
        }

        let factory: IWICImagingFactory =
            unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
                .map_err(|err| {
                    CommandError::PrinterIo(format!("WIC CoCreateInstance failed: {err}"))
                })?;

        let wic_stream = unsafe { factory.CreateStream() }
            .map_err(|err| CommandError::PrinterIo(format!("WIC CreateStream failed: {err}")))?;

        unsafe { wic_stream.InitializeFromMemory(jpeg_bytes) }.map_err(|err| {
            CommandError::PrinterIo(format!("WIC InitializeFromMemory failed: {err}"))
        })?;

        let decoder = unsafe {
            factory.CreateDecoderFromStream(
                &wic_stream,
                ptr::null(),
                WICDecodeMetadataCacheOnDemand,
            )
        }
        .map_err(|err| {
            CommandError::PrinterInvalidInput(format!("WIC JPEG decode failed: {err}"))
        })?;

        let frame = unsafe { decoder.GetFrame(0) }.map_err(|err| {
            CommandError::PrinterInvalidInput(format!("WIC GetFrame failed: {err}"))
        })?;

        let mut width = 0u32;
        let mut height = 0u32;
        unsafe { frame.GetSize(&mut width, &mut height) }
            .map_err(|err| CommandError::PrinterIo(format!("WIC GetSize failed: {err}")))?;

        if width == 0 || height == 0 {
            return Err(CommandError::PrinterInvalidInput(
                "JPEG has zero dimensions".to_owned(),
            ));
        }

        let converter = unsafe { factory.CreateFormatConverter() }.map_err(|err| {
            CommandError::PrinterIo(format!("WIC CreateFormatConverter failed: {err}"))
        })?;

        unsafe {
            converter.Initialize(
                &frame,
                &GUID_WICPixelFormat32bppBGRA,
                WICBitmapDitherTypeNone,
                None,
                0.0,
                WICBitmapPaletteTypeCustom,
            )
        }
        .map_err(|err| {
            CommandError::PrinterIo(format!("WIC FormatConverter::Initialize failed: {err}"))
        })?;

        let stride = width
            .checked_mul(4)
            .ok_or_else(|| CommandError::PrinterIo("WIC stride overflow".to_owned()))?;
        let buf_len_u32 = stride
            .checked_mul(height)
            .ok_or_else(|| CommandError::PrinterIo("WIC pixel buffer u32 overflow".to_owned()))?;
        let buf_len = buf_len_u32 as usize;
        if buf_len > MAX_DECODED_RGBA_BYTES {
            return Err(CommandError::PrinterInvalidInput(format!(
                "decoded JPEG bitmap too large ({width}x{height} = {buf_len} bytes)"
            )));
        }
        let mut pixels = vec![0u8; buf_len];

        unsafe { converter.CopyPixels(ptr::null(), stride, &mut pixels) }
            .map_err(|err| CommandError::PrinterIo(format!("WIC CopyPixels failed: {err}")))?;

        Ok(DecodedBgra {
            width,
            height,
            pixels,
        })
    }

    fn inspect_spooler_status_only(queue_name: String) -> DirectPrinterStatus {
        let wide_name = to_wide_null(&queue_name);
        let mut handle = PRINTER_HANDLE::default();

        if let Err(err) = unsafe { OpenPrinterW(PCWSTR(wide_name.as_ptr()), &mut handle, None) } {
            return DirectPrinterStatus::unavailable(
                queue_name,
                format!("Kolejka drukarki niedostępna: {err}"),
            );
        }
        let _guard = PrinterHandleGuard(handle);

        let mut needed = 0u32;
        let first_res = unsafe { GetPrinterW(handle, 2, None, &mut needed) };
        if let Err(err) = first_res
            && err.code() != ERROR_INSUFFICIENT_BUFFER.to_hresult()
        {
            return DirectPrinterStatus::unavailable(
                queue_name,
                format!("Nie można odczytać rozmiaru statusu drukarki: {err}"),
            );
        }

        if (needed as usize) < std::mem::size_of::<PRINTER_INFO_2W>() {
            return DirectPrinterStatus::unavailable(
                queue_name,
                "Sterownik zwrócił niekompletny rekord PRINTER_INFO_2W".to_owned(),
            );
        }

        // Allocate aligned u64 words so casting to `*const PRINTER_INFO_2W` satisfies alignment.
        let words = (needed as usize).div_ceil(std::mem::size_of::<u64>());
        let mut aligned_buf = vec![0u64; words];
        let byte_slice = unsafe {
            std::slice::from_raw_parts_mut(aligned_buf.as_mut_ptr().cast::<u8>(), needed as usize)
        };

        let mut written = 0u32;
        if let Err(err) = unsafe { GetPrinterW(handle, 2, Some(byte_slice), &mut written) } {
            return DirectPrinterStatus::unavailable(
                queue_name,
                format!("Nie można odczytać statusu kolejki Windows: {err}"),
            );
        }

        let info = unsafe { &*aligned_buf.as_ptr().cast::<PRINTER_INFO_2W>() };
        build_printer_status_from_flags(queue_name, info.Status, info.Attributes, info.cJobs)
    }

    pub(super) fn inspect_direct_printer_sync(queue_name: String) -> DirectPrinterStatus {
        let mut status = inspect_spooler_status_only(queue_name);
        if !status.found || status.is_offline {
            write_cached_telemetry(None);
            return status;
        }

        // Never contend with active print jobs over USBPRINT — `try_lock` skips telemetry immediately
        // when printing holds `USBPRINT_IO_LOCK`, while printing waits on `.lock()` until any open
        // raw USBPRINT handle closes (eliminating TOCTOU races on the DNP USB pipe).
        if status.jobs == 0
            && let Ok(_io_guard) = usbprint_io_lock().try_lock()
            && let Some(live) = query_dnp_usbprint_telemetry()
        {
            write_cached_telemetry(Some(live.clone()));
            apply_dnp_telemetry(&mut status, &live);
            return status;
        }

        if let Some(cached) = read_cached_telemetry() {
            apply_dnp_telemetry(&mut status, &cached);
        }
        status
    }

    pub(super) fn print_direct_to_queue_sync(
        queue_name: String,
        layout: PrintLayout,
        jpeg_bytes: Vec<u8>,
        copies: u8,
    ) -> Result<PrintJobResult, CommandError> {
        let _io_guard = usbprint_io_lock()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _com = ComGuard::init_sta()?;

        let status = inspect_spooler_status_only(queue_name.clone());
        if !status.found {
            return Err(CommandError::PrinterIo(status.detail));
        }
        if status.is_offline {
            return Err(CommandError::PrinterIo(
                "Drukarka jest offline (sprawdź USB i zasilanie)".to_owned(),
            ));
        }
        if status.is_in_error {
            return Err(CommandError::PrinterIo(
                "Drukarka DNP jest w stanie błędu (sprawdź panel i bufor wydruku)".to_owned(),
            ));
        }
        if status.is_out_of_paper {
            return Err(CommandError::PrinterIo(
                "Brak papieru w drukarce DNP".to_owned(),
            ));
        }
        if status.is_paper_jammed {
            return Err(CommandError::PrinterIo(
                "Zacięcie papieru w drukarce DNP".to_owned(),
            ));
        }
        if status.is_door_opened {
            return Err(CommandError::PrinterIo(
                "Otwarta pokrywa drukarki DNP".to_owned(),
            ));
        }

        let decoded = decode_jpeg_to_bgra_wic(&jpeg_bytes)?;
        let (media_size, cutter_option, cutter_flag) = match layout {
            PrintLayout::Portrait4x6 => ("PC", "CUT_STANDARD", 0u8),
            PrintLayout::Strips2x6 => ("PR_4x6", "CUT_2INCH", 1u8),
        };

        let wide_queue = to_wide_null(&queue_name);
        let provider =
            unsafe { PTOpenProvider(PCWSTR(wide_queue.as_ptr()), 1) }.map_err(|err| {
                CommandError::PrinterIo(format!("PTOpenProvider('{queue_name}') failed: {err}"))
            })?;
        let _provider_guard = PtProviderGuard(provider);

        let caps_stream = create_istream_from_bytes(&[])?;
        let mut caps_err = BSTR::new();
        unsafe { PTGetPrintCapabilities(provider, None, &caps_stream, Some(&mut caps_err)) }
            .map_err(|err| {
                CommandError::PrinterIo(format!(
                    "PTGetPrintCapabilities failed: {err} ({caps_err})"
                ))
            })?;

        let caps_bytes = read_istream_to_vec(&caps_stream)?;
        let caps_xml = String::from_utf8_lossy(&caps_bytes);
        let (oem_prefix, oem_uri) = extract_oem_namespace(&caps_xml).ok_or_else(|| {
            CommandError::PrinterIo(
                "Sterownik drukarki nie zwrócił przestrzeni nazw OEM (DS-RX1)".to_owned(),
            )
        })?;

        let ticket_xml =
            build_dnp_print_ticket_xml(&oem_prefix, &oem_uri, media_size, cutter_option);
        let ticket_stream = create_istream_from_bytes(ticket_xml.as_bytes())?;

        let mut cb_devmode = 0u32;
        let mut raw_devmode_ptr = ptr::null_mut();
        let mut conv_err = BSTR::new();
        unsafe {
            PTConvertPrintTicketToDevMode(
                provider,
                &ticket_stream,
                kPrinterDefaultDevmode,
                kPTJobScope,
                &mut cb_devmode,
                &mut raw_devmode_ptr,
                Some(&mut conv_err),
            )
        }
        .map_err(|err| {
            CommandError::PrinterIo(format!(
                "PTConvertPrintTicketToDevMode failed: {err} ({conv_err})"
            ))
        })?;
        let _dm_guard = PtMemoryGuard(raw_devmode_ptr.cast::<c_void>());

        if raw_devmode_ptr.is_null() || (cb_devmode as usize) < std::mem::size_of::<DEVMODEW>() {
            return Err(CommandError::PrinterIo(format!(
                "PTConvertPrintTicketToDevMode returned invalid DEVMODE buffer ({cb_devmode} B)"
            )));
        }

        // Copy DEVMODEW into an 8-byte aligned buffer so patching and `*const DEVMODEW` are safe.
        let dm_len = cb_devmode as usize;
        let mut aligned_dm = vec![0u64; dm_len.div_ceil(std::mem::size_of::<u64>())];
        let dm_bytes = unsafe {
            let slice =
                std::slice::from_raw_parts_mut(aligned_dm.as_mut_ptr().cast::<u8>(), dm_len);
            ptr::copy_nonoverlapping(raw_devmode_ptr.cast::<u8>(), slice.as_mut_ptr(), dm_len);
            slice
        };

        let _tfsm_patched = patch_tfsm_cutter_flag(dm_bytes, cutter_flag)?;

        let wide_driver = to_wide_null("WINSPOOL");
        let batch_id = Uuid::new_v4().simple().to_string();
        let short_id = &batch_id[..8];

        let src_w = i32::try_from(decoded.width)
            .map_err(|_| CommandError::PrinterInvalidInput("JPEG width overflow".to_owned()))?;
        let src_h = i32::try_from(decoded.height)
            .map_err(|_| CommandError::PrinterInvalidInput("JPEG height overflow".to_owned()))?;

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: u32::try_from(std::mem::size_of::<BITMAPINFOHEADER>()).unwrap_or(40),
                biWidth: src_w,
                biHeight: -src_h, // Top-down DIB matching WIC CopyPixels layout
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: 0,
                biXPelsPerMeter: 11811, // 300 DPI
                biYPelsPerMeter: 11811, // 300 DPI
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [Default::default()],
        };

        for copy_idx in 1..=copies {
            let hdc = unsafe {
                CreateDCW(
                    PCWSTR(wide_driver.as_ptr()),
                    PCWSTR(wide_queue.as_ptr()),
                    PCWSTR::null(),
                    Some(aligned_dm.as_ptr().cast::<DEVMODEW>()),
                )
            };
            if hdc.is_invalid() {
                return Err(CommandError::PrinterIo(format!(
                    "CreateDCW failed for '{queue_name}' (copy {copy_idx}/{copies})"
                )));
            }
            let _dc_guard = DeviceContextGuard(hdc);

            let dst_w = unsafe { GetDeviceCaps(Some(hdc), HORZRES) };
            let dst_h = unsafe { GetDeviceCaps(Some(hdc), VERTRES) };
            if dst_w <= 0 || dst_h <= 0 {
                return Err(CommandError::PrinterIo(format!(
                    "GetDeviceCaps returned invalid dimensions {dst_w}x{dst_h} for '{queue_name}'"
                )));
            }

            if copy_idx == 1 {
                log::info!(
                    "direct print DS-RX1 ({:?}): src={}x{} dst={}x{} cutter_flag={}",
                    layout,
                    src_w,
                    src_h,
                    dst_w,
                    dst_h,
                    cutter_flag
                );
                if (src_w > src_h) != (dst_w > dst_h) {
                    log::warn!(
                        "printer orientation mismatch detected: image={}x{} vs device={}x{}",
                        src_w,
                        src_h,
                        dst_w,
                        dst_h
                    );
                }
            }

            let doc_name = to_wide_null(&format!("MagicPhotobooth_{short_id}_{copy_idx}"));
            let doc_info = DOCINFOW {
                cbSize: i32::try_from(std::mem::size_of::<DOCINFOW>()).unwrap_or(0),
                lpszDocName: PCWSTR(doc_name.as_ptr()),
                lpszOutput: PCWSTR::null(),
                lpszDatatype: PCWSTR::null(),
                fwType: 0,
            };

            if unsafe { StartDocW(hdc, &doc_info) } <= 0 {
                return Err(CommandError::PrinterIo(format!(
                    "StartDocW failed for '{queue_name}' (copy {copy_idx}/{copies})"
                )));
            }

            let page_res = (|| -> Result<(), CommandError> {
                if unsafe { StartPage(hdc) } <= 0 {
                    return Err(CommandError::PrinterIo(format!(
                        "StartPage failed for '{queue_name}' (copy {copy_idx}/{copies})"
                    )));
                }

                unsafe {
                    let _ = SetStretchBltMode(hdc, HALFTONE);
                    let _ = SetBrushOrgEx(hdc, 0, 0, None);
                }

                let lines = unsafe {
                    StretchDIBits(
                        hdc,
                        0,
                        0,
                        dst_w,
                        dst_h,
                        0,
                        0,
                        src_w,
                        src_h,
                        Some(decoded.pixels.as_ptr().cast::<c_void>()),
                        &bmi,
                        DIB_RGB_COLORS,
                        SRCCOPY,
                    )
                };
                if lines <= 0 || lines == GDI_ERROR {
                    return Err(CommandError::PrinterIo(format!(
                        "StretchDIBits failed (ret={lines}) for '{queue_name}' (copy {copy_idx}/{copies})"
                    )));
                }

                if unsafe { EndPage(hdc) } <= 0 {
                    return Err(CommandError::PrinterIo(format!(
                        "EndPage failed for '{queue_name}' (copy {copy_idx}/{copies})"
                    )));
                }
                Ok(())
            })();

            if let Err(err) = page_res {
                let _ = unsafe { AbortDoc(hdc) };
                return Err(err);
            }

            if unsafe { EndDoc(hdc) } <= 0 {
                return Err(CommandError::PrinterIo(format!(
                    "EndDoc failed for '{queue_name}' (copy {copy_idx}/{copies})"
                )));
            }
        }

        let written_files = (1..=copies)
            .map(|idx| {
                format!(
                    "job_{idx:02}_of_{copies:02}_{}_{short_id}",
                    layout.file_slug()
                )
            })
            .collect();

        Ok(PrintJobResult {
            layout,
            target_folder: format!("Kolejka Windows: {queue_name} ({cutter_option})"),
            copies_written: copies,
            written_files,
        })
    }
}

#[cfg(windows)]
use win32_print::{inspect_direct_printer_sync, print_direct_to_queue_sync};

/// Checks whether both configured HFP folders exist on disk without blocking the async runtime.
pub async fn inspect_hfp_folders(folders: HfpFolders) -> Result<HfpFolderStatus, CommandError> {
    tokio::task::spawn_blocking(move || HfpFolderStatus {
        folder_4x6_ready: folders.folder_4x6.is_dir(),
        folder_2x6_ready: folders.folder_2x6.is_dir(),
        folder_4x6: folders.folder_4x6.to_string_lossy().into_owned(),
        folder_2x6: folders.folder_2x6.to_string_lossy().into_owned(),
    })
    .await
    .map_err(|err| CommandError::Internal(format!("hfp folder inspection task failed: {err}")))
}

/// Atomically writes `copies` JPEG files with unique prefixes into the DNP HFP directory.
///
/// Each file is written to a hidden temporary `.part` file, flushed and synced to disk,
/// and renamed to `.jpg` so DNP Hot Folder Print never ingests a partially written file.
pub async fn write_print_copies(
    target_dir: PathBuf,
    layout: PrintLayout,
    jpeg_bytes: Vec<u8>,
    copies: u8,
) -> Result<PrintJobResult, CommandError> {
    validate_print_input(&jpeg_bytes, copies)?;

    tokio::task::spawn_blocking(move || {
        if !target_dir.is_dir() {
            return Err(CommandError::PrinterInvalidFolder(format!(
                "DNP Hot Folder does not exist or is not a directory: {}",
                target_dir.display()
            )));
        }

        let timestamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let batch_id = Uuid::new_v4().simple().to_string();
        let short_id = &batch_id[..8];
        let slug = layout.file_slug();

        let mut written_files = Vec::with_capacity(usize::from(copies));

        for copy_idx in 1..=copies {
            let final_name =
                format!("c{copy_idx:02}_of_{copies:02}_mpb_{slug}_{timestamp_ms}_{short_id}.jpg");
            let temp_name = format!(".tmp_{final_name}.part");
            let temp_path = target_dir.join(&temp_name);
            let final_path = target_dir.join(&final_name);

            write_atomic_file(&temp_path, &final_path, &jpeg_bytes)?;
            written_files.push(final_name);
        }

        Ok(PrintJobResult {
            layout,
            target_folder: target_dir.to_string_lossy().into_owned(),
            copies_written: copies,
            written_files,
        })
    })
    .await
    .map_err(|err| CommandError::Internal(format!("print write task failed: {err}")))?
}

fn validate_print_input(jpeg_bytes: &[u8], copies: u8) -> Result<(), CommandError> {
    if copies == 0 || copies > MAX_COPIES {
        return Err(CommandError::PrinterInvalidInput(format!(
            "copies must be between 1 and {MAX_COPIES}, got {copies}"
        )));
    }

    if jpeg_bytes.len() < JPEG_MAGIC_PREFIX.len() || jpeg_bytes[..3] != JPEG_MAGIC_PREFIX {
        return Err(CommandError::PrinterInvalidInput(format!(
            "print sheet must be a valid JPEG (got {} bytes)",
            jpeg_bytes.len()
        )));
    }

    Ok(())
}

fn write_atomic_file(
    temp_path: &Path,
    final_path: &Path,
    bytes: &[u8],
) -> Result<(), CommandError> {
    let write_result = (|| -> std::io::Result<()> {
        let mut file = File::create(temp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(temp_path, final_path)?;
        Ok(())
    })();

    if let Err(err) = write_result {
        let _ = fs::remove_file(temp_path);
        return Err(CommandError::PrinterIo(format!(
            "failed writing {}: {err}",
            final_path.display()
        )));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    const MINIMAL_JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0xFF, 0xD9];

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "magicphotobooth_test_{label}_{}",
                Uuid::new_v4().simple()
            ));
            fs::create_dir_all(&path).expect("create temp test dir");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn extracts_oem_namespace_for_ns0000_and_alternate_prefixes() {
        let standard_caps = r#"<psf:PrintCapabilities xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" xmlns:ns0000="http://schemas.dnp.co.jp/printing/dsrx1"><psf:Feature name="ns0000:DocumentCUTTERCONTROL" /></psf:PrintCapabilities>"#;
        assert_eq!(
            extract_oem_namespace(standard_caps),
            Some((
                "ns0000".to_owned(),
                "http://schemas.dnp.co.jp/printing/dsrx1".to_owned()
            ))
        );

        let alt_caps = r#"<psf:PrintCapabilities xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:dnp1="http://schemas.dnp.co.jp/rx1hs"><psf:Feature name="dnp1:DocumentPrintMargin" /></psf:PrintCapabilities>"#;
        assert_eq!(
            extract_oem_namespace(alt_caps),
            Some((
                "dnp1".to_owned(),
                "http://schemas.dnp.co.jp/rx1hs".to_owned()
            ))
        );

        assert_eq!(extract_oem_namespace("<psf:PrintCapabilities />"), None);
    }

    #[test]
    fn patches_tfsm_cutter_flag_after_dmsize_and_rejects_missing_block_for_strips() {
        let mut devmode = vec![0u8; 220 + 0x7C];
        // Set DEVMODEW.dmSize = 220 at offset 68.
        devmode[DEVMODEW_DMSIZE_OFFSET..DEVMODEW_DMSIZE_OFFSET + 2]
            .copy_from_slice(&220u16.to_le_bytes());
        // Put TFSM header at offset 220 (start of private driver area).
        devmode[220..228].copy_from_slice(&TFSM_MAGIC);
        devmode[220 + 0x78..220 + 0x7C].copy_from_slice(&[0xAA, 0xBB, 0xCC, 0xDD]);

        let patched = patch_tfsm_cutter_flag(&mut devmode, 1).expect("TFSM patch should succeed");
        assert!(patched);
        assert_eq!(&devmode[220 + 0x78..220 + 0x7C], &[1, 0, 0, 0]);

        // Missing TFSM must fail loudly for 2x6 strips (cutter_flag = 1).
        let mut no_tfsm = vec![0u8; 320];
        no_tfsm[DEVMODEW_DMSIZE_OFFSET..DEVMODEW_DMSIZE_OFFSET + 2]
            .copy_from_slice(&220u16.to_le_bytes());
        let err = patch_tfsm_cutter_flag(&mut no_tfsm, 1)
            .expect_err("missing TFSM must error when guillotine cut is required");
        assert!(matches!(err, CommandError::PrinterIo(_)));

        // Missing TFSM for uncut 4x6 (cutter_flag = 0) degrades gracefully.
        let ok_uncut = patch_tfsm_cutter_flag(&mut no_tfsm, 0)
            .expect("missing TFSM allowed when no cut requested");
        assert!(!ok_uncut);
    }

    #[test]
    fn decodes_win32_printer_status_bitmasks_accurately() {
        let ready = build_printer_status_from_flags("DS-RX1".to_owned(), 0, 0, 0);
        assert!(ready.found && ready.ready && !ready.is_offline && !ready.is_in_error);

        let offline = build_printer_status_from_flags("DS-RX1".to_owned(), 0, 0x0000_0400, 2);
        assert!(!offline.ready && offline.is_offline && offline.jobs == 2);

        let error_and_paper =
            build_printer_status_from_flags("DS-RX1".to_owned(), 0x0000_0002 | 0x0000_0010, 0, 1);
        assert!(
            !error_and_paper.ready
                && error_and_paper.is_in_error
                && error_and_paper.is_out_of_paper
        );
    }

    #[tokio::test]
    async fn writes_multiple_copies_with_unique_prefixes_and_no_leftover_tmp_files() {
        let dir = TempDirGuard::new("multi_copy");

        let result = write_print_copies(
            dir.path().to_path_buf(),
            PrintLayout::Strips2x6,
            MINIMAL_JPEG.to_vec(),
            3,
        )
        .await
        .expect("writing 3 copies should succeed");

        assert_eq!(result.layout, PrintLayout::Strips2x6);
        assert_eq!(result.copies_written, 3);
        assert_eq!(result.written_files.len(), 3);

        let unique: HashSet<&String> = result.written_files.iter().collect();
        assert_eq!(unique.len(), 3);
        assert!(result.written_files[0].starts_with("c01_of_03_mpb_2x6_"));
        assert!(result.written_files[1].starts_with("c02_of_03_mpb_2x6_"));
        assert!(result.written_files[2].starts_with("c03_of_03_mpb_2x6_"));

        let entries: Vec<String> = fs::read_dir(dir.path())
            .expect("read dir")
            .map(|entry| {
                entry
                    .expect("dir entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();

        assert_eq!(entries.len(), 3);
        assert!(entries.iter().all(|name| name.ends_with(".jpg")));
        assert!(entries.iter().all(|name| !name.ends_with(".part")));

        for name in &result.written_files {
            let written = fs::read(dir.path().join(name)).expect("read written jpg");
            assert_eq!(written, MINIMAL_JPEG);
        }
    }

    #[tokio::test]
    async fn rejects_invalid_copy_counts_bad_jpeg_and_missing_folder() {
        let dir = TempDirGuard::new("validation");

        let err_zero = write_print_copies(
            dir.path().to_path_buf(),
            PrintLayout::Portrait4x6,
            MINIMAL_JPEG.to_vec(),
            0,
        )
        .await
        .expect_err("zero copies must fail");
        assert!(matches!(err_zero, CommandError::PrinterInvalidInput(_)));

        let err_too_many = write_print_copies(
            dir.path().to_path_buf(),
            PrintLayout::Portrait4x6,
            MINIMAL_JPEG.to_vec(),
            MAX_COPIES + 1,
        )
        .await
        .expect_err("excessive copies must fail");
        assert!(matches!(err_too_many, CommandError::PrinterInvalidInput(_)));

        let err_bad_jpeg = write_print_copies(
            dir.path().to_path_buf(),
            PrintLayout::Portrait4x6,
            b"PNG_NOT_JPEG".to_vec(),
            1,
        )
        .await
        .expect_err("non-jpeg must fail");
        assert!(matches!(err_bad_jpeg, CommandError::PrinterInvalidInput(_)));

        let missing_dir = dir.path().join("nonexistent_hfp");
        let err_missing = write_print_copies(
            missing_dir,
            PrintLayout::Portrait4x6,
            MINIMAL_JPEG.to_vec(),
            1,
        )
        .await
        .expect_err("missing folder must fail");
        assert!(matches!(err_missing, CommandError::PrinterInvalidFolder(_)));
    }

    #[test]
    fn decodes_both_raw_base64_and_jpeg_data_url() {
        let raw = STANDARD.encode(MINIMAL_JPEG);
        assert_eq!(decode_sheet_jpeg(&raw).expect("raw decode"), MINIMAL_JPEG);

        let data_url = format!("data:image/jpeg;base64,{raw}");
        assert_eq!(
            decode_sheet_jpeg(&data_url).expect("data url decode"),
            MINIMAL_JPEG
        );
    }

    #[test]
    fn builds_dnp_usbprint_commands_and_parses_rx1_media_and_status_responses() {
        let cmd = build_dnp_query_cmd("INFO", "MQTY");
        assert_eq!(&cmd[0..2], &[0x1B, 0x50]);
        assert_eq!(&cmd[2..8], b"INFO  ");
        assert_eq!(&cmd[8..24], b"MQTY            ");
        assert_eq!(&cmd[24..32], b"        ");

        // Exact byte payloads verified on physical DNP DS-RX1HS (firmware 02.21)
        assert_eq!(
            parse_dnp_media_count(b"MQTY0696\r\0\0\0", "MQTY", 50),
            Some(646)
        );
        assert_eq!(
            parse_dnp_media_count(b"MDEF0750\r\0\0\0", "MDEF", 50),
            Some(700)
        );
        assert_eq!(parse_dnp_media_count(b"MQTY0050\r", "MQTY", 50), Some(0));
        assert_eq!(parse_dnp_media_count(b"MQTY0010\r", "MQTY", 50), Some(0));

        assert_eq!(
            parse_dnp_media_type(b"MT00301\r"),
            Some("10×15 cm (4×6)".to_owned())
        );
        assert_eq!(
            parse_dnp_media_type(b"MT00400\r"),
            Some("15×20 cm (6×8)".to_owned())
        );

        let idle = parse_dnp_status_code(b"00000\r\0\0").expect("idle status");
        assert_eq!(idle.label, "Gotowa");
        assert!(!idle.is_in_error && !idle.is_out_of_paper && !idle.is_out_of_ribbon);

        let ribbon_out = parse_dnp_status_code(b"01010\r\0\0").expect("ribbon out");
        assert!(ribbon_out.is_out_of_ribbon && ribbon_out.is_in_error);
        assert!(!ribbon_out.is_out_of_paper);

        let mut st = build_printer_status_from_flags("DS-RX1".to_owned(), 0, 0, 0);
        apply_dnp_telemetry(
            &mut st,
            &DnpUsbTelemetry {
                status_code: Some("01010".to_owned()),
                status_label: Some("Brak folii barwiącej".to_owned()),
                firmware_version: Some("DS-RX1 02.21".to_owned()),
                media_type: Some("10×15 cm (4×6)".to_owned()),
                media_remaining: Some(0),
                media_capacity: Some(700),
                is_out_of_paper: false,
                is_out_of_ribbon: true,
                is_door_opened: false,
                is_paper_jammed: false,
                is_in_error: true,
            },
        );
        assert!(!st.ready);
        assert!(st.is_out_of_ribbon);
        assert_eq!(st.media_remaining, Some(0));
        assert_eq!(st.media_capacity, Some(700));
    }

    #[tokio::test]
    #[ignore = "Requires physically connected DNP DS-RX1HS printer (100% read-only USBPRINT query)"]
    async fn live_read_only_inspect_direct_printer_reads_dnp_media_counter() {
        let status = inspect_direct_printer(DEFAULT_PRINTER_QUEUE_NAME.to_owned())
            .await
            .expect("inspect_direct_printer should succeed");
        println!("LIVE_DS_RX1_STATUS={status:?}");
        assert!(status.found, "DS-RX1 queue must exist");
        assert!(
            status.media_remaining.is_some(),
            "expected live media_remaining from DNP USBPRINT"
        );
        assert!(
            status.media_capacity.is_some(),
            "expected live media_capacity from DNP USBPRINT"
        );
    }

    #[tokio::test]
    async fn inspect_hfp_folders_reports_existing_and_missing_dirs() {
        let existing = TempDirGuard::new("inspect_ok");
        let missing = existing.path().join("missing_2x6");

        let status = inspect_hfp_folders(HfpFolders {
            folder_4x6: existing.path().to_path_buf(),
            folder_2x6: missing,
        })
        .await
        .expect("inspect succeeds");

        assert!(status.folder_4x6_ready);
        assert!(!status.folder_2x6_ready);
    }
}
