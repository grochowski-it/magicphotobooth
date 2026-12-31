import {
  buildSheetPlan,
  SHEET_DPI,
  SHEET_LANDSCAPE_HEIGHT_PX,
  SHEET_LANDSCAPE_WIDTH_PX,
  STRIP_CUT_X_PX,
  STRIP_LEFT_CENTER_X_PX,
  STRIP_SINGLE_TEMPLATE_HEIGHT_PX,
  STRIP_SINGLE_TEMPLATE_WIDTH_PX,
  STRIP_VISIBLE_WIDTH_PX,
  type Rect,
  type SheetPlan,
  type SheetPlanOptions,
} from '@/domain/compositor'
import {
  DEFAULT_STRIP_VERTICAL_ALIGN,
  getLayoutSpec,
  type PhotoAspectRatio,
  type PrintLayout,
  type StripVerticalAlign,
} from '@/domain/types'

/** Light-green printable frame space inside the cut boundary (clearly distinct from alpha=0 photo cutouts & red bleed). */
export const TEMPLATE_FRAME_LIGHT_GREEN = '#BBF7D0'
export const TEMPLATE_BLEED_BG = '#4A141C'
export const TEMPLATE_BLEED_HATCH = 'rgba(229, 72, 77, 0.55)'
export const TEMPLATE_CUT_LINE = '#16A34A'
export const TEMPLATE_GUILLOTINE_LINE = '#15803D'
export const TEMPLATE_SAFE_LINE = '#0284C7'
export const TEMPLATE_GRAPHIC_ZONE_FILL = 'rgba(255, 255, 255, 0.80)'
export const TEMPLATE_GRAPHIC_ZONE_STROKE = '#15803D'
export const TEMPLATE_SLOT_OUTER_STROKE = '#0E1729'

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PHYS_CHUNK_TYPE = new Uint8Array([0x70, 0x48, 0x59, 0x73]) // "pHYs"
const IHDR_CHUNK_TYPE = 'IHDR'
const PHYS_CHUNK_NAME = 'pHYs'

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32Ieee(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    const idx = (crc ^ (bytes[i] ?? 0)) & 0xff
    crc = ((CRC32_TABLE[idx] ?? 0) ^ (crc >>> 8)) >>> 0
  }
  return (crc ^ 0xffffffff) >>> 0
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  )
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0
  target[offset] = (v >>> 24) & 0xff
  target[offset + 1] = (v >>> 16) & 0xff
  target[offset + 2] = (v >>> 8) & 0xff
  target[offset + 3] = v & 0xff
}

function readChunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  )
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false
  }
  return true
}

function buildPhysChunk(dpi: number): Uint8Array {
  const clampedDpi = Math.max(72, Math.min(1200, Math.round(dpi)))
  const pixelsPerMeter = Math.round(clampedDpi / 0.0254)

  // 4B length (9) + 4B type ("pHYs") + 9B data (4B X + 4B Y + 1B unit=1m) + 4B CRC32
  const chunk = new Uint8Array(21)
  writeUint32BE(chunk, 0, 9)
  chunk.set(PHYS_CHUNK_TYPE, 4)
  writeUint32BE(chunk, 8, pixelsPerMeter)
  writeUint32BE(chunk, 12, pixelsPerMeter)
  chunk[16] = 1 // unit specifier: meters

  const crc = crc32Ieee(chunk.subarray(4, 17))
  writeUint32BE(chunk, 17, crc)
  return chunk
}

/**
 * Pure PNG binary patcher: inserts or replaces the `pHYs` chunk immediately after `IHDR`
 * with exact `dpi` in pixels per meter (`11811 px/m` for `300 DPI`, unit `1`) and valid IEEE CRC32.
 * Leaves `IDAT` and all other chunks byte-identical without mutating the caller's buffer.
 */
export function patchPngDpi(pngBytes: Uint8Array, dpi: number = SHEET_DPI): Uint8Array {
  if (!hasPngSignature(pngBytes) || pngBytes.length < 33) {
    return new Uint8Array(pngBytes)
  }

  const physChunk = buildPhysChunk(dpi)
  const segments: Uint8Array[] = [pngBytes.subarray(0, 8)]

  let offset = 8
  let insertedAfterIhdr = false

  while (offset < pngBytes.length) {
    if (offset + 12 > pngBytes.length) {
      return new Uint8Array(pngBytes)
    }
    const dataLength = readUint32BE(pngBytes, offset)
    const totalChunkLength = 12 + dataLength
    if (offset + totalChunkLength > pngBytes.length) {
      return new Uint8Array(pngBytes)
    }

    const type = readChunkType(pngBytes, offset + 4)
    const chunkSlice = pngBytes.subarray(offset, offset + totalChunkLength)

    if (type !== PHYS_CHUNK_NAME) {
      segments.push(chunkSlice)
    }
    if (type === IHDR_CHUNK_TYPE && !insertedAfterIhdr) {
      segments.push(physChunk)
      insertedAfterIhdr = true
    }

    offset += totalChunkLength
  }

  if (!insertedAfterIhdr) {
    return new Uint8Array(pngBytes)
  }

  const totalSize = segments.reduce((sum, seg) => sum + seg.length, 0)
  const output = new Uint8Array(totalSize)
  let cursor = 0
  for (const seg of segments) {
    output.set(seg, cursor)
    cursor += seg.length
  }
  return output
}

function aspectSlug(ratio: PhotoAspectRatio): string {
  if (ratio === 'auto') return ''
  return `-${ratio.replace(':', 'x')}`
}

function alignSlug(align: StripVerticalAlign): string {
  switch (align) {
    case 'top':
      return 'gora'
    case 'center':
      return 'srodek'
    case 'bottom':
      return 'dol'
  }
}

/** Canonical 300 DPI template canvas dimensions (`1844×1240` for 15×10, single-strip `644×1844` for 5×15). */
export function getFrameTemplateDimensions(layout: PrintLayout): {
  readonly width: number
  readonly height: number
} {
  if (layout === 'portrait_4x6') {
    return {
      width: SHEET_LANDSCAPE_WIDTH_PX,
      height: SHEET_LANDSCAPE_HEIGHT_PX,
    }
  }
  return {
    width: STRIP_SINGLE_TEMPLATE_WIDTH_PX,
    height: STRIP_SINGLE_TEMPLATE_HEIGHT_PX,
  }
}

/** Canonical Polish filename for downloaded 300 DPI PNG frame templates. */
export function buildFrameTemplateFilename(
  layout: PrintLayout,
  options: SheetPlanOptions = DEFAULT_STRIP_VERTICAL_ALIGN,
): string {
  const spec = getLayoutSpec(layout)
  const planRes = buildSheetPlan(layout, spec.shotCount, options)
  if (!planRes.ok) {
    return layout === 'portrait_4x6'
      ? 'szablon-ramki-15x10-300dpi.png'
      : 'szablon-ramki-1pasek-5x15-gora-300dpi.png'
  }

  const plan = planRes.value
  const ratioPart = aspectSlug(plan.aspectRatio)

  if (layout === 'portrait_4x6') {
    return `szablon-ramki-15x10${ratioPart}-300dpi.png`
  }

  return `szablon-ramki-1pasek-5x15${ratioPart}-${alignSlug(plan.stripVerticalAlign)}-300dpi.png`
}

const FONT_SANS = 'system-ui, "Segoe UI", Arial, sans-serif'
const FONT_MONO = '"Cascadia Mono", Consolas, monospace'

function pxToMmLabel(px: number): string {
  return ((px / SHEET_DPI) * 25.4).toFixed(1)
}

function drawBleedBandWithHatch(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bleedX: number,
  bleedY: number,
  bannerText: string,
): void {
  const bleedRects: readonly Rect[] = [
    { x: 0, y: 0, width, height: bleedY },
    { x: 0, y: height - bleedY, width, height: bleedY },
    { x: 0, y: bleedY, width: bleedX, height: height - bleedY * 2 },
    { x: width - bleedX, y: bleedY, width: bleedX, height: height - bleedY * 2 },
  ]

  ctx.save()
  ctx.fillStyle = TEMPLATE_BLEED_BG
  for (const r of bleedRects) {
    ctx.fillRect(r.x, r.y, r.width, r.height)
  }

  ctx.beginPath()
  for (const r of bleedRects) {
    ctx.rect(r.x, r.y, r.width, r.height)
  }
  ctx.clip()

  ctx.strokeStyle = TEMPLATE_BLEED_HATCH
  ctx.lineWidth = 2
  const step = 14
  ctx.beginPath()
  for (let d = -height; d <= width + height; d += step) {
    ctx.moveTo(d, 0)
    ctx.lineTo(d - height, height)
  }
  ctx.stroke()
  ctx.restore()

  // Crisp text strictly inside the top & bottom 24 px bleed strips (never overlapping printable area)
  ctx.save()
  ctx.font = `700 13px ${FONT_SANS}`
  ctx.fillStyle = '#FECACA'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(bannerText, width / 2, bleedY / 2 + 0.5)
  ctx.fillText(bannerText, width / 2, height - bleedY / 2 + 0.5)
  ctx.restore()
}

function drawFreeGraphicZone(
  ctx: CanvasRenderingContext2D,
  zone: Rect,
  title: string,
  extraMeta?: string,
): void {
  ctx.save()
  ctx.fillStyle = TEMPLATE_GRAPHIC_ZONE_FILL
  ctx.fillRect(zone.x, zone.y, zone.width, zone.height)

  ctx.strokeStyle = TEMPLATE_GRAPHIC_ZONE_STROKE
  ctx.lineWidth = 3
  ctx.setLineDash([12, 8])
  ctx.strokeRect(zone.x + 1.5, zone.y + 1.5, zone.width - 3, zone.height - 3)
  ctx.restore()

  const cx = zone.x + zone.width / 2
  const cy = zone.y + zone.height / 2

  ctx.save()
  ctx.beginPath()
  ctx.rect(zone.x + 6, zone.y + 4, Math.max(0, zone.width - 12), Math.max(0, zone.height - 8))
  ctx.clip()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const dimsText = `${zone.width} × ${zone.height} px (${pxToMmLabel(zone.width)} × ${pxToMmLabel(zone.height)} mm)`

  if (zone.height >= 170 && zone.width >= 260) {
    ctx.fillStyle = '#14532D'
    ctx.font = `700 22px ${FONT_SANS}`
    ctx.fillText(title, cx, cy - 32)

    ctx.fillStyle = '#166534'
    ctx.font = `600 18px ${FONT_SANS}`
    ctx.fillText(dimsText, cx, cy + 2)

    ctx.fillStyle = '#334155'
    ctx.font = `500 15px ${FONT_MONO}`
    const coords = `x: ${zone.x}..${zone.x + zone.width} · y: ${zone.y}..${zone.y + zone.height}`
    ctx.fillText(extraMeta ? `${coords} · ${extraMeta}` : coords, cx, cy + 34)
  } else if (zone.height >= 85 && zone.width >= 180) {
    ctx.fillStyle = '#14532D'
    ctx.font = `700 18px ${FONT_SANS}`
    ctx.fillText(title, cx, cy - 14)

    ctx.fillStyle = '#166534'
    ctx.font = `600 15px ${FONT_SANS}`
    ctx.fillText(dimsText, cx, cy + 14)
  } else {
    ctx.fillStyle = '#14532D'
    ctx.font = `700 14px ${FONT_SANS}`
    ctx.fillText(`${title} · ${zone.width}×${zone.height} px`, cx, cy)
  }

  ctx.restore()
}

function drawOutsideSlotBorder(ctx: CanvasRenderingContext2D, rect: Rect): void {
  // Draw strictly outside [rect.x..rect.x+rect.width] so zero pixels enter the alpha=0 window.
  ctx.save()
  ctx.strokeStyle = TEMPLATE_SLOT_OUTER_STROKE
  ctx.lineWidth = 2
  ctx.strokeRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2)
  ctx.restore()
}

function renderPortrait4x6Template(ctx: CanvasRenderingContext2D, plan: SheetPlan): void {
  const { width, height, bleedX, bleedY } = plan
  const slot = plan.slots[0]?.dest
  const isFullBleed =
    slot !== undefined &&
    slot.x === 0 &&
    slot.y === 0 &&
    slot.width === width &&
    slot.height === height

  // 1. Printable frame space (light green) inside fixed 24 px outer bleed
  ctx.fillStyle = TEMPLATE_FRAME_LIGHT_GREEN
  ctx.fillRect(bleedX, bleedY, width - bleedX * 2, height - bleedY * 2)

  // 2. Fixed 24 px outer bleed (red hatch + permanent warning text)
  const slotDimsLabel = slot
    ? `OKNO ${slot.width}×${slot.height} px (${plan.aspectRatio === 'auto' ? 'Auto' : plan.aspectRatio})`
    : ''
  drawBleedBandWithHatch(
    ctx,
    width,
    height,
    bleedX,
    bleedY,
    `SPAD ${bleedX} px (DNP) — ZAMALUJ TŁEM DO KRAWĘDZI, BEZ NAPISÓW/LOGO · ${slotDimsLabel} · ALPHA = 0 W OKNIE`,
  )

  // 3. Empty graphic zones (when margins / Polaroid band / aspect ratio leave printable space)
  for (const zone of plan.freeZones) {
    drawFreeGraphicZone(ctx, zone, 'PUSTE MIEJSCE NA GRAFIKĘ / NAPIS')
  }

  // 4. Outer cut line strictly along bleed boundary (centered inside bleed edge at bleedX - 2 so alpha=0 stays pure)
  ctx.save()
  ctx.strokeStyle = TEMPLATE_CUT_LINE
  ctx.lineWidth = 4
  ctx.setLineDash([18, 10])
  ctx.strokeRect(bleedX - 2, bleedY - 2, width - (bleedX - 2) * 2, height - (bleedY - 2) * 2)
  ctx.restore()

  // 5. Inner safe margin guide (only when custom margins exist)
  if (!isFullBleed && (plan.marginX > 0 || plan.marginY > 0)) {
    const safeX = bleedX + plan.marginX
    const safeY = bleedY + plan.marginY
    const safeW = width - safeX * 2
    const safeH = height - safeY * 2
    ctx.save()
    ctx.strokeStyle = TEMPLATE_SAFE_LINE
    ctx.lineWidth = 2
    ctx.setLineDash([8, 8])
    ctx.strokeRect(safeX - 1, safeY - 1, safeW + 2, safeH + 2)
    ctx.restore()
  }

  // 6. Cut out TRUE alpha=0 photo window LAST + outer border strictly outside cutout
  if (slot) {
    const clearRect: Rect = isFullBleed
      ? {
          x: bleedX,
          y: bleedY,
          width: width - bleedX * 2,
          height: height - bleedY * 2,
        }
      : slot
    if (!isFullBleed) {
      drawOutsideSlotBorder(ctx, clearRect)
    }
    ctx.clearRect(clearRect.x, clearRect.y, clearRect.width, clearRect.height)
  }
}

function renderStrips2x6Template(ctx: CanvasRenderingContext2D, plan: SheetPlan): void {
  // Single editable 5×15 cm strip with symmetrical 24 px outer bleed on all 4 edges (644 × 1844 px).
  // Left-strip coordinates from `buildSheetPlan()` sit 1:1 on this canvas; on upload the app
  // seamlessly places [0..620] on the left and [24..644] on the right around guillotine x = 620 px.
  const width = STRIP_SINGLE_TEMPLATE_WIDTH_PX
  const height = STRIP_SINGLE_TEMPLATE_HEIGHT_PX
  const { bleedX, bleedY } = plan
  const singleStripSlots = plan.slots.slice(0, 3)
  const singleStripZones = plan.freeZones.filter((zone) => zone.x < STRIP_CUT_X_PX)

  // 1. Light-green printable frame space inside symmetrical 24 px outer bleed (596 × 1796 px)
  ctx.fillStyle = TEMPLATE_FRAME_LIGHT_GREEN
  ctx.fillRect(bleedX, bleedY, STRIP_VISIBLE_WIDTH_PX, height - bleedY * 2)

  // 2. Fixed 24 px outer bleed on all 4 edges (red hatch + clear DTP instruction)
  const firstSlot = singleStripSlots[0]?.dest
  const slotInfo = firstSlot
    ? `${firstSlot.width}×${firstSlot.height} px`
    : ''
  drawBleedBandWithHatch(
    ctx,
    width,
    height,
    bleedX,
    bleedY,
    `SPAD ${bleedX} px — ZAMALUJ TŁEM DO KRAWĘDZI! (BEZ NAPISÓW) · ${slotInfo}`,
  )

  // 3. Empty graphic zones for this single strip (1:1 from buildSheetPlan left strip)
  for (const zone of singleStripZones) {
    const title =
      plan.stripVerticalAlign === 'center'
        ? zone.y < height / 2
          ? 'MIEJSCE NA GRAFIKĘ (GÓRA)'
          : 'MIEJSCE NA GRAFIKĘ (DÓŁ)'
        : 'PUSTE MIEJSCE NA GRAFIKĘ'
    drawFreeGraphicZone(ctx, zone, title, '1 pasek 644×1844 · tło do krawędzi')
  }

  // 4. Inner margin guide for the single strip
  const innerX = bleedX + plan.marginX
  const innerW = STRIP_VISIBLE_WIDTH_PX - plan.marginX * 2
  const innerY = bleedY + plan.marginY
  const innerH = height - innerY * 2

  ctx.save()
  ctx.strokeStyle = TEMPLATE_SAFE_LINE
  ctx.lineWidth = 2
  ctx.setLineDash([8, 8])
  ctx.strokeRect(innerX - 1, innerY - 1, innerW + 2, innerH + 2)
  ctx.restore()

  // 5. Symmetry axis X = 322 px (exact center of 644 px canvas; cleared inside photo windows below)
  ctx.save()
  ctx.strokeStyle = 'rgba(21, 128, 61, 0.45)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([6, 8])
  ctx.beginPath()
  ctx.moveTo(STRIP_LEFT_CENTER_X_PX, bleedY)
  ctx.lineTo(STRIP_LEFT_CENTER_X_PX, height - bleedY)
  ctx.stroke()
  ctx.restore()

  // 6. Cut line around visible 596 × 1796 px strip ([24..620, 24..1820])
  ctx.save()
  ctx.strokeStyle = TEMPLATE_CUT_LINE
  ctx.lineWidth = 4
  ctx.setLineDash([16, 10])
  ctx.strokeRect(
    bleedX - 2,
    bleedY - 2,
    STRIP_VISIBLE_WIDTH_PX + 4,
    height - (bleedY - 2) * 2,
  )
  ctx.restore()

  // 7. Crisp dark borders strictly OUTSIDE the 3 photo cutouts
  for (const slot of singleStripSlots) {
    drawOutsideSlotBorder(ctx, slot.dest)
  }

  // 8. Cut out TRUE alpha=0 photo windows LAST (guarantees 100% transparent pixels inside every slot)
  for (const slot of singleStripSlots) {
    ctx.clearRect(slot.dest.x, slot.dest.y, slot.dest.width, slot.dest.height)
  }
}

/**
 * Draws the dynamic 300 DPI PNG frame template onto any 2D Canvas context from an immutable `SheetPlan`.
 * For `portrait_4x6` draws onto `1844 × 1240 px`; for `strips_2x6` draws a single editable strip
 * with symmetrical 24 px outer bleed (`644 × 1844 px`) that the uploader duplicates 1:1 onto `1240 × 1844 px`.
 */
export function drawFrameTemplateToContext(ctx: CanvasRenderingContext2D, plan: SheetPlan): void {
  const dims = getFrameTemplateDimensions(plan.layout)
  ctx.clearRect(0, 0, dims.width, dims.height)
  if (plan.layout === 'portrait_4x6') {
    renderPortrait4x6Template(ctx, plan)
  } else {
    renderStrips2x6Template(ctx, plan)
  }
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Nie udało się wygenerować pliku PNG z płótna Canvas'))
        return
      }
      blob
        .arrayBuffer()
        .then((buf) => resolve(new Uint8Array(buf)))
        .catch(reject)
    }, 'image/png')
  })
}

/**
 * Renders a 1:1 300 DPI DTP template PNG (`1844×1240` for 15×10 or single-strip `644×1844` for 5×15
 * driven dynamically by `buildSheetPlan()`), with true `alpha = 0` photo cutouts,
 * light-green printable frame space, empty graphic zones, and fixed 24 px bleed/cut guides,
 * patches PNG `pHYs` metadata to `11811 px/m` (`300 DPI`), and returns ready-to-save bytes.
 */
export async function renderFrameTemplatePng(
  layout: PrintLayout,
  options: SheetPlanOptions = DEFAULT_STRIP_VERTICAL_ALIGN,
): Promise<Uint8Array> {
  const spec = getLayoutSpec(layout)
  const planRes = buildSheetPlan(layout, spec.shotCount, options)
  if (!planRes.ok) {
    throw new Error(planRes.error.message)
  }
  const plan = planRes.value
  const dims = getFrameTemplateDimensions(layout)

  const canvas = document.createElement('canvas')
  canvas.width = dims.width
  canvas.height = dims.height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Brak kontekstu 2D Canvas w przeglądarce')
    }

    drawFrameTemplateToContext(ctx, plan)
    const rawPngBytes = await canvasToPngBytes(canvas)
    return patchPngDpi(rawPngBytes, SHEET_DPI)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
