import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { err, ok, type Result } from '@/domain/result'
import { createMockHardwarePorts } from '@/services/adapters/mockAdapters'
import { resetMockFaultState } from '@/services/adapters/mockFaults'
import { setHardwarePortsForTests } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type { CameraPort } from '@/services/ports'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.get(key) ?? null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
  }
}

const originalWindow = globalThis.window
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

describe('session store LV retry, capture cancel safety, retake & print guards', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetMockFaultState()
    setActivePinia(createPinia())

    const storage = createMemoryStorage()
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: storage,
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
      },
    })

    let urlSeq = 0
    URL.createObjectURL = () => {
      urlSeq += 1
      return `blob:test-frame-${urlSeq}`
    }
    URL.revokeObjectURL = () => {}
  })

  afterEach(() => {
    setHardwarePortsForTests(null)
    resetMockFaultState()
    vi.useRealTimers()
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      })
    }
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
  })

  it('retries startCameraLiveView up to 3 times with 250ms backoff and starts ticking once LV succeeds', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let startAttempts = 0
    let lvFramesFetched = 0

    const camera: CameraPort = {
      ...basePorts.camera,
      async startLiveView(): Promise<Result<void, BackendError>> {
        startAttempts += 1
        if (startAttempts < 3) {
          return err({ kind: 'camera_request_failed', message: 'DeviceBusy (0x2019)' })
        }
        return ok(undefined)
      },
      async fetchLiveViewFrame(): Promise<Result<ArrayBuffer, BackendError>> {
        lvFramesFetched += 1
        return basePorts.camera.fetchLiveViewFrame()
      },
    }

    setHardwarePortsForTests({ ...basePorts, camera })
    const settings = useSettingsStore()
    settings.setLookAtLensSeconds(0)
    const session = useSessionStore()

    session.startSession('portrait_4x6')
    expect(session.state.kind).toBe('countdown')
    expect(session.isCountdownTicking).toBe(false)

    await vi.advanceTimersByTimeAsync(250)
    expect(startAttempts).toBe(2)
    expect(session.isCountdownTicking).toBe(false)

    await vi.advanceTimersByTimeAsync(250)
    expect(startAttempts).toBe(3)
    expect(lvFramesFetched).toBeGreaterThanOrEqual(1)
    expect(session.liveViewUrl).not.toBeNull()
    expect(session.isCountdownTicking).toBe(true)

    session.cancelSession()
    expect(session.isCountdownTicking).toBe(false)
  })

  it('skips pullFrame loop after 3 failed startCameraLiveView attempts and still starts countdown ticking (Bug #1)', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let startAttempts = 0
    let lvFramesFetched = 0

    const camera: CameraPort = {
      ...basePorts.camera,
      async startLiveView(): Promise<Result<void, BackendError>> {
        startAttempts += 1
        return err({ kind: 'camera_request_failed', message: 'DeviceBusy (0x2019)' })
      },
      async fetchLiveViewFrame(): Promise<Result<ArrayBuffer, BackendError>> {
        lvFramesFetched += 1
        return err({ kind: 'camera_request_failed', message: '503 LV inactive' })
      },
    }

    setHardwarePortsForTests({ ...basePorts, camera })
    const settings = useSettingsStore()
    settings.setLookAtLensSeconds(0)
    const session = useSessionStore()

    session.startSession('portrait_4x6')
    // 2 backoff intervals of 250ms = 500ms total; zero 14x160ms pullFrame waste!
    await vi.advanceTimersByTimeAsync(500)

    expect(startAttempts).toBe(3)
    expect(lvFramesFetched).toBe(0)
    expect(session.liveViewUrl).toBeNull()
    expect(session.state.kind).toBe('countdown')
    expect(session.isCountdownTicking).toBe(true)

    session.cancelSession()
    expect(session.isCountdownTicking).toBe(false)
  })

  it('immediately calls stopLiveView when session is cancelled while startCameraLiveView resolves ok', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let resolveStart: ((res: Result<void, BackendError>) => void) | null = null
    let stopCalls = 0

    const camera: CameraPort = {
      ...basePorts.camera,
      startLiveView(): Promise<Result<void, BackendError>> {
        return new Promise((resolve) => {
          resolveStart = resolve
        })
      },
      async stopLiveView(): Promise<Result<void, BackendError>> {
        stopCalls += 1
        return ok(undefined)
      },
    }

    setHardwarePortsForTests({ ...basePorts, camera })
    const settings = useSettingsStore()
    settings.setLookAtLensSeconds(0)
    const session = useSessionStore()

    session.startSession('portrait_4x6')
    await vi.advanceTimersByTimeAsync(0)
    expect(resolveStart).not.toBeNull()

    session.cancelSession()
    await vi.advanceTimersByTimeAsync(0)
    const stopsAfterCancel = stopCalls

    resolveStart!(ok(undefined))
    await vi.advanceTimersByTimeAsync(0)

    expect(stopCalls).toBe(stopsAfterCancel + 1)
    expect(session.isCountdownTicking).toBe(false)
  })

  it('awaits in-flight pre-trigger capture before stopLiveView on cancelSession and revokes detached blob URL', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    const events: string[] = []
    const revoked: string[] = []
    let resolveCapture: ((res: Result<string, BackendError>) => void) | null = null

    URL.revokeObjectURL = (url: string) => {
      revoked.push(url)
    }

    const camera: CameraPort = {
      ...basePorts.camera,
      capture(): Promise<Result<string, BackendError>> {
        events.push('capture_start')
        return new Promise((resolve) => {
          resolveCapture = (res) => {
            events.push('capture_done')
            resolve(res)
          }
        })
      },
      async stopLiveView(): Promise<Result<void, BackendError>> {
        events.push('stop_lv')
        return ok(undefined)
      },
    }

    setHardwarePortsForTests({ ...basePorts, camera })
    const settings = useSettingsStore()
    const session = useSessionStore()
    settings.setLookAtLensSeconds(0)
    settings.setCountdownDelayMs(450)

    session.startSession('portrait_4x6')
    // Advance past LV first frame and up to pre-trigger at 3550ms
    await vi.advanceTimersByTimeAsync(3600)
    expect(resolveCapture).not.toBeNull()

    // Cancel while physical capture is still in flight
    session.cancelSession()
    expect(session.state.kind).toBe('idle')
    // stop_lv must NOT have fired yet while capture is still in flight
    expect(events).toEqual(['capture_start'])

    resolveCapture!(ok('IMG_RACE.JPG'))
    await vi.advanceTimersByTimeAsync(0)

    expect(events).toEqual(['capture_start', 'capture_done', 'stop_lv'])
    expect(revoked.length).toBeGreaterThan(0)
  })

  it('recovers from capture error via retakeCurrentShot without losing prior shots, and enforces print failsafe/re-entrancy', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let captureCall = 0
    const camera: CameraPort = {
      ...basePorts.camera,
      async capture(): Promise<Result<string, BackendError>> {
        captureCall += 1
        if (captureCall === 2) {
          return err({ kind: 'camera_request_failed', message: 'Transient USB busy' })
        }
        return basePorts.camera.capture(false)
      },
    }

    setHardwarePortsForTests({ ...basePorts, camera })
    const settings = useSettingsStore()
    const session = useSessionStore()
    settings.setLookAtLensSeconds(0)
    settings.setCountdownDelayMs(0)

    session.startSession('strips_2x6')
    // Shot 1 succeeds -> review -> accept
    await vi.advanceTimersByTimeAsync(5000)
    expect(session.state.kind).toBe('review')
    await session.acceptCurrentShot()

    // Shot 2 fails -> error screen preserving shot 1
    await vi.advanceTimersByTimeAsync(5000)
    expect(session.state.kind).toBe('error')
    if (session.state.kind === 'error') {
      expect(session.state.capturedShots).toHaveLength(1)
      expect(session.state.shotIndex).toBe(1)
    }

    // Retake shot 2 -> succeeds while preserving shot 1
    session.retakeCurrentShot()
    await vi.advanceTimersByTimeAsync(5000)
    expect(session.state.kind).toBe('review')
    if (session.state.kind === 'review') {
      expect(session.state.capturedShots).toHaveLength(1)
      expect(session.state.shotIndex).toBe(1)
    }

    // Reset inactivity timer keeps review alive
    await vi.advanceTimersByTimeAsync(50_000)
    expect(session.inactivitySecondsRemaining).toBe(40)
    session.resetInactivityTimer()
    expect(session.inactivitySecondsRemaining).toBe(90)

    session.cancelSession()
  })

  it('releases activePrintId on 45s failsafe timeout so retry print succeeds immediately without deadlock', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let submitCalls = 0
    let resolveHungPrint: ((res: Result<{ layout: 'portrait_4x6'; targetFolder: string; copiesWritten: number; writtenFiles: string[] }, BackendError>) => void) | null = null

    const printer = {
      ...basePorts.printer,
      submitSheet(req: { layout: 'portrait_4x6' | 'strips_2x6'; copies: number; sheetJpegBase64: string }) {
        submitCalls += 1
        if (submitCalls === 1) {
          return new Promise<Result<{ layout: 'portrait_4x6'; targetFolder: string; copiesWritten: number; writtenFiles: string[] }, BackendError>>((resolve) => {
            resolveHungPrint = resolve
          })
        }
        return basePorts.printer.submitSheet(req)
      },
    }
    setHardwarePortsForTests({ ...basePorts, printer })

    const settings = useSettingsStore()
    const session = useSessionStore()
    settings.setLookAtLensSeconds(0)
    settings.setCountdownDelayMs(0)

    // Reach summary via portrait_4x6 (1 shot)
    session.startSession('portrait_4x6')
    await vi.advanceTimersByTimeAsync(5000)
    expect(session.state.kind).toBe('review')
    await session.acceptCurrentShot()
    // Pre-populate composedSheet directly since jsdom/Node has no Canvas 2D
    session.composedSheet = {
      layout: 'portrait_4x6',
      width: 1844,
      height: 1240,
      dpi: 300,
      previewUrl: 'blob:composed-sheet',
      jpegBase64: '/9j/4AAQSkZJRg==',
      byteLength: 16,
    }
    if (session.state.kind === 'error') {
      session.dismissError()
    }
    expect(session.state.kind).toBe('summary')

    // First print hangs -> failsafe fires at 45s -> state becomes error
    const firstPrintPromise = session.printCurrentSheet()
    expect(session.state.kind).toBe('printing')
    expect(submitCalls).toBe(1)

    await vi.advanceTimersByTimeAsync(45_000)
    expect(session.state.kind).toBe('error')

    // Retry must NOT deadlock even while first hung promise is still unresolved
    await session.printCurrentSheet()
    expect(submitCalls).toBe(2)
    expect(session.state.kind).toBe('printed')

    // Late resolution of first hung print must NOT clobber printed state
    resolveHungPrint!(ok({ layout: 'portrait_4x6', targetFolder: 'Direct:DS-RX1', copiesWritten: 1, writtenFiles: ['late.jpg'] }))
    await firstPrintPromise
    expect(session.state.kind).toBe('printed')

    session.cancelSession()
  })

  it('shows full-screen look-at-lens overlay for configured seconds before starting configurable countdown and cancels cleanly', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    setHardwarePortsForTests(basePorts)

    const settings = useSettingsStore()
    const session = useSessionStore()
    settings.setLookAtLensSeconds(3)
    settings.setCountdownSeconds(6)

    session.startSession('portrait_4x6')
    await vi.advanceTimersByTimeAsync(0)
    expect(session.state.kind).toBe('countdown')
    if (session.state.kind === 'countdown') {
      expect(session.state.secondsRemaining).toBe(6)
    }
    expect(session.isLookAtLensActive).toBe(true)
    expect(session.isCountdownTicking).toBe(false)

    // Still showing "Tu patrzymy!" just before 3 s elapse
    await vi.advanceTimersByTimeAsync(2900)
    expect(session.isLookAtLensActive).toBe(true)
    expect(session.isCountdownTicking).toBe(false)

    // At 3 s overlay hides and 6-second countdown begins
    await vi.advanceTimersByTimeAsync(100)
    expect(session.isLookAtLensActive).toBe(false)
    expect(session.isCountdownTicking).toBe(true)
    if (session.state.kind === 'countdown') {
      expect(session.state.secondsRemaining).toBe(6)
    }

    await vi.advanceTimersByTimeAsync(1000)
    if (session.state.kind === 'countdown') {
      expect(session.state.secondsRemaining).toBe(5)
    }

    session.cancelSession()
    expect(session.state.kind).toBe('idle')
    expect(session.isLookAtLensActive).toBe(false)
    expect(session.isCountdownTicking).toBe(false)

    // Cancelling while look-at-lens overlay is active clears it immediately
    session.startSession('portrait_4x6')
    await vi.advanceTimersByTimeAsync(500)
    expect(session.isLookAtLensActive).toBe(true)
    session.cancelSession()
    expect(session.isLookAtLensActive).toBe(false)
    expect(session.state.kind).toBe('idle')
  })
})
