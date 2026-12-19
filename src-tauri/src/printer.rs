use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::CommandError;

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

/// Summary returned after writing `N` print copies into a DNP HFP folder.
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
