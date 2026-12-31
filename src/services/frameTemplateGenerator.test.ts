import { describe, expect, it } from 'vitest'
import {
  buildSheetPlan,
  OUTER_BLEED_X_PX,
  OUTER_BLEED_Y_PX,
  STRIP_SINGLE_TEMPLATE_HEIGHT_PX,
  STRIP_SINGLE_TEMPLATE_WIDTH_PX,
  STRIP_VISIBLE_WIDTH_PX,
} from '@/domain/compositor'
import {
  buildFrameTemplateFilename,
  drawFrameTemplateToContext,
  getFrameTemplateDimensions,
  patchPngDpi,
  TEMPLATE_FRAME_LIGHT_GREEN,
} from '@/services/frameTemplateGenerator'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] ?? 0
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (0xedb88320 ^ (crc >>> 1)) >>> 0 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const len = data.length
  out[0] = (len >>> 24) & 0xff
  out[1] = (len >>> 16) & 0xff
  out[2] = (len >>> 8) & 0xff
  out[3] = len & 0xff
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i)
  }
  out.set(data, 8)
  const checksum = crc32(out.subarray(4, 8 + data.length))
  const crcOff = 8 + data.length
  out[crcOff] = (checksum >>> 24) & 0xff
  out[crcOff + 1] = (checksum >>> 16) & 0xff
  out[crcOff + 2] = (checksum >>> 8) & 0xff
  out[crcOff + 3] = checksum & 0xff
  return out
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, part) => acc + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  )
}

interface ParsedChunk {
  readonly type: string
  readonly data: Uint8Array
  readonly crc: number
  readonly expectedCrc: number
}

function parsePngChunks(bytes: Uint8Array): ParsedChunk[] {
  const chunks: ParsedChunk[] = []
  let offset = 8
  while (offset < bytes.length) {
    const len = readU32BE(bytes, offset)
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    )
    const data = bytes.subarray(offset + 8, offset + 8 + len)
    const crcVal = readU32BE(bytes, offset + 8 + len)
    const expectedCrc = crc32(bytes.subarray(offset + 4, offset + 8 + len))
    chunks.push({ type, data, crc: crcVal, expectedCrc })
    offset += 12 + len
  }
  return chunks
}

function buildSyntheticPng(includeExistingPhys = false): {
  readonly bytes: Uint8Array
  readonly idatPayload: Uint8Array
} {
  const ihdrData = new Uint8Array([
    0x00, 0x00, 0x00, 0x01, // width = 1
    0x00, 0x00, 0x00, 0x01, // height = 1
    0x08, // bit depth = 8
    0x06, // RGBA
    0x00, 0x00, 0x00,
  ])
  const idatPayload = new Uint8Array([0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])
  const existingPhys = new Uint8Array([
    0x00, 0x00, 0x0b, 0x13, // 2835 px/m (72 DPI)
    0x00, 0x00, 0x0b, 0x13,
    0x01,
  ])

  const parts: Uint8Array[] = [
    new Uint8Array(PNG_SIGNATURE),
    makeChunk('IHDR', ihdrData),
  ]
  if (includeExistingPhys) {
    parts.push(makeChunk('pHYs', existingPhys))
  }
  parts.push(makeChunk('IDAT', idatPayload))
  parts.push(makeChunk('IEND', new Uint8Array(0)))

  return { bytes: concatBytes(parts), idatPayload }
}

describe('frameTemplateGenerator (PNG pHYs 300 DPI & filenames)', () => {
  it('inserts a valid pHYs chunk (11811 px/m, unit=1, valid CRC32) right after IHDR without altering IDAT', () => {
    const { bytes: rawPng, idatPayload } = buildSyntheticPng(false)
    const patched = patchPngDpi(rawPng, 300)

    expect(patched).not.toBe(rawPng)
    expect(Array.from(patched.subarray(0, 8))).toEqual([...PNG_SIGNATURE])

    const chunks = parsePngChunks(patched)
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND'])

    const phys = chunks[1]!
    expect(phys.data.length).toBe(9)
    expect(readU32BE(phys.data, 0)).toBe(11811)
    expect(readU32BE(phys.data, 4)).toBe(11811)
    expect(phys.data[8]).toBe(1)
    expect(phys.crc).toBe(phys.expectedCrc)

    const idat = chunks[2]!
    expect(Array.from(idat.data)).toEqual(Array.from(idatPayload))
    expect(idat.crc).toBe(idat.expectedCrc)
  })

  it('replaces an existing 72 DPI pHYs chunk with 300 DPI (11811 px/m) without duplicating pHYs', () => {
    const { bytes: rawPng, idatPayload } = buildSyntheticPng(true)
    const patched = patchPngDpi(rawPng, 300)

    const chunks = parsePngChunks(patched)
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND'])

    const phys = chunks[1]!
    expect(readU32BE(phys.data, 0)).toBe(11811)
    expect(readU32BE(phys.data, 4)).toBe(11811)
    expect(phys.data[8]).toBe(1)
    expect(phys.crc).toBe(phys.expectedCrc)
    expect(Array.from(chunks[2]!.data)).toEqual(Array.from(idatPayload))
  })

  it('returns an unchanged copy for non-PNG payloads', () => {
    const nonPng = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    const res = patchPngDpi(nonPng, 300)
    expect(res).not.toBe(nonPng)
    expect(Array.from(res)).toEqual(Array.from(nonPng))
  })

  it('builds canonical Polish 300 DPI template filenames and canvas dimensions (single strip for 2x6)', () => {
    expect(getFrameTemplateDimensions('portrait_4x6')).toEqual({ width: 1844, height: 1240 })
    expect(getFrameTemplateDimensions('strips_2x6')).toEqual({
      width: STRIP_SINGLE_TEMPLATE_WIDTH_PX,
      height: STRIP_SINGLE_TEMPLATE_HEIGHT_PX,
    })

    expect(buildFrameTemplateFilename('portrait_4x6', 'top')).toBe(
      'szablon-ramki-15x10-300dpi.png',
    )
    expect(buildFrameTemplateFilename('portrait_4x6', 'center')).toBe(
      'szablon-ramki-15x10-300dpi.png',
    )
    expect(
      buildFrameTemplateFilename('portrait_4x6', {
        landscape: { aspectRatio: '4:3', marginX: 32, marginY: 32, extraBottomMargin: 0, photoAlign: 'center' },
      }),
    ).toBe('szablon-ramki-15x10-4x3-300dpi.png')
    expect(buildFrameTemplateFilename('strips_2x6', 'top')).toBe(
      'szablon-ramki-1pasek-5x15-gora-300dpi.png',
    )
    expect(buildFrameTemplateFilename('strips_2x6', 'center')).toBe(
      'szablon-ramki-1pasek-5x15-srodek-300dpi.png',
    )
    expect(buildFrameTemplateFilename('strips_2x6', 'bottom')).toBe(
      'szablon-ramki-1pasek-5x15-dol-300dpi.png',
    )
    expect(
      buildFrameTemplateFilename('strips_2x6', {
        strip: { aspectRatio: '16:9', marginX: 32, marginY: 32, gap: 20, verticalAlign: 'bottom' },
      }),
    ).toBe('szablon-ramki-1pasek-5x15-16x9-dol-300dpi.png')
  })

  it('draws light-green printable frame space and clears every photo slot LAST for true alpha=0 transparency', () => {
    interface Op {
      readonly kind: 'fillRect' | 'clearRect' | 'strokeRect' | 'fillText'
      readonly x: number
      readonly y: number
      readonly w: number
      readonly h: number
      readonly fillStyle?: string
    }

    function createRecordingContext(): {
      readonly ctx: CanvasRenderingContext2D
      readonly ops: Op[]
    } {
      const ops: Op[] = []
      const state = { fillStyle: '', strokeStyle: '', lineWidth: 1, font: '' }
      const ctx = {
        get fillStyle() {
          return state.fillStyle
        },
        set fillStyle(val: string) {
          state.fillStyle = val
        },
        get strokeStyle() {
          return state.strokeStyle
        },
        set strokeStyle(val: string) {
          state.strokeStyle = val
        },
        get lineWidth() {
          return state.lineWidth
        },
        set lineWidth(val: number) {
          state.lineWidth = val
        },
        get font() {
          return state.font
        },
        set font(val: string) {
          state.font = val
        },
        textAlign: 'left',
        textBaseline: 'alphabetic',
        save() {},
        restore() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        rect() {},
        clip() {},
        stroke() {},
        fill() {},
        setLineDash() {},
        translate() {},
        rotate() {},
        measureText: (t: string) => ({ width: t.length * 8 }),
        fillRect(x: number, y: number, w: number, h: number) {
          ops.push({ kind: 'fillRect', x, y, w, h, fillStyle: state.fillStyle })
        },
        clearRect(x: number, y: number, w: number, h: number) {
          ops.push({ kind: 'clearRect', x, y, w, h })
        },
        strokeRect(x: number, y: number, w: number, h: number) {
          ops.push({ kind: 'strokeRect', x, y, w, h })
        },
        fillText(_text: string, x: number, y: number) {
          ops.push({ kind: 'fillText', x, y, w: 0, h: 0 })
        },
      } as unknown as CanvasRenderingContext2D
      return { ctx, ops }
    }

    // 1. Dynamic single-strip 5x15 template (644×1844 with symmetrical 24 px bleed, 16:9 slots)
    const stripPlanRes = buildSheetPlan('strips_2x6', 3, {
      strip: { aspectRatio: '16:9', marginX: 40, marginY: 36, gap: 24, verticalAlign: 'top' },
    })
    expect(stripPlanRes.ok).toBe(true)
    if (stripPlanRes.ok) {
      const { ctx, ops } = createRecordingContext()
      drawFrameTemplateToContext(ctx, stripPlanRes.value)

      const lightGreenFill = ops.find(
        (op) => op.kind === 'fillRect' && op.fillStyle === TEMPLATE_FRAME_LIGHT_GREEN,
      )
      expect(lightGreenFill).toEqual({
        kind: 'fillRect',
        x: OUTER_BLEED_X_PX,
        y: OUTER_BLEED_Y_PX,
        w: STRIP_VISIBLE_WIDTH_PX,
        h: STRIP_SINGLE_TEMPLATE_HEIGHT_PX - OUTER_BLEED_Y_PX * 2,
        fillStyle: TEMPLATE_FRAME_LIGHT_GREEN,
      })

      // Final 3 operations MUST be the 3 exact single-strip photo-slot clearRect calls (zero pixels drawn on top!)
      const trailingOps = ops.slice(-3)
      expect(trailingOps.map((op) => ({ kind: op.kind, x: op.x, y: op.y, w: op.w, h: op.h }))).toEqual(
        stripPlanRes.value.slots.slice(0, 3).map((s) => ({
          kind: 'clearRect',
          x: s.dest.x,
          y: s.dest.y,
          w: s.dest.width,
          h: s.dest.height,
        })),
      )
    }

    // 2. Dynamic 15x10 landscape with Polaroid bottom band + 4:3 aspect ratio
    const landPlanRes = buildSheetPlan('portrait_4x6', 1, {
      landscape: {
        aspectRatio: '4:3',
        marginX: 36,
        marginY: 36,
        extraBottomMargin: 160,
        photoAlign: 'center',
      },
    })
    expect(landPlanRes.ok).toBe(true)
    if (landPlanRes.ok) {
      const { ctx, ops } = createRecordingContext()
      drawFrameTemplateToContext(ctx, landPlanRes.value)

      const lightGreenFill = ops.find(
        (op) => op.kind === 'fillRect' && op.fillStyle === TEMPLATE_FRAME_LIGHT_GREEN,
      )
      expect(lightGreenFill).toBeDefined()

      const lastOp = ops[ops.length - 1]
      const slot = landPlanRes.value.slots[0]!.dest
      expect(lastOp).toEqual({
        kind: 'clearRect',
        x: slot.x,
        y: slot.y,
        w: slot.width,
        h: slot.height,
      })
    }
  })
})
