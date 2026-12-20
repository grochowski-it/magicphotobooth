import { computed, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import {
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
  triggerCameraCapture,
} from '@/services/camera'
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
const LIVE_VIEW_FIRST_FRAME_MAX_ATTEMPTS = 14
const LIVE_VIEW_FIRST_FRAME_RETRY_MS = 160
const MIRROR_SETTLE_MS = 350
const COUNTDOWN_TICK_MS = 1000
const SHUTTER_IRIS_DURATION_MS = 220
const CAPTURE_POLL_INTERVAL_MS = 200
const CAPTURE_POLL_AF_ATTEMPTS = 18 // 3.6s before automatic CaptureNoAf fallback
const CAPTURE_POLL_MAX_ATTEMPTS = 40 // up to 8s waiting for USB transfer
const IMAGE_DUPLICATE_RETRY_COUNT = 3
const IMAGE_DUPLICATE_RETRY_MS = 250
const INACTIVITY_PRINTED_SECONDS = 20
const INACTIVITY_REVIEW_SUMMARY_SECONDS = 90
const INACTIVITY_ERROR_SECONDS = 30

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
  const composedSheet = shallowRef<ComposedSheet | null>(null)
  const isComposing = shallowRef<boolean>(false)
  const inactivitySecondsRemaining = shallowRef<number | null>(null)

  let runToken = 0
  let liveViewToken = 0
  let countdownTimerId: number | null = null
  let preTriggerTimerId: number | null = null
  let liveViewTimerId: number | null = null
  let inactivityIntervalId: number | null = null
  let liveViewBusy = false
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
    ],
    () => {
      syncPilotState()
    },
  )

  function clearTimers(): void {
    if (countdownTimerId !== null) {
      window.clearTimeout(countdownTimerId)
      countdownTimerId = null
    }
    if (preTriggerTimerId !== null) {
      window.clearTimeout(preTriggerTimerId)
      preTriggerTimerId = null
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

  async function startLiveViewLoop(token: number): Promise<void> {
    clearLiveViewFrame()
    const lvToken = liveViewToken
    await startCameraLiveView()
    if (token !== runToken || lvToken !== liveViewToken) return

    const pullFrame = async (): Promise<boolean> => {
      if (liveViewBusy || token !== runToken || lvToken !== liveViewToken) return false
      liveViewBusy = true
      const res = await fetchCameraLiveViewFrame()
      liveViewBusy = false
      if (!res.ok || token !== runToken || lvToken !== liveViewToken) return false

      const nextUrl = arrayBufferToJpegUrl(res.value)
      const prevUrl = liveViewUrl.value
      liveViewUrl.value = nextUrl
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl)
      }
      return true
    }

    // Wait briefly until the first real Live View JPEG renders before starting the 3-2-1 countdown.
    for (let attempt = 0; attempt < LIVE_VIEW_FIRST_FRAME_MAX_ATTEMPTS; attempt++) {
      if (token !== runToken || lvToken !== liveViewToken) return
      const gotFrame = await pullFrame()
      if (gotFrame) break
      await delay(LIVE_VIEW_FIRST_FRAME_RETRY_MS)
    }
    if (token !== runToken || lvToken !== liveViewToken) return

    liveViewTimerId = window.setInterval(() => {
      void pullFrame()
    }, LIVE_VIEW_INTERVAL_MS)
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

    const prevNameRes = await getLastCapturedFilename()
    const rawPrev = prevNameRes.ok ? prevNameRes.value.trim() : ''
    const previousFilename = rawPrev === '-' || rawPrev === '?' ? '' : rawPrev

    await stopCameraLiveView()
    // Let Canon EOS 1300D SLR mirror settle after Live View closes so AF / shutter never collides.
    await delay(MIRROR_SETTLE_MS)
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }

    const captureRes = await triggerCameraCapture(settings.useAutofocus)
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }
    if (!captureRes.ok) {
      void pushDiagnosticLog('error', 'camera', captureRes.error.message)
      return { ok: false, message: captureRes.error.message }
    }

    let capturedName = await waitForCapturedFilename(
      previousFilename,
      token,
      settings.useAutofocus ? CAPTURE_POLL_AF_ATTEMPTS : CAPTURE_POLL_MAX_ATTEMPTS,
    )
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }

    // Smart AF fallback: if native Canon AF could not lock (dim light / close subject / MF switch),
    // immediately fire CaptureNoAf so the booth still captures the guests' photo without hanging.
    if (capturedName === null && settings.useAutofocus) {
      void pushDiagnosticLog(
        'warn',
        'camera',
        'Autofokus nie złapał ostrości w 3,6 s — wykonuję awaryjny strzał CaptureNoAf',
      )
      const fallbackRes = await triggerCameraCapture(false)
      if (token !== runToken) {
        return { ok: false, message: 'Sesja została anulowana' }
      }
      if (fallbackRes.ok) {
        capturedName = await waitForCapturedFilename(
          previousFilename,
          token,
          CAPTURE_POLL_MAX_ATTEMPTS - CAPTURE_POLL_AF_ATTEMPTS,
        )
      }
    }
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }
    if (capturedName === null) {
      const msg = 'Aparat nie zapisał zdjęcia w limicie 8 s (sprawdź USB i uśpienie Canona)'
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
      if (outcome.ok) {
        URL.revokeObjectURL(outcome.shot.previewUrl)
      }
      return
    }

    clearLiveViewFrame()
    if (outcome.ok) {
      applyEvent({ type: 'capture_succeeded', shot: outcome.shot })
    } else {
      applyEvent({ type: 'capture_failed', message: outcome.message })
    }
  }

  function scheduleNextCountdownTick(token: number): void {
    countdownTimerId = window.setTimeout(() => {
      if (token !== runToken) return
      if (state.value.kind !== 'countdown') return

      const applied = applyEvent({ type: 'countdown_tick' })
      if (!applied) return

      if (state.value.kind === 'countdown') {
        scheduleNextCountdownTick(token)
      } else if (state.value.kind === 'shutter_iris') {
        void finishShutterAndAwaitCapture(token)
      }
    }, COUNTDOWN_TICK_MS)
  }

  function launchCountdownSequence(): void {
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

      scheduleNextCountdownTick(token)

      if (timing.leadBeforeZeroMs > 0) {
        preTriggerTimerId = window.setTimeout(() => {
          if (token !== runToken) return
          pendingCapturePromise = firePhysicalCapture(token)
        }, timing.shutterFireAtMs)
      }
    })()
  }

  async function composeCurrentSummary(): Promise<void> {
    if (state.value.kind !== 'summary') return
    const token = runToken
    revokeComposedSheet()
    isComposing.value = true

    const photoUrls = state.value.capturedShots.map((shot) => shot.previewUrl)
    const frameOverlay = settings.getFrameForLayout(state.value.layout)
    const res = await renderPrintSheet(state.value.layout, photoUrls, frameOverlay)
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
    if (state.value.kind === 'error' && state.value.returnTo === 'summary') {
      applyEvent({ type: 'dismiss_error' })
    }
    if (state.value.kind !== 'summary' && state.value.kind !== 'printed') return

    if (!composedSheet.value) {
      await composeCurrentSummary()
    }
    const sheet = composedSheet.value
    if (!sheet) return

    const requestedCopies = settings.copies
    if (!applyEvent({ type: 'start_printing', copies: requestedCopies })) return

    const res = await submitPrintSheet({
      layout: sheet.layout,
      copies: requestedCopies,
      sheetJpegBase64: sheet.jpegBase64,
    })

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
  }

  function dismissError(): void {
    applyEvent({ type: 'dismiss_error' })
  }

  function cancelSession(): void {
    runToken += 1
    clearTimers()
    clearInactivityTimer()
    pendingCapturePromise = null
    clearLiveViewFrame()
    void stopCameraLiveView()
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
        retakeCurrentShot()
        break
      case 'restart_series':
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
        await settings.runStudioTestShot()
        break
      case 'test_print':
        await settings.runStudioTestPrint()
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
    clearInactivityTimer()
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
    composedSheet,
    isComposing,
    inactivitySecondsRemaining,
    isChromeHidden,
    isRemoteReady,
    startSession,
    acceptCurrentShot,
    retakeCurrentShot,
    restartSeries,
    printCurrentSheet,
    dismissError,
    cancelSession,
    initRemoteTriggerListener,
    disposeRemoteTriggerListener,
  }
})
