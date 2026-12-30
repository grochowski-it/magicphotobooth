import { err, ok, type Result } from './result'
import {
  DEFAULT_STRIP_VERTICAL_ALIGN,
  getLayoutSpec,
  type PrintLayout,
  type StripVerticalAlign,
} from './types'

/** Frozen DNP DS-RX1HS full-bleed 4x6 sheet geometry @ 300 DPI (Snapshot v8). */
export const SHEET_WIDTH_PX = 1240
export const SHEET_HEIGHT_PX = 1844
/** Landscape 15x10 cm sheet matching Canon EOS 1300D horizontal 3:2 sensor without face cropping. */
export const SHEET_LANDSCAPE_WIDTH_PX = 1844
export const SHEET_LANDSCAPE_HEIGHT_PX = 1240
export const SHEET_DPI = 300

/**
 * DNP DS-RX1HS physical borderless overbleed trimmed off the 4 OUTER sheet edges (~2.0 mm @ 300 DPI).
 * The center guillotine cut (`x = 620 px`) removes 0 px, so outer edges require `+24 px` bleed
 * compensation to keep cut 5×15 strips visually symmetrical on left, right, top and bottom.
 */
export const OUTER_BLEED_X_PX = 24
export const OUTER_BLEED_Y_PX = 24

/** Identical visible border (~2.7 mm @ 300 DPI) around all 4 edges of every cut 5×15 strip. */
export const VISIBLE_MARGIN_PX = 32

/** Outer safe distance from raw raster edge (`OUTER_BLEED + VISIBLE_MARGIN = 56 px`). */
export const SAFE_MARGIN_PX = OUTER_BLEED_X_PX + VISIBLE_MARGIN_PX

/** Exact center guillotine line for 2x6 Default (DriverCut). */
export const STRIP_CUT_X_PX = 620

/** Vertical spacing between 3 shots inside each 5x15 strip (4*418 + 3*20 = 1732 px exact). */
export const STRIP_GAP_PX = 20

/** Exact photo slot width inside each 5x15 strip (`620 - 24 - 2*32 = 532 px`). */
export const STRIP_SLOT_WIDTH_PX = 532

/** Exact photo slot height inside each 5x15 strip (`4*418 + 3*20 = 1732 px`, 0 px remainder). */
export const STRIP_SLOT_HEIGHT_PX = 418

/** Left and right strip X origins and symmetry axes (right = left + 596 px). */
export const STRIP_LEFT_ORIGIN_X_PX = OUTER_BLEED_X_PX + VISIBLE_MARGIN_PX // 56 px
export const STRIP_RIGHT_ORIGIN_X_PX = STRIP_CUT_X_PX + VISIBLE_MARGIN_PX // 652 px
export const STRIP_COPY_SHIFT_X_PX = STRIP_RIGHT_ORIGIN_X_PX - STRIP_LEFT_ORIGIN_X_PX // 596 px
export const STRIP_VISIBLE_WIDTH_PX = STRIP_COPY_SHIFT_X_PX // 596 px (after 24 px outer bleed, 0 px center cut)
export const STRIP_VISIBLE_HEIGHT_PX = SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX * 2 // 1796 px (after 24 px top+bottom bleed)
export const STRIP_LEFT_CENTER_X_PX = STRIP_LEFT_ORIGIN_X_PX + STRIP_SLOT_WIDTH_PX / 2 // 322 px
export const STRIP_RIGHT_CENTER_X_PX = STRIP_RIGHT_ORIGIN_X_PX + STRIP_SLOT_WIDTH_PX / 2 // 918 px

/**
 * Aspect-ratio cutoff separating a single 5×15 cm strip PNG (~1:3, e.g. 555×1600, 596×1796, 620×1844)
 * from a full double-strip 10×15 cm sheet PNG (~2:3, e.g. 1240×1844 -> 0.672).
 */
export const SINGLE_STRIP_MAX_ASPECT = 0.5

export function isSingleStripFrameDimensions(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false
  }
  return width / height < SINGLE_STRIP_MAX_ASPECT
}

export const SHEET_PAPER_COLOR = '#F7F5EF'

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
  readonly stripVerticalAlign: StripVerticalAlign
  readonly slots: readonly SheetPhotoSlot[]
  readonly freeZones: readonly Rect[]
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
 * Builds an immutable placement plan for a 300 DPI DNP DS-RX1HS print sheet.
 * - `portrait_4x6`: 1 full-bleed landscape shot covering 1844 × 1240 px (no cut).
 * - `strips_2x6`: 3 shots arranged in left strip [56..588] and duplicated onto right strip
 *   [652..1184] (532 × 418 px slots, 20 px gap, 0 px vertical remainder inside [56..1788]).
 *   Every `freeZone` includes a 20 px (`STRIP_GAP_PX`) safety gap from adjacent photo slots:
 *   - `top`: slots y=56, 494, 932; free bottom 1370..1788 (418 px).
 *   - `center`: slots y=275, 713, 1151; free top 56..255 (199 px) & bottom 1589..1788 (199 px).
 *   - `bottom`: slots y=494, 932, 1370; free top 56..474 (418 px).
 */
export function buildSheetPlan(
  layout: PrintLayout,
  photoCount: number,
  stripVerticalAlign: StripVerticalAlign = DEFAULT_STRIP_VERTICAL_ALIGN,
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
      stripVerticalAlign,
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
      freeZones: [],
      footers: [],
    })
  }

  const leftOriginX = STRIP_LEFT_ORIGIN_X_PX // 56 px
  const rightOriginX = STRIP_RIGHT_ORIGIN_X_PX // 652 px
  const topOriginY = OUTER_BLEED_Y_PX + VISIBLE_MARGIN_PX // 56 px
  const bottomLimitY = SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX - VISIBLE_MARGIN_PX // 1788 px

  const slotWidth = STRIP_SLOT_WIDTH_PX // 532 px
  const slotHeight = STRIP_SLOT_HEIGHT_PX // 418 px
  const stepY = slotHeight + STRIP_GAP_PX // 438 px
  const shotsBlockHeight = slotHeight * 3 + STRIP_GAP_PX * 2 // 1294 px
  const safeHeight = bottomLimitY - topOriginY // 1732 px
  const freeTotalHeight = safeHeight - shotsBlockHeight // 438 px (418 + 20)

  let firstSlotY: number
  if (stripVerticalAlign === 'center') {
    firstSlotY = topOriginY + freeTotalHeight / 2 // 275 px
  } else if (stripVerticalAlign === 'bottom') {
    firstSlotY = topOriginY + freeTotalHeight // 494 px
  } else {
    firstSlotY = topOriginY // 56 px
  }

  const leftSlots: SheetPhotoSlot[] = [0, 1, 2].map((shotIndex) => ({
    shotIndex,
    dest: {
      x: leftOriginX,
      y: firstSlotY + shotIndex * stepY,
      width: slotWidth,
      height: slotHeight,
    },
  }))

  const rightSlots: SheetPhotoSlot[] = [0, 1, 2].map((shotIndex) => ({
    shotIndex,
    dest: {
      x: rightOriginX,
      y: firstSlotY + shotIndex * stepY,
      width: slotWidth,
      height: slotHeight,
    },
  }))

  const stripOrigins = [leftOriginX, rightOriginX] as const
  const freeZones: Rect[] = []
  if (stripVerticalAlign === 'top') {
    const freeY = firstSlotY + shotsBlockHeight + STRIP_GAP_PX // 1370 px
    for (const originX of stripOrigins) {
      freeZones.push({
        x: originX,
        y: freeY,
        width: slotWidth,
        height: bottomLimitY - freeY, // 418 px
      })
    }
  } else if (stripVerticalAlign === 'center') {
    const topFreeHeight = firstSlotY - STRIP_GAP_PX - topOriginY // 199 px (56..255)
    const bottomFreeY = firstSlotY + shotsBlockHeight + STRIP_GAP_PX // 1589 px
    for (const originX of stripOrigins) {
      freeZones.push({
        x: originX,
        y: topOriginY, // 56 px
        width: slotWidth,
        height: topFreeHeight, // 199 px
      })
      freeZones.push({
        x: originX,
        y: bottomFreeY, // 1589 px
        width: slotWidth,
        height: bottomLimitY - bottomFreeY, // 199 px
      })
    }
  } else {
    for (const originX of stripOrigins) {
      freeZones.push({
        x: originX,
        y: topOriginY, // 56 px
        width: slotWidth,
        height: firstSlotY - STRIP_GAP_PX - topOriginY, // 418 px (56..474)
      })
    }
  }

  return ok({
    layout,
    width: SHEET_WIDTH_PX,
    height: SHEET_HEIGHT_PX,
    dpi: SHEET_DPI,
    backgroundColor: SHEET_PAPER_COLOR,
    safeMargin: SAFE_MARGIN_PX,
    cutLineX: STRIP_CUT_X_PX,
    stripVerticalAlign,
    slots: [...leftSlots, ...rightSlots],
    freeZones,
    footers: [],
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
