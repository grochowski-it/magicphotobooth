import {
  buildSheetPlan,
  OUTER_BLEED_X_PX,
  OUTER_BLEED_Y_PX,
  SAFE_MARGIN_PX,
  SHEET_DPI,
  STRIP_CUT_X_PX,
  STRIP_GAP_PX,
  STRIP_SLOT_HEIGHT_PX,
  STRIP_SLOT_WIDTH_PX,
  type Rect,
} from '@/domain/compositor'
import { getLayoutSpec, type PrintLayout, type StripVerticalAlign } from '@/domain/types'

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

/** Canonical Polish filename for downloaded 300 DPI PNG frame templates. */
export function buildFrameTemplateFilename(
  layout: PrintLayout,
  stripVerticalAlign: StripVerticalAlign,
): string {
  if (layout === 'portrait_4x6') {
    return 'szablon-ramki-15x10-300dpi.png'
  }
  switch (stripVerticalAlign) {
    case 'top':
      return 'szablon-ramki-2x6-gora-300dpi.png'
    case 'center':
      return 'szablon-ramki-2x6-srodek-300dpi.png'
    case 'bottom':
      return 'szablon-ramki-2x6-dol-300dpi.png'
  }
}

const FONT_SANS = 'system-ui, "Segoe UI", Arial, sans-serif'
const FONT_MONO = '"Cascadia Mono", Consolas, monospace'

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + r)
  ctx.lineTo(x + width, y + height - r)
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  ctx.lineTo(x + r, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawBleedBandWithHatch(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const bx = OUTER_BLEED_X_PX
  const by = OUTER_BLEED_Y_PX

  const bleedRects: readonly Rect[] = [
    { x: 0, y: 0, width, height: by },
    { x: 0, y: height - by, width, height: by },
    { x: 0, y: by, width: bx, height: height - by * 2 },
    { x: width - bx, y: by, width: bx, height: height - by * 2 },
  ]

  ctx.save()
  ctx.fillStyle = '#4A141C'
  for (const r of bleedRects) {
    ctx.fillRect(r.x, r.y, r.width, r.height)
  }

  ctx.beginPath()
  for (const r of bleedRects) {
    ctx.rect(r.x, r.y, r.width, r.height)
  }
  ctx.clip()

  ctx.strokeStyle = 'rgba(229, 72, 77, 0.45)'
  ctx.lineWidth = 2
  const step = 16
  ctx.beginPath()
  for (let d = -height; d <= width + height; d += step) {
    ctx.moveTo(d, 0)
    ctx.lineTo(d - height, height)
  }
  ctx.stroke()
  ctx.restore()
}

function drawCheckerboardWindow(ctx: CanvasRenderingContext2D, rect: Rect): void {
  const tile = 20
  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x, rect.y, rect.width, rect.height)
  ctx.clip()

  const cols = Math.ceil(rect.width / tile)
  const rows = Math.ceil(rect.height / tile)
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      ctx.fillStyle = (row + col) % 2 === 0 ? '#E5E7EB' : '#CBD5E1'
      ctx.fillRect(rect.x + col * tile, rect.y + row * tile, tile, tile)
    }
  }
  ctx.restore()

  ctx.save()
  ctx.strokeStyle = '#0E1729'
  ctx.lineWidth = 4
  ctx.strokeRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4)
  ctx.restore()
}

function drawAlphaPill(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  text: string,
  fontSize: number,
  padX: number,
  padY: number,
): void {
  ctx.save()
  ctx.font = `700 ${fontSize}px ${FONT_SANS}`
  const metrics = ctx.measureText(text)
  const boxW = metrics.width + padX * 2
  const boxH = fontSize + padY * 2
  const x = centerX - boxW / 2
  const y = centerY - boxH / 2

  drawRoundedRectPath(ctx, x, y, boxW, boxH, boxH / 2)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.fill()
  ctx.strokeStyle = '#B91C1C'
  ctx.lineWidth = 2.5
  ctx.stroke()

  ctx.fillStyle = '#B91C1C'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, centerX, centerY + 1)
  ctx.restore()
}

function drawGraphicZoneFrame(ctx: CanvasRenderingContext2D, rect: Rect): void {
  ctx.save()
  ctx.fillStyle = 'rgba(214, 186, 115, 0.16)'
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  ctx.strokeStyle = '#D6BA73'
  ctx.lineWidth = 3
  ctx.strokeRect(rect.x + 1.5, rect.y + 1.5, rect.width - 3, rect.height - 3)
  ctx.restore()
}

function drawLegendSwatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  kind: 'bleed' | 'cut' | 'safe' | 'gold' | 'checker',
): void {
  ctx.save()
  if (kind === 'checker') {
    const half = size / 2
    ctx.fillStyle = '#E5E7EB'
    ctx.fillRect(x, y, size, size)
    ctx.fillStyle = '#CBD5E1'
    ctx.fillRect(x + half, y, half, half)
    ctx.fillRect(x, y + half, half, half)
    ctx.strokeStyle = '#94A3B8'
    ctx.lineWidth = 1
    ctx.strokeRect(x, y, size, size)
  } else {
    const colors: Record<'bleed' | 'cut' | 'safe' | 'gold', string> = {
      bleed: '#E5484D',
      cut: '#22C55E',
      safe: '#38BDF8',
      gold: '#D6BA73',
    }
    ctx.fillStyle = colors[kind]
    ctx.fillRect(x, y, size, size)
  }
  ctx.restore()
}

function renderPortrait4x6Template(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const windowRect: Rect = {
    x: SAFE_MARGIN_PX,
    y: SAFE_MARGIN_PX,
    width: width - SAFE_MARGIN_PX * 2, // 1732 px
    height: 1084 - SAFE_MARGIN_PX, // 1028 px (56..1084)
  }
  const footerRect: Rect = {
    x: SAFE_MARGIN_PX,
    y: 1084,
    width: width - SAFE_MARGIN_PX * 2, // 1732 px
    height: height - SAFE_MARGIN_PX - 1084, // 100 px (1084..1184)
  }

  // Outer bleed (0..24 px) + visible margin (24..56 px)
  ctx.fillStyle = '#0E1729'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#162033'
  ctx.fillRect(
    OUTER_BLEED_X_PX,
    OUTER_BLEED_Y_PX,
    width - OUTER_BLEED_X_PX * 2,
    height - OUTER_BLEED_Y_PX * 2,
  )
  drawBleedBandWithHatch(ctx, width, height)

  // Photo window (alpha=0)
  drawCheckerboardWindow(ctx, windowRect)

  // Operator footer graphic zone (1732 x 100 px)
  drawGraphicZoneFrame(ctx, footerRect)

  // Cut boundary (green #22C55E)
  ctx.save()
  ctx.strokeStyle = '#22C55E'
  ctx.lineWidth = 4
  ctx.setLineDash([16, 10])
  ctx.strokeRect(
    OUTER_BLEED_X_PX,
    OUTER_BLEED_Y_PX,
    width - OUTER_BLEED_X_PX * 2,
    height - OUTER_BLEED_Y_PX * 2,
  )
  ctx.restore()

  // Safe margin boundary (sky blue #38BDF8)
  ctx.save()
  ctx.strokeStyle = '#38BDF8'
  ctx.lineWidth = 3
  ctx.setLineDash([8, 8])
  ctx.strokeRect(
    SAFE_MARGIN_PX,
    SAFE_MARGIN_PX,
    width - SAFE_MARGIN_PX * 2,
    height - SAFE_MARGIN_PX * 2,
  )
  ctx.restore()

  // Center annotations in photo window
  const cx = width / 2 // 922 px
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.fillStyle = '#0E1729'
  ctx.font = `700 44px ${FONT_SANS}`
  ctx.fillText('OKNO ZDJĘCIA (15×10 PANORAMA)', cx, 420)

  ctx.fillStyle = '#1E293B'
  ctx.font = `600 32px ${FONT_SANS}`
  ctx.fillText('1732 × 1028 px (146,6 × 87,0 mm)', cx, 482)

  ctx.fillStyle = '#334155'
  ctx.font = `500 24px ${FONT_MONO}`
  ctx.fillText('x: 56..1788 · y: 56..1084 · 300 DPI sRGB', cx, 536)
  ctx.restore()

  drawAlphaPill(ctx, cx, 616, 'WYTNIJ ALPHA = 0 (100% PRZEZROCZYSTE)', 24, 30, 14)

  // Single-row color legend at bottom of photo window (y = 975..1045)
  const legendX = 88
  const legendY = 975
  const legendW = width - legendX * 2
  const legendH = 70
  ctx.save()
  drawRoundedRectPath(ctx, legendX, legendY, legendW, legendH, 12)
  ctx.fillStyle = 'rgba(14, 23, 41, 0.92)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(214, 186, 115, 0.45)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  const items: readonly { readonly kind: 'bleed' | 'cut' | 'safe' | 'gold' | 'checker'; readonly label: string }[] = [
    { kind: 'bleed', label: 'Spad 24 px (obcięty)' },
    { kind: 'cut', label: 'Cięcie 24 px' },
    { kind: 'safe', label: 'Strefa bezp. 56 px' },
    { kind: 'gold', label: 'Stopka grafiki' },
    { kind: 'checker', label: 'Wytnij alpha = 0' },
  ]
  ctx.font = `500 20px ${FONT_SANS}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const colStep = legendW / items.length
  const midY = legendY + legendH / 2
  items.forEach((item, index) => {
    const startX = legendX + index * colStep + 22
    drawLegendSwatch(ctx, startX, midY - 8, 16, item.kind)
    ctx.fillStyle = '#F1EFEA'
    ctx.fillText(item.label, startX + 26, midY + 1)
  })
  ctx.restore()

  // Footer label
  ctx.save()
  ctx.fillStyle = '#DFC88A'
  ctx.font = `600 24px ${FONT_SANS}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(
    'STREFA STOPKI / NAPISÓW OPERATORA · 1732 × 100 px (146,6 × 8,5 mm) · śr. X = 922',
    cx,
    footerRect.y + footerRect.height / 2,
  )
  ctx.restore()
}

function drawStripCompactLegend(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  fontSize: number,
): void {
  ctx.save()
  drawRoundedRectPath(ctx, x, y, width, height, 8)
  ctx.fillStyle = 'rgba(14, 23, 41, 0.92)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(214, 186, 115, 0.45)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  const entries: readonly {
    readonly kind: 'bleed' | 'cut' | 'safe' | 'checker'
    readonly label: string
  }[] = [
    { kind: 'bleed', label: 'Spad 24 px (obcięty)' },
    { kind: 'cut', label: 'Cięcie 24 / X=620' },
    { kind: 'safe', label: 'Strefa bezp. 56 px' },
    { kind: 'checker', label: 'Wytnij alpha = 0' },
  ]

  const halfW = width / 2
  const halfH = height / 2
  const swatchSize = Math.max(10, Math.round(fontSize * 0.8))
  ctx.font = `500 ${fontSize}px ${FONT_SANS}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  entries.forEach((entry, idx) => {
    const col = idx % 2
    const row = Math.floor(idx / 2)
    const sx = x + col * halfW + 14
    const cy = y + row * halfH + halfH / 2
    drawLegendSwatch(ctx, sx, cy - swatchSize / 2, swatchSize, entry.kind)
    ctx.fillStyle = '#F1EFEA'
    ctx.fillText(entry.label, sx + swatchSize + 8, cy + 1)
  })
  ctx.restore()
}

function renderStrips2x6Template(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  stripVerticalAlign: StripVerticalAlign,
): void {
  const planRes = buildSheetPlan('strips_2x6', 3, stripVerticalAlign)
  if (!planRes.ok) {
    throw new Error(planRes.error.message)
  }
  const plan = planRes.value

  // Base + visible margin (including guillotine band 588..652 px) + hatched bleed (0..24 px)
  ctx.fillStyle = '#0E1729'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#162033'
  ctx.fillRect(
    OUTER_BLEED_X_PX,
    OUTER_BLEED_Y_PX,
    width - OUTER_BLEED_X_PX * 2,
    height - OUTER_BLEED_Y_PX * 2,
  )
  drawBleedBandWithHatch(ctx, width, height)

  // Photo slots (6 checkerboard windows, 532 x 418 px)
  for (const slot of plan.slots) {
    drawCheckerboardWindow(ctx, slot.dest)
  }

  // Operator graphic zones (matching FRAME_GUIDELINE.md to the exact pixel, including 20 px gap in center)
  interface GraphicZoneItem {
    readonly rect: Rect
    readonly title: string
    readonly centerX: number
  }
  const stripOrigins = [
    { x: SAFE_MARGIN_PX, centerX: 322 },
    { x: STRIP_CUT_X_PX + (SAFE_MARGIN_PX - OUTER_BLEED_X_PX), centerX: 918 },
  ] as const

  const graphicZones: GraphicZoneItem[] = []
  if (stripVerticalAlign === 'center') {
    for (const strip of stripOrigins) {
      graphicZones.push({
        rect: {
          x: strip.x,
          y: SAFE_MARGIN_PX, // 56..255 (199 px; 20 px gap before slot 1 at y=275)
          width: STRIP_SLOT_WIDTH_PX,
          height: 275 - STRIP_GAP_PX - SAFE_MARGIN_PX, // 199 px
        },
        title: 'STREFA GÓRNA / NAGŁÓWEK',
        centerX: strip.centerX,
      })
      graphicZones.push({
        rect: {
          x: strip.x,
          y: 1569 + STRIP_GAP_PX, // 1589..1788 (199 px; 20 px gap after slot 3 ending at y=1569)
          width: STRIP_SLOT_WIDTH_PX,
          height: height - SAFE_MARGIN_PX - (1569 + STRIP_GAP_PX), // 199 px
        },
        title: 'STREFA DOLNA / STOPKA',
        centerX: strip.centerX,
      })
    }
  } else {
    for (const zone of plan.freeZones) {
      const centerX = zone.x < STRIP_CUT_X_PX ? 322 : 918
      graphicZones.push({
        rect: zone,
        title: 'STREFA RAMKI / NAPISU',
        centerX,
      })
    }
  }

  for (const gz of graphicZones) {
    drawGraphicZoneFrame(ctx, gz.rect)
  }

  // Safe margin rectangles (32 px from cut on left strip [56..588] and right strip [652..1184])
  ctx.save()
  ctx.strokeStyle = '#38BDF8'
  ctx.lineWidth = 3
  ctx.setLineDash([8, 8])
  ctx.strokeRect(
    SAFE_MARGIN_PX,
    SAFE_MARGIN_PX,
    STRIP_SLOT_WIDTH_PX,
    height - SAFE_MARGIN_PX * 2,
  )
  ctx.strokeRect(
    652,
    SAFE_MARGIN_PX,
    STRIP_SLOT_WIDTH_PX,
    height - SAFE_MARGIN_PX * 2,
  )
  ctx.restore()

  // Symmetry axes X = 322 and X = 918 (gold dashed)
  ctx.save()
  ctx.strokeStyle = 'rgba(214, 186, 115, 0.75)'
  ctx.lineWidth = 2
  ctx.setLineDash([6, 8])
  for (const axisX of [322, 918]) {
    ctx.beginPath()
    ctx.moveTo(axisX, OUTER_BLEED_Y_PX)
    ctx.lineTo(axisX, height - OUTER_BLEED_Y_PX)
    ctx.stroke()
  }
  ctx.restore()

  // Outer cut line (green #22C55E) + center guillotine cut x = 620 px
  ctx.save()
  ctx.strokeStyle = '#22C55E'
  ctx.lineWidth = 4
  ctx.setLineDash([16, 10])
  ctx.strokeRect(
    OUTER_BLEED_X_PX,
    OUTER_BLEED_Y_PX,
    width - OUTER_BLEED_X_PX * 2,
    height - OUTER_BLEED_Y_PX * 2,
  )

  ctx.lineWidth = 6
  ctx.setLineDash([22, 12])
  ctx.beginPath()
  ctx.moveTo(STRIP_CUT_X_PX, 0)
  ctx.lineTo(STRIP_CUT_X_PX, height)
  ctx.stroke()
  ctx.restore()

  // Copy shift badge "+596 px" between symmetry axes X = 322 and X = 918
  ctx.save()
  const arrowY = 40
  ctx.strokeStyle = '#D6BA73'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(322, arrowY)
  ctx.lineTo(918, arrowY)
  ctx.stroke()
  // Arrowheads at X=322 and X=918
  ctx.fillStyle = '#D6BA73'
  ctx.beginPath()
  ctx.moveTo(322, arrowY)
  ctx.lineTo(334, arrowY - 5)
  ctx.lineTo(334, arrowY + 5)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(918, arrowY)
  ctx.lineTo(906, arrowY - 5)
  ctx.lineTo(906, arrowY + 5)
  ctx.closePath()
  ctx.fill()

  const shiftLabel = 'PRZESUNIĘCIE +596 px (KOPIA · śr. 322 → 918)'
  ctx.font = `700 16px ${FONT_SANS}`
  const shiftW = ctx.measureText(shiftLabel).width + 28
  const shiftH = 26
  drawRoundedRectPath(ctx, STRIP_CUT_X_PX - shiftW / 2, arrowY - shiftH / 2, shiftW, shiftH, 13)
  ctx.fillStyle = 'rgba(14, 23, 41, 0.95)'
  ctx.fill()
  ctx.strokeStyle = '#D6BA73'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.fillStyle = '#DFC88A'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(shiftLabel, STRIP_CUT_X_PX, arrowY + 1)
  ctx.restore()

  // Center guillotine pill label along X = 620 px
  ctx.save()
  ctx.translate(STRIP_CUT_X_PX, height / 2)
  ctx.rotate(-Math.PI / 2)
  const cutLabel = 'CIĘCIE GILOTYNĄ X = 620 px (0 px spadu)'
  ctx.font = `700 18px ${FONT_SANS}`
  const cutW = ctx.measureText(cutLabel).width + 32
  const cutH = 34
  drawRoundedRectPath(ctx, -cutW / 2, -cutH / 2, cutW, cutH, 17)
  ctx.fillStyle = 'rgba(14, 23, 41, 0.95)'
  ctx.fill()
  ctx.strokeStyle = '#22C55E'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = '#4ADE80'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(cutLabel, 0, 1)
  ctx.restore()

  // Photo slot labels
  for (const slot of plan.slots) {
    const { x, y, width: w, height: h } = slot.dest
    const isRight = x >= STRIP_CUT_X_PX
    const cx = x + w / 2
    const hasBottomLegend = stripVerticalAlign === 'center' && slot.shotIndex === 2
    const contentShiftY = hasBottomLegend ? -28 : 0

    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    ctx.fillStyle = '#0E1729'
    ctx.font = `700 26px ${FONT_SANS}`
    ctx.fillText(
      `ZDJĘCIE ${slot.shotIndex + 1} (${isRight ? 'PRAWY' : 'LEWY'})`,
      cx,
      y + 128 + contentShiftY,
    )

    ctx.fillStyle = '#1E293B'
    ctx.font = `600 20px ${FONT_SANS}`
    ctx.fillText(
      `${STRIP_SLOT_WIDTH_PX} × ${STRIP_SLOT_HEIGHT_PX} px · 45,0 × 35,4 mm`,
      cx,
      y + 168 + contentShiftY,
    )

    ctx.fillStyle = '#334155'
    ctx.font = `500 17px ${FONT_MONO}`
    ctx.fillText(`x: ${x}..${x + w} · y: ${y}..${y + h}`, cx, y + 204 + contentShiftY)
    ctx.restore()

    drawAlphaPill(ctx, cx, y + 266 + contentShiftY, 'WYTNIJ ALPHA = 0', 18, 22, 10)

    if (hasBottomLegend) {
      drawStripCompactLegend(ctx, x + 16, y + h - 76, w - 32, 64, 14)
    }
  }

  // Operator graphic zone labels (+ 2x2 legend in top/bottom variants)
  for (const gz of graphicZones) {
    const { x, y, width: w, height: h } = gz.rect
    const cx = x + w / 2

    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    if (stripVerticalAlign === 'center') {
      ctx.fillStyle = '#DFC88A'
      ctx.font = `700 20px ${FONT_SANS}`
      ctx.fillText(gz.title, cx, y + h / 2 - 18)

      ctx.fillStyle = '#F1EFEA'
      ctx.font = `500 16px ${FONT_SANS}`
      ctx.fillText(
        `${w} × ${h} px (45,0 × 16,8 mm) · y: ${y}..${y + h} · śr. X = ${gz.centerX}`,
        cx,
        y + h / 2 + 18,
      )
    } else {
      ctx.fillStyle = '#DFC88A'
      ctx.font = `700 24px ${FONT_SANS}`
      ctx.fillText(gz.title, cx, y + 72)

      ctx.fillStyle = '#F1EFEA'
      ctx.font = `600 19px ${FONT_SANS}`
      ctx.fillText(`${w} × ${h} px (45,0 × 35,4 mm)`, cx, y + 114)

      ctx.fillStyle = '#CBD5E1'
      ctx.font = `500 16px ${FONT_MONO}`
      ctx.fillText(
        `x: ${x}..${x + w} · y: ${y}..${y + h} · śr. X = ${gz.centerX}`,
        cx,
        y + 150,
      )

      ctx.fillStyle = '#94A3B8'
      ctx.font = `400 15px ${FONT_SANS}`
      ctx.fillText('Imiona, data, monogram lub logo (300 DPI sRGB)', cx, y + 190)

      drawStripCompactLegend(ctx, x + 16, y + h - 108, w - 32, 92, 15)
    }
    ctx.restore()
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
 * Renders a 1:1 300 DPI DTP guide template PNG (`1844×1240` for 15×10 or `1240×1844` for 2×6
 * with active `stripVerticalAlign`), patches PNG `pHYs` metadata to `11811 px/m` (`300 DPI`),
 * and returns the ready-to-save binary bytes.
 */
export async function renderFrameTemplatePng(
  layout: PrintLayout,
  stripVerticalAlign: StripVerticalAlign,
): Promise<Uint8Array> {
  const spec = getLayoutSpec(layout)
  const planRes = buildSheetPlan(layout, spec.shotCount, stripVerticalAlign)
  if (!planRes.ok) {
    throw new Error(planRes.error.message)
  }
  const plan = planRes.value

  const canvas = document.createElement('canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Brak kontekstu 2D Canvas w przeglądarce')
  }

  if (layout === 'portrait_4x6') {
    renderPortrait4x6Template(ctx, plan.width, plan.height)
  } else {
    renderStrips2x6Template(ctx, plan.width, plan.height, stripVerticalAlign)
  }

  const rawPngBytes = await canvasToPngBytes(canvas)
  return patchPngDpi(rawPngBytes, SHEET_DPI)
}
