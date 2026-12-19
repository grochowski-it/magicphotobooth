import { buildSheetPlan, computeCoverCrop, patchJpegDpi } from '@/domain/compositor'
import { err, ok, type Result } from '@/domain/result'
import type { PrintLayout } from '@/domain/types'

export interface ComposedSheet {
  readonly layout: PrintLayout
  readonly width: number
  readonly height: number
  readonly dpi: number
  readonly previewUrl: string
  readonly jpegBase64: string
  readonly byteLength: number
}

const JPEG_QUALITY = 0.95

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
 * Renders captured shots onto a 1240 x 1844 px offscreen Canvas according to the pure
 * domain SheetPlan, optionally overlays a custom wedding PNG frame (`1240 x 1844 px`),
 * injects explicit 300 DPI JFIF metadata, and returns both a blob preview URL and base64 JPEG.
 */
export async function renderPrintSheet(
  layout: PrintLayout,
  photoUrls: readonly string[],
  frameOverlayUrl?: string | null,
): Promise<Result<ComposedSheet, string>> {
  const planResult = buildSheetPlan(layout, photoUrls.length)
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
