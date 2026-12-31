import {
  buildSheetPlan,
  computeCoverCrop,
  isSingleStripFrameDimensions,
  isSingleStripTemplateWithBleedDimensions,
  OUTER_BLEED_X_PX,
  OUTER_BLEED_Y_PX,
  patchJpegDpi,
  SHEET_HEIGHT_PX,
  SHEET_WIDTH_PX,
  STRIP_CUT_X_PX,
  STRIP_SINGLE_TEMPLATE_WIDTH_PX,
  STRIP_VISIBLE_HEIGHT_PX,
  STRIP_VISIBLE_WIDTH_PX,
  type SheetPlanOptions,
} from '@/domain/compositor'
import { err, ok, type Result } from '@/domain/result'
import {
  DEFAULT_STRIP_VERTICAL_ALIGN,
  type PrintLayout,
} from '@/domain/types'

export interface ComposedSheet {
  readonly layout: PrintLayout
  readonly width: number
  readonly height: number
  readonly dpi: number
  readonly previewUrl: string
  readonly jpegBase64: string
  readonly byteLength: number
}

export interface StripSlotOverlays {
  readonly colorUrls: readonly [string, string, string]
  readonly veilUrls: readonly [string | null, string | null, string | null]
}

export interface LandscapeSlotOverlay {
  readonly colorUrl: string
  readonly veilUrl: string | null
}

const JPEG_QUALITY = 0.95
const VEIL_ALPHA_THRESHOLD = 128
const VEIL_FILL_RGBA = [11, 18, 32, 184] as const // rgba(11, 18, 32, 0.72)
const VEIL_BORDER_RGBA = [214, 186, 115, 199] as const // rgba(214, 186, 115, 0.78)

interface LoadedImageSource {
  readonly source: CanvasImageSource
  readonly width: number
  readonly height: number
  readonly close: () => void
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Nie udało się wczytać zdjęcia do kompozytora: ${url}`))
    img.src = url
  })
}

async function loadImageSource(url: string): Promise<LoadedImageSource> {
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    try {
      const response = await fetch(url)
      if (response.ok) {
        const blob = await response.blob()
        const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close: () => bitmap.close(),
        }
      }
    } catch {
      // Fall back to HTMLImageElement below when fetch/createImageBitmap is unavailable.
    }
  }

  const img = await loadImage(url)
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => {},
  }
}

/**
 * Multi-step (50% halving) high-quality Canvas downscaler.
 * Avoids aliasing/moiré artifacts when shrinking 5184×3456 Canon JPEGs down to
 * 532×418 strip slots (~10× reduction) or 1844×1240 sheets in Chromium/WebView2.
 */
function drawImageStepped(
  destCtx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  destCtx.imageSmoothingEnabled = true
  destCtx.imageSmoothingQuality = 'high'

  if (sw <= dw * 2 && sh <= dh * 2) {
    destCtx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)
    return
  }

  let curW = Math.max(dw, Math.ceil(sw / 2))
  let curH = Math.max(dh, Math.ceil(sh / 2))
  let prevCanvas: HTMLCanvasElement | null = document.createElement('canvas')
  prevCanvas.width = curW
  prevCanvas.height = curH

  try {
    let prevCtx = prevCanvas.getContext('2d')
    if (!prevCtx) {
      destCtx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)
      return
    }
    prevCtx.imageSmoothingEnabled = true
    prevCtx.imageSmoothingQuality = 'high'
    prevCtx.drawImage(source, sx, sy, sw, sh, 0, 0, curW, curH)

    while (curW > dw * 2 || curH > dh * 2) {
      const nextW = Math.max(dw, Math.ceil(curW / 2))
      const nextH = Math.max(dh, Math.ceil(curH / 2))
      const nextCanvas = document.createElement('canvas')
      nextCanvas.width = nextW
      nextCanvas.height = nextH
      let promoted = false
      try {
        const nextCtx = nextCanvas.getContext('2d')
        if (!nextCtx) {
          break
        }
        nextCtx.imageSmoothingEnabled = true
        nextCtx.imageSmoothingQuality = 'high'
        nextCtx.drawImage(prevCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH)
        prevCanvas.width = 0
        prevCanvas.height = 0
        prevCanvas = nextCanvas
        prevCtx = nextCtx
        curW = nextW
        curH = nextH
        promoted = true
      } finally {
        if (!promoted) {
          nextCanvas.width = 0
          nextCanvas.height = 0
        }
      }
    }

    destCtx.drawImage(prevCanvas, 0, 0, curW, curH, dx, dy, dw, dh)
  } finally {
    if (prevCanvas) {
      prevCanvas.width = 0
      prevCanvas.height = 0
    }
  }
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Nie udało się wygenerować obrazu JPEG z płótna Canvas'))
          return
        }
        blob
          .arrayBuffer()
          .then((buffer) => resolve(new Uint8Array(buffer)))
          .catch(reject)
      },
      'image/jpeg',
      quality,
    )
  })
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    chunks.push(String.fromCharCode(...slice))
  }
  return btoa(chunks.join(''))
}

/**
 * Converts a canvas containing a PNG frame (or cropped strip slot) into a thresholded
 * Live View silhouette veil:
 * - pixels with `alpha < 128` become fully transparent (`0`) so soft vignettes never dim guests' faces,
 * - pixels with `alpha >= 128` become semi-transparent Midnight Navy matte `rgba(11, 18, 32, 0.72)`,
 * - 2-px boundary pixels adjacent to the transparent window get a dashed gold border `rgba(214, 186, 115, 0.78)`.
 * Returns `null` when zero pixels pass the alpha threshold.
 */
export function buildThresholdedFrameVeil(canvas: HTMLCanvasElement): string | null {
  const width = canvas.width
  const height = canvas.height
  if (width <= 0 || height <= 0) {
    return null
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return null
  }

  let imageData: ImageData
  try {
    imageData = ctx.getImageData(0, 0, width, height)
  } catch {
    return null
  }

  const src = imageData.data
  const totalPixels = width * height
  const mask = new Uint8Array(totalPixels)
  let opaqueCount = 0

  for (let i = 0; i < totalPixels; i += 1) {
    if ((src[i * 4 + 3] ?? 0) >= VEIL_ALPHA_THRESHOLD) {
      mask[i] = 1
      opaqueCount += 1
    }
  }

  if (opaqueCount === 0) {
    return null
  }

  const out = ctx.createImageData(width, height)
  const dst = out.data

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x
      if (mask[idx] === 0) {
        continue
      }

      const isEdge =
        (x > 0 && mask[idx - 1] === 0) ||
        (x + 1 < width && mask[idx + 1] === 0) ||
        (y > 0 && mask[idx - width] === 0) ||
        (y + 1 < height && mask[idx + width] === 0) ||
        (x > 1 && mask[idx - 2] === 0) ||
        (x + 2 < width && mask[idx + 2] === 0) ||
        (y > 1 && mask[idx - width * 2] === 0) ||
        (y + 2 < height && mask[idx + width * 2] === 0)

      const offset = idx * 4
      if (isEdge && (x + y) % 20 < 12) {
        dst[offset] = VEIL_BORDER_RGBA[0]
        dst[offset + 1] = VEIL_BORDER_RGBA[1]
        dst[offset + 2] = VEIL_BORDER_RGBA[2]
        dst[offset + 3] = VEIL_BORDER_RGBA[3]
      } else {
        dst[offset] = VEIL_FILL_RGBA[0]
        dst[offset + 1] = VEIL_FILL_RGBA[1]
        dst[offset + 2] = VEIL_FILL_RGBA[2]
        dst[offset + 3] = VEIL_FILL_RGBA[3]
      }
    }
  }

  ctx.putImageData(out, 0, 0)
  try {
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

export interface NormalizedStripFrame {
  readonly dataUrl: string
  readonly duplicated: boolean
  readonly usedBleedTemplate: boolean
  readonly bleedAutoFilled: boolean
  readonly sourceWidth: number
  readonly sourceHeight: number
}

/**
 * Inspects the 4 outer 24 px bleed margins of a `1240 × 1844` double-strip frame.
 * Whenever a user leaves an outer bleed band transparent (e.g. painted background only inside the
 * green cut line, causing white paper `#F7F5EF` to peek through at the top/edges), but solid frame
 * pixels exist right inside the cut line, this safely fills ONLY the transparent bleed band by
 * clamping the nearest opaque inner row/column so white gaps can never appear on print or preview.
 */
function healTransparentOuterBleed(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
): boolean {
  const w = canvas.width
  const h = canvas.height
  if (w !== SHEET_WIDTH_PX || h !== SHEET_HEIGHT_PX) {
    return false
  }

  let imgData: ImageData
  try {
    imgData = ctx.getImageData(0, 0, w, h)
  } catch {
    return false
  }

  const data = imgData.data
  const ALPHA_EMPTY = 16
  const ALPHA_SOLID = 200
  let healedAny = false

  const rowStats = (y: number, x0: number, x1: number): { emptyFrac: number; solidFrac: number } => {
    let empty = 0
    let solid = 0
    const count = Math.max(1, x1 - x0)
    const rowBase = y * w
    for (let x = x0; x < x1; x += 1) {
      const a = data[(rowBase + x) * 4 + 3] ?? 0
      if (a < ALPHA_EMPTY) empty += 1
      if (a >= ALPHA_SOLID) solid += 1
    }
    return { emptyFrac: empty / count, solidFrac: solid / count }
  }

  const colStats = (x: number, y0: number, y1: number): { emptyFrac: number; solidFrac: number } => {
    let empty = 0
    let solid = 0
    const count = Math.max(1, y1 - y0)
    for (let y = y0; y < y1; y += 1) {
      const a = data[(y * w + x) * 4 + 3] ?? 0
      if (a < ALPHA_EMPTY) empty += 1
      if (a >= ALPHA_SOLID) solid += 1
    }
    return { emptyFrac: empty / count, solidFrac: solid / count }
  }

  const findFirstSolidRow = (startY: number, endY: number, step: 1 | -1): number | null => {
    for (let y = startY; step > 0 ? y <= endY : y >= endY; y += step) {
      if (rowStats(y, OUTER_BLEED_X_PX, w - OUTER_BLEED_X_PX).solidFrac >= 0.7) {
        return y
      }
    }
    return null
  }

  const findFirstSolidCol = (startX: number, endX: number, step: 1 | -1): number | null => {
    for (let x = startX; step > 0 ? x <= endX : x >= endX; x += step) {
      if (colStats(x, OUTER_BLEED_Y_PX, h - OUTER_BLEED_Y_PX).solidFrac >= 0.7) {
        return x
      }
    }
    return null
  }

  ctx.save()
  ctx.imageSmoothingEnabled = false
  // Use `destination-over` so any decorative artwork (e.g. fireworks) extending into the bleed
  // stays untouched on top while ONLY transparent holes in the outer 24 px bleed get filled.
  ctx.globalCompositeOperation = 'destination-over'

  const MAX_BLEED_SCAN_EXTRA_PX = 16

  // 1. Left bleed band [0..24]
  const leftOuter = colStats(0, OUTER_BLEED_Y_PX, h - OUTER_BLEED_Y_PX)
  if (leftOuter.emptyFrac >= 0.3) {
    const srcX = findFirstSolidCol(1, OUTER_BLEED_X_PX + MAX_BLEED_SCAN_EXTRA_PX, 1)
    if (srcX !== null) {
      ctx.drawImage(canvas, srcX, 0, 1, h, 0, 0, srcX, h)
      healedAny = true
    }
  }

  // 2. Right bleed band [1216..1240]
  const rightOuter = colStats(w - 1, OUTER_BLEED_Y_PX, h - OUTER_BLEED_Y_PX)
  if (rightOuter.emptyFrac >= 0.3) {
    const srcX = findFirstSolidCol(w - 2, w - OUTER_BLEED_X_PX - MAX_BLEED_SCAN_EXTRA_PX - 1, -1)
    if (srcX !== null) {
      ctx.drawImage(canvas, srcX, 0, 1, h, srcX + 1, 0, w - (srcX + 1), h)
      healedAny = true
    }
  }

  // 3. Top bleed band [0..24] (runs after left/right so corners get full-width color)
  const topOuter = rowStats(0, OUTER_BLEED_X_PX, w - OUTER_BLEED_X_PX)
  if (topOuter.emptyFrac >= 0.3) {
    const srcY = findFirstSolidRow(1, OUTER_BLEED_Y_PX + MAX_BLEED_SCAN_EXTRA_PX, 1)
    if (srcY !== null) {
      ctx.drawImage(canvas, 0, srcY, w, 1, 0, 0, w, srcY)
      healedAny = true
    }
  }

  // 4. Bottom bleed band [1820..1844]
  const bottomOuter = rowStats(h - 1, OUTER_BLEED_X_PX, w - OUTER_BLEED_X_PX)
  if (bottomOuter.emptyFrac >= 0.3) {
    const srcY = findFirstSolidRow(h - 2, h - OUTER_BLEED_Y_PX - MAX_BLEED_SCAN_EXTRA_PX - 1, -1)
    if (srcY !== null) {
      ctx.drawImage(canvas, 0, srcY, w, 1, 0, srcY + 1, w, h - (srcY + 1))
      healedAny = true
    }
  }

  ctx.restore()
  return healedAny
}

/**
 * Normalizes an uploaded `strips_2x6` PNG frame onto the canonical bleed-compensated
 * `1240 × 1844 px` double-strip sheet:
 * 1. Single-strip template WITH symmetrical 24 px outer bleed (`644 × 1844 px`, or exact scaled
 *    multiples): lossless 1:1 composition — left half `[0..620]` placed at `x = 0..620` (keeps
 *    original left/top/bottom bleed) and right half `[24..644]` placed at `x = 620..1240` (keeps
 *    original right/top/bottom bleed), zero offset relative to `buildSheetPlan()`.
 * 2. Legacy bleedless single-strip PNG (`555×1600`, `596×1796`, `600×1800`, aspect < 0.5):
 *    duplicated onto `[24..620, 24..1820]` and `[620..1216, 24..1820]` with outer 24 px bleed
 *    filled from the nearest opaque edge.
 * 3. Full double-strip sheet (`1240 × 1844 px`): passed through untouched, except transparently
 *    left-empty outer 24 px bleed bands are safely healed from the solid inner cut edge.
 */
export async function normalizeStripFrameUpload(dataUrl: string): Promise<NormalizedStripFrame> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      dataUrl,
      duplicated: false,
      usedBleedTemplate: false,
      bleedAutoFilled: false,
      sourceWidth: 0,
      sourceHeight: 0,
    }
  }

  const img = await loadImage(dataUrl)
  const sourceWidth = img.naturalWidth
  const sourceHeight = img.naturalHeight

  const isSingleStrip = isSingleStripFrameDimensions(sourceWidth, sourceHeight)
  const isBleedTemplate = isSingleStripTemplateWithBleedDimensions(sourceWidth, sourceHeight)

  const canvas = document.createElement('canvas')
  canvas.width = SHEET_WIDTH_PX
  canvas.height = SHEET_HEIGHT_PX

  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return {
        dataUrl,
        duplicated: false,
        usedBleedTemplate: false,
        bleedAutoFilled: false,
        sourceWidth,
        sourceHeight,
      }
    }

    ctx.clearRect(0, 0, SHEET_WIDTH_PX, SHEET_HEIGHT_PX)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    if (isBleedTemplate) {
      // Single strip `644 × 1844` (24 px bleed on all 4 sides):
      // Left half takes [0 .. 620/644] -> [0..620], right half takes [24/644 .. 1] -> [620..1240].
      const halfSrcW = sourceWidth * (STRIP_CUT_X_PX / STRIP_SINGLE_TEMPLATE_WIDTH_PX)
      const rightSrcX = sourceWidth * (OUTER_BLEED_X_PX / STRIP_SINGLE_TEMPLATE_WIDTH_PX)

      ctx.drawImage(img, 0, 0, halfSrcW, sourceHeight, 0, 0, STRIP_CUT_X_PX, SHEET_HEIGHT_PX)
      ctx.drawImage(
        img,
        rightSrcX,
        0,
        halfSrcW,
        sourceHeight,
        STRIP_CUT_X_PX,
        0,
        SHEET_WIDTH_PX - STRIP_CUT_X_PX,
        SHEET_HEIGHT_PX,
      )

      const bleedAutoFilled = healTransparentOuterBleed(canvas, ctx)
      return {
        dataUrl: canvas.toDataURL('image/png'),
        duplicated: true,
        usedBleedTemplate: true,
        bleedAutoFilled,
        sourceWidth,
        sourceHeight,
      }
    }

    if (!isSingleStrip) {
      ctx.drawImage(img, 0, 0, sourceWidth, sourceHeight, 0, 0, SHEET_WIDTH_PX, SHEET_HEIGHT_PX)
      const bleedAutoFilled = healTransparentOuterBleed(canvas, ctx)
      return {
        dataUrl: bleedAutoFilled ? canvas.toDataURL('image/png') : dataUrl,
        duplicated: false,
        usedBleedTemplate: false,
        bleedAutoFilled,
        sourceWidth,
        sourceHeight,
      }
    }

    // Legacy bleedless single strip (e.g. 596×1796, 555×1600): place inside [24..620] & [620..1216]
    ctx.drawImage(
      img,
      0,
      0,
      sourceWidth,
      sourceHeight,
      OUTER_BLEED_X_PX,
      OUTER_BLEED_Y_PX,
      STRIP_VISIBLE_WIDTH_PX,
      STRIP_VISIBLE_HEIGHT_PX,
    )
    ctx.drawImage(
      img,
      0,
      0,
      sourceWidth,
      sourceHeight,
      STRIP_CUT_X_PX,
      OUTER_BLEED_Y_PX,
      STRIP_VISIBLE_WIDTH_PX,
      STRIP_VISIBLE_HEIGHT_PX,
    )

    // Prefer opaque inner edge pixels when clamping bleed; fall back to direct edge clamp if transparent
    const healed = healTransparentOuterBleed(canvas, ctx)
    if (!healed) {
      const rightContentEndX = STRIP_CUT_X_PX + STRIP_VISIBLE_WIDTH_PX // 1216
      const bottomContentEndY = OUTER_BLEED_Y_PX + STRIP_VISIBLE_HEIGHT_PX // 1820

      ctx.imageSmoothingEnabled = false
      ctx.drawImage(
        canvas,
        OUTER_BLEED_X_PX,
        OUTER_BLEED_Y_PX,
        1,
        STRIP_VISIBLE_HEIGHT_PX,
        0,
        OUTER_BLEED_Y_PX,
        OUTER_BLEED_X_PX,
        STRIP_VISIBLE_HEIGHT_PX,
      )
      ctx.drawImage(
        canvas,
        rightContentEndX - 1,
        OUTER_BLEED_Y_PX,
        1,
        STRIP_VISIBLE_HEIGHT_PX,
        rightContentEndX,
        OUTER_BLEED_Y_PX,
        SHEET_WIDTH_PX - rightContentEndX,
        STRIP_VISIBLE_HEIGHT_PX,
      )
      ctx.drawImage(
        canvas,
        0,
        OUTER_BLEED_Y_PX,
        SHEET_WIDTH_PX,
        1,
        0,
        0,
        SHEET_WIDTH_PX,
        OUTER_BLEED_Y_PX,
      )
      ctx.drawImage(
        canvas,
        0,
        bottomContentEndY - 1,
        SHEET_WIDTH_PX,
        1,
        0,
        bottomContentEndY,
        SHEET_WIDTH_PX,
        SHEET_HEIGHT_PX - bottomContentEndY,
      )
    }

    return {
      dataUrl: canvas.toDataURL('image/png'),
      duplicated: true,
      usedBleedTemplate: false,
      bleedAutoFilled: healed,
      sourceWidth,
      sourceHeight,
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

/**
 * Generates a Live View thresholded veil overlay data URL for a full-sheet PNG frame
 * (e.g. `portrait_4x6` scaled to `targetWidth × targetHeight`).
 */
export async function buildFrameVeilOverlay(
  frameUrl: string,
  targetWidth: number,
  targetHeight: number,
): Promise<string | null> {
  if (typeof document === 'undefined' || targetWidth <= 0 || targetHeight <= 0) {
    return null
  }
  try {
    const img = await loadImage(frameUrl)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(targetWidth)
    canvas.height = Math.round(targetHeight)
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return null
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return buildThresholdedFrameVeil(canvas)
  } catch {
    return null
  }
}

/**
 * Crops the active photo window from a `portrait_4x6` (15×10 cm) PNG frame according to
 * `buildSheetPlan()` so Live View (thresholded veil) and Review (full color) stay 100% WYSIWYG
 * for both full-bleed and bordered / custom aspect-ratio landscape layouts.
 */
export async function extractLandscapeSlotOverlay(
  frame4x6Url: string,
  options?: SheetPlanOptions,
): Promise<LandscapeSlotOverlay | null> {
  if (typeof document === 'undefined') {
    return null
  }
  const planRes = buildSheetPlan('portrait_4x6', 1, options)
  if (!planRes.ok) {
    return null
  }
  const plan = planRes.value
  const slot = plan.slots[0]
  if (!slot || slot.dest.width <= 0 || slot.dest.height <= 0) {
    return null
  }

  let canvas: HTMLCanvasElement | null = null
  try {
    const img = await loadImage(frame4x6Url)
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return null
    }
    const scaleX = img.naturalWidth / plan.width
    const scaleY = img.naturalHeight / plan.height

    const maxPreviewEdge = 960
    const downscale = Math.min(1, maxPreviewEdge / Math.max(slot.dest.width, slot.dest.height))
    const outW = Math.max(1, Math.round(slot.dest.width * downscale))
    const outH = Math.max(1, Math.round(slot.dest.height * downscale))

    canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return null
    }

    ctx.clearRect(0, 0, outW, outH)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(
      img,
      slot.dest.x * scaleX,
      slot.dest.y * scaleY,
      slot.dest.width * scaleX,
      slot.dest.height * scaleY,
      0,
      0,
      outW,
      outH,
    )
    const colorUrl = canvas.toDataURL('image/png')
    const veilUrl = buildThresholdedFrameVeil(canvas)
    return { colorUrl, veilUrl }
  } catch {
    return null
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

/**
 * Crops the 3 photo slots of the left 5×15 strip from a full `1240 × 1844` 2×6 PNG frame
 * (proportionally to `img.naturalWidth/Height` using `buildSheetPlan`) into dynamic slot-sized
 * full-color Review overlays AND thresholded Live View veil overlays.
 */
export async function extractStripSlotOverlays(
  frame2x6Url: string,
  options: SheetPlanOptions = DEFAULT_STRIP_VERTICAL_ALIGN,
): Promise<StripSlotOverlays | null> {
  if (typeof document === 'undefined') {
    return null
  }
  const planRes = buildSheetPlan('strips_2x6', 3, options)
  if (!planRes.ok) {
    return null
  }
  const plan = planRes.value
  const leftSlots = plan.slots.slice(0, 3)
  const firstSlot = leftSlots[0]
  if (leftSlots.length !== 3 || !firstSlot) {
    return null
  }

  let canvas: HTMLCanvasElement | null = null
  try {
    const img = await loadImage(frame2x6Url)
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return null
    }
    const scaleX = img.naturalWidth / plan.width
    const scaleY = img.naturalHeight / plan.height

    const colorList: string[] = []
    const veilList: (string | null)[] = []

    const outW = Math.max(1, Math.round(firstSlot.dest.width))
    const outH = Math.max(1, Math.round(firstSlot.dest.height))
    canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return null
    }

    for (const slot of leftSlots) {
      ctx.clearRect(0, 0, outW, outH)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(
        img,
        slot.dest.x * scaleX,
        slot.dest.y * scaleY,
        slot.dest.width * scaleX,
        slot.dest.height * scaleY,
        0,
        0,
        outW,
        outH,
      )
      colorList.push(canvas.toDataURL('image/png'))
      veilList.push(buildThresholdedFrameVeil(canvas))
    }

    return {
      colorUrls: [colorList[0] ?? '', colorList[1] ?? '', colorList[2] ?? ''],
      veilUrls: [veilList[0] ?? null, veilList[1] ?? null, veilList[2] ?? null],
    }
  } catch {
    return null
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

/**
 * Renders captured shots onto a 300 DPI offscreen Canvas according to the pure
 * domain SheetPlan, optionally overlays a custom wedding PNG frame,
 * injects explicit 300 DPI JFIF metadata, and returns both a blob preview URL and base64 JPEG.
 */
export async function renderPrintSheet(
  layout: PrintLayout,
  photoUrls: readonly string[],
  frameOverlayUrl?: string | null,
  options: SheetPlanOptions = DEFAULT_STRIP_VERTICAL_ALIGN,
): Promise<Result<ComposedSheet, string>> {
  const planResult = buildSheetPlan(layout, photoUrls.length, options)
  if (!planResult.ok) {
    return err(
      planResult.error.kind === 'shot_count_mismatch'
        ? `Oczekiwano ${planResult.error.expected} ujęć, otrzymano ${planResult.error.actual}`
        : planResult.error.message,
    )
  }

  const plan = planResult.value

  const loadedImages: LoadedImageSource[] = []
  let overlaySource: LoadedImageSource | null = null
  let canvas: HTMLCanvasElement | null = null

  try {
    const settledImages = await Promise.allSettled(photoUrls.map(loadImageSource))
    let firstRejectReason: unknown = null
    for (const outcome of settledImages) {
      if (outcome.status === 'fulfilled') {
        loadedImages.push(outcome.value)
      } else if (firstRejectReason === null) {
        firstRejectReason = outcome.reason
      }
    }
    if (firstRejectReason !== null) {
      throw firstRejectReason
    }

    canvas = document.createElement('canvas')
    canvas.width = plan.width
    canvas.height = plan.height

    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return err('Brak kontekstu 2D Canvas w WebView')
    }

    ctx.fillStyle = plan.backgroundColor
    ctx.fillRect(0, 0, plan.width, plan.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    for (const slot of plan.slots) {
      const img = loadedImages[slot.shotIndex]
      if (!img) {
        return err(`Brak załadowanego ujęcia o indeksie ${slot.shotIndex}`)
      }

      const cropResult = computeCoverCrop(
        img.width,
        img.height,
        slot.dest.width,
        slot.dest.height,
      )
      if (!cropResult.ok) {
        return err(cropResult.error.message)
      }

      const crop = cropResult.value
      drawImageStepped(
        ctx,
        img.source,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        slot.dest.x,
        slot.dest.y,
        slot.dest.width,
        slot.dest.height,
      )
    }

    if (frameOverlayUrl) {
      overlaySource = await loadImageSource(frameOverlayUrl)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(overlaySource.source, 0, 0, plan.width, plan.height)
    }

    const rawBytes = await canvasToJpegBytes(canvas, JPEG_QUALITY)

    const dpiPatched = patchJpegDpi(rawBytes, plan.dpi)
    const blobBytes = new Uint8Array(dpiPatched.byteLength)
    blobBytes.set(dpiPatched)
    const previewBlob = new Blob([blobBytes], { type: 'image/jpeg' })
    const previewUrl = URL.createObjectURL(previewBlob)

    return ok({
      layout: plan.layout,
      width: plan.width,
      height: plan.height,
      dpi: plan.dpi,
      previewUrl,
      jpegBase64: bytesToBase64(dpiPatched),
      byteLength: dpiPatched.byteLength,
    })
  } catch (cause: unknown) {
    if (cause instanceof Error) {
      return err(cause.message)
    }
    return err('Nie udało się wyrenderować arkusza do druku')
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    for (const img of loadedImages) {
      img.close()
    }
    overlaySource?.close()
  }
}
