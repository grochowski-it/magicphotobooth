import { err, ok, type Result } from './result'
import {
  DEFAULT_LANDSCAPE_GEOMETRY,
  DEFAULT_STRIP_GEOMETRY,
  getLayoutSpec,
  getNumericAspectRatio,
  normalizeLandscapeGeometry,
  normalizeStripGeometry,
  type LandscapeGeometryConfig,
  type LandscapePhotoAlign,
  type PhotoAspectRatio,
  type PrintLayout,
  type StripGeometryConfig,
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
 * Hardware-fixed constant — cannot be reduced by margin sliders.
 */
export const OUTER_BLEED_X_PX = 24
export const OUTER_BLEED_Y_PX = 24

/** Default visible border (~2.7 mm @ 300 DPI) around all 4 edges of every cut 5×15 strip. */
export const VISIBLE_MARGIN_PX = 32

/** Default outer safe distance from raw raster edge (`OUTER_BLEED + VISIBLE_MARGIN = 56 px`). */
export const SAFE_MARGIN_PX = OUTER_BLEED_X_PX + VISIBLE_MARGIN_PX

/** Exact center guillotine line for 2x6 Default (DriverCut). */
export const STRIP_CUT_X_PX = 620

/** Default vertical spacing between 3 shots inside each 5x15 strip (4*418 + 3*20 = 1732 px exact). */
export const STRIP_GAP_PX = 20

/** Default photo slot width inside each 5x15 strip (`620 - 24 - 2*32 = 532 px`). */
export const STRIP_SLOT_WIDTH_PX = 532

/** Default photo slot height inside each 5x15 strip (`4*418 + 3*20 = 1732 px`, 0 px remainder). */
export const STRIP_SLOT_HEIGHT_PX = 418

/** Left and right strip X origins and symmetry axes (right = left + 596 px). */
export const STRIP_LEFT_ORIGIN_X_PX = OUTER_BLEED_X_PX + VISIBLE_MARGIN_PX // 56 px
export const STRIP_RIGHT_ORIGIN_X_PX = STRIP_CUT_X_PX + VISIBLE_MARGIN_PX // 652 px
export const STRIP_COPY_SHIFT_X_PX = STRIP_RIGHT_ORIGIN_X_PX - STRIP_LEFT_ORIGIN_X_PX // 596 px
export const STRIP_VISIBLE_WIDTH_PX = STRIP_COPY_SHIFT_X_PX // 596 px (after 24 px outer bleed, 0 px center cut)
export const STRIP_VISIBLE_HEIGHT_PX = SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX * 2 // 1796 px (after 24 px top+bottom bleed)
/**
 * Single 5×15 cm strip editable template dimensions @ 300 DPI with symmetrical 24 px outer bleed
 * on ALL 4 sides (`24 + 596 + 24 = 644 px`, `24 + 1796 + 24 = 1844 px`).
 * Left-strip coordinates from `buildSheetPlan('strips_2x6', ...)` map 1:1 onto this canvas
 * without any offset or scaling (symmetry axis `X = 322 px = 644 / 2`).
 */
export const STRIP_SINGLE_TEMPLATE_WIDTH_PX = STRIP_VISIBLE_WIDTH_PX + OUTER_BLEED_X_PX * 2 // 644 px
export const STRIP_SINGLE_TEMPLATE_HEIGHT_PX = SHEET_HEIGHT_PX // 1844 px
export const STRIP_LEFT_CENTER_X_PX = STRIP_LEFT_ORIGIN_X_PX + STRIP_SLOT_WIDTH_PX / 2 // 322 px
export const STRIP_RIGHT_CENTER_X_PX = STRIP_RIGHT_ORIGIN_X_PX + STRIP_SLOT_WIDTH_PX / 2 // 918 px

/** Visible 15×10 cm landscape dimensions after fixed 24 px outer bleed on all 4 edges. */
export const LANDSCAPE_VISIBLE_WIDTH_PX = SHEET_LANDSCAPE_WIDTH_PX - OUTER_BLEED_X_PX * 2 // 1796 px
export const LANDSCAPE_VISIBLE_HEIGHT_PX = SHEET_LANDSCAPE_HEIGHT_PX - OUTER_BLEED_Y_PX * 2 // 1192 px

/** Minimum free graphic zone span (px) to expose as a usable graphic box (~3 mm @ 300 DPI). */
export const MIN_FREE_ZONE_PX = 36

/** Safety gap between landscape photo window and adjacent free graphic zones. */
export const LANDSCAPE_FREE_ZONE_GAP_PX = 20

/**
 * Aspect-ratio cutoff separating a single 5×15 cm strip PNG (~1:3, e.g. 555×1600, 596×1796, 644×1844)
 * from a full double-strip 10×15 cm sheet PNG (~2:3, e.g. 1240×1844 -> 0.672).
 */
export const SINGLE_STRIP_MAX_ASPECT = 0.5

export function isSingleStripFrameDimensions(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false
  }
  return width / height < SINGLE_STRIP_MAX_ASPECT
}

/**
 * Recognizes a single 5×15 cm strip PNG exported from our 300 DPI bleed-compensated single-strip
 * template (`644 × 1844 px`, or exact scaled multiples such as `322×922` / `1288×3688`).
 * Intentionally excludes legacy bleedless single-strip sizes like `555×1600` or `596×1796`.
 */
export function isSingleStripTemplateWithBleedDimensions(width: number, height: number): boolean {
  if (!isSingleStripFrameDimensions(width, height)) {
    return false
  }
  const nearCanonical =
    Math.abs(width - STRIP_SINGLE_TEMPLATE_WIDTH_PX) <= 2 &&
    Math.abs(height - STRIP_SINGLE_TEMPLATE_HEIGHT_PX) <= 2
  if (nearCanonical) {
    return true
  }
  const exactRatio =
    Math.round(width) * STRIP_SINGLE_TEMPLATE_HEIGHT_PX ===
    Math.round(height) * STRIP_SINGLE_TEMPLATE_WIDTH_PX
  return exactRatio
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

export type SheetPlanOptions =
  | StripVerticalAlign
  | {
      readonly strip?: Partial<StripGeometryConfig>
      readonly landscape?: Partial<LandscapeGeometryConfig>
    }

export interface SheetPlan {
  readonly layout: PrintLayout
  readonly width: number
  readonly height: number
  readonly dpi: number
  readonly backgroundColor: string
  readonly bleedX: number
  readonly bleedY: number
  readonly marginX: number
  readonly marginY: number
  readonly extraBottomMargin: number
  readonly gap: number
  readonly safeMargin: number
  readonly aspectRatio: PhotoAspectRatio
  readonly cutLineX: number | null
  readonly stripVerticalAlign: StripVerticalAlign
  readonly landscapePhotoAlign: LandscapePhotoAlign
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

function resolveStripConfig(options?: SheetPlanOptions): StripGeometryConfig {
  if (typeof options === 'string') {
    return normalizeStripGeometry({ ...DEFAULT_STRIP_GEOMETRY, verticalAlign: options })
  }
  return normalizeStripGeometry(options?.strip)
}

function resolveLandscapeConfig(options?: SheetPlanOptions): LandscapeGeometryConfig {
  if (typeof options === 'object' && options !== null && options.landscape) {
    return normalizeLandscapeGeometry(options.landscape)
  }
  return { ...DEFAULT_LANDSCAPE_GEOMETRY }
}

/**
 * Builds an immutable placement plan for a 300 DPI DNP DS-RX1HS print sheet.
 * Single source of truth for printing, WYSIWYG Live View/Review, previews, specs table,
 * and dynamic 300 DPI PNG frame templates.
 *
 * - `portrait_4x6`: 1 landscape shot inside `1844 × 1240 px` (full-bleed by default when
 *   margins = 0 & aspectRatio = 'auto'; otherwise respects fixed 24 px outer bleed, configurable
 *   margins/Polaroid bottom band, aspect ratio, and generates non-overlapping `freeZones`).
 * - `strips_2x6`: 3 shots arranged symmetrically in left strip `[24..620]` and duplicated onto
 *   right strip `[620..1216]` (+596 px exact shift), respecting fixed 24 px outer bleed,
 *   configurable `marginX`/`marginY`/`gap`/`aspectRatio`/`verticalAlign`, and exact integer rects.
 */
export function buildSheetPlan(
  layout: PrintLayout,
  photoCount: number,
  options?: SheetPlanOptions,
): Result<SheetPlan, CompositorError> {
  const spec = getLayoutSpec(layout)
  if (photoCount !== spec.shotCount) {
    return err({
      kind: 'shot_count_mismatch',
      expected: spec.shotCount,
      actual: photoCount,
    })
  }

  const stripCfg = resolveStripConfig(options)
  const landscapeCfg = resolveLandscapeConfig(options)

  if (layout === 'portrait_4x6') {
    const isFullBleedDefault =
      landscapeCfg.aspectRatio === 'auto' &&
      landscapeCfg.marginX === 0 &&
      landscapeCfg.marginY === 0 &&
      landscapeCfg.extraBottomMargin === 0

    if (isFullBleedDefault) {
      return ok({
        layout,
        width: SHEET_LANDSCAPE_WIDTH_PX,
        height: SHEET_LANDSCAPE_HEIGHT_PX,
        dpi: SHEET_DPI,
        backgroundColor: SHEET_PAPER_COLOR,
        bleedX: OUTER_BLEED_X_PX,
        bleedY: OUTER_BLEED_Y_PX,
        marginX: 0,
        marginY: 0,
        extraBottomMargin: 0,
        gap: 0,
        safeMargin: SAFE_MARGIN_PX,
        aspectRatio: landscapeCfg.aspectRatio,
        cutLineX: null,
        stripVerticalAlign: stripCfg.verticalAlign,
        landscapePhotoAlign: landscapeCfg.photoAlign,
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

    const safeX = OUTER_BLEED_X_PX + landscapeCfg.marginX
    const safeY = OUTER_BLEED_Y_PX + landscapeCfg.marginY
    const safeW = LANDSCAPE_VISIBLE_WIDTH_PX - landscapeCfg.marginX * 2
    const totalSafeH = LANDSCAPE_VISIBLE_HEIGHT_PX - landscapeCfg.marginY * 2
    const photoBoxH = totalSafeH - landscapeCfg.extraBottomMargin

    const numericRatio = getNumericAspectRatio(landscapeCfg.aspectRatio)
    let slotW = safeW
    let slotH = photoBoxH
    if (numericRatio !== null) {
      if (safeW / photoBoxH > numericRatio) {
        slotH = photoBoxH
        slotW = Math.min(safeW, Math.round(slotH * numericRatio))
      } else {
        slotW = safeW
        slotH = Math.min(photoBoxH, Math.round(slotW / numericRatio))
      }
    }

    let slotX: number
    if (landscapeCfg.photoAlign === 'left') {
      slotX = safeX
    } else if (landscapeCfg.photoAlign === 'right') {
      slotX = safeX + (safeW - slotW)
    } else {
      slotX = safeX + Math.floor((safeW - slotW) / 2)
    }

    let slotY: number
    if (landscapeCfg.photoAlign === 'top') {
      slotY = safeY
    } else if (landscapeCfg.photoAlign === 'bottom') {
      slotY = safeY + (photoBoxH - slotH)
    } else {
      slotY = safeY + Math.floor((photoBoxH - slotH) / 2)
    }

    const freeZones: Rect[] = []
    const topEnd = slotY - LANDSCAPE_FREE_ZONE_GAP_PX
    if (topEnd - safeY >= MIN_FREE_ZONE_PX) {
      freeZones.push({
        x: safeX,
        y: safeY,
        width: safeW,
        height: topEnd - safeY,
      })
    }

    const bottomStart = slotY + slotH + LANDSCAPE_FREE_ZONE_GAP_PX
    const bottomEnd = safeY + totalSafeH
    if (bottomEnd - bottomStart >= MIN_FREE_ZONE_PX) {
      freeZones.push({
        x: safeX,
        y: bottomStart,
        width: safeW,
        height: bottomEnd - bottomStart,
      })
    }

    const leftEnd = slotX - LANDSCAPE_FREE_ZONE_GAP_PX
    if (leftEnd - safeX >= MIN_FREE_ZONE_PX) {
      freeZones.push({
        x: safeX,
        y: slotY,
        width: leftEnd - safeX,
        height: slotH,
      })
    }

    const rightStart = slotX + slotW + LANDSCAPE_FREE_ZONE_GAP_PX
    const rightEnd = safeX + safeW
    if (rightEnd - rightStart >= MIN_FREE_ZONE_PX) {
      freeZones.push({
        x: rightStart,
        y: slotY,
        width: rightEnd - rightStart,
        height: slotH,
      })
    }

    return ok({
      layout,
      width: SHEET_LANDSCAPE_WIDTH_PX,
      height: SHEET_LANDSCAPE_HEIGHT_PX,
      dpi: SHEET_DPI,
      backgroundColor: SHEET_PAPER_COLOR,
      bleedX: OUTER_BLEED_X_PX,
      bleedY: OUTER_BLEED_Y_PX,
      marginX: landscapeCfg.marginX,
      marginY: landscapeCfg.marginY,
      extraBottomMargin: landscapeCfg.extraBottomMargin,
      gap: LANDSCAPE_FREE_ZONE_GAP_PX,
      safeMargin: OUTER_BLEED_X_PX + Math.max(landscapeCfg.marginX, landscapeCfg.marginY),
      aspectRatio: landscapeCfg.aspectRatio,
      cutLineX: null,
      stripVerticalAlign: stripCfg.verticalAlign,
      landscapePhotoAlign: landscapeCfg.photoAlign,
      slots: [
        {
          shotIndex: 0,
          dest: {
            x: slotX,
            y: slotY,
            width: slotW,
            height: slotH,
          },
        },
      ],
      freeZones,
      footers: [],
    })
  }

  // `strips_2x6`: 2 identical cut strips flanking fixed guillotine x = 620 px
  const leftStripInnerX = OUTER_BLEED_X_PX + stripCfg.marginX
  const rightStripInnerX = STRIP_CUT_X_PX + stripCfg.marginX
  const availW = STRIP_VISIBLE_WIDTH_PX - stripCfg.marginX * 2
  const topOriginY = OUTER_BLEED_Y_PX + stripCfg.marginY
  const bottomLimitY = SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX - stripCfg.marginY
  const availH = bottomLimitY - topOriginY

  const maxSlotH = Math.floor((availH - stripCfg.gap * 2) / 3)
  const numericRatio = getNumericAspectRatio(stripCfg.aspectRatio)

  let slotWidth: number
  let slotHeight: number
  if (numericRatio === null) {
    slotWidth = availW
    slotHeight = Math.floor((availH - stripCfg.gap * 3) / 4)
  } else {
    const rawH = Math.round(availW / numericRatio)
    if (rawH <= maxSlotH) {
      slotWidth = availW
      slotHeight = rawH
    } else {
      slotHeight = maxSlotH
      slotWidth = Math.min(availW, Math.round(slotHeight * numericRatio))
    }
  }

  const slotOffsetX = Math.floor((availW - slotWidth) / 2)
  const leftSlotX = leftStripInnerX + slotOffsetX
  const rightSlotX = rightStripInnerX + slotOffsetX

  const stepY = slotHeight + stripCfg.gap
  const shotsBlockHeight = slotHeight * 3 + stripCfg.gap * 2
  const freeTotalHeight = availH - shotsBlockHeight

  let firstSlotY: number
  if (stripCfg.verticalAlign === 'center') {
    firstSlotY = topOriginY + Math.floor(freeTotalHeight / 2)
  } else if (stripCfg.verticalAlign === 'bottom') {
    firstSlotY = topOriginY + freeTotalHeight
  } else {
    firstSlotY = topOriginY
  }

  const leftSlots: SheetPhotoSlot[] = [0, 1, 2].map((shotIndex) => ({
    shotIndex,
    dest: {
      x: leftSlotX,
      y: firstSlotY + shotIndex * stepY,
      width: slotWidth,
      height: slotHeight,
    },
  }))

  const rightSlots: SheetPhotoSlot[] = [0, 1, 2].map((shotIndex) => ({
    shotIndex,
    dest: {
      x: rightSlotX,
      y: firstSlotY + shotIndex * stepY,
      width: slotWidth,
      height: slotHeight,
    },
  }))

  const stripOrigins = [leftStripInnerX, rightStripInnerX] as const
  const freeZones: Rect[] = []
  if (stripCfg.verticalAlign === 'top') {
    const freeY = firstSlotY + shotsBlockHeight + stripCfg.gap
    const freeH = bottomLimitY - freeY
    if (freeH >= MIN_FREE_ZONE_PX) {
      for (const originX of stripOrigins) {
        freeZones.push({
          x: originX,
          y: freeY,
          width: availW,
          height: freeH,
        })
      }
    }
  } else if (stripCfg.verticalAlign === 'center') {
    const topFreeH = firstSlotY - stripCfg.gap - topOriginY
    const bottomFreeY = firstSlotY + shotsBlockHeight + stripCfg.gap
    const bottomFreeH = bottomLimitY - bottomFreeY
    for (const originX of stripOrigins) {
      if (topFreeH >= MIN_FREE_ZONE_PX) {
        freeZones.push({
          x: originX,
          y: topOriginY,
          width: availW,
          height: topFreeH,
        })
      }
      if (bottomFreeH >= MIN_FREE_ZONE_PX) {
        freeZones.push({
          x: originX,
          y: bottomFreeY,
          width: availW,
          height: bottomFreeH,
        })
      }
    }
  } else {
    const topFreeH = firstSlotY - stripCfg.gap - topOriginY
    if (topFreeH >= MIN_FREE_ZONE_PX) {
      for (const originX of stripOrigins) {
        freeZones.push({
          x: originX,
          y: topOriginY,
          width: availW,
          height: topFreeH,
        })
      }
    }
  }

  return ok({
    layout,
    width: SHEET_WIDTH_PX,
    height: SHEET_HEIGHT_PX,
    dpi: SHEET_DPI,
    backgroundColor: SHEET_PAPER_COLOR,
    bleedX: OUTER_BLEED_X_PX,
    bleedY: OUTER_BLEED_Y_PX,
    marginX: stripCfg.marginX,
    marginY: stripCfg.marginY,
    extraBottomMargin: 0,
    gap: stripCfg.gap,
    safeMargin: OUTER_BLEED_X_PX + stripCfg.marginX,
    aspectRatio: stripCfg.aspectRatio,
    cutLineX: STRIP_CUT_X_PX,
    stripVerticalAlign: stripCfg.verticalAlign,
    landscapePhotoAlign: landscapeCfg.photoAlign,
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
