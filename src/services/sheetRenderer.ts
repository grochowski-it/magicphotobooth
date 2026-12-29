import {
  buildSheetPlan,
  computeCoverCrop,
  patchJpegDpi,
  STRIP_SLOT_HEIGHT_PX,
  STRIP_SLOT_WIDTH_PX,
} from '@/domain/compositor'
import { err, ok, type Result } from '@/domain/result'
import {
  DEFAULT_STRIP_VERTICAL_ALIGN,
  type PrintLayout,
  type StripVerticalAlign,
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

const JPEG_QUALITY = 0.95
const VEIL_ALPHA_THRESHOLD = 128
const VEIL_FILL_RGBA = [11, 18, 32, 184] as const // rgba(11, 18, 32, 0.72)
const VEIL_BORDER_RGBA = [214, 186, 115, 199] as const // rgba(214, 186, 115, 0.78)

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Nie udało się wczytać zdjęcia do kompozytora: ${url}`))
    img.src = url
  })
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
 * Crops the 3 photo slots of the left 5×15 strip from a full `1240 × 1844` 2×6 PNG frame
 * (proportionally to `img.naturalWidth/Height` using `buildSheetPlan`) into `532 × 418`
 * full-color Review overlays AND thresholded Live View veil overlays.
 */
export async function extractStripSlotOverlays(
  frame2x6Url: string,
  align: StripVerticalAlign,
): Promise<StripSlotOverlays | null> {
  if (typeof document === 'undefined') {
    return null
  }
  const planRes = buildSheetPlan('strips_2x6', 3, align)
  if (!planRes.ok) {
    return null
  }
  const plan = planRes.value
  const leftSlots = plan.slots.slice(0, 3)
  if (leftSlots.length !== 3) {
    return null
  }

  try {
    const img = await loadImage(frame2x6Url)
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return null
    }
    const scaleX = img.naturalWidth / plan.width
    const scaleY = img.naturalHeight / plan.height

    const colorList: string[] = []
    const veilList: (string | null)[] = []

    const canvas = document.createElement('canvas')
    canvas.width = STRIP_SLOT_WIDTH_PX
    canvas.height = STRIP_SLOT_HEIGHT_PX
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return null
    }

    for (const slot of leftSlots) {
      ctx.clearRect(0, 0, STRIP_SLOT_WIDTH_PX, STRIP_SLOT_HEIGHT_PX)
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
        STRIP_SLOT_WIDTH_PX,
        STRIP_SLOT_HEIGHT_PX,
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
  stripVerticalAlign: StripVerticalAlign = DEFAULT_STRIP_VERTICAL_ALIGN,
): Promise<Result<ComposedSheet, string>> {
  const planResult = buildSheetPlan(layout, photoUrls.length, stripVerticalAlign)
  if (!planResult.ok) {
    return err(
      planResult.error.kind === 'shot_count_mismatch'
        ? `Oczekiwano ${planResult.error.expected} ujęć, otrzymano ${planResult.error.actual}`
        : planResult.error.message,
    )
  }

  const plan = planResult.value

  try {
    const loadedImages = await Promise.all(photoUrls.map(loadImage))

    const canvas = document.createElement('canvas')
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
        img.naturalWidth,
        img.naturalHeight,
        slot.dest.width,
        slot.dest.height,
      )
      if (!cropResult.ok) {
        return err(cropResult.error.message)
      }

      const crop = cropResult.value
      ctx.drawImage(
        img,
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
      const overlayImg = await loadImage(frameOverlayUrl)
      ctx.drawImage(overlayImg, 0, 0, plan.width, plan.height)
    } else if (plan.footers.length > 0) {
      ctx.fillStyle = '#0E1729'
      ctx.font = '500 32px Lora, Georgia, serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const footer of plan.footers) {
        ctx.fillText(footer.text, footer.x, footer.y)
      }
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
  }
}
