import { describe, expect, it } from 'vitest'
import {
  buildSheetPlan,
  computeCoverCrop,
  isSingleStripFrameDimensions,
  OUTER_BLEED_X_PX,
  OUTER_BLEED_Y_PX,
  patchJpegDpi,
  SAFE_MARGIN_PX,
  SHEET_DPI,
  SHEET_HEIGHT_PX,
  SHEET_LANDSCAPE_HEIGHT_PX,
  SHEET_LANDSCAPE_WIDTH_PX,
  SHEET_WIDTH_PX,
  STRIP_CUT_X_PX,
  STRIP_GAP_PX,
  STRIP_SLOT_HEIGHT_PX,
  STRIP_SLOT_WIDTH_PX,
  VISIBLE_MARGIN_PX,
} from './compositor'
import { clampCopies, clampCountdownDelayMs, type StripVerticalAlign } from './types'

describe('compositor geometry (DNP DS-RX1HS 300 DPI + asymmetric outer bleed compensation)', () => {
  it('builds full-bleed landscape 15x10 (1844x1240) portrait_4x6 plan for 1 shot without cut line', () => {
    const res = buildSheetPlan('portrait_4x6', 1)
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const plan = res.value
    expect(plan.width).toBe(SHEET_LANDSCAPE_WIDTH_PX)
    expect(plan.height).toBe(SHEET_LANDSCAPE_HEIGHT_PX)
    expect(plan.dpi).toBe(SHEET_DPI)
    expect(plan.cutLineX).toBeNull()
    expect(plan.slots).toHaveLength(1)
    expect(plan.slots[0]).toEqual({
      shotIndex: 0,
      dest: { x: 0, y: 0, width: 1844, height: 1240 },
    })
    expect(plan.freeZones).toEqual([])
    expect(plan.footers).toEqual([])
  })

  it('builds bleed-compensated strips_2x6 plans for all 3 alignments (top, center, bottom) with exact integer coordinates and zero footers', () => {
    expect(STRIP_GAP_PX).toBe(20)
    expect(STRIP_SLOT_WIDTH_PX).toBe(532)
    expect(STRIP_SLOT_HEIGHT_PX).toBe(418)

    const visibleStripWidth = STRIP_CUT_X_PX - OUTER_BLEED_X_PX // 596 px
    const visibleStripHeight = SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX * 2 // 1796 px
    expect(visibleStripHeight).toBe(1796)

    const expectedYs: Readonly<Record<StripVerticalAlign, readonly [number, number, number]>> = {
      top: [56, 494, 932],
      center: [275, 713, 1151],
      bottom: [494, 932, 1370],
    }

    for (const align of ['top', 'center', 'bottom'] as const) {
      const res = buildSheetPlan('strips_2x6', 3, align)
      expect(res.ok).toBe(true)
      if (!res.ok) return

      const plan = res.value
      expect(plan.cutLineX).toBe(STRIP_CUT_X_PX)
      expect(plan.safeMargin).toBe(SAFE_MARGIN_PX)
      expect(plan.stripVerticalAlign).toBe(align)
      expect(plan.slots).toHaveLength(6)
      expect(plan.footers).toHaveLength(0)

      const leftSlots = plan.slots.slice(0, 3)
      const rightSlots = plan.slots.slice(3, 6)

      for (let i = 0; i < 3; i++) {
        const left = leftSlots[i]!
        const right = rightSlots[i]!

        expect(left.shotIndex).toBe(i)
        expect(right.shotIndex).toBe(i)

        // Strict integer coordinates for zero sub-pixel resampling blur
        for (const rect of [left.dest, right.dest]) {
          expect(Number.isInteger(rect.x)).toBe(true)
          expect(Number.isInteger(rect.y)).toBe(true)
          expect(Number.isInteger(rect.width)).toBe(true)
          expect(Number.isInteger(rect.height)).toBe(true)
        }

        // Exact +596 px shift so both cut strips are 100% identical
        expect(right.dest.x).toBe(left.dest.x + visibleStripWidth)
        expect(right.dest.y).toBe(left.dest.y)
        expect(left.dest.width).toBe(532)
        expect(left.dest.height).toBe(418)
        expect(right.dest.width).toBe(532)
        expect(right.dest.height).toBe(418)
        expect(left.dest.y).toBe(expectedYs[align][i])

        // Exact visible margin proof AFTER DNP outer trim (24 px) and center guillotine cut (0 px):
        expect(left.dest.x - OUTER_BLEED_X_PX).toBe(VISIBLE_MARGIN_PX)
        expect(STRIP_CUT_X_PX - (left.dest.x + left.dest.width)).toBe(VISIBLE_MARGIN_PX)
        expect(right.dest.x - STRIP_CUT_X_PX).toBe(VISIBLE_MARGIN_PX)
        expect(SHEET_WIDTH_PX - OUTER_BLEED_X_PX - (right.dest.x + right.dest.width)).toBe(
          VISIBLE_MARGIN_PX,
        )
      }

      for (const zone of plan.freeZones) {
        expect(Number.isInteger(zone.x)).toBe(true)
        expect(Number.isInteger(zone.y)).toBe(true)
        expect(Number.isInteger(zone.width)).toBe(true)
        expect(Number.isInteger(zone.height)).toBe(true)
      }
    }

    // Top alignment: free bottom zone 1370..1788 (height 418 px)
    const topPlan = buildSheetPlan('strips_2x6', 3, 'top')
    expect(topPlan.ok).toBe(true)
    if (topPlan.ok) {
      expect(topPlan.value.freeZones).toEqual([
        { x: 56, y: 1370, width: 532, height: 418 },
        { x: 652, y: 1370, width: 532, height: 418 },
      ])
    }

    // Center alignment: exact vertical symmetry (275 + 1569 === 1844, middle center = 922)
    const centerPlan = buildSheetPlan('strips_2x6', 3, 'center')
    expect(centerPlan.ok).toBe(true)
    if (centerPlan.ok) {
      const left = centerPlan.value.slots.slice(0, 3)
      const firstTop = left[0]!.dest.y
      const lastBottom = left[2]!.dest.y + left[2]!.dest.height
      expect(firstTop).toBe(275)
      expect(lastBottom).toBe(1569)
      expect(firstTop + lastBottom).toBe(SHEET_HEIGHT_PX)
      expect(left[1]!.dest.y + left[1]!.dest.height / 2).toBe(SHEET_HEIGHT_PX / 2)
      expect(centerPlan.value.freeZones).toEqual([
        { x: 56, y: 56, width: 532, height: 199 },
        { x: 56, y: 1589, width: 532, height: 199 },
        { x: 652, y: 56, width: 532, height: 199 },
        { x: 652, y: 1589, width: 532, height: 199 },
      ])
    }

    // Bottom alignment: free top zone 56..474 (height 418 px)
    const bottomPlan = buildSheetPlan('strips_2x6', 3, 'bottom')
    expect(bottomPlan.ok).toBe(true)
    if (bottomPlan.ok) {
      expect(bottomPlan.value.freeZones).toEqual([
        { x: 56, y: 56, width: 532, height: 418 },
        { x: 652, y: 56, width: 532, height: 418 },
      ])
    }
  })

  it('rejects mismatched photo counts with shot_count_mismatch error', () => {
    const res = buildSheetPlan('strips_2x6', 2)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.error).toEqual({ kind: 'shot_count_mismatch', expected: 3, actual: 2 })
  })

  it('computes centered cover crop from Canon EOS 1300D landscape 1920x1280 into portrait 1240x1844', () => {
    const res = computeCoverCrop(1920, 1280, 1240, 1844)
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const crop = res.value
    expect(crop.y).toBe(0)
    expect(crop.height).toBe(1280)
    expect(crop.width / crop.height).toBeCloseTo(1240 / 1844, 5)
    expect(crop.x).toBeCloseTo((1920 - crop.width) / 2, 5)
  })

  it('rejects non-positive dimensions in computeCoverCrop', () => {
    const res = computeCoverCrop(0, 1280, 1240, 1844)
    expect(res.ok).toBe(false)
  })

  it('classifies single-strip 5x15 PNG frames vs full double-strip 1240x1844 sheets', () => {
    expect(isSingleStripFrameDimensions(555, 1600)).toBe(true)
    expect(isSingleStripFrameDimensions(596, 1796)).toBe(true)
    expect(isSingleStripFrameDimensions(600, 1800)).toBe(true)
    expect(isSingleStripFrameDimensions(620, 1844)).toBe(true)
    expect(isSingleStripFrameDimensions(1240, 1844)).toBe(false)
    expect(isSingleStripFrameDimensions(1844, 1240)).toBe(false)
    expect(isSingleStripFrameDimensions(0, 1844)).toBe(false)
    expect(isSingleStripFrameDimensions(600, 0)).toBe(false)
  })
})

describe('patchJpegDpi (JFIF APP0 300 DPI metadata)', () => {
  it('updates existing JFIF APP0 density to 300 DPI without mutating input', () => {
    // Minimal SOI + JFIF APP0 (72 DPI) + EOI
    const original = new Uint8Array([
      0xff, 0xd8, // SOI
      0xff, 0xe0, 0x00, 0x10, // APP0, len 16
      0x4a, 0x46, 0x49, 0x46, 0x00, // "JFIF\0"
      0x01, 0x01, // v1.01
      0x01, // DPI
      0x00, 0x48, // 72
      0x00, 0x48, // 72
      0x00, 0x00,
      0xff, 0xd9, // EOI
    ])

    const patched = patchJpegDpi(original, 300)
    expect(patched).not.toBe(original)
    expect(original[14]).toBe(0x00)
    expect(original[15]).toBe(0x48)

    expect(patched.length).toBe(original.length)
    expect(patched[13]).toBe(0x01)
    expect((patched[14]! << 8) | patched[15]!).toBe(300)
    expect((patched[16]! << 8) | patched[17]!).toBe(300)
  })

  it('inserts canonical JFIF APP0 300 DPI segment when missing', () => {
    const rawNoApp0 = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9])
    const patched = patchJpegDpi(rawNoApp0, 300)

    expect(patched.length).toBe(rawNoApp0.length + 18)
    expect(patched[0]).toBe(0xff)
    expect(patched[1]).toBe(0xd8)
    expect(patched[2]).toBe(0xff)
    expect(patched[3]).toBe(0xe0)
    expect(patched[13]).toBe(0x01)
    expect((patched[14]! << 8) | patched[15]!).toBe(300)
    expect((patched[16]! << 8) | patched[17]!).toBe(300)
    expect(patched[20]).toBe(0xff)
    expect(patched[21]).toBe(0xdb)
  })
})

describe('calibration & copy clamping helpers', () => {
  it('clamps countdownDelayMs within [0, 3000]', () => {
    expect(clampCountdownDelayMs(-100)).toBe(0)
    expect(clampCountdownDelayMs(450)).toBe(450)
    expect(clampCountdownDelayMs(9999)).toBe(3000)
    expect(clampCountdownDelayMs(Number.NaN)).toBe(450)
  })

  it('clamps copies within [1, 6]', () => {
    expect(clampCopies(0)).toBe(1)
    expect(clampCopies(4)).toBe(4)
    expect(clampCopies(99)).toBe(6)
  })
})
