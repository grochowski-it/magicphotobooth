use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use uuid::Uuid;

use crate::error::CommandError;

/// Root archive folder directly on `C:\` per operator requirement (`Chmurka 5-2`).
pub const DEFAULT_ARCHIVE_ROOT: &str = r"C:\Zapisy z fotobudki";

/// Snapshot of the active event archive directory paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivePaths {
    pub root_dir: String,
    pub event_dir: String,
    pub raw_dir: String,
    pub prints_dir: String,
    pub event_name: String,
}

/// Sanitizes an optional Polish event name for safe Windows directory names.
pub fn sanitize_event_name(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();

    cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_end_matches('.')
        .chars()
        .take(64)
        .collect()
}

/// Builds `YYYY-MM-DD` (UTC/local-safe civil date without external crates) + optional event name.
pub fn build_event_folder_name(date_prefix: &str, event_name: &str) -> String {
    let safe_name = sanitize_event_name(event_name);
    if safe_name.is_empty() {
        date_prefix.to_owned()
    } else {
        format!("{date_prefix} {safe_name}")
    }
}

/// Returns today's `YYYY-MM-DD` date string (using local civil calculation from epoch).
pub fn today_date_prefix() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Civil date from Unix days (Howard Hinnant algorithm, pure integer arithmetic).
    let z = (secs / 86_400) as i64 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}")
}

/// Resolves and ensures `C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa]>\RAW` and `\Wydruki` exist.
pub fn resolve_archive_paths(root: &Path, date_prefix: &str, event_name: &str) -> ArchivePaths {
    let folder_name = build_event_folder_name(date_prefix, event_name);
    let event_dir = root.join(&folder_name);
    let raw_dir = event_dir.join("RAW");
    let prints_dir = event_dir.join("Wydruki");

    ArchivePaths {
        root_dir: root.to_string_lossy().into_owned(),
        event_dir: event_dir.to_string_lossy().into_owned(),
        raw_dir: raw_dir.to_string_lossy().into_owned(),
        prints_dir: prints_dir.to_string_lossy().into_owned(),
        event_name: sanitize_event_name(event_name),
    }
}

/// Ensures both `RAW` and `Wydruki` subdirectories exist on disk (non-blocking).
pub async fn ensure_archive_dirs(
    root: PathBuf,
    date_prefix: String,
    event_name: String,
) -> Result<ArchivePaths, CommandError> {
    tokio::task::spawn_blocking(move || {
        let paths = resolve_archive_paths(&root, &date_prefix, &event_name);
        fs::create_dir_all(&paths.raw_dir).map_err(|err| {
            CommandError::PrinterIo(format!(
                "cannot create RAW archive dir {}: {err}",
                paths.raw_dir
            ))
        })?;
        fs::create_dir_all(&paths.prints_dir).map_err(|err| {
            CommandError::PrinterIo(format!(
                "cannot create Wydruki archive dir {}: {err}",
                paths.prints_dir
            ))
        })?;
        Ok(paths)
    })
    .await
    .map_err(|err| CommandError::Internal(format!("archive dir task failed: {err}")))?
}

/// Atomically archives a JPEG (full-res original into `RAW/` or composed sheet into `Wydruki/`).
pub async fn save_archive_jpeg(
    target_dir: PathBuf,
    prefix: String,
    bytes: Vec<u8>,
) -> Result<String, CommandError> {
    if bytes.len() < 2 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Err(CommandError::PrinterInvalidInput(
            "archive payload is not a valid JPEG".to_owned(),
        ));
    }

    tokio::task::spawn_blocking(move || {
        fs::create_dir_all(&target_dir).map_err(|err| {
            CommandError::PrinterIo(format!(
                "cannot create archive directory {}: {err}",
                target_dir.display()
            ))
        })?;

        let ts_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let short_id = &Uuid::new_v4().simple().to_string()[..6];
        let safe_prefix = sanitize_event_name(&prefix).replace(' ', "_");
        let slug = if safe_prefix.is_empty() {
            "photo".to_owned()
        } else {
            safe_prefix
        };

        let final_name = format!("{slug}_{ts_ms}_{short_id}.jpg");
        let temp_path = target_dir.join(format!(".tmp_{final_name}.part"));
        let final_path = target_dir.join(&final_name);

        let res = (|| -> std::io::Result<()> {
            let mut f = File::create(&temp_path)?;
            f.write_all(&bytes)?;
            f.sync_all()?;
            drop(f);
            fs::rename(&temp_path, &final_path)?;
            Ok(())
        })();

        if let Err(err) = res {
            let _ = fs::remove_file(&temp_path);
            return Err(CommandError::PrinterIo(format!(
                "failed saving archive file {}: {err}",
                final_path.display()
            )));
        }

        Ok(final_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|err| CommandError::Internal(format!("archive write task failed: {err}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINIMAL_JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0xFF, 0xD9];

    #[test]
    fn builds_clean_dated_event_folder_names_with_polish_chars() {
        assert_eq!(
            build_event_folder_name("2026-12-19", "Wesele Ani & Tomka / Sala: 1"),
            "2026-12-19 Wesele Ani & Tomka Sala 1"
        );
        assert_eq!(build_event_folder_name("2026-12-19", "   "), "2026-12-19");
    }

    #[tokio::test]
    async fn creates_raw_and_wydruki_dirs_and_writes_jpegs_atomically() {
        let temp_root = std::env::temp_dir().join(format!("mpb_archive_{}", Uuid::new_v4()));
        let paths = ensure_archive_dirs(
            temp_root.clone(),
            "2026-12-19".to_owned(),
            "Wesele Testowe".to_owned(),
        )
        .await
        .expect("archive dirs created");

        assert!(Path::new(&paths.raw_dir).is_dir());
        assert!(Path::new(&paths.prints_dir).is_dir());

        let saved_raw = save_archive_jpeg(
            PathBuf::from(&paths.raw_dir),
            "raw_shot".to_owned(),
            MINIMAL_JPEG.to_vec(),
        )
        .await
        .expect("raw jpeg saved");
        assert!(Path::new(&saved_raw).is_file());

        let _ = fs::remove_dir_all(&temp_root);
    }
}
