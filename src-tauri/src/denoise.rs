use std::time::Instant;

use jpeg_encoder::{ColorType, Density, Encoder, SamplingFactor};
use zune_jpeg::JpegDecoder;
use zune_jpeg::zune_core::bytestream::ZCursor;
use zune_jpeg::zune_core::colorspace::ColorSpace;
use zune_jpeg::zune_core::options::DecoderOptions;

const OUTPUT_JPEG_QUALITY: u8 = 94;
const OUTPUT_DPI: u16 = 300;
const DOWNSCALE_THRESHOLD_PX: usize = 2600;
const FALLBACK_ISO: u32 = 1600;

/// Metadata extracted directly from a JPEG APP1 EXIF segment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExifMeta {
    pub iso: Option<u32>,
    pub orientation: u16,
}

impl Default for ExifMeta {
    fn default() -> Self {
        Self {
            iso: None,
            orientation: 1,
        }
    }
}

/// Result of running the ISO-adaptive denoising pipeline on a JPEG payload.
#[derive(Debug, Clone)]
pub struct DenoiseOutcome {
    pub bytes: Vec<u8>,
    pub iso: Option<u32>,
    pub width: u32,
    pub height: u32,
    pub elapsed_ms: u64,
    pub applied: bool,
}

#[derive(Debug, Clone, Copy)]
struct DenoiseProfile {
    chroma_radius: usize,
    luma_radius: usize,
    guided_eps: f32,
    unsharp_amount: f32,
    unsharp_threshold: f32,
    max_shadow_lift: f32,
}

impl DenoiseProfile {
    fn for_iso(iso: Option<u32>) -> Self {
        let effective_iso = iso.unwrap_or(FALLBACK_ISO);
        if effective_iso <= 400 {
            Self {
                chroma_radius: 1,
                luma_radius: 2,
                guided_eps: 0.00035,
                unsharp_amount: 0.18,
                unsharp_threshold: 0.025,
                max_shadow_lift: 0.16,
            }
        } else if effective_iso <= 1000 {
            Self {
                chroma_radius: 3,
                luma_radius: 3,
                guided_eps: 0.0009,
                unsharp_amount: 0.24,
                unsharp_threshold: 0.030,
                max_shadow_lift: 0.24,
            }
        } else if effective_iso <= 2500 {
            Self {
                chroma_radius: 5,
                luma_radius: 4,
                guided_eps: 0.0018,
                unsharp_amount: 0.28,
                unsharp_threshold: 0.035,
                max_shadow_lift: 0.28,
            }
        } else {
            Self {
                chroma_radius: 7,
                luma_radius: 5,
                guided_eps: 0.0032,
                unsharp_amount: 0.32,
                unsharp_threshold: 0.040,
                max_shadow_lift: 0.32,
            }
        }
    }
}

struct YcbcrPlanes {
    y: Vec<f32>,
    cb: Vec<f32>,
    cr: Vec<f32>,
    width: usize,
    height: usize,
}

/// Parses EXIF `ISOSpeedRatings` (`0x8827`) and `Orientation` (`0x0112`, values `1..=8`)
/// directly from raw JPEG bytes without external dependencies.
pub fn parse_exif_meta(jpeg_bytes: &[u8]) -> ExifMeta {
    let mut meta = ExifMeta::default();
    if jpeg_bytes.len() < 4 || jpeg_bytes[0] != 0xFF || jpeg_bytes[1] != 0xD8 {
        return meta;
    }

    let mut pos = 2usize;
    while pos + 1 < jpeg_bytes.len() {
        while pos < jpeg_bytes.len() && jpeg_bytes[pos] != 0xFF {
            pos += 1;
        }
        while pos < jpeg_bytes.len() && jpeg_bytes[pos] == 0xFF {
            pos += 1;
        }
        if pos >= jpeg_bytes.len() {
            break;
        }

        let marker = jpeg_bytes[pos];
        pos += 1;

        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }

        let Some(len_bytes) = jpeg_bytes.get(pos..pos + 2) else {
            break;
        };
        let seg_len = usize::from(u16::from_be_bytes([len_bytes[0], len_bytes[1]]));
        if seg_len < 2 {
            break;
        }
        let Some(seg_end) = pos.checked_add(seg_len) else {
            break;
        };
        let Some(payload) = jpeg_bytes.get(pos + 2..seg_end) else {
            break;
        };

        if marker == 0xE1
            && payload.len() >= 14
            && payload.get(0..6) == Some(b"Exif\0\0".as_slice())
            && let Some(parsed) = parse_tiff_exif(&payload[6..])
        {
            meta = parsed;
            break;
        }

        pos = seg_end;
    }

    meta
}

fn parse_tiff_exif(tiff: &[u8]) -> Option<ExifMeta> {
    let little_endian = match tiff.get(0..2) {
        Some(b"II") => true,
        Some(b"MM") => false,
        _ => return None,
    };

    if read_u16(tiff, 2, little_endian)? != 42 {
        return None;
    }

    let ifd0_offset = usize::try_from(read_u32(tiff, 4, little_endian)?).ok()?;
    let ifd0_count = usize::from(read_u16(tiff, ifd0_offset, little_endian)?);

    let mut orientation = 1u16;
    let mut exif_ifd_offset: Option<usize> = None;

    for idx in 0..ifd0_count {
        let entry_off = ifd0_offset
            .checked_add(2)?
            .checked_add(idx.checked_mul(12)?)?;
        let tag = read_u16(tiff, entry_off, little_endian)?;
        let field_type = read_u16(tiff, entry_off + 2, little_endian)?;
        let count = read_u32(tiff, entry_off + 4, little_endian)?;

        if tag == 0x0112 && field_type == 3 && count >= 1 {
            if let Some(val) =
                read_ifd_scalar_u32(tiff, entry_off, field_type, count, little_endian)
                && let Ok(orient_u16) = u16::try_from(val)
                && (1..=8).contains(&orient_u16)
            {
                orientation = orient_u16;
            }
        } else if tag == 0x8769
            && field_type == 4
            && count >= 1
            && let Some(off) =
                read_ifd_scalar_u32(tiff, entry_off, field_type, count, little_endian)
        {
            exif_ifd_offset = usize::try_from(off).ok();
        }
    }

    let mut iso: Option<u32> = None;
    if let Some(sub_off) = exif_ifd_offset
        && let Some(sub_count) = read_u16(tiff, sub_off, little_endian).map(usize::from)
    {
        for idx in 0..sub_count {
            let Some(entry_off) = sub_off
                .checked_add(2)
                .and_then(|base| idx.checked_mul(12).and_then(|d| base.checked_add(d)))
            else {
                break;
            };
            let Some(tag) = read_u16(tiff, entry_off, little_endian) else {
                break;
            };
            let Some(field_type) = read_u16(tiff, entry_off + 2, little_endian) else {
                break;
            };
            let Some(count) = read_u32(tiff, entry_off + 4, little_endian) else {
                break;
            };

            if (tag == 0x8827 || (tag == 0x8833 && iso.is_none()))
                && matches!(field_type, 3 | 4)
                && count >= 1
                && let Some(val) =
                    read_ifd_scalar_u32(tiff, entry_off, field_type, count, little_endian)
                && val > 0
            {
                iso = Some(val);
                if tag == 0x8827 {
                    break;
                }
            }
        }
    }

    Some(ExifMeta { iso, orientation })
}

fn read_ifd_scalar_u32(
    tiff: &[u8],
    entry_off: usize,
    field_type: u16,
    count: u32,
    little_endian: bool,
) -> Option<u32> {
    let val_off = entry_off.checked_add(8)?;
    match field_type {
        3 => {
            // SHORT (2 bytes each): fits inline in 4-byte value/offset slot when count <= 2.
            if count <= 2 {
                read_u16(tiff, val_off, little_endian).map(u32::from)
            } else {
                let data_off = usize::try_from(read_u32(tiff, val_off, little_endian)?).ok()?;
                read_u16(tiff, data_off, little_endian).map(u32::from)
            }
        }
        4 => {
            // LONG (4 bytes each): fits inline when count == 1.
            if count == 1 {
                read_u32(tiff, val_off, little_endian)
            } else {
                let data_off = usize::try_from(read_u32(tiff, val_off, little_endian)?).ok()?;
                read_u32(tiff, data_off, little_endian)
            }
        }
        _ => None,
    }
}

fn read_u16(buf: &[u8], offset: usize, little_endian: bool) -> Option<u16> {
    let bytes = buf.get(offset..offset.checked_add(2)?)?;
    Some(if little_endian {
        u16::from_le_bytes([bytes[0], bytes[1]])
    } else {
        u16::from_be_bytes([bytes[0], bytes[1]])
    })
}

fn read_u32(buf: &[u8], offset: usize, little_endian: bool) -> Option<u32> {
    let bytes = buf.get(offset..offset.checked_add(4)?)?;
    Some(if little_endian {
        u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
    } else {
        u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
    })
}

/// Runs the full pure-Rust ISO-adaptive denoising pipeline on a JPEG byte slice:
/// 1. Parses EXIF `ISO` and `Orientation`.
/// 2. Decodes directly into `YCbCr` via `zune-jpeg` with strict bounds checks.
/// 3. Applies 2×2 area-average downscale when `max(w, h) > 2600` (`5184×3456 → 2592×1728`).
/// 4. Physically normalizes EXIF orientation (`1..=8`) to canonical orientation `1`.
/// 5. Denoises `Cb`/`Cr` (2-pass separable box blur, `f64` accumulator) and `Y`
///    (He-Sun-Tang Fast Guided Filter, `s=2`, Anti-Wax `eps <= 0.0032`).
/// 6. Applies highlight-safe shadow lift + coring unsharp mask on `Y`.
/// 7. Re-encodes as `YCbCr` JPEG quality `94` at `300 DPI`.
pub fn denoise_jpeg_bytes(jpeg_bytes: &[u8]) -> Result<DenoiseOutcome, String> {
    let started = Instant::now();
    if jpeg_bytes.len() < 4 || jpeg_bytes[0] != 0xFF || jpeg_bytes[1] != 0xD8 {
        return Err("input payload is not a valid JPEG (missing SOI marker)".to_owned());
    }

    let exif = parse_exif_meta(jpeg_bytes);
    let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::YCbCr);
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(jpeg_bytes), options);
    let pixels = decoder
        .decode()
        .map_err(|err| format!("JPEG decode failed: {err}"))?;
    let info = decoder
        .info()
        .ok_or_else(|| "JPEG decoder returned no image metadata".to_owned())?;

    let src_w = usize::from(info.width);
    let src_h = usize::from(info.height);
    if src_w < 2 || src_h < 2 {
        return Err(format!(
            "JPEG dimensions too small for denoising ({src_w}x{src_h})"
        ));
    }

    let expected_len = src_w
        .checked_mul(src_h)
        .and_then(|px| px.checked_mul(3))
        .ok_or_else(|| format!("JPEG dimension overflow ({src_w}x{src_h})"))?;
    if pixels.len() != expected_len {
        return Err(format!(
            "unexpected decoded YCbCr buffer length: got {}, expected {} ({src_w}x{src_h}x3)",
            pixels.len(),
            expected_len
        ));
    }

    let mut planes = if src_w.max(src_h) > DOWNSCALE_THRESHOLD_PX {
        deinterleave_and_downscale_2x2(&pixels, src_w, src_h)
    } else {
        deinterleave_full(&pixels, src_w, src_h)
    };
    drop(pixels);

    if exif.orientation != 1 {
        planes = apply_exif_orientation(planes, exif.orientation);
    }

    let profile = DenoiseProfile::for_iso(exif.iso);
    let max_r = planes.width.min(planes.height).saturating_sub(1);

    let chroma_r = profile.chroma_radius.min(max_r);
    if chroma_r > 0 {
        planes.cb = box_blur_two_pass(&planes.cb, planes.width, planes.height, chroma_r);
        planes.cr = box_blur_two_pass(&planes.cr, planes.width, planes.height, chroma_r);
    }

    let luma_r = profile.luma_radius.min(max_r);
    if luma_r > 0 {
        planes.y = fast_guided_filter_luma(
            &planes.y,
            planes.width,
            planes.height,
            luma_r,
            profile.guided_eps,
        );
    }

    apply_shadow_lift_and_coring_unsharp(&mut planes.y, planes.width, planes.height, profile);

    let out_bytes = encode_ycbcr_jpeg(&planes)?;
    let width_u32 = u32::try_from(planes.width)
        .map_err(|_| format!("output width out of u32 range: {}", planes.width))?;
    let height_u32 = u32::try_from(planes.height)
        .map_err(|_| format!("output height out of u32 range: {}", planes.height))?;
    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

    Ok(DenoiseOutcome {
        bytes: out_bytes,
        iso: exif.iso,
        width: width_u32,
        height: height_u32,
        elapsed_ms,
        applied: true,
    })
}

fn deinterleave_full(pixels: &[u8], width: usize, height: usize) -> YcbcrPlanes {
    let count = width * height;
    let mut y = Vec::with_capacity(count);
    let mut cb = Vec::with_capacity(count);
    let mut cr = Vec::with_capacity(count);
    let inv_255 = 1.0f32 / 255.0f32;

    for chunk in pixels.as_chunks::<3>().0 {
        y.push(f32::from(chunk[0]) * inv_255);
        cb.push(f32::from(chunk[1]) * inv_255);
        cr.push(f32::from(chunk[2]) * inv_255);
    }

    YcbcrPlanes {
        y,
        cb,
        cr,
        width,
        height,
    }
}

/// Area-average 2×2 downscale (`(w/2) x (h/2)`), reducing noise variance by 4× (+1 EV).
/// Safely truncates any trailing odd pixel row/column so odd dimensions never panic.
fn deinterleave_and_downscale_2x2(pixels: &[u8], src_w: usize, src_h: usize) -> YcbcrPlanes {
    let dst_w = src_w / 2;
    let dst_h = src_h / 2;
    let count = dst_w * dst_h;
    let mut y = vec![0.0f32; count];
    let mut cb = vec![0.0f32; count];
    let mut cr = vec![0.0f32; count];

    let row_stride = src_w * 3;
    let inv_scale = 1.0f32 / (4.0f32 * 255.0f32);

    for dy in 0..dst_h {
        let row0_start = (dy * 2) * row_stride;
        let row1_start = row0_start + row_stride;
        let row0 = &pixels[row0_start..row0_start + dst_w * 6];
        let row1 = &pixels[row1_start..row1_start + dst_w * 6];
        let dst_row = dy * dst_w;

        for dx in 0..dst_w {
            let x0 = dx * 6;
            let x1 = x0 + 3;
            let y_sum = u32::from(row0[x0])
                + u32::from(row0[x1])
                + u32::from(row1[x0])
                + u32::from(row1[x1]);
            let cb_sum = u32::from(row0[x0 + 1])
                + u32::from(row0[x1 + 1])
                + u32::from(row1[x0 + 1])
                + u32::from(row1[x1 + 1]);
            let cr_sum = u32::from(row0[x0 + 2])
                + u32::from(row0[x1 + 2])
                + u32::from(row1[x0 + 2])
                + u32::from(row1[x1 + 2]);

            let out_idx = dst_row + dx;
            y[out_idx] = (y_sum as f32) * inv_scale;
            cb[out_idx] = (cb_sum as f32) * inv_scale;
            cr[out_idx] = (cr_sum as f32) * inv_scale;
        }
    }

    YcbcrPlanes {
        y,
        cb,
        cr,
        width: dst_w,
        height: dst_h,
    }
}

/// Physically transforms planar `(Y, Cb, Cr)` buffers according to EXIF Orientation `1..=8`
/// so the re-encoded JPEG always has canonical orientation `1`.
fn apply_exif_orientation(planes: YcbcrPlanes, orientation: u16) -> YcbcrPlanes {
    if !(2..=8).contains(&orientation) {
        return planes;
    }
    let (out_w, out_h) = match orientation {
        5..=8 => (planes.height, planes.width),
        _ => (planes.width, planes.height),
    };

    let y = transform_plane(&planes.y, planes.width, planes.height, orientation);
    let cb = transform_plane(&planes.cb, planes.width, planes.height, orientation);
    let cr = transform_plane(&planes.cr, planes.width, planes.height, orientation);

    YcbcrPlanes {
        y,
        cb,
        cr,
        width: out_w,
        height: out_h,
    }
}

fn transform_plane(src: &[f32], w: usize, h: usize, orientation: u16) -> Vec<f32> {
    let (out_w, out_h) = match orientation {
        5..=8 => (h, w),
        _ => (w, h),
    };
    let mut dst = vec![0.0f32; out_w * out_h];

    for dy in 0..out_h {
        let dst_row = dy * out_w;
        for dx in 0..out_w {
            let (sx, sy) = match orientation {
                2 => (w - 1 - dx, dy),
                3 => (w - 1 - dx, h - 1 - dy),
                4 => (dx, h - 1 - dy),
                5 => (dy, dx),
                6 => (dy, h - 1 - dx),
                7 => (w - 1 - dy, h - 1 - dx),
                8 => (w - 1 - dy, dx),
                _ => (dx, dy),
            };
            dst[dst_row + dx] = src[sy * w + sx];
        }
    }

    dst
}

fn box_blur_two_pass(src: &[f32], width: usize, height: usize, radius: usize) -> Vec<f32> {
    let pass1 = box_blur_f32(src, width, height, radius);
    box_blur_f32(&pass1, width, height, radius)
}

/// Separable `O(N)` box blur with clamp-to-edge boundary handling and `f64` running accumulator
/// to prevent floating-point drift on wide rows/columns.
fn box_blur_f32(src: &[f32], width: usize, height: usize, radius: usize) -> Vec<f32> {
    if radius == 0 || width == 0 || height == 0 {
        return src.to_vec();
    }

    let len = width * height;
    let mut tmp = vec![0.0f32; len];
    let mut out = vec![0.0f32; len];
    let inv_window = 1.0f64 / ((2 * radius + 1) as f64);

    // Horizontal pass
    let w_last = width - 1;
    for y in 0..height {
        let row = &src[y * width..(y + 1) * width];
        let dst_row = &mut tmp[y * width..(y + 1) * width];

        let mut acc = f64::from(row[0]) * ((radius + 1) as f64);
        for dx in 1..=radius {
            acc += f64::from(row[dx.min(w_last)]);
        }

        for (x, out_px) in dst_row.iter_mut().enumerate() {
            *out_px = (acc * inv_window) as f32;
            let add_idx = (x + radius + 1).min(w_last);
            let sub_idx = x.saturating_sub(radius);
            acc += f64::from(row[add_idx]) - f64::from(row[sub_idx]);
        }
    }

    // Vertical pass (row-major loop order for L1/L2 cache locality)
    let h_last = height - 1;
    let mut col_acc = vec![0.0f64; width];
    for (x, acc_val) in col_acc.iter_mut().enumerate() {
        *acc_val = f64::from(tmp[x]) * ((radius + 1) as f64);
    }
    for dy in 1..=radius {
        let src_row = &tmp[dy.min(h_last) * width..(dy.min(h_last) + 1) * width];
        for (acc_val, &px) in col_acc.iter_mut().zip(src_row.iter()) {
            *acc_val += f64::from(px);
        }
    }

    for y in 0..height {
        let dst_row = &mut out[y * width..(y + 1) * width];
        for (dst_px, &acc_val) in dst_row.iter_mut().zip(col_acc.iter()) {
            *dst_px = (acc_val * inv_window) as f32;
        }
        let add_y = (y + radius + 1).min(h_last);
        let sub_y = y.saturating_sub(radius);
        let add_row = &tmp[add_y * width..(add_y + 1) * width];
        let sub_row = &tmp[sub_y * width..(sub_y + 1) * width];
        for ((acc_val, &add_px), &sub_px) in
            col_acc.iter_mut().zip(add_row.iter()).zip(sub_row.iter())
        {
            *acc_val += f64::from(add_px) - f64::from(sub_px);
        }
    }

    out
}

/// He-Sun-Tang Fast Guided Filter (`s = 2`, `O(N)` complexity independent of radius) on luma `Y`.
/// Falls back to full-resolution `s = 1` Guided Filter on very small images (`< 8 px`).
fn fast_guided_filter_luma(
    y: &[f32],
    width: usize,
    height: usize,
    radius: usize,
    eps: f32,
) -> Vec<f32> {
    if width < 8 || height < 8 {
        return full_guided_filter_luma(y, width, height, radius, eps);
    }

    let sub_w = width / 2;
    let sub_h = height / 2;
    let sub_r = (radius / 2).max(1).min(sub_w.min(sub_h).saturating_sub(1));

    let y_sub = downscale_plane_2x2(y, width, height, sub_w, sub_h);
    let (mean_a, mean_b) = compute_guided_ab(&y_sub, sub_w, sub_h, sub_r, eps);

    let mut out = vec![0.0f32; width * height];
    let x_scale = (sub_w as f32) / (width as f32);
    let y_scale = (sub_h as f32) / (height as f32);
    let max_sx = (sub_w - 1) as f32;
    let max_sy = (sub_h - 1) as f32;

    for dy in 0..height {
        let fy = ((dy as f32 + 0.5) * y_scale - 0.5).clamp(0.0, max_sy);
        let sy0 = fy as usize;
        let sy1 = (sy0 + 1).min(sub_h - 1);
        let wy = fy - (sy0 as f32);
        let wy0 = 1.0 - wy;

        let a_row0 = &mean_a[sy0 * sub_w..(sy0 + 1) * sub_w];
        let a_row1 = &mean_a[sy1 * sub_w..(sy1 + 1) * sub_w];
        let b_row0 = &mean_b[sy0 * sub_w..(sy0 + 1) * sub_w];
        let b_row1 = &mean_b[sy1 * sub_w..(sy1 + 1) * sub_w];

        let src_row = &y[dy * width..(dy + 1) * width];
        let dst_row = &mut out[dy * width..(dy + 1) * width];

        for dx in 0..width {
            let fx = ((dx as f32 + 0.5) * x_scale - 0.5).clamp(0.0, max_sx);
            let sx0 = fx as usize;
            let sx1 = (sx0 + 1).min(sub_w - 1);
            let wx = fx - (sx0 as f32);
            let wx0 = 1.0 - wx;

            let a_val = (a_row0[sx0] * wx0 + a_row0[sx1] * wx) * wy0
                + (a_row1[sx0] * wx0 + a_row1[sx1] * wx) * wy;
            let b_val = (b_row0[sx0] * wx0 + b_row0[sx1] * wx) * wy0
                + (b_row1[sx0] * wx0 + b_row1[sx1] * wx) * wy;

            dst_row[dx] = (a_val * src_row[dx] + b_val).clamp(0.0, 1.0);
        }
    }

    out
}

fn full_guided_filter_luma(
    y: &[f32],
    width: usize,
    height: usize,
    radius: usize,
    eps: f32,
) -> Vec<f32> {
    let (mean_a, mean_b) = compute_guided_ab(y, width, height, radius, eps);
    y.iter()
        .zip(mean_a.iter())
        .zip(mean_b.iter())
        .map(|((&yv, &av), &bv)| (av * yv + bv).clamp(0.0, 1.0))
        .collect()
}

fn compute_guided_ab(
    y: &[f32],
    width: usize,
    height: usize,
    radius: usize,
    eps: f32,
) -> (Vec<f32>, Vec<f32>) {
    let mean_i = box_blur_f32(y, width, height, radius);
    let ii: Vec<f32> = y.iter().map(|&v| v * v).collect();
    let mean_ii = box_blur_f32(&ii, width, height, radius);

    let mut a = Vec::with_capacity(y.len());
    let mut b = Vec::with_capacity(y.len());
    for (&mi, &mii) in mean_i.iter().zip(mean_ii.iter()) {
        let var = (mii - mi * mi).max(0.0);
        let av = var / (var + eps);
        let bv = mi - av * mi;
        a.push(av);
        b.push(bv);
    }

    let mean_a = box_blur_f32(&a, width, height, radius);
    let mean_b = box_blur_f32(&b, width, height, radius);
    (mean_a, mean_b)
}

fn downscale_plane_2x2(
    src: &[f32],
    src_w: usize,
    _src_h: usize,
    dst_w: usize,
    dst_h: usize,
) -> Vec<f32> {
    let mut dst = vec![0.0f32; dst_w * dst_h];
    for dy in 0..dst_h {
        let row0 = &src[(dy * 2) * src_w..(dy * 2 + 1) * src_w];
        let row1 = &src[(dy * 2 + 1) * src_w..(dy * 2 + 2) * src_w];
        let dst_row = &mut dst[dy * dst_w..(dy + 1) * dst_w];
        for (dx, out_px) in dst_row.iter_mut().enumerate() {
            let sx = dx * 2;
            *out_px = 0.25 * (row0[sx] + row0[sx + 1] + row1[sx] + row1[sx + 1]);
        }
    }
    dst
}

/// Applies highlight-safe shadow lift (`Y + lift * Y * (1 - Y)^2`) on underexposed frames,
/// followed by a thresholded (coring) unsharp mask so background stays smooth while eyes stay crisp.
fn apply_shadow_lift_and_coring_unsharp(
    y: &mut [f32],
    width: usize,
    height: usize,
    profile: DenoiseProfile,
) {
    if width < 2 || height < 2 {
        return;
    }

    // Measure central 60% mean luma and global 98th percentile.
    let x0 = width / 5;
    let x1 = (width - x0).max(x0 + 1);
    let y0 = height / 5;
    let y1 = (height - y0).max(y0 + 1);

    let mut center_sum = 0.0f64;
    let mut center_count = 0u64;
    for row_idx in y0..y1 {
        let row = &y[row_idx * width + x0..row_idx * width + x1];
        for &val in row {
            center_sum += f64::from(val);
            center_count += 1;
        }
    }

    let mut hist = [0u64; 256];
    for &val in y.iter() {
        let bin = ((val * 255.0).clamp(0.0, 255.0)) as usize;
        hist[bin] += 1;
    }
    let total = y.len() as u64;
    let target_98 = (total.saturating_mul(98)) / 100;
    let mut cum = 0u64;
    let mut p98 = 1.0f32;
    for (bin, &count) in hist.iter().enumerate() {
        cum += count;
        if cum >= target_98 {
            p98 = (bin as f32) / 255.0;
            break;
        }
    }

    let center_mean = if center_count > 0 {
        (center_sum / (center_count as f64)) as f32
    } else {
        0.5
    };

    if center_mean < 0.36 && p98 < 0.90 && profile.max_shadow_lift > 0.0 {
        let lift = ((0.38 - center_mean) * 1.4).clamp(0.0, profile.max_shadow_lift);
        if lift > 0.005 {
            for val in y.iter_mut() {
                let v = *val;
                let one_minus = 1.0 - v;
                *val = (v + lift * v * one_minus * one_minus).clamp(0.0, 1.0);
            }
        }
    }

    if profile.unsharp_amount > 0.0 && width >= 3 && height >= 3 {
        let blurred = box_blur_f32(y, width, height, 1);
        let thr = profile.unsharp_threshold;
        let amt = profile.unsharp_amount;
        for (yv, &bv) in y.iter_mut().zip(blurred.iter()) {
            let diff = *yv - bv;
            let abs_diff = diff.abs();
            if abs_diff > thr {
                let excess = abs_diff - thr;
                *yv = (*yv + diff.signum() * excess * amt).clamp(0.0, 1.0);
            }
        }
    }
}

fn encode_ycbcr_jpeg(planes: &YcbcrPlanes) -> Result<Vec<u8>, String> {
    let width_u16 = u16::try_from(planes.width)
        .map_err(|_| format!("JPEG width exceeds u16 limit: {}", planes.width))?;
    let height_u16 = u16::try_from(planes.height)
        .map_err(|_| format!("JPEG height exceeds u16 limit: {}", planes.height))?;

    let mut interleaved = Vec::with_capacity(planes.y.len() * 3);
    for ((&yv, &cbv), &crv) in planes.y.iter().zip(planes.cb.iter()).zip(planes.cr.iter()) {
        interleaved.push(f32_to_u8(yv));
        interleaved.push(f32_to_u8(cbv));
        interleaved.push(f32_to_u8(crv));
    }

    let mut out = Vec::with_capacity(planes.y.len() / 2);
    let mut encoder = Encoder::new(&mut out, OUTPUT_JPEG_QUALITY);
    encoder.set_density(Density::Inch {
        x: OUTPUT_DPI,
        y: OUTPUT_DPI,
    });
    encoder.set_sampling_factor(SamplingFactor::F_2_1);
    encoder
        .encode(&interleaved, width_u16, height_u16, ColorType::Ycbcr)
        .map_err(|err| format!("JPEG encode failed: {err}"))?;

    Ok(out)
}

#[inline]
fn f32_to_u8(v: f32) -> u8 {
    (v * 255.0 + 0.5).clamp(0.0, 255.0) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_synthetic_exif_jpeg(
        iso: Option<u32>,
        orientation: u16,
        little_endian: bool,
    ) -> Vec<u8> {
        let mut tiff = Vec::new();
        let write_u16 = |buf: &mut Vec<u8>, v: u16| {
            if little_endian {
                buf.extend_from_slice(&v.to_le_bytes());
            } else {
                buf.extend_from_slice(&v.to_be_bytes());
            }
        };
        let write_u32 = |buf: &mut Vec<u8>, v: u32| {
            if little_endian {
                buf.extend_from_slice(&v.to_le_bytes());
            } else {
                buf.extend_from_slice(&v.to_be_bytes());
            }
        };

        tiff.extend_from_slice(if little_endian { b"II" } else { b"MM" });
        write_u16(&mut tiff, 42);
        write_u32(&mut tiff, 8); // IFD0 starts at offset 8

        let ifd0_entries = if iso.is_some() { 2u16 } else { 1u16 };
        write_u16(&mut tiff, ifd0_entries);

        // Orientation tag (0x0112, SHORT, count=1)
        write_u16(&mut tiff, 0x0112);
        write_u16(&mut tiff, 3);
        write_u32(&mut tiff, 1);
        write_u16(&mut tiff, orientation);
        write_u16(&mut tiff, 0);

        if let Some(iso_val) = iso {
            // ExifIFD pointer (0x8769, LONG, count=1)
            let sub_ifd_off = 8u32 + 2 + u32::from(ifd0_entries) * 12 + 4;
            write_u16(&mut tiff, 0x8769);
            write_u16(&mut tiff, 4);
            write_u32(&mut tiff, 1);
            write_u32(&mut tiff, sub_ifd_off);
            write_u32(&mut tiff, 0); // next IFD

            // Exif SubIFD with ISOSpeedRatings (0x8827, SHORT, count=1)
            write_u16(&mut tiff, 1);
            write_u16(&mut tiff, 0x8827);
            write_u16(&mut tiff, 3);
            write_u32(&mut tiff, 1);
            write_u16(&mut tiff, u16::try_from(iso_val).expect("iso fits u16"));
            write_u16(&mut tiff, 0);
            write_u32(&mut tiff, 0);
        } else {
            write_u32(&mut tiff, 0);
        }

        let mut app1 = Vec::new();
        app1.extend_from_slice(b"Exif\0\0");
        app1.extend_from_slice(&tiff);

        let mut jpeg = Vec::new();
        jpeg.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE1]);
        let seg_len = u16::try_from(app1.len() + 2).expect("seg len fits u16");
        jpeg.extend_from_slice(&seg_len.to_be_bytes());
        jpeg.extend_from_slice(&app1);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);
        jpeg
    }

    fn encode_rgb_jpeg(
        rgb: &[u8],
        width: u16,
        height: u16,
        sampling: SamplingFactor,
        quality: u8,
    ) -> Vec<u8> {
        let mut out = Vec::new();
        let mut enc = Encoder::new(&mut out, quality);
        enc.set_sampling_factor(sampling);
        enc.encode(rgb, width, height, ColorType::Rgb)
            .expect("synthetic rgb jpeg encodes");
        out
    }

    fn decode_rgb_mean(jpeg: &[u8]) -> (usize, usize, [f64; 3]) {
        let mut dec = JpegDecoder::new(ZCursor::new(jpeg));
        let rgb = dec.decode().expect("decode rgb");
        let info = dec.info().expect("info");
        let mut sums = [0.0f64; 3];
        let mut count = 0.0f64;
        for px in rgb.as_chunks::<3>().0 {
            sums[0] += f64::from(px[0]);
            sums[1] += f64::from(px[1]);
            sums[2] += f64::from(px[2]);
            count += 1.0;
        }
        (
            usize::from(info.width),
            usize::from(info.height),
            [sums[0] / count, sums[1] / count, sums[2] / count],
        )
    }

    #[test]
    fn parses_exif_iso_and_orientation_for_little_and_big_endian() {
        let le = build_synthetic_exif_jpeg(Some(3200), 6, true);
        assert_eq!(
            parse_exif_meta(&le),
            ExifMeta {
                iso: Some(3200),
                orientation: 6,
            }
        );

        let be = build_synthetic_exif_jpeg(Some(800), 8, false);
        assert_eq!(
            parse_exif_meta(&be),
            ExifMeta {
                iso: Some(800),
                orientation: 8,
            }
        );

        let no_iso = build_synthetic_exif_jpeg(None, 3, true);
        assert_eq!(
            parse_exif_meta(&no_iso),
            ExifMeta {
                iso: None,
                orientation: 3,
            }
        );

        assert_eq!(parse_exif_meta(b"not a jpeg"), ExifMeta::default());
    }

    #[test]
    fn transforms_all_eight_exif_orientations_accurately() {
        // 3x2 distinct pixels:
        // row 0: [1, 2, 3]
        // row 1: [4, 5, 6]
        let src = vec![1.0f32, 2.0, 3.0, 4.0, 5.0, 6.0];
        let cases: &[(u16, usize, usize, &[f32])] = &[
            (1, 3, 2, &[1.0, 2.0, 3.0, 4.0, 5.0, 6.0]),
            (2, 3, 2, &[3.0, 2.0, 1.0, 6.0, 5.0, 4.0]),
            (3, 3, 2, &[6.0, 5.0, 4.0, 3.0, 2.0, 1.0]),
            (4, 3, 2, &[4.0, 5.0, 6.0, 1.0, 2.0, 3.0]),
            (5, 2, 3, &[1.0, 4.0, 2.0, 5.0, 3.0, 6.0]),
            (6, 2, 3, &[4.0, 1.0, 5.0, 2.0, 6.0, 3.0]),
            (7, 2, 3, &[6.0, 3.0, 5.0, 2.0, 4.0, 1.0]),
            (8, 2, 3, &[3.0, 6.0, 2.0, 5.0, 1.0, 4.0]),
        ];

        for &(orient, exp_w, exp_h, expected) in cases {
            let planes = YcbcrPlanes {
                y: src.clone(),
                cb: src.clone(),
                cr: src.clone(),
                width: 3,
                height: 2,
            };
            let out = apply_exif_orientation(planes, orient);
            assert_eq!(out.width, exp_w, "width mismatch for orientation {orient}");
            assert_eq!(
                out.height, exp_h,
                "height mismatch for orientation {orient}"
            );
            assert_eq!(out.y, expected, "pixel mismatch for orientation {orient}");
        }
    }

    #[test]
    fn preserves_colors_without_shift_for_422_and_420_jpegs() {
        let width = 64u16;
        let height = 48u16;
        // Mid-tone warm skin-like color (center luma > 0.36 so shadow lift does not alter mean).
        let target_rgb = [205u8, 152, 126];
        let mut rgb = Vec::with_capacity(usize::from(width) * usize::from(height) * 3);
        for _ in 0..(usize::from(width) * usize::from(height)) {
            rgb.extend_from_slice(&target_rgb);
        }

        for sampling in [SamplingFactor::F_2_1, SamplingFactor::F_2_2] {
            let jpeg = encode_rgb_jpeg(&rgb, width, height, sampling, 95);
            let outcome = denoise_jpeg_bytes(&jpeg).expect("denoise succeeds");
            assert!(outcome.applied);
            assert_eq!(outcome.width, u32::from(width));
            assert_eq!(outcome.height, u32::from(height));

            let (dw, dh, mean) = decode_rgb_mean(&outcome.bytes);
            assert_eq!((dw, dh), (usize::from(width), usize::from(height)));
            for ch in 0..3 {
                let delta = (mean[ch] - f64::from(target_rgb[ch])).abs();
                assert!(
                    delta < 3.0,
                    "color shift detected for {sampling:?} channel {ch}: got {:.2}, expected {}",
                    mean[ch],
                    target_rgb[ch]
                );
            }
        }
    }

    #[test]
    fn handles_small_and_odd_dimensions_and_rejects_corrupt_bytes() {
        // Odd small image (17x13)
        let mut rgb = Vec::with_capacity(17 * 13 * 3);
        for y in 0..13u8 {
            for x in 0..17u8 {
                rgb.push(100 + x * 5);
                rgb.push(110 + y * 5);
                rgb.push(120);
            }
        }
        let odd_jpeg = encode_rgb_jpeg(&rgb, 17, 13, SamplingFactor::F_2_2, 92);
        let outcome = denoise_jpeg_bytes(&odd_jpeg).expect("odd small jpeg denoises cleanly");
        assert_eq!((outcome.width, outcome.height), (17, 13));

        // Very small 2x2 image
        let tiny_rgb = [120u8, 120, 120, 140, 140, 140, 160, 160, 160, 180, 180, 180];
        let tiny_jpeg = encode_rgb_jpeg(&tiny_rgb, 2, 2, SamplingFactor::F_1_1, 95);
        let tiny_out = denoise_jpeg_bytes(&tiny_jpeg).expect("2x2 jpeg denoises cleanly");
        assert_eq!((tiny_out.width, tiny_out.height), (2, 2));

        // Corrupt bytes -> Err (caller falls back to original bytes)
        assert!(denoise_jpeg_bytes(b"").is_err());
        assert!(denoise_jpeg_bytes(&[0xFF, 0xD8, 0x00, 0x00]).is_err());
        assert!(denoise_jpeg_bytes(b"NOT_A_JPEG").is_err());
    }

    #[test]
    #[ignore = "Manual A/B benchmark on real Canon EOS 1300D RAW files"]
    fn benchmark_real_canon_raw_photos_to_scratch() {
        let scratch_dir = std::path::Path::new(
            r"C:\Users\mateu\.gemini\antigravity\brain\3b57417d-6528-4214-81f4-874925fc09f7\scratch",
        );
        std::fs::create_dir_all(scratch_dir).expect("create scratch dir");

        let samples: &[(&str, &str, Option<&str>)] = &[
            (
                r"C:\Zapisy z fotobudki\2026-12-30\RAW\raw_1798630906692_2406d7.jpg",
                "ab_denoised_1798630906692.jpg",
                Some("ab_raw_1798630906692.jpg"),
            ),
            (
                r"C:\Zapisy z fotobudki\2026-12-30\RAW\raw_1798628695577_688034.jpg",
                "ab_denoised_1798628695577.jpg",
                None,
            ),
        ];

        for &(src_path, dst_name, copy_raw_name) in samples {
            let path = std::path::Path::new(src_path);
            if !path.is_file() {
                println!("SKIP (missing): {src_path}");
                continue;
            }
            let raw_bytes = std::fs::read(path).expect("read raw jpeg");
            if let Some(raw_copy) = copy_raw_name {
                std::fs::write(scratch_dir.join(raw_copy), &raw_bytes).expect("write raw copy");
            }
            let outcome = denoise_jpeg_bytes(&raw_bytes).expect("denoise real canon photo");
            let out_path = scratch_dir.join(dst_name);
            std::fs::write(&out_path, &outcome.bytes).expect("write denoised jpeg");
            println!(
                "AB_RESULT src={} dst={} raw_kb={} out_kb={} iso={:?} dims={}x{} elapsed_ms={}",
                src_path,
                out_path.display(),
                raw_bytes.len() / 1024,
                outcome.bytes.len() / 1024,
                outcome.iso,
                outcome.width,
                outcome.height,
                outcome.elapsed_ms,
            );
        }
    }
}
