use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use uuid::Uuid;

use crate::error::CommandError;

/// Root archive folder directly on `C:\` per operator requirement (`Chmurka 5-2`).
pub const DEFAULT_ARCHIVE_ROOT: &str = r"C:\Zapisy z fotobudki";

/// Subdirectory under the archive root where downloaded PNG frame templates are stored.
pub const FRAME_TEMPLATES_SUBDIR: &str = "Szablony ramek";

/// Subdirectory under `app_local_data_dir` where custom operator PNG frames are persisted
/// (kept outside WebView2's 5 MB `localStorage` quota).
pub const CUSTOM_FRAMES_SUBDIR: &str = "frames";

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
const MAX_PNG_BYTES: usize = 25 * 1024 * 1024;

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
/// Truncates to 64 characters *before* trimming trailing dots/spaces so Windows never strips them.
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

    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let truncated: String = collapsed.chars().take(64).collect();
    truncated.trim_end_matches(['.', ' ']).to_owned()
}

/// Builds `YYYY-MM-DD` + optional event name.
pub fn build_event_folder_name(date_prefix: &str, event_name: &str) -> String {
    let safe_name = sanitize_event_name(event_name);
    if safe_name.is_empty() {
        date_prefix.to_owned()
    } else {
        format!("{date_prefix} {safe_name}")
    }
}

/// Returns today's local `YYYY-MM-DD` date string (Win32 `GetLocalTime` on Windows so Poland
/// CET/CEST dates match local wall-clock time instead of flipping at 01:00/02:00 UTC).
#[cfg(windows)]
pub fn today_date_prefix() -> String {
    let st = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    format!("{:04}-{:02}-{:02}", st.wYear, st.wMonth, st.wDay)
}

/// Fallback civil date calculation on non-Windows hosts.
#[cfg(not(windows))]
pub fn today_date_prefix() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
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

/// Resolves `C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa]>\RAW` and `\Wydruki`.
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
            CommandError::ArchiveIo(format!(
                "cannot create RAW archive dir {}: {err}",
                paths.raw_dir
            ))
        })?;
        fs::create_dir_all(&paths.prints_dir).map_err(|err| {
            CommandError::ArchiveIo(format!(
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
        return Err(CommandError::ArchiveInvalidInput(
            "archive payload is not a valid JPEG".to_owned(),
        ));
    }

    tokio::task::spawn_blocking(move || {
        fs::create_dir_all(&target_dir).map_err(|err| {
            CommandError::ArchiveIo(format!(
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

        write_atomic_archive_file(&temp_path, &final_path, &bytes)?;
        Ok(final_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|err| CommandError::Internal(format!("archive write task failed: {err}")))?
}

/// Validates that `filename` is a safe single-segment JPEG basename (blocks path traversal,
/// hidden/temp `.part` files, drive/ADS colons, and control characters).
pub fn is_safe_archive_jpeg_name(filename: &str) -> bool {
    if filename.is_empty() || filename.starts_with('.') || filename.contains("..") {
        return false;
    }
    if filename
        .chars()
        .any(|ch| ch == '/' || ch == '\\' || ch == ':' || ch.is_control())
    {
        return false;
    }
    let mut components = Path::new(filename).components();
    if !matches!(
        (components.next(), components.next()),
        (Some(Component::Normal(_)), None)
    ) {
        return false;
    }

    let lower = filename.to_ascii_lowercase();
    (lower.ends_with(".jpg") && lower.len() > 4) || (lower.ends_with(".jpeg") && lower.len() > 5)
}

/// Lists safe archived JPEG basenames in `raw_dir`, sorted chronologically ascending.
/// Returns an empty list without error when the directory does not exist yet.
pub async fn list_archive_jpegs(raw_dir: PathBuf) -> Result<Vec<String>, CommandError> {
    tokio::task::spawn_blocking(move || {
        let entries = match fs::read_dir(&raw_dir) {
            Ok(rd) => rd,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => {
                return Err(CommandError::ArchiveIo(format!(
                    "cannot read RAW archive directory {}: {err}",
                    raw_dir.display()
                )));
            }
        };

        let mut items: Vec<(u128, String)> = Vec::new();
        for entry_res in entries {
            let Ok(entry) = entry_res else {
                continue;
            };
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !is_safe_archive_jpeg_name(&name) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let modified_ns = meta
                .modified()
                .ok()
                .and_then(|ts| ts.duration_since(UNIX_EPOCH).ok())
                .map(|dur| dur.as_nanos())
                .unwrap_or(0);
            items.push((modified_ns, name));
        }

        items.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        Ok(items.into_iter().map(|(_, name)| name).collect())
    })
    .await
    .map_err(|err| CommandError::Internal(format!("archive list task failed: {err}")))?
}

/// Reads a single archived RAW JPEG from `raw_dir` after strict basename validation,
/// fail-closed canonical path containment check, and JPEG SOI (`0xFF 0xD8`) verification.
pub async fn read_archive_jpeg(
    raw_dir: PathBuf,
    filename: String,
) -> Result<Vec<u8>, CommandError> {
    if !is_safe_archive_jpeg_name(&filename) {
        return Err(CommandError::ArchiveInvalidInput(format!(
            "invalid archive JPEG filename: {filename}"
        )));
    }

    tokio::task::spawn_blocking(move || {
        let target_path = raw_dir.join(&filename);
        let meta = fs::metadata(&target_path).map_err(|err| {
            CommandError::ArchiveIo(format!(
                "cannot access archived JPEG {}: {err}",
                target_path.display()
            ))
        })?;
        if !meta.is_file() {
            return Err(CommandError::ArchiveIo(format!(
                "archived path is not a regular file: {}",
                target_path.display()
            )));
        }

        let canon_dir = fs::canonicalize(&raw_dir).map_err(|err| {
            CommandError::ArchiveIo(format!(
                "cannot canonicalize RAW directory {}: {err}",
                raw_dir.display()
            ))
        })?;
        let canon_file = fs::canonicalize(&target_path).map_err(|err| {
            CommandError::ArchiveIo(format!(
                "cannot canonicalize archived JPEG {}: {err}",
                target_path.display()
            ))
        })?;
        if !canon_file.starts_with(&canon_dir) {
            return Err(CommandError::ArchiveInvalidInput(format!(
                "archive filename escapes RAW directory: {filename}"
            )));
        }

        let bytes = fs::read(&canon_file).map_err(|err| {
            CommandError::ArchiveIo(format!(
                "cannot read archived JPEG {}: {err}",
                canon_file.display()
            ))
        })?;

        if bytes.len() < 2 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
            return Err(CommandError::ArchiveIo(format!(
                "archived file {filename} is not a valid JPEG"
            )));
        }

        Ok(bytes)
    })
    .await
    .map_err(|err| CommandError::Internal(format!("archive read task failed: {err}")))?
}

/// Validates that `filename` is a safe single-segment `.png` basename (`1..=120` chars)
/// with no path traversal, drive/ADS colons, Windows reserved characters, or control chars.
pub fn is_safe_frame_template_png_name(filename: &str) -> bool {
    let char_len = filename.chars().count();
    if !(1..=120).contains(&char_len) || filename.starts_with('.') || filename.contains("..") {
        return false;
    }
    if filename.chars().any(|ch| {
        matches!(ch, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*') || ch.is_control()
    }) {
        return false;
    }
    let mut components = Path::new(filename).components();
    if !matches!(
        (components.next(), components.next()),
        (Some(Component::Normal(_)), None)
    ) {
        return false;
    }

    let lower = filename.to_ascii_lowercase();
    lower.ends_with(".png") && lower.len() > 4
}

/// Atomically saves a validated PNG frame template into `<root>\Szablony ramek\<filename>`.
pub async fn save_frame_template(
    root: PathBuf,
    filename: String,
    png_bytes: Vec<u8>,
) -> Result<String, CommandError> {
    if !is_safe_frame_template_png_name(&filename) {
        return Err(CommandError::ArchiveInvalidInput(format!(
            "invalid frame template PNG filename: {filename}"
        )));
    }
    validate_png_bytes(&png_bytes, "frame template")?;

    tokio::task::spawn_blocking(move || {
        let target_dir = root.join(FRAME_TEMPLATES_SUBDIR);
        fs::create_dir_all(&target_dir).map_err(|err| {
            CommandError::ArchiveIo(format!(
                "cannot create frame templates directory {}: {err}",
                target_dir.display()
            ))
        })?;

        let temp_name = format!(".tmp_{}_{}.part", Uuid::new_v4().simple(), filename);
        let temp_path = target_dir.join(temp_name);
        let final_path = target_dir.join(&filename);

        write_atomic_archive_file(&temp_path, &final_path, &png_bytes)?;
        Ok(final_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|err| CommandError::Internal(format!("frame template write task failed: {err}")))?
}

fn resolve_custom_frame_filename(slot: &str) -> Result<&'static str, CommandError> {
    match slot.trim() {
        "4x6" | "portrait_4x6" => Ok("custom-frame-4x6.png"),
        "2x6" | "strips_2x6" => Ok("custom-frame-2x6.png"),
        other => Err(CommandError::ArchiveInvalidInput(format!(
            "invalid custom frame slot '{other}' (expected '4x6' or '2x6')"
        ))),
    }
}

/// Atomically persists an operator's custom wedding PNG frame under `<app_data_dir>/frames/`
/// (avoiding WebView2's 5 MB `localStorage` quota). Accepts raw base64 or `data:image/png;base64,...`.
pub async fn save_custom_frame(
    app_data_dir: PathBuf,
    slot: String,
    png_base64: String,
) -> Result<String, CommandError> {
    let file_name = resolve_custom_frame_filename(&slot)?;
    let trimmed = png_base64.trim();
    let payload = trimmed
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(trimmed);

    let png_bytes = STANDARD.decode(payload).map_err(|err| {
        CommandError::ArchiveInvalidInput(format!("invalid base64 custom frame PNG: {err}"))
    })?;
    validate_png_bytes(&png_bytes, "custom frame")?;

    tokio::task::spawn_blocking(move || {
        let frames_dir = app_data_dir.join(CUSTOM_FRAMES_SUBDIR);
        fs::create_dir_all(&frames_dir).map_err(|err| {
            CommandError::ArchiveIo(format!(
                "cannot create custom frames directory {}: {err}",
                frames_dir.display()
            ))
        })?;

        let temp_path =
            frames_dir.join(format!(".tmp_{}_{file_name}.part", Uuid::new_v4().simple()));
        let final_path = frames_dir.join(file_name);
        write_atomic_archive_file(&temp_path, &final_path, &png_bytes)?;
        Ok(final_path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|err| CommandError::Internal(format!("custom frame save task failed: {err}")))?
}

/// Loads a previously persisted custom PNG frame as a `data:image/png;base64,...` data URL,
/// returning `Ok(None)` when no custom frame exists for `slot`.
pub async fn load_custom_frame(
    app_data_dir: PathBuf,
    slot: String,
) -> Result<Option<String>, CommandError> {
    let file_name = resolve_custom_frame_filename(&slot)?;

    tokio::task::spawn_blocking(move || {
        let path = app_data_dir.join(CUSTOM_FRAMES_SUBDIR).join(file_name);
        let bytes = match fs::read(&path) {
            Ok(data) => data,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
            Err(err) => {
                return Err(CommandError::ArchiveIo(format!(
                    "cannot read custom frame {}: {err}",
                    path.display()
                )));
            }
        };
        validate_png_bytes(&bytes, "custom frame")?;
        Ok(Some(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(&bytes)
        )))
    })
    .await
    .map_err(|err| CommandError::Internal(format!("custom frame load task failed: {err}")))?
}

/// Deletes a persisted custom PNG frame for `slot` (succeeds cleanly if already absent).
pub async fn delete_custom_frame(app_data_dir: PathBuf, slot: String) -> Result<(), CommandError> {
    let file_name = resolve_custom_frame_filename(&slot)?;

    tokio::task::spawn_blocking(move || {
        let path = app_data_dir.join(CUSTOM_FRAMES_SUBDIR).join(file_name);
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
            Err(err) => Err(CommandError::ArchiveIo(format!(
                "cannot remove custom frame {}: {err}",
                path.display()
            ))),
        }
    })
    .await
    .map_err(|err| CommandError::Internal(format!("custom frame delete task failed: {err}")))?
}

fn validate_png_bytes(bytes: &[u8], label: &str) -> Result<(), CommandError> {
    if bytes.len() > MAX_PNG_BYTES {
        return Err(CommandError::ArchiveInvalidInput(format!(
            "{label} PNG exceeds maximum allowed size (25 MB)"
        )));
    }
    if bytes.len() < PNG_SIGNATURE.len() || !bytes.starts_with(&PNG_SIGNATURE) {
        return Err(CommandError::ArchiveInvalidInput(format!(
            "{label} payload is not a valid PNG"
        )));
    }
    Ok(())
}

fn write_atomic_archive_file(
    temp_path: &Path,
    final_path: &Path,
    bytes: &[u8],
) -> Result<(), CommandError> {
    let res = (|| -> std::io::Result<()> {
        let mut f = File::create(temp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(temp_path, final_path)?;
        Ok(())
    })();

    if let Err(err) = res {
        let _ = fs::remove_file(temp_path);
        return Err(CommandError::ArchiveIo(format!(
            "failed saving archive file {}: {err}",
            final_path.display()
        )));
    }
    Ok(())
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

        // 64-char truncation must not leave a trailing dot or space on Windows.
        let tricky = format!("{}. ...", "A".repeat(63));
        let sanitized = sanitize_event_name(&tricky);
        assert!(!sanitized.ends_with('.'));
        assert!(!sanitized.ends_with(' '));
        assert!(sanitized.chars().count() <= 64);
    }

    #[test]
    fn today_date_prefix_formats_valid_iso_date() {
        let date = today_date_prefix();
        assert_eq!(date.len(), 10);
        assert_eq!(&date[4..5], "-");
        assert_eq!(&date[7..8], "-");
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

    #[tokio::test]
    async fn list_archive_jpegs_returns_empty_for_missing_directory() {
        let missing = std::env::temp_dir().join(format!("mpb_missing_{}", Uuid::new_v4()));
        let files = list_archive_jpegs(missing)
            .await
            .expect("missing directory should return empty list");
        assert!(files.is_empty());
    }

    #[tokio::test]
    async fn list_archive_jpegs_filters_temp_dirs_and_sorts_chronologically() {
        let temp_raw = std::env::temp_dir().join(format!("mpb_list_{}", Uuid::new_v4()));
        fs::create_dir_all(&temp_raw).expect("create temp raw dir");

        fs::write(temp_raw.join(".tmp_raw_1.jpg.part"), MINIMAL_JPEG).expect("write temp part");
        fs::write(temp_raw.join(".hidden.jpg"), MINIMAL_JPEG).expect("write hidden jpeg");
        fs::write(temp_raw.join("notes.txt"), b"not a photo").expect("write text");
        fs::create_dir_all(temp_raw.join("subdir.jpg")).expect("create subdir ending with .jpg");

        fs::write(temp_raw.join("raw_1000_aaaaaa.jpg"), MINIMAL_JPEG).expect("write first");
        std::thread::sleep(std::time::Duration::from_millis(15));
        fs::write(temp_raw.join("raw_2000_bbbbbb.jpg"), MINIMAL_JPEG).expect("write second");
        std::thread::sleep(std::time::Duration::from_millis(15));
        fs::write(temp_raw.join("raw_3000_cccccc.JPEG"), MINIMAL_JPEG).expect("write third");

        let files = list_archive_jpegs(temp_raw.clone())
            .await
            .expect("list archive jpegs");
        assert_eq!(
            files,
            vec![
                "raw_1000_aaaaaa.jpg",
                "raw_2000_bbbbbb.jpg",
                "raw_3000_cccccc.JPEG",
            ]
        );

        let _ = fs::remove_dir_all(&temp_raw);
    }

    #[tokio::test]
    async fn read_archive_jpeg_rejects_traversal_and_reads_valid_file() {
        let temp_raw = std::env::temp_dir().join(format!("mpb_read_{}", Uuid::new_v4()));
        fs::create_dir_all(&temp_raw).expect("create temp raw dir");

        for unsafe_name in [
            "",
            "../secret.jpg",
            "a/b.jpg",
            r"a\b.jpg",
            ".hidden.jpg",
            "file.txt",
            "C:drive.jpg",
            "bad\0name.jpg",
        ] {
            assert!(
                !is_safe_archive_jpeg_name(unsafe_name),
                "expected unsafe name to be rejected: {unsafe_name:?}"
            );
            let err = read_archive_jpeg(temp_raw.clone(), unsafe_name.to_owned())
                .await
                .expect_err("unsafe filename must fail");
            assert!(matches!(err, CommandError::ArchiveInvalidInput(_)));
        }

        let missing_err = read_archive_jpeg(temp_raw.clone(), "missing.jpg".to_owned())
            .await
            .expect_err("missing file must fail");
        assert!(matches!(missing_err, CommandError::ArchiveIo(_)));

        fs::write(temp_raw.join("corrupt.jpg"), b"NOT_A_JPEG").expect("write corrupt");
        let corrupt_err = read_archive_jpeg(temp_raw.clone(), "corrupt.jpg".to_owned())
            .await
            .expect_err("corrupt jpeg must fail");
        assert!(matches!(corrupt_err, CommandError::ArchiveIo(_)));

        fs::write(temp_raw.join("raw_1735511000000_abc123.jpg"), MINIMAL_JPEG)
            .expect("write valid jpeg");
        let bytes = read_archive_jpeg(temp_raw.clone(), "raw_1735511000000_abc123.jpg".to_owned())
            .await
            .expect("valid jpeg reads cleanly");
        assert_eq!(bytes, MINIMAL_JPEG);

        let _ = fs::remove_dir_all(&temp_raw);
    }

    #[tokio::test]
    async fn save_frame_template_writes_valid_png_atomically_and_overwrites() {
        let temp_root = std::env::temp_dir().join(format!("mpb_tpl_{}", Uuid::new_v4()));
        let png_v1 = [PNG_SIGNATURE.as_slice(), b"IHDR_V1"].concat();
        let png_v2 = [PNG_SIGNATURE.as_slice(), b"IHDR_V2_UPDATED"].concat();

        let saved_v1 = save_frame_template(
            temp_root.clone(),
            "szablon-paski-2x6.png".to_owned(),
            png_v1.clone(),
        )
        .await
        .expect("first PNG template save succeeds");

        let expected_path = temp_root
            .join(FRAME_TEMPLATES_SUBDIR)
            .join("szablon-paski-2x6.png");
        assert_eq!(PathBuf::from(&saved_v1), expected_path);
        assert_eq!(fs::read(&expected_path).expect("read v1"), png_v1);

        let saved_v2 = save_frame_template(
            temp_root.clone(),
            "szablon-paski-2x6.png".to_owned(),
            png_v2.clone(),
        )
        .await
        .expect("second PNG template save overwrites cleanly");
        assert_eq!(PathBuf::from(&saved_v2), expected_path);
        assert_eq!(fs::read(&expected_path).expect("read v2"), png_v2);

        let leftover_tmp = fs::read_dir(temp_root.join(FRAME_TEMPLATES_SUBDIR))
            .expect("read templates dir")
            .filter_map(Result::ok)
            .any(|e| e.file_name().to_string_lossy().starts_with(".tmp_"));
        assert!(!leftover_tmp, "no leftover .tmp files should remain");

        let _ = fs::remove_dir_all(&temp_root);
    }

    #[tokio::test]
    async fn save_frame_template_rejects_traversal_and_non_png_payloads() {
        let temp_root = std::env::temp_dir().join(format!("mpb_tpl_bad_{}", Uuid::new_v4()));
        let valid_png = [PNG_SIGNATURE.as_slice(), b"DATA"].concat();
        let too_long_name = format!("{}.png", "a".repeat(120));

        for bad_name in [
            "",
            "../evil.png",
            "a/b.png",
            r"a\b.png",
            ".hidden.png",
            "template.jpg",
            "C:evil.png",
            too_long_name.as_str(),
        ] {
            let err =
                save_frame_template(temp_root.clone(), bad_name.to_owned(), valid_png.clone())
                    .await
                    .expect_err("unsafe template name must fail");
            assert!(
                matches!(err, CommandError::ArchiveInvalidInput(_)),
                "expected ArchiveInvalidInput for {bad_name:?}, got {err:?}"
            );
        }

        for bad_bytes in [
            Vec::new(),
            b"NOT_A_PNG".to_vec(),
            MINIMAL_JPEG.to_vec(),
            vec![0x89, b'P', b'N', b'G'],
        ] {
            let err = save_frame_template(temp_root.clone(), "ok.png".to_owned(), bad_bytes)
                .await
                .expect_err("non-PNG payload must fail");
            assert!(matches!(err, CommandError::ArchiveInvalidInput(_)));
        }

        assert!(
            !temp_root.exists(),
            "rejected calls must not create archive directory"
        );
    }

    #[tokio::test]
    async fn custom_frame_roundtrip_saves_loads_and_deletes_safely() {
        let temp_app_dir = std::env::temp_dir().join(format!("mpb_frames_{}", Uuid::new_v4()));
        let valid_png = [PNG_SIGNATURE.as_slice(), b"FRAME_PAYLOAD"].concat();
        let data_url = format!("data:image/png;base64,{}", STANDARD.encode(&valid_png));

        assert_eq!(
            load_custom_frame(temp_app_dir.clone(), "2x6".to_owned())
                .await
                .expect("missing frame returns None"),
            None
        );

        let saved_path =
            save_custom_frame(temp_app_dir.clone(), "2x6".to_owned(), data_url.clone())
                .await
                .expect("save custom frame succeeds");
        assert!(Path::new(&saved_path).is_file());

        let loaded = load_custom_frame(temp_app_dir.clone(), "2x6".to_owned())
            .await
            .expect("load custom frame succeeds");
        assert_eq!(loaded.as_deref(), Some(data_url.as_str()));

        delete_custom_frame(temp_app_dir.clone(), "2x6".to_owned())
            .await
            .expect("delete custom frame succeeds");
        assert_eq!(
            load_custom_frame(temp_app_dir.clone(), "2x6".to_owned())
                .await
                .expect("deleted frame returns None"),
            None
        );

        let bad_slot = save_custom_frame(temp_app_dir.clone(), "../evil".to_owned(), data_url)
            .await
            .expect_err("invalid slot must be rejected");
        assert!(matches!(bad_slot, CommandError::ArchiveInvalidInput(_)));

        let _ = fs::remove_dir_all(&temp_app_dir);
    }
}
