import { computed, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  computeAfTriggerDelayMs,
  computeCaptureTiming,
  INITIAL_SESSION_STATE,
  isKioskReadyForRemote,
  isSessionChromeHidden,
  transitionSession,
  type CapturedShot,
  type SessionEvent,
  type SessionState,
} from '@/domain/session'
import { DEFAULT_COPIES, type PrintLayout } from '@/domain/types'
import {
  fetchCameraCapturedImage,
  fetchCameraLiveViewFrame,
  getLastCapturedFilename,
  startCameraLiveView,
  stopCameraLiveView,
  triggerCameraAutofocus,
  triggerCameraCapture,
} from '@/services/camera'
import { isMockHardwareEnabled } from '@/services/factories'
import { pushDiagnosticLog } from '@/services/orchestrator'
import { submitPrintSheet } from '@/services/printer'
import {
  listenRemoteOperatorAction,
  listenRemoteTrigger,
  syncRemoteKioskState,
} from '@/services/remote'
import { renderPrintSheet, type ComposedSheet } from '@/services/sheetRenderer'
import { useSettingsStore } from '@/stores/settings'

const LIVE_VIEW_INTERVAL_MS = 120
const LIVE_VIEW_START_MAX_ATTEMPTS = 3
const LIVE_VIEW_START_RETRY_MS = 250
const LIVE_VIEW_FIRST_FRAME_MAX_ATTEMPTS = 14
const LIVE_VIEW_FIRST_FRAME_RETRY_MS = 160
const COUNTDOWN_TICK_MS = 1000
const SHUTTER_IRIS_DURATION_MS = 220
const CAPTURE_POLL_INTERVAL_MS = 150
const CAPTURE_POLL_MAX_ATTEMPTS = 40 // up to 6s waiting for USB transfer
const IMAGE_DUPLICATE_RETRY_COUNT = 3
const IMAGE_DUPLICATE_RETRY_MS = 250
const INACTIVITY_PRINTED_SECONDS = 20
const INACTIVITY_REVIEW_SUMMARY_SECONDS = 90
const INACTIVITY_ERROR_SECONDS = 30
const PRINT_FAILSAFE_TIMEOUT_MS = 45_000

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function arrayBufferToJpegUrl(buffer: ArrayBuffer): string {
  return URL.createObjectURL(new Blob([buffer], { type: 'image/jpeg' }))
}

function bufferFingerprint(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const len = bytes.length
  const head = Array.from(bytes.slice(0, Math.min(32, len))).join(',')
  const tail = Array.from(bytes.slice(Math.max(0, len - 32))).join(',')
  return `${len}:${head}:${tail}`
}

/**
 * Orchestrates live photobooth sessions, countdown timers synchronized with
 * `countdownDelayMs`, Live View polling, Canvas composition with custom wedding PNG frames,
 * direct ZERO-GUI `DS-RX1` printing, and full operator phone pilot control.
 */
export const useSessionStore = defineStore('session', () => {
  const settings = useSettingsStore()

  const state = shallowRef<SessionState>(INITIAL_SESSION_STATE)
  const liveViewUrl = shallowRef<string | null>(null)
  const isLookAtLensActive = shallowRef<boolean>(false)
  const isCountdownTicking = shallowRef<boolean>(false)
  const composedSheet = shallowRef<ComposedSheet | null>(null)
  const isComposing = shallowRef<boolean>(false)
  const inactivitySecondsRemaining = shallowRef<number | null>(null)
  const remoteDrawerDismissTick = shallowRef<number>(0)

  let runToken = 0
  let liveViewToken = 0
  let lookAtLensTimerId: number | null = null
  let countdownTimerId: number | null = null
  let preTriggerTimerId: number | null = null
  let afTriggerTimerId: number | null = null
  let liveViewTimerId: number | null = null
  let inactivityIntervalId: number | null = null
  let printFailsafeTimerId: number | null = null
  let printSeq = 0
  let activePrintId: number | null = null
  let liveViewBusy = false
  let liveViewInFlightPromise: Promise<boolean> | null = null
  let pendingStopLvPromise: Promise<void> | null = null
  let lastCapturedFingerprint: string | null = null
  let pendingCapturePromise: Promise<ResultCaptureOutcome> | null = null
  let unlistenRemoteTrigger: (() => void) | null = null
  let unlistenRemoteAction: (() => void) | null = null

  type ResultCaptureOutcome =
    | { readonly ok: true; readonly shot: CapturedShot }
    | { readonly ok: false; readonly message: string }

  const isChromeHidden = computed(() => isSessionChromeHidden(state.value))
  const isRemoteReady = computed(() => isKioskReadyForRemote(state.value))

  function syncPilotState(): void {
    const cur = state.value
    const layout = cur.kind === 'idle' ? settings.selectedLayout : cur.layout
    const shotIndex =
      cur.kind === 'countdown' ||
      cur.kind === 'shutter_iris' ||
      cur.kind === 'capturing' ||
      cur.kind === 'review' ||
      cur.kind === 'error'
        ? cur.shotIndex
        : 0
    const totalShots =
      cur.kind === 'countdown' ||
      cur.kind === 'shutter_iris' ||
      cur.kind === 'capturing' ||
      cur.kind === 'review' ||
      cur.kind === 'error'
        ? cur.totalShots
        : settings.activeLayoutSpec.shotCount

    const warnings = settings.cameraStatus?.warnings
    const primaryCameraWarning =
      warnings?.find((warning) => warning.severity === 'error') ?? warnings?.[0] ?? null

    void syncRemoteKioskState({
      ready: isKioskReadyForRemote(cur),
      sessionKind: cur.kind,
      selectedLayout: layout,
      shotIndex,
      totalShots,
      copies: settings.copies,
      countdownDelayMs: settings.countdownDelayMs,
      cameraConnected: settings.isCameraConnected,
      printerReady: settings.isPrinterReady,
      printerDetail: settings.printerStatus?.detail ?? 'Sprawdzanie drukarki…',
      cameraWarning: primaryCameraWarning?.message ?? null,
    })
  }

  function clearInactivityTimer(): void {
    if (inactivityIntervalId !== null) {
      window.clearInterval(inactivityIntervalId)
      inactivityIntervalId = null
    }
    inactivitySecondsRemaining.value = null
  }

  function armInactivityTimer(seconds: number): void {
    clearInactivityTimer()
    inactivitySecondsRemaining.value = seconds
    inactivityIntervalId = window.setInterval(() => {
      if (inactivitySecondsRemaining.value === null) {
        clearInactivityTimer()
        return
      }
      if (inactivitySecondsRemaining.value <= 1) {
        clearInactivityTimer()
        cancelSession()
        return
      }
      inactivitySecondsRemaining.value -= 1
    }, 1000)
  }

  function clearPrintFailsafeTimer(): void {
    if (printFailsafeTimerId !== null) {
      window.clearTimeout(printFailsafeTimerId)
      printFailsafeTimerId = null
    }
  }

  function resetInactivityTimer(): void {
    if (state.value.kind === 'review' || state.value.kind === 'summary') {
      armInactivityTimer(INACTIVITY_REVIEW_SUMMARY_SECONDS)
    }
  }

  function syncInactivityTimer(nextState: SessionState): void {
    if (nextState.kind === 'printed') {
      armInactivityTimer(INACTIVITY_PRINTED_SECONDS)
      return
    }
    if (nextState.kind === 'review' || nextState.kind === 'summary') {
      armInactivityTimer(INACTIVITY_REVIEW_SUMMARY_SECONDS)
      return
    }
    if (nextState.kind === 'error') {
      armInactivityTimer(INACTIVITY_ERROR_SECONDS)
      return
    }
    clearInactivityTimer()
  }

  function applyEvent(event: SessionEvent): boolean {
    const next = transitionSession(state.value, event)
    if (!next.ok) {
      return false
    }
    state.value = next.value
    if (next.value.kind !== 'countdown') {
      isLookAtLensActive.value = false
      isCountdownTicking.value = false
    }
    syncInactivityTimer(next.value)
    syncPilotState()
    return true
  }

  watch(
    () => [
      settings.selectedLayout,
      settings.copies,
      settings.countdownDelayMs,
      settings.isCameraConnected,
      settings.isPrinterReady,
      settings.printerStatus?.detail,
      settings.cameraStatus?.warnings,
    ],
    () => {
      syncPilotState()
    },
  )

  function clearTimers(): void {
    isLookAtLensActive.value = false
    isCountdownTicking.value = false
    if (lookAtLensTimerId !== null) {
      window.clearTimeout(lookAtLensTimerId)
      lookAtLensTimerId = null
    }
    if (countdownTimerId !== null) {
      window.clearTimeout(countdownTimerId)
      countdownTimerId = null
    }
    if (preTriggerTimerId !== null) {
      window.clearTimeout(preTriggerTimerId)
      preTriggerTimerId = null
    }
    if (afTriggerTimerId !== null) {
      window.clearTimeout(afTriggerTimerId)
      afTriggerTimerId = null
    }
  }

  function pauseLiveViewLoop(): void {
    liveViewToken += 1
    if (liveViewTimerId !== null) {
      window.clearInterval(liveViewTimerId)
      liveViewTimerId = null
    }
    liveViewBusy = false
  }

  function clearLiveViewFrame(): void {
    pauseLiveViewLoop()
    if (liveViewUrl.value) {
      URL.revokeObjectURL(liveViewUrl.value)
      liveViewUrl.value = null
    }
  }

  function requestCameraLiveViewStop(
    inFlightCapture: Promise<ResultCaptureOutcome> | null = null,
  ): void {
    const prev = pendingStopLvPromise
    const inFlightLv = liveViewInFlightPromise
    const next = (async (): Promise<void> => {
      if (prev) {
        await prev
      }
      if (inFlightCapture) {
        try {
          const settled = await inFlightCapture
          if (settled.ok) {
            URL.revokeObjectURL(settled.shot.previewUrl)
          }
        } catch {
          // Ignore aborted in-flight capture when cancelling session.
        }
      }
      if (inFlightLv) {
        try {
          await inFlightLv
        } catch {
          // Ignore aborted in-flight frame poll.
        }
      }
      try {
        await stopCameraLiveView()
      } catch {
        // Ignore transient stop errors when camera is already idle or disconnected.
      }
    })()
    pendingStopLvPromise = next
    void next.finally(() => {
      if (pendingStopLvPromise === next) {
        pendingStopLvPromise = null
      }
    })
  }

  function revokeComposedSheet(): void {
    if (composedSheet.value) {
      URL.revokeObjectURL(composedSheet.value.previewUrl)
      composedSheet.value = null
    }
  }

  function revokeShots(shots: readonly CapturedShot[]): void {
    for (const shot of shots) {
      URL.revokeObjectURL(shot.previewUrl)
    }
  }

  function revokeStateAssets(current: SessionState): void {
    revokeComposedSheet()
    if (current.kind === 'review') {
      URL.revokeObjectURL(current.previewShot.previewUrl)
      revokeShots(current.capturedShots)
      return
    }
    if (current.kind !== 'idle') {
      revokeShots(current.capturedShots)
    }
  }

  async function startLiveViewLoop(token: number): Promise<boolean> {
    clearLiveViewFrame()
    const lvToken = liveViewToken
    if (pendingStopLvPromise) {
      await pendingStopLvPromise
      if (token !== runToken || lvToken !== liveViewToken) return false
    }

    let lvStarted = false
    for (let attempt = 1; attempt <= LIVE_VIEW_START_MAX_ATTEMPTS; attempt += 1) {
      if (token !== runToken || lvToken !== liveViewToken) return false
      const startRes = await startCameraLiveView()
      if (token !== runToken || lvToken !== liveViewToken) {
        if (startRes.ok) {
          requestCameraLiveViewStop()
        }
        return false
      }
      if (startRes.ok) {
        lvStarted = true
        break
      }
      if (attempt < LIVE_VIEW_START_MAX_ATTEMPTS) {
        await delay(LIVE_VIEW_START_RETRY_MS)
        if (token !== runToken || lvToken !== liveViewToken) return false
      }
    }

    if (!lvStarted) {
      return false
    }

    const pullFrame = (): Promise<boolean> => {
      if (liveViewBusy || token !== runToken || lvToken !== liveViewToken) {
        return Promise.resolve(false)
      }
      liveViewBusy = true
      const inFlight = (async (): Promise<boolean> => {
        try {
          const res = await fetchCameraLiveViewFrame()
          if (!res.ok || token !== runToken || lvToken !== liveViewToken) return false

          const nextUrl = arrayBufferToJpegUrl(res.value)
          const prevUrl = liveViewUrl.value
          liveViewUrl.value = nextUrl
          if (prevUrl) {
            URL.revokeObjectURL(prevUrl)
          }
          return true
        } finally {
          if (liveViewInFlightPromise === inFlight) {
            liveViewBusy = false
            liveViewInFlightPromise = null
          }
        }
      })()
      liveViewInFlightPromise = inFlight
      return inFlight
    }

    // Wait briefly until the first real Live View JPEG renders before starting the 4-3-2-1 countdown.
    for (let attempt = 0; attempt < LIVE_VIEW_FIRST_FRAME_MAX_ATTEMPTS; attempt++) {
      if (token !== runToken || lvToken !== liveViewToken) {
        requestCameraLiveViewStop()
        return false
      }
      const gotFrame = await pullFrame()
      if (token !== runToken || lvToken !== liveViewToken) {
        requestCameraLiveViewStop()
        return false
      }
      if (gotFrame) break
      await delay(LIVE_VIEW_FIRST_FRAME_RETRY_MS)
      if (token !== runToken || lvToken !== liveViewToken) {
        requestCameraLiveViewStop()
        return false
      }
    }

    liveViewTimerId = window.setInterval(() => {
      void pullFrame()
    }, LIVE_VIEW_INTERVAL_MS)
    return true
  }

  async function waitForCapturedFilename(
    previousFilename: string,
    token: number,
    maxAttempts: number = CAPTURE_POLL_MAX_ATTEMPTS,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (token !== runToken) return null
      const res = await getLastCapturedFilename()
      if (res.ok) {
        const candidate = res.value.trim()
        if (
          candidate.length > 0 &&
          candidate !== '-' &&
          candidate !== '?' &&
          candidate !== previousFilename
        ) {
          return candidate
        }
      }
      await delay(CAPTURE_POLL_INTERVAL_MS)
    }
    return null
  }

  async function firePhysicalCapture(token: number): Promise<ResultCaptureOutcome> {
    pauseLiveViewLoop()
    if (liveViewInFlightPromise) {
      await liveViewInFlightPromise
    }

    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }

    // Fire directly while Live View stays active on Canon EOS 1300D (0x9128(3,1) held until 0xC18B=1 -> 0x9129(3)):
    // strictly ONE mechanical shutter click (~99 ms) aligned with countdown zero, zero extra mirror drops.
    const captureRes = await triggerCameraCapture(settings.useAutofocus)
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }
    if (!captureRes.ok) {
      // Backend `camera_capture` already logs to DiagnosticBuffer in Tauri runtime; avoid duplicate alert cards.
      if (isMockHardwareEnabled()) {
        void pushDiagnosticLog('error', 'camera', captureRes.error.message)
      }
      return { ok: false, message: captureRes.error.message }
    }

    const directName = captureRes.value.trim()
    let capturedName: string | null =
      directName.length > 0 && directName !== '-' && directName !== '?' ? directName : null
    if (capturedName === null) {
      capturedName = await waitForCapturedFilename('', token, CAPTURE_POLL_MAX_ATTEMPTS)
    }
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }
    if (capturedName === null) {
      const msg = 'Aparat nie zapisał zdjęcia w limicie czasu (sprawdź USB i uśpienie Canona)'
      void pushDiagnosticLog('error', 'camera', msg)
      return { ok: false, message: msg }
    }

    let imageBytes: ArrayBuffer | null = null
    let lastError = 'Nie udało się pobrać pliku zdjęcia z aparatu'

    for (let attempt = 0; attempt <= IMAGE_DUPLICATE_RETRY_COUNT; attempt++) {
      const imageRes = await fetchCameraCapturedImage(capturedName)
      if (token !== runToken) {
        return { ok: false, message: 'Sesja została anulowana' }
      }
      if (!imageRes.ok) {
        lastError = imageRes.error.message
      } else {
        const fp = bufferFingerprint(imageRes.value)
        if (fp !== lastCapturedFingerprint || attempt === IMAGE_DUPLICATE_RETRY_COUNT) {
          imageBytes = imageRes.value
          lastCapturedFingerprint = fp
          break
        }
      }
      await delay(IMAGE_DUPLICATE_RETRY_MS)
    }

    if (!imageBytes) {
      void pushDiagnosticLog('error', 'camera', lastError)
      return { ok: false, message: lastError }
    }

    return {
      ok: true,
      shot: {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        filename: capturedName,
        previewUrl: arrayBufferToJpegUrl(imageBytes),
        capturedAtMs: Date.now(),
      },
    }
  }

  async function finishShutterAndAwaitCapture(token: number): Promise<void> {
    await delay(SHUTTER_IRIS_DURATION_MS)
    if (token !== runToken) return

    if (!applyEvent({ type: 'shutter_iris_complete' })) return

    const capturePromise = pendingCapturePromise ?? firePhysicalCapture(token)
    pendingCapturePromise = null

    const outcome = await capturePromise
    if (token !== runToken) {
      clearLiveViewFrame()
      requestCameraLiveViewStop()
      if (outcome.ok) {
        URL.revokeObjectURL(outcome.shot.previewUrl)
      }
      return
    }

    clearLiveViewFrame()
    requestCameraLiveViewStop()
    if (outcome.ok) {
      applyEvent({ type: 'capture_succeeded', shot: outcome.shot })
    } else {
      applyEvent({ type: 'capture_failed', message: outcome.message })
    }
  }

  function scheduleNextCountdownTick(
    token: number,
    countdownStartMs: number,
    tickIndex: number,
  ): void {
    const nextTickAt = countdownStartMs + tickIndex * COUNTDOWN_TICK_MS
    const waitMs = Math.max(10, nextTickAt - performance.now())
    countdownTimerId = window.setTimeout(() => {
      if (token !== runToken) return
      if (state.value.kind !== 'countdown') return

      const applied = applyEvent({ type: 'countdown_tick' })
      if (!applied) return

      if (state.value.kind === 'countdown') {
        scheduleNextCountdownTick(token, countdownStartMs, tickIndex + 1)
      } else if (state.value.kind === 'shutter_iris') {
        isCountdownTicking.value = false
        pauseLiveViewLoop()
        void finishShutterAndAwaitCapture(token)
      }
    }, waitMs)
  }

  function launchCountdownSequence(): void {
    isLookAtLensActive.value = false
    isCountdownTicking.value = false
    clearTimers()
    pendingCapturePromise = null
    runToken += 1
    const token = runToken

    const timing = computeCaptureTiming(
      settings.countdownSeconds,
      settings.countdownDelayMs,
    )

    void (async () => {
      await startLiveViewLoop(token)
      if (token !== runToken || state.value.kind !== 'countdown') return

      const lookAtLensMs = Math.max(0, settings.lookAtLensSeconds) * 1000
      if (lookAtLensMs > 0) {
        isLookAtLensActive.value = true
        await new Promise<void>((resolve) => {
          lookAtLensTimerId = window.setTimeout(() => {
            lookAtLensTimerId = null
            resolve()
          }, lookAtLensMs)
        })
        if (token !== runToken || state.value.kind !== 'countdown') {
          isLookAtLensActive.value = false
          return
        }
        isLookAtLensActive.value = false
      }

      const countdownStartMs = performance.now()
      const countdownZeroAtMs = countdownStartMs + timing.visualDurationMs

      isCountdownTicking.value = true
      scheduleNextCountdownTick(token, countdownStartMs, 1)

      // Schedule non-blocking AF near the end of the countdown so focus locks right before
      // shutter fire while Live View keeps streaming smoothly (skipped in 'manual' mode).
      const afDelayMs = computeAfTriggerDelayMs(
        settings.countdownSeconds,
        settings.countdownDelayMs,
        settings.afMode,
      )
      if (afDelayMs !== null) {
        const waitAfMs = Math.max(0, countdownStartMs + afDelayMs - performance.now())
        afTriggerTimerId = window.setTimeout(() => {
          afTriggerTimerId = null
          if (token !== runToken || state.value.kind !== 'countdown') return
          void triggerCameraAutofocus().then((res) => {
            if (!res.ok && isMockHardwareEnabled()) {
              void pushDiagnosticLog('warn', 'camera-af', res.error.message)
            }
          })
        }, waitAfMs)
      }

      if (timing.leadBeforeZeroMs > 0) {
        const fireDelayMs = Math.max(0, countdownZeroAtMs - timing.leadBeforeZeroMs - performance.now())
        preTriggerTimerId = window.setTimeout(() => {
          preTriggerTimerId = null
          if (token !== runToken) return
          pendingCapturePromise = firePhysicalCapture(token)
        }, fireDelayMs)
      }
    })()
  }

  async function composeCurrentSummary(): Promise<void> {
    if (state.value.kind !== 'summary') return
    requestCameraLiveViewStop()
    const token = runToken
    revokeComposedSheet()
    isComposing.value = true

    const photoUrls = state.value.capturedShots.map((shot) => shot.previewUrl)
    const frameOverlay = settings.getFrameForLayout(state.value.layout)
    const res = await renderPrintSheet(
      state.value.layout,
      photoUrls,
      frameOverlay,
      settings.sheetGeometryOptions,
    )
    if (token !== runToken || state.value.kind !== 'summary') {
      isComposing.value = false
      if (res.ok) {
        URL.revokeObjectURL(res.value.previewUrl)
      }
      return
    }
    isComposing.value = false

    if (!res.ok) {
      void pushDiagnosticLog('error', 'compositor', res.error)
      applyEvent({ type: 'print_failed', message: res.error })
      return
    }

    composedSheet.value = res.value
  }

  function startSession(layoutOverride?: PrintLayout): void {
    const layout = layoutOverride ?? settings.selectedLayout
    if (layoutOverride) {
      settings.setSelectedLayout(layoutOverride)
    }

    if (state.value.kind !== 'idle') return

    settings.setCopies(DEFAULT_COPIES)

    const okStart = applyEvent({
      type: 'start_session',
      layout,
      countdownSeconds: settings.countdownSeconds,
    })
    if (!okStart) return

    launchCountdownSequence()
  }

  async function acceptCurrentShot(): Promise<void> {
    if (state.value.kind !== 'review') return
    const applied = applyEvent({
      type: 'accept_shot',
      countdownSeconds: settings.countdownSeconds,
    })
    if (!applied) return

    if (state.value.kind === 'countdown') {
      launchCountdownSequence()
    } else if (state.value.kind === 'summary') {
      await composeCurrentSummary()
    }
  }

  function retakeCurrentShot(): void {
    if (state.value.kind === 'review') {
      URL.revokeObjectURL(state.value.previewShot.previewUrl)
    }
    const applied = applyEvent({
      type: 'retake_shot',
      countdownSeconds: settings.countdownSeconds,
    })
    if (!applied) return

    launchCountdownSequence()
  }

  function restartSeries(): void {
    clearTimers()
    clearLiveViewFrame()
    revokeStateAssets(state.value)

    const applied = applyEvent({
      type: 'restart_series',
      countdownSeconds: settings.countdownSeconds,
    })
    if (!applied) return

    launchCountdownSequence()
  }

  async function printCurrentSheet(): Promise<void> {
    if (activePrintId !== null || isComposing.value) return
    if (state.value.kind === 'error' && state.value.returnTo === 'summary') {
      applyEvent({ type: 'dismiss_error' })
    }
    if (state.value.kind !== 'summary' && state.value.kind !== 'printed') return

    const token = runToken
    const myPrintId = ++printSeq
    activePrintId = myPrintId
    try {
      if (!composedSheet.value) {
        await composeCurrentSummary()
      }
      if (token !== runToken || activePrintId !== myPrintId) return

      const sheet = composedSheet.value
      if (!sheet) return

      const requestedCopies = settings.copies
      if (!applyEvent({ type: 'start_printing', copies: requestedCopies })) return

      clearPrintFailsafeTimer()
      let timedOut = false
      printFailsafeTimerId = window.setTimeout(() => {
        printFailsafeTimerId = null
        if (token !== runToken || activePrintId !== myPrintId || state.value.kind !== 'printing') {
          return
        }
        timedOut = true
        activePrintId = null
        const timeoutMsg = 'Przekroczono czas oczekiwania na drukarkę DS-RX1 (45 s) — sprawdź papier i połączenie USB'
        void pushDiagnosticLog('error', 'printer', timeoutMsg)
        applyEvent({ type: 'print_failed', message: timeoutMsg })
      }, PRINT_FAILSAFE_TIMEOUT_MS)

      const res = await submitPrintSheet({
        layout: sheet.layout,
        copies: requestedCopies,
        sheetJpegBase64: sheet.jpegBase64,
      })

      if (activePrintId === myPrintId) {
        clearPrintFailsafeTimer()
      }

      if (timedOut || token !== runToken || activePrintId !== myPrintId || state.value.kind !== 'printing') {
        return
      }

      if (!res.ok) {
        void pushDiagnosticLog('error', 'printer', res.error.message)
        applyEvent({ type: 'print_failed', message: res.error.message })
        return
      }

      applyEvent({
        type: 'print_succeeded',
        copiesPrinted: res.value.copiesWritten,
        targetFolder: res.value.targetFolder,
      })
      void settings.refreshHardwareStatus()
    } finally {
      if (activePrintId === myPrintId) {
        clearPrintFailsafeTimer()
        activePrintId = null
      }
    }
  }

  function dismissError(): void {
    const prev = state.value
    if (prev.kind === 'error' && prev.returnTo === 'idle') {
      revokeStateAssets(prev)
    }
    applyEvent({ type: 'dismiss_error' })
  }

  function cancelSession(): void {
    runToken += 1
    activePrintId = null
    clearTimers()
    clearInactivityTimer()
    clearPrintFailsafeTimer()
    const inFlightCapture = pendingCapturePromise
    pendingCapturePromise = null
    clearLiveViewFrame()
    requestCameraLiveViewStop(inFlightCapture)
    revokeStateAssets(state.value)
    settings.setCopies(DEFAULT_COPIES)
    applyEvent({ type: 'cancel_session' })
  }

  async function handleOperatorPilotAction(
    action: string,
    layout: PrintLayout | null,
    copies: number | null,
    deltaMs: number | null,
  ): Promise<void> {
    switch (action) {
      case 'start_session':
        remoteDrawerDismissTick.value += 1
        startSession(layout ?? undefined)
        break
      case 'set_layout':
        if (layout) settings.setSelectedLayout(layout)
        break
      case 'set_copies':
        if (copies !== null) settings.setCopies(copies)
        break
      case 'accept_shot':
        await acceptCurrentShot()
        break
      case 'retake_shot':
        remoteDrawerDismissTick.value += 1
        retakeCurrentShot()
        break
      case 'restart_series':
        remoteDrawerDismissTick.value += 1
        restartSeries()
        break
      case 'print_sheet':
        await printCurrentSheet()
        break
      case 'cancel_session':
        cancelSession()
        break
      case 'adjust_delay':
        if (deltaMs !== null) settings.adjustCountdownDelay(deltaMs)
        break
      case 'set_delay':
        if (deltaMs !== null) settings.setCountdownDelayMs(deltaMs)
        break
      case 'test_shot':
        if (state.value.kind === 'idle') {
          remoteDrawerDismissTick.value += 1
          await settings.runStudioTestShot()
        }
        break
      case 'test_print':
        if (state.value.kind === 'idle') {
          remoteDrawerDismissTick.value += 1
          await settings.runStudioTestPrint()
        }
        break
      case 'soft_restart_camera':
        cancelSession()
        await settings.softRestartCamera()
        break
    }
    syncPilotState()
  }

  async function initRemoteTriggerListener(): Promise<void> {
    if (!unlistenRemoteTrigger) {
      try {
        unlistenRemoteTrigger = await listenRemoteTrigger((payload) => {
          remoteDrawerDismissTick.value += 1
          if (state.value.kind === 'idle') {
            startSession(payload.layout)
          }
        })
      } catch {
        // Plain browser preview without Tauri runtime.
      }
    }
    if (!unlistenRemoteAction) {
      try {
        unlistenRemoteAction = await listenRemoteOperatorAction((payload) => {
          void handleOperatorPilotAction(
            payload.action,
            payload.layout,
            payload.copies,
            payload.deltaMs,
          )
        })
      } catch {
        // Plain browser preview without Tauri runtime.
      }
    }
    syncPilotState()
  }

  function disposeRemoteTriggerListener(): void {
    runToken += 1
    activePrintId = null
    clearTimers()
    clearInactivityTimer()
    clearPrintFailsafeTimer()
    const inFlightCapture = pendingCapturePromise
    pendingCapturePromise = null
    clearLiveViewFrame()
    if (inFlightCapture) {
      void inFlightCapture.then((settled) => {
        if (settled.ok) {
          URL.revokeObjectURL(settled.shot.previewUrl)
        }
      })
    }
    revokeStateAssets(state.value)
    if (unlistenRemoteTrigger) {
      unlistenRemoteTrigger()
      unlistenRemoteTrigger = null
    }
    if (unlistenRemoteAction) {
      unlistenRemoteAction()
      unlistenRemoteAction = null
    }
  }

  return {
    state,
    liveViewUrl,
    isLookAtLensActive,
    isCountdownTicking,
    composedSheet,
    isComposing,
    inactivitySecondsRemaining,
    remoteDrawerDismissTick,
    isChromeHidden,
    isRemoteReady,
    startSession,
    acceptCurrentShot,
    retakeCurrentShot,
    restartSeries,
    printCurrentSheet,
    resetInactivityTimer,
    dismissError,
    cancelSession,
    initRemoteTriggerListener,
    disposeRemoteTriggerListener,
  }
})
