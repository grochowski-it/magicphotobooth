import { describe, expect, it } from 'vitest'
import {
  buildFrameTemplateFilename,
  patchPngDpi,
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

  it('builds canonical Polish 300 DPI template filenames for all 4 layout/alignment variants', () => {
    expect(buildFrameTemplateFilename('portrait_4x6', 'top')).toBe(
      'szablon-ramki-15x10-300dpi.png',
    )
    expect(buildFrameTemplateFilename('portrait_4x6', 'center')).toBe(
      'szablon-ramki-15x10-300dpi.png',
    )
    expect(buildFrameTemplateFilename('strips_2x6', 'top')).toBe(
      'szablon-ramki-2x6-gora-300dpi.png',
    )
    expect(buildFrameTemplateFilename('strips_2x6', 'center')).toBe(
      'szablon-ramki-2x6-srodek-300dpi.png',
    )
    expect(buildFrameTemplateFilename('strips_2x6', 'bottom')).toBe(
      'szablon-ramki-2x6-dol-300dpi.png',
    )
  })
})
