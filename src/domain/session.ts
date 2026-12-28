import { err, ok, type Result } from './result'
import {
  clampCopies,
  clampCountdownDelayMs,
  DEFAULT_COUNTDOWN_SECONDS,
  getLayoutSpec,
  type CameraAfMode,
  type PrintLayout,
} from './types'

/** Immutable metadata and preview URL for a captured photo frame. */
export interface CapturedShot {
  readonly id: string
  readonly filename: string
  readonly previewUrl: string
  readonly capturedAtMs: number
}

export type SessionState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'countdown'
      readonly layout: PrintLayout
      readonly shotIndex: number
      readonly totalShots: number
      readonly secondsRemaining: number
      readonly capturedShots: readonly CapturedShot[]
    }
  | {
      readonly kind: 'shutter_iris'
      readonly layout: PrintLayout
      readonly shotIndex: number
      readonly totalShots: number
      readonly capturedShots: readonly CapturedShot[]
    }
  | {
      readonly kind: 'capturing'
      readonly layout: PrintLayout
      readonly shotIndex: number
      readonly totalShots: number
      readonly capturedShots: readonly CapturedShot[]
    }
  | {
      readonly kind: 'review'
      readonly layout: PrintLayout
      readonly shotIndex: number
      readonly totalShots: number
      readonly previewShot: CapturedShot
      readonly capturedShots: readonly CapturedShot[]
    }
  | {
      readonly kind: 'summary'
      readonly layout: PrintLayout
      readonly capturedShots: readonly CapturedShot[]
    }
  | {
      readonly kind: 'printing'
      readonly layout: PrintLayout
      readonly capturedShots: readonly CapturedShot[]
      readonly copies: number
    }
  | {
      readonly kind: 'printed'
      readonly layout: PrintLayout
      readonly capturedShots: readonly CapturedShot[]
      readonly copiesPrinted: number
      readonly targetFolder: string
    }
  | {
      readonly kind: 'error'
      readonly layout: PrintLayout
      readonly message: string
      readonly capturedShots: readonly CapturedShot[]
      readonly shotIndex: number
      readonly totalShots: number
      readonly returnTo: 'idle' | 'summary'
    }

export type SessionEvent =
  | {
      readonly type: 'start_session'
      readonly layout: PrintLayout
      readonly countdownSeconds?: number
    }
  | { readonly type: 'countdown_tick' }
  | { readonly type: 'shutter_iris_complete' }
  | { readonly type: 'capture_succeeded'; readonly shot: CapturedShot }
  | { readonly type: 'capture_failed'; readonly message: string }
  | { readonly type: 'accept_shot'; readonly countdownSeconds?: number }
  | { readonly type: 'retake_shot'; readonly countdownSeconds?: number }
  | { readonly type: 'restart_series'; readonly countdownSeconds?: number }
  | { readonly type: 'start_printing'; readonly copies: number }
  | {
      readonly type: 'print_succeeded'
      readonly copiesPrinted: number
      readonly targetFolder: string
    }
  | { readonly type: 'print_failed'; readonly message: string }
  | { readonly type: 'dismiss_error' }
  | { readonly type: 'cancel_session' }

export interface SessionTransitionError {
  readonly kind: 'invalid_transition'
  readonly from: SessionState['kind']
  readonly event: SessionEvent['type']
  readonly message: string
}

export const INITIAL_SESSION_STATE: SessionState = { kind: 'idle' }

function normalizeCountdown(seconds?: number): number {
  if (seconds === undefined || !Number.isFinite(seconds)) {
    return DEFAULT_COUNTDOWN_SECONDS
  }
  return Math.max(1, Math.min(10, Math.round(seconds)))
}

function invalidTransition(
  state: SessionState,
  event: SessionEvent,
): Result<never, SessionTransitionError> {
  return err({
    kind: 'invalid_transition',
    from: state.kind,
    event: event.type,
    message: `Cannot apply event "${event.type}" while session is in state "${state.kind}"`,
  })
}

export const QUICK_AF_LEAD_MS = 1700
export const LIVE_FACE_AF_LEAD_MS = 2700

export interface CaptureTimingSchedule {
  /** Total visual countdown duration in milliseconds (`countdownSeconds * 1000`). */
  readonly visualDurationMs: number
  /** Milliseconds from countdown start when physical camera capture should be dispatched. */
  readonly shutterFireAtMs: number
  /** Effective lead time before visual zero (`visualDurationMs - shutterFireAtMs`). */
  readonly leadBeforeZeroMs: number
}

/**
 * Computes when to pre-fire the physical camera shutter so that increasing
 * `countdownDelayMs` compensates for Canon EOS 1300D mirror/USB lag ("zwiększ wartość,
 * jeśli strzał pada po zerze").
 */
export function computeCaptureTiming(
  countdownSeconds: number,
  countdownDelayMs: number,
): CaptureTimingSchedule {
  const safeSeconds = normalizeCountdown(countdownSeconds)
  const visualDurationMs = safeSeconds * 1000
  const clampedDelay = clampCountdownDelayMs(countdownDelayMs)
  const leadBeforeZeroMs = Math.min(visualDurationMs, clampedDelay)
  const shutterFireAtMs = visualDurationMs - leadBeforeZeroMs
  return {
    visualDurationMs,
    shutterFireAtMs,
    leadBeforeZeroMs,
  }
}

/**
 * Computes when during the countdown to dispatch autofocus so focus locks
 * near the end of the countdown (right before shutter fire) instead of at t=0.
 * Returns `null` in `'manual'` mode (no AF pulse).
 */
export function computeAfTriggerDelayMs(
  countdownSeconds: number,
  countdownDelayMs: number,
  afMode: CameraAfMode,
): number | null {
  if (afMode === 'manual') {
    return null
  }
  const timing = computeCaptureTiming(countdownSeconds, countdownDelayMs)
  const targetFireAtMs =
    timing.leadBeforeZeroMs > 0 ? timing.shutterFireAtMs : timing.visualDurationMs
  const leadMs = afMode === 'live_face' ? LIVE_FACE_AF_LEAD_MS : QUICK_AF_LEAD_MS
  return Math.max(0, targetFireAtMs - leadMs)
}

/** True when mobile LAN trigger (`axum :3000`) is allowed to start a new session. */
export function isKioskReadyForRemote(state: SessionState): boolean {
  return state.kind === 'idle'
}

/** True during SessionView 2A when all surrounding chrome must stay hidden. */
export function isSessionChromeHidden(state: SessionState): boolean {
  return (
    state.kind === 'countdown' ||
    state.kind === 'shutter_iris' ||
    state.kind === 'capturing'
  )
}

/**
 * Pure, immutable state machine reducer for a MagicPhotobooth session.
 * Zero side effects, zero framework coupling.
 */
export function transitionSession(
  state: SessionState,
  event: SessionEvent,
): Result<SessionState, SessionTransitionError> {
  if (event.type === 'cancel_session') {
    return ok({ kind: 'idle' })
  }

  switch (state.kind) {
    case 'idle': {
      if (event.type !== 'start_session') {
        return invalidTransition(state, event)
      }
      const spec = getLayoutSpec(event.layout)
      return ok({
        kind: 'countdown',
        layout: event.layout,
        shotIndex: 0,
        totalShots: spec.shotCount,
        secondsRemaining: normalizeCountdown(event.countdownSeconds),
        capturedShots: [],
      })
    }

    case 'countdown': {
      if (event.type !== 'countdown_tick') {
        return invalidTransition(state, event)
      }
      if (state.secondsRemaining > 1) {
        return ok({
          ...state,
          secondsRemaining: state.secondsRemaining - 1,
        })
      }
      return ok({
        kind: 'shutter_iris',
        layout: state.layout,
        shotIndex: state.shotIndex,
        totalShots: state.totalShots,
        capturedShots: state.capturedShots,
      })
    }

    case 'shutter_iris': {
      if (event.type === 'shutter_iris_complete') {
        return ok({
          kind: 'capturing',
          layout: state.layout,
          shotIndex: state.shotIndex,
          totalShots: state.totalShots,
          capturedShots: state.capturedShots,
        })
      }
      if (event.type === 'capture_failed') {
        return ok({
          kind: 'error',
          layout: state.layout,
          message: event.message,
          capturedShots: state.capturedShots,
          shotIndex: state.shotIndex,
          totalShots: state.totalShots,
          returnTo: 'idle',
        })
      }
      return invalidTransition(state, event)
    }

    case 'capturing': {
      if (event.type === 'capture_succeeded') {
        return ok({
          kind: 'review',
          layout: state.layout,
          shotIndex: state.shotIndex,
          totalShots: state.totalShots,
          previewShot: event.shot,
          capturedShots: state.capturedShots,
        })
      }
      if (event.type === 'capture_failed') {
        return ok({
          kind: 'error',
          layout: state.layout,
          message: event.message,
          capturedShots: state.capturedShots,
          shotIndex: state.shotIndex,
          totalShots: state.totalShots,
          returnTo: 'idle',
        })
      }
      return invalidTransition(state, event)
    }

    case 'review': {
      if (event.type === 'accept_shot') {
        const nextShots = [...state.capturedShots, state.previewShot]
        const nextIndex = state.shotIndex + 1

        if (nextIndex >= state.totalShots) {
          return ok({
            kind: 'summary',
            layout: state.layout,
            capturedShots: nextShots,
          })
        }

        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: nextIndex,
          totalShots: state.totalShots,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: nextShots,
        })
      }

      if (event.type === 'retake_shot') {
        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: state.shotIndex,
          totalShots: state.totalShots,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: state.capturedShots,
        })
      }

      if (event.type === 'restart_series') {
        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: 0,
          totalShots: state.totalShots,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: [],
        })
      }

      return invalidTransition(state, event)
    }

    case 'summary': {
      if (event.type === 'start_printing') {
        return ok({
          kind: 'printing',
          layout: state.layout,
          capturedShots: state.capturedShots,
          copies: clampCopies(event.copies),
        })
      }
      if (event.type === 'print_failed') {
        const spec = getLayoutSpec(state.layout)
        return ok({
          kind: 'error',
          layout: state.layout,
          message: event.message,
          capturedShots: state.capturedShots,
          shotIndex: state.capturedShots.length,
          totalShots: spec.shotCount,
          returnTo: 'summary',
        })
      }
      if (event.type === 'restart_series') {
        const spec = getLayoutSpec(state.layout)
        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: 0,
          totalShots: spec.shotCount,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: [],
        })
      }
      return invalidTransition(state, event)
    }

    case 'printing': {
      if (event.type === 'print_succeeded') {
        return ok({
          kind: 'printed',
          layout: state.layout,
          capturedShots: state.capturedShots,
          copiesPrinted: event.copiesPrinted,
          targetFolder: event.targetFolder,
        })
      }
      if (event.type === 'print_failed') {
        const spec = getLayoutSpec(state.layout)
        return ok({
          kind: 'error',
          layout: state.layout,
          message: event.message,
          capturedShots: state.capturedShots,
          shotIndex: state.capturedShots.length,
          totalShots: spec.shotCount,
          returnTo: 'summary',
        })
      }
      return invalidTransition(state, event)
    }

    case 'printed': {
      if (event.type === 'start_printing') {
        return ok({
          kind: 'printing',
          layout: state.layout,
          capturedShots: state.capturedShots,
          copies: clampCopies(event.copies),
        })
      }
      if (event.type === 'restart_series') {
        const spec = getLayoutSpec(state.layout)
        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: 0,
          totalShots: spec.shotCount,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: [],
        })
      }
      return invalidTransition(state, event)
    }

    case 'error': {
      if (event.type === 'dismiss_error') {
        if (state.returnTo === 'summary') {
          return ok({
            kind: 'summary',
            layout: state.layout,
            capturedShots: state.capturedShots,
          })
        }
        return ok({ kind: 'idle' })
      }
      if (event.type === 'retake_shot') {
        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: state.shotIndex,
          totalShots: state.totalShots,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: state.capturedShots,
        })
      }
      if (event.type === 'restart_series') {
        return ok({
          kind: 'countdown',
          layout: state.layout,
          shotIndex: 0,
          totalShots: state.totalShots,
          secondsRemaining: normalizeCountdown(event.countdownSeconds),
          capturedShots: [],
        })
      }
      return invalidTransition(state, event)
    }
  }
}
