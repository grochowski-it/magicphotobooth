use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::CommandError;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Default Windows spooler queue name for DNP DS-RX1HS direct ZERO-GUI printing (`ADR-0004`).
pub const DEFAULT_PRINTER_QUEUE_NAME: &str = "DS-RX1";

/// Maximum number of copies allowed in a single print submission.
pub const MAX_COPIES: u8 = 6;

/// Default Windows DNP Hot Folder Print v3.4.60 path for Scenario 1 (`10x15` portrait, no cut).
pub const DEFAULT_HFP_4X6_DIR: &str = r"C:\DNP\HotFolderPrint\Prints\s4x6";

/// Default Windows DNP Hot Folder Print v3.4.60 path for Scenario 2 (`5x15` dual strips, auto-cut `CutterMode: 120`).
pub const DEFAULT_HFP_2X6_DIR: &str = r"C:\DNP\HotFolderPrint\Prints\s6x2_2";

const JPEG_MAGIC_PREFIX: [u8; 3] = [0xFF, 0xD8, 0xFF];

/// Print layout frozen in Snapshot v8 (`1240 x 1844 px` @ 300 DPI).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum PrintLayout {
    /// Scenario 1: single `10x15` portrait routed to `4x6 Default` (no cut).
    #[default]
    #[serde(rename = "portrait_4x6")]
    Portrait4x6,
    /// Scenario 2: two identical `5x15` strips routed to `2x6 Default (DriverCut)` (auto-cut).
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

/// Configured DNP Hot Folder Print destination directories.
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

/// Live status of the Windows direct printer queue (`DS-RX1`, ZERO-GUI per `ADR-0004`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPrinterStatus {
    pub queue_name: String,
    pub found: bool,
    pub ready: bool,
    pub is_offline: bool,
    pub is_in_error: bool,
    pub is_out_of_paper: bool,
    pub is_paper_jammed: bool,
    pub is_door_opened: bool,
    pub jobs: u32,
    pub detail: String,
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

/// Inspects live readiness of the Windows printer queue (`DS-RX1`) without GUI or WMI hangs.
pub async fn inspect_direct_printer(
    queue_name: String,
) -> Result<DirectPrinterStatus, CommandError> {
    tokio::task::spawn_blocking(move || {
        let safe_name = sanitize_ps_single_quoted(&queue_name);
        let script = format!(
            "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; \
             Add-Type -AssemblyName System.Printing; \
             $srv = New-Object System.Printing.LocalPrintServer; \
             $q = $srv.GetPrintQueue('{safe_name}'); \
             $q.Refresh(); \
             $ready = (-not $q.IsOffline) -and (-not $q.IsInError) -and (-not $q.IsOutOfPaper) -and (-not $q.IsPaperJammed) -and (-not $q.IsDoorOpened); \
             $obj = @{{ \
               queueName = $q.Name; \
               found = $true; \
               ready = $ready; \
               isOffline = [bool]$q.IsOffline; \
               isInError = [bool]$q.IsInError; \
               isOutOfPaper = [bool]$q.IsOutOfPaper; \
               isPaperJammed = [bool]$q.IsPaperJammed; \
               isDoorOpened = [bool]$q.IsDoorOpened; \
               jobs = [int]$q.NumberOfJobs; \
               detail = if ($ready) {{ 'Drukarka gotowa (ZERO-GUI)' }} else {{ 'Sprawdź stan drukarki (papier/pokrywa/USB)' }} \
             }}; \
             $obj | ConvertTo-Json -Compress"
        );

        let encoded = encode_ps_utf16le_base64(&script);
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = match cmd.output() {
            Ok(out) => out,
            Err(err) => {
                return Ok(DirectPrinterStatus {
                    queue_name,
                    found: false,
                    ready: false,
                    is_offline: true,
                    is_in_error: true,
                    is_out_of_paper: false,
                    is_paper_jammed: false,
                    is_door_opened: false,
                    jobs: 0,
                    detail: format!("Nie można uruchomić odczytu kolejki: {err}"),
                });
            }
        };

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Ok(DirectPrinterStatus {
                queue_name,
                found: false,
                ready: false,
                is_offline: true,
                is_in_error: true,
                is_out_of_paper: false,
                is_paper_jammed: false,
                is_door_opened: false,
                jobs: 0,
                detail: format!("Kolejka drukarki niedostępna: {}", stderr.trim()),
            });
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        match serde_json::from_str::<DirectPrinterStatus>(stdout.trim()) {
            Ok(status) => Ok(status),
            Err(err) => Ok(DirectPrinterStatus {
                queue_name,
                found: false,
                ready: false,
                is_offline: true,
                is_in_error: true,
                is_out_of_paper: false,
                is_paper_jammed: false,
                is_door_opened: false,
                jobs: 0,
                detail: format!("Niepoprawna odpowiedź statusu drukarki: {err}"),
            }),
        }
    })
    .await
    .map_err(|err| CommandError::Internal(format!("direct printer inspect task failed: {err}")))?
}

/// Prints `copies` full-bleed `1240 x 1844 px` (300 DPI) JPEG sheets directly to the Windows
/// `DS-RX1` print queue via native `PrintTicket` (`PR_4x6` + `MarginOff` + `CUT_STANDARD`/`CUT_2INCH`)
/// with zero external GUI windows (`ADR-0004`).
pub async fn print_direct_to_queue(
    queue_name: String,
    layout: PrintLayout,
    jpeg_bytes: Vec<u8>,
    copies: u8,
) -> Result<PrintJobResult, CommandError> {
    validate_print_input(&jpeg_bytes, copies)?;

    tokio::task::spawn_blocking(move || {
        let batch_id = Uuid::new_v4().simple().to_string();
        let short_id = &batch_id[..8];
        let temp_jpg = std::env::temp_dir().join(format!(
            "mpb_direct_{}_{short_id}.jpg",
            layout.file_slug()
        ));

        {
            let mut f = File::create(&temp_jpg).map_err(|err| {
                CommandError::PrinterIo(format!(
                    "failed creating temp print file {}: {err}",
                    temp_jpg.display()
                ))
            })?;
            f.write_all(&jpeg_bytes).map_err(|err| {
                CommandError::PrinterIo(format!("failed writing temp print JPEG: {err}"))
            })?;
            f.sync_all().map_err(|err| {
                CommandError::PrinterIo(format!("failed syncing temp print JPEG: {err}"))
            })?;
        }

        let (media_size, cutter_option, cutter_flag) = match layout {
            // 15x10 cm landscape (1844x1240 @ 300 DPI) -> matches Canon 3:2 horizontal sensor without cropping faces
            PrintLayout::Portrait4x6 => ("PC", "CUT_STANDARD", 0u8),
            // 2x 5x15 cm dual strips (1240x1844 @ 300 DPI) -> guillotine 2-inch cut enabled via TFSM+0x78=1
            PrintLayout::Strips2x6 => ("PR_4x6", "CUT_2INCH", 1u8),
        };
        let safe_queue = sanitize_ps_single_quoted(&queue_name);
        let safe_path = sanitize_ps_single_quoted(&temp_jpg.to_string_lossy());

        // Native Win32 GDI print with PTConvertPrintTicketToDevMode + DNP TFSM OEMDEV cutter flag
        // (offset +0x78 inside the 0x7C-byte 'TFSM' OEMDEV struct). Setting TFSM+0x78=1 instructs
        // DSRX1RN.DLL to set bit 4 (0x10) of the 12-byte job header so CSJCYLM.DLL sends
        // `ESC P CNTRL CUTTER 00000120` (2-inch guillotine cut) on DS-RX1 with zero GUI.
        let script = format!(
            "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; \
             Add-Type -AssemblyName System.Printing, System.Drawing; \
             $srv = New-Object System.Printing.LocalPrintServer; \
             $q = $srv.GetPrintQueue('{safe_queue}'); \
             $q.Refresh(); \
             if ($q.IsOffline) {{ throw 'Drukarka jest offline (sprawdź USB i zasilanie)'; }}; \
             if ($q.IsOutOfPaper) {{ throw 'Brak papieru w drukarce DNP'; }}; \
             if ($q.IsPaperJammed) {{ throw 'Zacięcie papieru w drukarce DNP'; }}; \
             if ($q.IsDoorOpened) {{ throw 'Otwarta pokrywa drukarki DNP'; }}; \
             $capsXml = (New-Object System.IO.StreamReader ($q.GetPrintCapabilitiesAsXml())).ReadToEnd(); \
             $oemMatch = [regex]::Match($capsXml, 'xmlns:ns0000=\"([^\"]+)\"'); \
             if (-not $oemMatch.Success) {{ throw 'Sterownik drukarki nie zwrócił przestrzeni nazw OEM (DS-RX1)'; }}; \
             $oemNs = $oemMatch.Groups[1].Value; \
             $ticketXml = '<?xml version=\"1.0\" encoding=\"UTF-8\"?><psf:PrintTicket xmlns:psf=\"http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework\" xmlns:psk=\"http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords\" xmlns:ns0000=\"' + $oemNs + '\" version=\"1\"><psf:Feature name=\"psk:PageMediaSize\"><psf:Option name=\"ns0000:{media_size}\" /></psf:Feature><psf:Feature name=\"psk:PageOrientation\"><psf:Option name=\"psk:Portrait\" /></psf:Feature><psf:Feature name=\"ns0000:DocumentPrintMargin\"><psf:Option name=\"ns0000:MarginOff\" /></psf:Feature><psf:Feature name=\"ns0000:DocumentCUTTERCONTROL\"><psf:Option name=\"ns0000:{cutter_option}\" /></psf:Feature></psf:PrintTicket>'; \
             $cs = @'\n\
using System;\n\
using System.Drawing;\n\
using System.Drawing.Drawing2D;\n\
using System.Runtime.InteropServices;\n\
using System.Text;\n\
public static class DnpDirectGdi {{\n\
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]\n\
    struct DOCINFOW {{\n\
        public int cbSize;\n\
        public string lpszDocName;\n\
        public string lpszOutput;\n\
        public string lpszDatatype;\n\
        public uint fwType;\n\
    }}\n\
    [DllImport(\"prntvpt.dll\", CharSet = CharSet.Unicode)]\n\
    static extern int PTOpenProvider(string pszPrinterName, uint dwVersion, out IntPtr phProvider);\n\
    [DllImport(\"prntvpt.dll\")]\n\
    static extern int PTCloseProvider(IntPtr hProvider);\n\
    [DllImport(\"prntvpt.dll\", CharSet = CharSet.Unicode)]\n\
    static extern int PTConvertPrintTicketToDevMode(IntPtr hProvider, System.Runtime.InteropServices.ComTypes.IStream pPrintTicket, uint baseDevmodeType, uint scope, out uint pcbDevmode, out IntPtr ppDevmode, out string pbstrErrorMessage);\n\
    [DllImport(\"prntvpt.dll\")]\n\
    static extern int PTReleaseMemory(IntPtr pBuffer);\n\
    [DllImport(\"ole32.dll\")]\n\
    static extern int CreateStreamOnHGlobal(IntPtr hGlobal, bool fDeleteOnRelease, out System.Runtime.InteropServices.ComTypes.IStream ppstm);\n\
    [DllImport(\"gdi32.dll\", CharSet = CharSet.Unicode)]\n\
    static extern IntPtr CreateDCW(string pwszDriver, string pwszDevice, string pszPort, IntPtr pdm);\n\
    [DllImport(\"gdi32.dll\")]\n\
    static extern bool DeleteDC(IntPtr hdc);\n\
    [DllImport(\"gdi32.dll\", CharSet = CharSet.Unicode)]\n\
    static extern int StartDocW(IntPtr hdc, ref DOCINFOW lpdi);\n\
    [DllImport(\"gdi32.dll\")]\n\
    static extern int EndDoc(IntPtr hdc);\n\
    [DllImport(\"gdi32.dll\")]\n\
    static extern int StartPage(IntPtr hdc);\n\
    [DllImport(\"gdi32.dll\")]\n\
    static extern int EndPage(IntPtr hdc);\n\
    [DllImport(\"gdi32.dll\")]\n\
    static extern int GetDeviceCaps(IntPtr hdc, int nIndex);\n\
    public static void PrintCopies(string printer, string xml, string imagePath, byte cutterFlag, int copies) {{\n\
        IntPtr prov;\n\
        int hr = PTOpenProvider(printer, 1, out prov);\n\
        if (hr != 0) throw new Exception(\"PTOpenProvider failed: \" + hr);\n\
        try {{\n\
            byte[] xmlBytes = Encoding.UTF8.GetBytes(xml);\n\
            IntPtr hMem = Marshal.AllocHGlobal(xmlBytes.Length);\n\
            Marshal.Copy(xmlBytes, 0, hMem, xmlBytes.Length);\n\
            System.Runtime.InteropServices.ComTypes.IStream stm;\n\
            CreateStreamOnHGlobal(hMem, true, out stm);\n\
            uint cb; IntPtr pDm; string err;\n\
            hr = PTConvertPrintTicketToDevMode(prov, stm, 1, 2, out cb, out pDm, out err);\n\
            if (hr != 0) throw new Exception(\"PTConvertPrintTicketToDevMode failed: \" + hr + \" \" + err);\n\
            byte[] dm = new byte[cb];\n\
            Marshal.Copy(pDm, dm, 0, (int)cb);\n\
            PTReleaseMemory(pDm);\n\
            int tfsmBase = -1;\n\
            for (int i = 0; i <= dm.Length - 124; i++) {{\n\
                if (dm[i] == 0x7C && dm[i+1] == 0x00 && dm[i+2] == 0x00 && dm[i+3] == 0x00 &&\n\
                    dm[i+4] == 0x54 && dm[i+5] == 0x46 && dm[i+6] == 0x53 && dm[i+7] == 0x4D) {{\n\
                    tfsmBase = i; break;\n\
                }}\n\
            }}\n\
            if (tfsmBase >= 0) {{\n\
                dm[tfsmBase + 0x78] = cutterFlag;\n\
                dm[tfsmBase + 0x79] = 0;\n\
                dm[tfsmBase + 0x7A] = 0;\n\
                dm[tfsmBase + 0x7B] = 0;\n\
            }}\n\
            IntPtr pMod = Marshal.AllocHGlobal(dm.Length);\n\
            try {{\n\
                Marshal.Copy(dm, 0, pMod, dm.Length);\n\
                using (Image img = Image.FromFile(imagePath)) {{\n\
                    for (int c = 1; c <= copies; c++) {{\n\
                        IntPtr hdc = CreateDCW(\"WINSPOOL\", printer, null, pMod);\n\
                        if (hdc == IntPtr.Zero) throw new Exception(\"CreateDCW failed for \" + printer);\n\
                        try {{\n\
                            int w = GetDeviceCaps(hdc, 8);\n\
                            int h = GetDeviceCaps(hdc, 10);\n\
                            var di = new DOCINFOW {{ cbSize = Marshal.SizeOf(typeof(DOCINFOW)), lpszDocName = \"MagicPhotobooth_\" + c }};\n\
                            if (StartDocW(hdc, ref di) <= 0) throw new Exception(\"StartDocW failed\");\n\
                            try {{\n\
                                if (StartPage(hdc) <= 0) throw new Exception(\"StartPage failed\");\n\
                                using (Graphics g = Graphics.FromHdc(hdc)) {{\n\
                                    g.PageUnit = GraphicsUnit.Pixel;\n\
                                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;\n\
                                    g.SmoothingMode = SmoothingMode.HighQuality;\n\
                                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;\n\
                                    g.DrawImage(img, new Rectangle(0, 0, w, h), new Rectangle(0, 0, img.Width, img.Height), GraphicsUnit.Pixel);\n\
                                }}\n\
                                EndPage(hdc);\n\
                            }} finally {{\n\
                                EndDoc(hdc);\n\
                            }}\n\
                        }} finally {{\n\
                            DeleteDC(hdc);\n\
                        }}\n\
                    }}\n\
                }}\n\
            }} finally {{\n\
                Marshal.FreeHGlobal(pMod);\n\
            }}\n\
        }} finally {{\n\
            PTCloseProvider(prov);\n\
        }}\n\
    }}\n\
}}\n\
'@; \
             Add-Type -TypeDefinition $cs -ReferencedAssemblies System.Drawing, System.Printing; \
             [DnpDirectGdi]::PrintCopies('{safe_queue}', $ticketXml, '{safe_path}', {cutter_flag}, {copies}); \
             Write-Output 'DIRECT_PRINT_OK'"
        );

        let encoded = encode_ps_utf16le_base64(&script);
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-STA",
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let result = cmd.output();
        let _ = fs::remove_file(&temp_jpg);

        let output = result.map_err(|err| {
            CommandError::PrinterIo(format!("failed launching Windows print spooler helper: {err}"))
        })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            return Err(CommandError::PrinterIo(format!(
                "direct print to '{queue_name}' failed: {} {}",
                stderr.trim(),
                stdout.trim()
            )));
        }

        let written_files = (1..=copies)
            .map(|idx| format!("job_{idx:02}_of_{copies:02}_{}_{short_id}", layout.file_slug()))
            .collect();

        Ok(PrintJobResult {
            layout,
            target_folder: format!("Kolejka Windows: {queue_name} ({cutter_option})"),
            copies_written: copies,
            written_files,
        })
    })
    .await
    .map_err(|err| CommandError::Internal(format!("direct print task failed: {err}")))?
}

fn sanitize_ps_single_quoted(input: &str) -> String {
    input.replace('\'', "''")
}

fn encode_ps_utf16le_base64(script: &str) -> String {
    let mut bytes = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    STANDARD.encode(&bytes)
}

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
