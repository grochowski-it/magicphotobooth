import { computed, shallowRef } from 'vue'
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
import type { PrintLayout } from '@/domain/types'
import {
  fetchCameraLiveViewFrame,
  fetchCameraPreviewImage,
  getLastCapturedFilename,
  startCameraLiveView,
  stopCameraLiveView,
  triggerCameraCapture,
} from '@/services/camera'
import { submitPrintSheet } from '@/services/printer'
import { listenRemoteTrigger, setRemoteKioskReady } from '@/services/remote'
import { renderPrintSheet, type ComposedSheet } from '@/services/sheetRenderer'
import { useSettingsStore } from '@/stores/settings'

const LIVE_VIEW_INTERVAL_MS = 120
const COUNTDOWN_TICK_MS = 1000
const SHUTTER_IRIS_DURATION_MS = 220
const CAPTURE_POLL_INTERVAL_MS = 200
const CAPTURE_POLL_MAX_ATTEMPTS = 40 // up to 8s waiting for USB transfer

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function arrayBufferToJpegUrl(buffer: ArrayBuffer): string {
  return URL.createObjectURL(new Blob([buffer], { type: 'image/jpeg' }))
}

/**
 * Orchestrates live photobooth sessions, countdown timers synchronized with
 * `countdownDelayMs`, Live View polling, Canvas composition, and DNP HFP printing.
 */
export const useSessionStore = defineStore('session', () => {
  const settings = useSettingsStore()

  const state = shallowRef<SessionState>(INITIAL_SESSION_STATE)
  const liveViewUrl = shallowRef<string | null>(null)
  const composedSheet = shallowRef<ComposedSheet | null>(null)
  const isComposing = shallowRef<boolean>(false)

  let runToken = 0
  let countdownTimerId: number | null = null
  let preTriggerTimerId: number | null = null
  let liveViewTimerId: number | null = null
  let liveViewBusy = false
  let pendingCapturePromise: Promise<ResultCaptureOutcome> | null = null
  let unlistenRemote: (() => void) | null = null

  type ResultCaptureOutcome =
    | { readonly ok: true; readonly shot: CapturedShot }
    | { readonly ok: false; readonly message: string }

  const isChromeHidden = computed(() => isSessionChromeHidden(state.value))
  const isRemoteReady = computed(() => isKioskReadyForRemote(state.value))

  function applyEvent(event: SessionEvent): boolean {
    const next = transitionSession(state.value, event)
    if (!next.ok) {
      return false
    }
    state.value = next.value
    const layoutForRemote =
      next.value.kind === 'idle' ? settings.selectedLayout : next.value.layout
    void setRemoteKioskReady(isKioskReadyForRemote(next.value), layoutForRemote)
    return true
  }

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

  function stopLiveViewLoop(): void {
    if (liveViewTimerId !== null) {
      window.clearInterval(liveViewTimerId)
      liveViewTimerId = null
    }
    liveViewBusy = false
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
    stopLiveViewLoop()
    await startCameraLiveView()
    if (token !== runToken) return

    const pullFrame = async (): Promise<void> => {
      if (liveViewBusy || token !== runToken) return
      liveViewBusy = true
      const res = await fetchCameraLiveViewFrame()
      liveViewBusy = false
      if (!res.ok || token !== runToken) return

      const nextUrl = arrayBufferToJpegUrl(res.value)
      const prevUrl = liveViewUrl.value
      liveViewUrl.value = nextUrl
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl)
      }
    }

    void pullFrame()
    liveViewTimerId = window.setInterval(() => {
      void pullFrame()
    }, LIVE_VIEW_INTERVAL_MS)
  }

  async function waitForCapturedFilename(
    previousFilename: string,
    token: number,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < CAPTURE_POLL_MAX_ATTEMPTS; attempt++) {
      if (token !== runToken) return null
      const res = await getLastCapturedFilename()
      if (res.ok) {
        const candidate = res.value.trim()
        if (candidate.length > 0 && candidate !== '-' && candidate !== previousFilename) {
          return candidate
        }
      }
      await delay(CAPTURE_POLL_INTERVAL_MS)
    }
    return null
  }

  async function firePhysicalCapture(token: number): Promise<ResultCaptureOutcome> {
    stopLiveViewLoop()

    const prevNameRes = await getLastCapturedFilename()
    const previousFilename = prevNameRes.ok ? prevNameRes.value.trim() : ''

    await stopCameraLiveView()
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }

    const captureRes = await triggerCameraCapture()
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }
    if (!captureRes.ok) {
      return { ok: false, message: captureRes.error.message }
    }

    const capturedName = await waitForCapturedFilename(previousFilename, token)
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }

    const previewRes = await fetchCameraPreviewImage()
    if (token !== runToken) {
      return { ok: false, message: 'Sesja została anulowana' }
    }
    if (!previewRes.ok) {
      return { ok: false, message: previewRes.error.message }
    }

    return {
      ok: true,
      shot: {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        filename: capturedName ?? `capture_${Date.now()}.jpg`,
        previewUrl: arrayBufferToJpegUrl(previewRes.value),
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

    void startLiveViewLoop(token)
    scheduleNextCountdownTick(token)

    if (timing.leadBeforeZeroMs > 0) {
      preTriggerTimerId = window.setTimeout(() => {
        if (token !== runToken) return
        pendingCapturePromise = firePhysicalCapture(token)
      }, timing.shutterFireAtMs)
    }
  }

  async function composeCurrentSummary(): Promise<void> {
    if (state.value.kind !== 'summary') return
    revokeComposedSheet()
    isComposing.value = true

    const photoUrls = state.value.capturedShots.map((shot) => shot.previewUrl)
    const res = await renderPrintSheet(state.value.layout, photoUrls)
    isComposing.value = false

    if (!res.ok) {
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
    stopLiveViewLoop()
    revokeStateAssets(state.value)

    const applied = applyEvent({
      type: 'restart_series',
      countdownSeconds: settings.countdownSeconds,
    })
    if (!applied) return

    launchCountdownSequence()
  }

  async function printCurrentSheet(): Promise<void> {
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
    pendingCapturePromise = null
    stopLiveViewLoop()
    void stopCameraLiveView()
    revokeStateAssets(state.value)
    applyEvent({ type: 'cancel_session' })
  }

  async function initRemoteTriggerListener(): Promise<void> {
    if (unlistenRemote) return
    try {
      unlistenRemote = await listenRemoteTrigger((payload) => {
        if (state.value.kind === 'idle') {
          startSession(payload.layout)
        }
      })
    } catch {
      // Running in plain Vite browser preview without Tauri runtime.
    }
  }

  function disposeRemoteTriggerListener(): void {
    if (unlistenRemote) {
      unlistenRemote()
      unlistenRemote = null
    }
  }

  return {
    state,
    liveViewUrl,
    composedSheet,
    isComposing,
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
