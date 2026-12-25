import { describe, expect, it } from 'vitest'
import {
  buildSheetPlan,
  computeCoverCrop,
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
  STRIP_FOOTER_HEIGHT_PX,
  VISIBLE_MARGIN_PX,
} from './compositor'
import { clampCopies, clampCountdownDelayMs } from './types'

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
  })

  it('builds bleed-compensated strips_2x6 plan yielding identical 32 px visible margins on both cut strips', () => {
    const res = buildSheetPlan('strips_2x6', 3)
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const plan = res.value
    expect(plan.cutLineX).toBe(STRIP_CUT_X_PX)
    expect(plan.safeMargin).toBe(SAFE_MARGIN_PX)
    expect(plan.slots).toHaveLength(6)
    expect(plan.footers).toHaveLength(2)

    const leftSlots = plan.slots.slice(0, 3)
    const rightSlots = plan.slots.slice(3, 6)

    // Physical strip bounds after DNP DS-RX1HS trims 24 px off the 4 outer edges and slices x = 620 px:
    const visibleStripWidth = STRIP_CUT_X_PX - OUTER_BLEED_X_PX // 596 px
    const visibleStripHeight = SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX * 2 // 1796 px

    for (let i = 0; i < 3; i++) {
      const left = leftSlots[i]
      const right = rightSlots[i]
      expect(left).toBeDefined()
      expect(right).toBeDefined()
      if (!left || !right) continue

      expect(left.shotIndex).toBe(i)
      expect(right.shotIndex).toBe(i)

      // Strip 2 is shifted by visibleStripWidth (596 px) so both cut strips are 100% identical!
      expect(right.dest.x).toBe(left.dest.x + visibleStripWidth)
      expect(right.dest.y).toBe(left.dest.y)
      expect(right.dest.width).toBe(left.dest.width)
      expect(right.dest.height).toBe(left.dest.height)

      // Exact visible margin proof AFTER DNP outer trim (24 px) and center guillotine cut (0 px):
      const leftStripLeftBorder = left.dest.x - OUTER_BLEED_X_PX
      const leftStripRightBorder = STRIP_CUT_X_PX - (left.dest.x + left.dest.width)
      const rightStripLeftBorder = right.dest.x - STRIP_CUT_X_PX
      const rightStripRightBorder =
        SHEET_WIDTH_PX - OUTER_BLEED_X_PX - (right.dest.x + right.dest.width)

      expect(leftStripLeftBorder).toBe(VISIBLE_MARGIN_PX)
      expect(leftStripRightBorder).toBe(VISIBLE_MARGIN_PX)
      expect(rightStripLeftBorder).toBe(VISIBLE_MARGIN_PX)
      expect(rightStripRightBorder).toBe(VISIBLE_MARGIN_PX)
    }

    // Exact top visible margin and exact zero-remainder footer bottom margin:
    expect(leftSlots[0]!.dest.y - OUTER_BLEED_Y_PX).toBe(VISIBLE_MARGIN_PX)
    const bottomOfLastSlot = leftSlots[2]!.dest.y + leftSlots[2]!.dest.height
    const remainingVisibleFooterAndBorder =
      SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX - bottomOfLastSlot
    expect(remainingVisibleFooterAndBorder).toBe(STRIP_FOOTER_HEIGHT_PX + VISIBLE_MARGIN_PX)
    expect(visibleStripHeight).toBe(1796)

    // Both footers sit at exact horizontal visual center of their physical cut strip (298 px = 596 / 2):
    expect(plan.footers[0]!.x - OUTER_BLEED_X_PX).toBe(visibleStripWidth / 2)
    expect(plan.footers[1]!.x - STRIP_CUT_X_PX).toBe(visibleStripWidth / 2)

    // Exact pixel geometry matching DTP mock-wedding-2x6.png (532 x 520 px):
    expect(leftSlots.map((s) => s.dest)).toEqual([
      { x: 56, y: 56, width: 532, height: 520 },
      { x: 56, y: 600, width: 532, height: 520 },
      { x: 56, y: 1144, width: 532, height: 520 },
    ])
    expect(rightSlots.map((s) => s.dest)).toEqual([
      { x: 652, y: 56, width: 532, height: 520 },
      { x: 652, y: 600, width: 532, height: 520 },
      { x: 652, y: 1144, width: 532, height: 520 },
    ])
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
    expect(clampCountdownDelayMs(Number.NaN)).toBe(120)
  })

  it('clamps copies within [1, 6]', () => {
    expect(clampCopies(0)).toBe(1)
    expect(clampCopies(4)).toBe(4)
    expect(clampCopies(99)).toBe(6)
  })
})
