import { describe, expect, it } from 'vitest'
import {
  computeAfTriggerDelayMs,
  computeCaptureTiming,
  INITIAL_SESSION_STATE,
  isKioskReadyForRemote,
  isSessionChromeHidden,
  LIVE_FACE_AF_LEAD_MS,
  QUICK_AF_LEAD_MS,
  transitionSession,
  type CapturedShot,
  type SessionEvent,
  type SessionState,
} from './session'

function makeShot(index: number): CapturedShot {
  return {
    id: `shot-${index}`,
    filename: `IMG_000${index}.JPG`,
    previewUrl: `blob:preview-${index}`,
    capturedAtMs: 1700000000000 + index * 1000,
  }
}

function step(state: SessionState, event: SessionEvent): SessionState {
  const res = transitionSession(state, event)
  if (!res.ok) {
    throw new Error(`Unexpected transition error: ${res.error.message}`)
  }
  return res.value
}

describe('session state machine (src/domain/session.ts)', () => {
  it('runs complete portrait_4x6 flow: idle -> countdown 4..1 -> shutter_iris -> capturing -> review -> summary -> printing -> printed -> idle', () => {
    let s: SessionState = INITIAL_SESSION_STATE
    expect(isKioskReadyForRemote(s)).toBe(true)
    expect(isSessionChromeHidden(s)).toBe(false)

    s = step(s, { type: 'start_session', layout: 'portrait_4x6', countdownSeconds: 4 })
    expect(s.kind).toBe('countdown')
    expect(isKioskReadyForRemote(s)).toBe(false)
    expect(isSessionChromeHidden(s)).toBe(true)

    s = step(s, { type: 'countdown_tick' }) // 3
    s = step(s, { type: 'countdown_tick' }) // 2
    s = step(s, { type: 'countdown_tick' }) // 1
    expect(s.kind === 'countdown' && s.secondsRemaining).toBe(1)

    s = step(s, { type: 'countdown_tick' }) // 0 -> shutter_iris
    expect(s.kind).toBe('shutter_iris')
    expect(isSessionChromeHidden(s)).toBe(true)

    s = step(s, { type: 'shutter_iris_complete' })
    expect(s.kind).toBe('capturing')

    const shot1 = makeShot(1)
    s = step(s, { type: 'capture_succeeded', shot: shot1 })
    expect(s.kind).toBe('review')
    expect(isSessionChromeHidden(s)).toBe(false)

    s = step(s, { type: 'accept_shot' })
    expect(s.kind).toBe('summary')
    if (s.kind === 'summary') {
      expect(s.capturedShots).toEqual([shot1])
    }

    s = step(s, { type: 'start_printing', copies: 2 })
    expect(s.kind).toBe('printing')

    s = step(s, {
      type: 'print_succeeded',
      copiesPrinted: 2,
      targetFolder: 'C:\\DNP\\HotFolderPrint\\Prints\\4x6 Default',
    })
    expect(s.kind).toBe('printed')

    s = step(s, { type: 'cancel_session' })
    expect(s).toEqual({ kind: 'idle' })
    expect(isKioskReadyForRemote(s)).toBe(true)
  })

  it('handles strips_2x6 3-shot series including retake of shot #2 without losing shot #1', () => {
    let s: SessionState = step(INITIAL_SESSION_STATE, {
      type: 'start_session',
      layout: 'strips_2x6',
      countdownSeconds: 1,
    })

    // Shot 1
    s = step(s, { type: 'countdown_tick' })
    s = step(s, { type: 'shutter_iris_complete' })
    const shot1 = makeShot(1)
    s = step(s, { type: 'capture_succeeded', shot: shot1 })
    s = step(s, { type: 'accept_shot', countdownSeconds: 1 })
    expect(s.kind === 'countdown' && s.shotIndex).toBe(1)

    // Shot 2 -> retake!
    s = step(s, { type: 'countdown_tick' })
    s = step(s, { type: 'shutter_iris_complete' })
    s = step(s, { type: 'capture_succeeded', shot: makeShot(20) })
    s = step(s, { type: 'retake_shot', countdownSeconds: 1 })
    expect(s.kind).toBe('countdown')
    if (s.kind === 'countdown') {
      expect(s.shotIndex).toBe(1)
      expect(s.capturedShots).toEqual([shot1])
    }

    // Shot 2 (second try) -> accept
    s = step(s, { type: 'countdown_tick' })
    s = step(s, { type: 'shutter_iris_complete' })
    const shot2 = makeShot(2)
    s = step(s, { type: 'capture_succeeded', shot: shot2 })
    s = step(s, { type: 'accept_shot', countdownSeconds: 1 })
    expect(s.kind === 'countdown' && s.shotIndex).toBe(2)

    // Shot 3 -> accept -> summary
    s = step(s, { type: 'countdown_tick' })
    s = step(s, { type: 'shutter_iris_complete' })
    const shot3 = makeShot(3)
    s = step(s, { type: 'capture_succeeded', shot: shot3 })
    s = step(s, { type: 'accept_shot', countdownSeconds: 1 })

    expect(s.kind).toBe('summary')
    if (s.kind === 'summary') {
      expect(s.capturedShots).toEqual([shot1, shot2, shot3])
    }
  })

  it('returns invalid_transition error for illegal state transitions', () => {
    const res = transitionSession(INITIAL_SESSION_STATE, { type: 'accept_shot' })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.kind).toBe('invalid_transition')
      expect(res.error.from).toBe('idle')
      expect(res.error.event).toBe('accept_shot')
    }
  })

  it('computes stopwatch pre-trigger lead time so higher countdownDelayMs fires shutter earlier', () => {
    expect(computeCaptureTiming(4, 0)).toEqual({
      visualDurationMs: 4000,
      shutterFireAtMs: 4000,
      leadBeforeZeroMs: 0,
    })
    expect(computeCaptureTiming(4, 450)).toEqual({
      visualDurationMs: 4000,
      shutterFireAtMs: 3550,
      leadBeforeZeroMs: 450,
    })
    expect(computeCaptureTiming(2, 3000)).toEqual({
      visualDurationMs: 2000,
      shutterFireAtMs: 0,
      leadBeforeZeroMs: 2000,
    })
  })

  it('schedules autofocus near the end of countdown and skips manual mode', () => {
    expect(QUICK_AF_LEAD_MS).toBe(2500)
    expect(LIVE_FACE_AF_LEAD_MS).toBe(2700)

    expect(computeAfTriggerDelayMs(4, 450, 'manual')).toBeNull()
    expect(computeAfTriggerDelayMs(4, 450, 'quick')).toBe(1050)
    expect(computeAfTriggerDelayMs(4, 450, 'live_face')).toBe(850)
    expect(computeAfTriggerDelayMs(4, 120, 'quick')).toBe(1380)
    expect(computeAfTriggerDelayMs(4, 0, 'quick')).toBe(1500)
    expect(computeAfTriggerDelayMs(1, 450, 'quick')).toBe(0)
    expect(computeAfTriggerDelayMs(2, 450, 'live_face')).toBe(0)
  })

  it('surfaces sheet composition failure from summary state and recovers back to summary on dismiss', () => {
    const summaryState: SessionState = {
      kind: 'summary',
      layout: 'portrait_4x6',
      capturedShots: [makeShot(1)],
    }

    const errored = step(summaryState, {
      type: 'print_failed',
      message: 'Canvas decode failed',
    })
    expect(errored.kind).toBe('error')
    if (errored.kind === 'error') {
      expect(errored.returnTo).toBe('summary')
      expect(errored.message).toBe('Canvas decode failed')
    }

    const recovered = step(errored, { type: 'dismiss_error' })
    expect(recovered).toEqual(summaryState)
  })
})
