import { err, ok, type Result } from './result'
import { getLayoutSpec, type PrintLayout } from './types'

/** Frozen DNP DS-RX1HS full-bleed 4x6 sheet geometry @ 300 DPI (Snapshot v8). */
export const SHEET_WIDTH_PX = 1240
export const SHEET_HEIGHT_PX = 1844
/** Landscape 15x10 cm sheet matching Canon EOS 1300D horizontal 3:2 sensor without face cropping. */
export const SHEET_LANDSCAPE_WIDTH_PX = 1844
export const SHEET_LANDSCAPE_HEIGHT_PX = 1240
export const SHEET_DPI = 300

/** Protects outer overprint bleed (~20 px) and central guillotine cut tolerance. */
export const SAFE_MARGIN_PX = 36

/** Exact center guillotine line for 2x6 Default (DriverCut). */
export const STRIP_CUT_X_PX = 620

/** Vertical spacing between 3 shots inside each 5x15 strip. */
export const STRIP_GAP_PX = 24

/** Bottom signature space on cotton paper (#F7F5EF) inside safe margin (36 + 260 = 296 px ≈ 2.5 cm @ 300 DPI). */
export const STRIP_FOOTER_HEIGHT_PX = 260

export const SHEET_PAPER_COLOR = '#F7F5EF'
export const SHEET_BRAND_LABEL = 'Magiczny Moment'

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface SheetPhotoSlot {
  readonly shotIndex: number
  readonly dest: Rect
}

export interface SheetTextAnchor {
  readonly text: string
  readonly x: number
  readonly y: number
}

export interface SheetPlan {
  readonly layout: PrintLayout
  readonly width: number
  readonly height: number
  readonly dpi: number
  readonly backgroundColor: string
  readonly safeMargin: number
  readonly cutLineX: number | null
  readonly slots: readonly SheetPhotoSlot[]
  readonly footers: readonly SheetTextAnchor[]
}

export type CompositorError =
  | { readonly kind: 'invalid_dimensions'; readonly message: string }
  | { readonly kind: 'shot_count_mismatch'; readonly expected: number; readonly actual: number }

/**
 * Computes a centered `object-fit: cover` crop rectangle in source coordinates.
 * Guarantees aspect ratio preservation without stretching or empty letterboxing.
 */
export function computeCoverCrop(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Result<Rect, CompositorError> {
  if (
    !Number.isFinite(srcWidth) ||
    !Number.isFinite(srcHeight) ||
    !Number.isFinite(dstWidth) ||
    !Number.isFinite(dstHeight) ||
    srcWidth <= 0 ||
    srcHeight <= 0 ||
    dstWidth <= 0 ||
    dstHeight <= 0
  ) {
    return err({
      kind: 'invalid_dimensions',
      message: 'Source and destination dimensions must be positive finite numbers',
    })
  }

  const srcAspect = srcWidth / srcHeight
  const dstAspect = dstWidth / dstHeight

  if (srcAspect > dstAspect) {
    // Source is wider than target: crop left & right symmetrically.
    const cropWidth = srcHeight * dstAspect
    const offsetX = (srcWidth - cropWidth) / 2
    return ok({
      x: offsetX,
      y: 0,
      width: cropWidth,
      height: srcHeight,
    })
  }

  // Source is taller (or equal aspect): crop top & bottom symmetrically.
  const cropHeight = srcWidth / dstAspect
  const offsetY = (srcHeight - cropHeight) / 2
  return ok({
    x: 0,
    y: offsetY,
    width: srcWidth,
    height: cropHeight,
  })
}

/**
 * Builds an immutable placement plan for a 1240 x 1844 px (300 DPI) DNP print sheet.
 * - `portrait_4x6`: 1 full-bleed shot covering 1240 x 1844 px (no cut).
 * - `strips_2x6`: 3 shots arranged in left strip [36..584] and duplicated identically
 *   onto right strip [656..1204] with symmetric 36 px safety around x = 620 px cut line.
 */
export function buildSheetPlan(
  layout: PrintLayout,
  photoCount: number,
): Result<SheetPlan, CompositorError> {
  const spec = getLayoutSpec(layout)
  if (photoCount !== spec.shotCount) {
    return err({
      kind: 'shot_count_mismatch',
      expected: spec.shotCount,
      actual: photoCount,
    })
  }

  if (layout === 'portrait_4x6') {
    return ok({
      layout,
      width: SHEET_LANDSCAPE_WIDTH_PX,
      height: SHEET_LANDSCAPE_HEIGHT_PX,
      dpi: SHEET_DPI,
      backgroundColor: SHEET_PAPER_COLOR,
      safeMargin: SAFE_MARGIN_PX,
      cutLineX: null,
      slots: [
        {
          shotIndex: 0,
          dest: {
            x: 0,
            y: 0,
            width: SHEET_LANDSCAPE_WIDTH_PX,
            height: SHEET_LANDSCAPE_HEIGHT_PX,
          },
        },
      ],
      footers: [],
    })
  }

  const slotWidth = STRIP_CUT_X_PX - SAFE_MARGIN_PX * 2
  const availablePhotoHeight =
    SHEET_HEIGHT_PX - SAFE_MARGIN_PX * 2 - STRIP_FOOTER_HEIGHT_PX - STRIP_GAP_PX * 2
  const slotHeight = Math.floor(availablePhotoHeight / 3)

  const leftSlots: SheetPhotoSlot[] = [0, 1, 2].map((shotIndex) => ({
    shotIndex,
    dest: {
      x: SAFE_MARGIN_PX,
      y: SAFE_MARGIN_PX + shotIndex * (slotHeight + STRIP_GAP_PX),
      width: slotWidth,
      height: slotHeight,
    },
  }))

  const rightSlots: SheetPhotoSlot[] = leftSlots.map((slot) => ({
    shotIndex: slot.shotIndex,
    dest: {
      x: slot.dest.x + STRIP_CUT_X_PX,
      y: slot.dest.y,
      width: slot.dest.width,
      height: slot.dest.height,
    },
  }))

  const footerY = SHEET_HEIGHT_PX - SAFE_MARGIN_PX - Math.round(STRIP_FOOTER_HEIGHT_PX * 0.38)
  const footers: SheetTextAnchor[] = [
    { text: SHEET_BRAND_LABEL, x: STRIP_CUT_X_PX / 2, y: footerY },
    { text: SHEET_BRAND_LABEL, x: STRIP_CUT_X_PX + STRIP_CUT_X_PX / 2, y: footerY },
  ]

  return ok({
    layout,
    width: SHEET_WIDTH_PX,
    height: SHEET_HEIGHT_PX,
    dpi: SHEET_DPI,
    backgroundColor: SHEET_PAPER_COLOR,
    safeMargin: SAFE_MARGIN_PX,
    cutLineX: STRIP_CUT_X_PX,
    slots: [...leftSlots, ...rightSlots],
    footers,
  })
}

const JFIF_MAGIC = [0x4a, 0x46, 0x49, 0x46, 0x00] as const // "JFIF\0"

/**
 * Ensures the JPEG binary carries an APP0 JFIF header with explicit 300 DPI (dots/inch)
 * metadata so DNP Hot Folder Print never misinterprets Canvas's default 72/96 DPI.
 * Returns a new Uint8Array without mutating the caller's buffer.
 */
export function patchJpegDpi(jpegBytes: Uint8Array, dpi: number = SHEET_DPI): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return new Uint8Array(jpegBytes)
  }

  const clampedDpi = Math.max(72, Math.min(1200, Math.round(dpi)))
  const dpiHi = (clampedDpi >> 8) & 0xff
  const dpiLo = clampedDpi & 0xff

  // Case 1: existing APP0 JFIF segment right after SOI (FF D8 FF E0 len_hi len_lo "JFIF\0" ...)
  if (
    jpegBytes.length >= 18 &&
    jpegBytes[2] === 0xff &&
    jpegBytes[3] === 0xe0 &&
    JFIF_MAGIC.every((byte, idx) => jpegBytes[6 + idx] === byte)
  ) {
    const patched = new Uint8Array(jpegBytes)
    patched[13] = 0x01 // units: 1 = dots per inch
    patched[14] = dpiHi // Xdensity hi
    patched[15] = dpiLo // Xdensity lo
    patched[16] = dpiHi // Ydensity hi
    patched[17] = dpiLo // Ydensity lo
    return patched
  }

  // Case 2: no APP0 JFIF right after SOI -> insert a canonical 18-byte JFIF APP0 marker.
  const app0 = new Uint8Array([
    0xff,
    0xe0, // APP0 marker
    0x00,
    0x10, // length = 16 bytes
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00, // "JFIF\0"
    0x01,
    0x01, // JFIF version 1.01
    0x01, // units = DPI
    dpiHi,
    dpiLo, // Xdensity
    dpiHi,
    dpiLo, // Ydensity
    0x00,
    0x00, // no thumbnail
  ])

  const output = new Uint8Array(jpegBytes.length + app0.length)
  output.set(jpegBytes.subarray(0, 2), 0)
  output.set(app0, 2)
  output.set(jpegBytes.subarray(2), 2 + app0.length)
  return output
}
