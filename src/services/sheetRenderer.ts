import {
  buildSheetPlan,
  computeCoverCrop,
  isSingleStripFrameDimensions,
  OUTER_BLEED_X_PX,
  OUTER_BLEED_Y_PX,
  patchJpegDpi,
  SHEET_HEIGHT_PX,
  SHEET_WIDTH_PX,
  STRIP_CUT_X_PX,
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
  readonly sourceWidth: number
  readonly sourceHeight: number
}

/**
 * Detects if an uploaded `strips_2x6` PNG frame is designed for a SINGLE 5×15 cm strip
 * (e.g. `555×1600`, `596×1796`, `600×1800`, `620×1844`, aspect < 0.5) and automatically
 * duplicates it onto a canonical bleed-compensated `1240 × 1844 px` double-strip sheet:
 * - Left strip placed at `[24..620, 24..1820]` (center X = 322 px),
 * - Right strip placed at `[620..1216, 24..1820]` (center X = 918 px, exact +596 px shift),
 * - 24 px outer bleed bands seamlessly edge-clamped so DNP borderless trim never shows white gaps.
 * Already-duplicated full-sheet frames (`1240×1844`, aspect >= 0.5) pass through untouched.
 */
export async function normalizeStripFrameUpload(dataUrl: string): Promise<NormalizedStripFrame> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      dataUrl,
      duplicated: false,
      sourceWidth: 0,
      sourceHeight: 0,
    }
  }

  const img = await loadImage(dataUrl)
  const sourceWidth = img.naturalWidth
  const sourceHeight = img.naturalHeight

  if (!isSingleStripFrameDimensions(sourceWidth, sourceHeight)) {
    return {
      dataUrl,
      duplicated: false,
      sourceWidth,
      sourceHeight,
    }
  }

  const canvas = document.createElement('canvas')
  canvas.width = SHEET_WIDTH_PX
  canvas.height = SHEET_HEIGHT_PX

  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return { dataUrl, duplicated: false, sourceWidth, sourceHeight }
    }

    ctx.clearRect(0, 0, SHEET_WIDTH_PX, SHEET_HEIGHT_PX)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    // Draw identical left & right visible strips (596 × 1796 px each) flanking guillotine cut x = 620 px.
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

    // Seamlessly edge-clamp outer 24 px bleed margins (left, right, then full-width top & bottom).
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

    return {
      dataUrl: canvas.toDataURL('image/png'),
      duplicated: true,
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
