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

describe('session store LV retry, isCountdownTicking, and autoDenoise forwarding (ADR-0008)', () => {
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

  it('forwards autoDenoiseEnabled setting to fetchCapturedImage during capture', async () => {
    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    const receivedDenoiseFlags: (boolean | undefined)[] = []

    const camera: CameraPort = {
      ...basePorts.camera,
      async fetchCapturedImage(
        filename: string,
        autoDenoise?: boolean,
      ): Promise<Result<ArrayBuffer, BackendError>> {
        receivedDenoiseFlags.push(autoDenoise)
        return basePorts.camera.fetchCapturedImage(filename, autoDenoise)
      },
    }

    setHardwarePortsForTests({ ...basePorts, camera })
    const settings = useSettingsStore()
    const session = useSessionStore()

    expect(settings.autoDenoiseEnabled).toBe(true)
    expect(settings.screenSoftboxEnabled).toBe(true)

    settings.setAutoDenoiseEnabled(false)
    settings.setCountdownDelayMs(0)
    settings.setAfMode('manual')

    session.startSession('portrait_4x6')
    // Let LV start + 4s countdown + 220ms shutter_iris + capture finish
    await vi.advanceTimersByTimeAsync(5000)

    expect(session.state.kind).toBe('review')
    expect(session.isCountdownTicking).toBe(false)
    expect(receivedDenoiseFlags).toEqual([false])

    session.cancelSession()
  })
})
