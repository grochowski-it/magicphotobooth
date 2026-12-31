import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { err, ok, type Result } from '@/domain/result'
import { createMockHardwarePorts } from '@/services/adapters/mockAdapters'
import { resetMockFaultState } from '@/services/adapters/mockFaults'
import { setHardwarePortsForTests } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type { ArchivePaths, CustomFrameSlot, PrinterPort } from '@/services/ports'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`

function createMemoryStorage(options: { throwOnSet?: boolean } = {}): Storage {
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
      if (options.throwOnSet) {
        throw new Error('QuotaExceededError')
      }
      map.set(key, value)
    },
  }
}

const originalWindow = globalThis.window

describe('settings store (frame disk storage, v6->v7 migration, debounce & guards)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetMockFaultState()
    setActivePinia(createPinia())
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
  })

  function installWindow(storage: Storage): void {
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
  }

  it('migrates legacy v6 base64 PNG frames out of localStorage into native frame files and cleans legacy keys', async () => {
    const storage = createMemoryStorage()
    storage.setItem(
      'magicphotobooth.settings.v6',
      JSON.stringify({
        countdownDelayMs: 500,
        selectedLayout: 'portrait_4x6',
        stripVerticalAlign: 'center',
        eventName: 'Wesele Testowe',
        frame4x6DataUrl: SAMPLE_PNG_DATA_URL,
        frame2x6DataUrl: SAMPLE_PNG_DATA_URL,
      }),
    )
    installWindow(storage)

    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    const savedSlots: CustomFrameSlot[] = []
    const printer: PrinterPort = {
      ...basePorts.printer,
      async saveCustomFrame(slot: CustomFrameSlot, pngBase64: string) {
        savedSlots.push(slot)
        return basePorts.printer.saveCustomFrame(slot, pngBase64)
      },
    }
    setHardwarePortsForTests({ ...basePorts, printer })

    const settings = useSettingsStore()
    expect(settings.countdownDelayMs).toBe(500)
    expect(settings.selectedLayout).toBe('portrait_4x6')
    expect(settings.stripVerticalAlign).toBe('center')
    expect(settings.eventName).toBe('Wesele Testowe')

    // v7 is deferred until legacy base64 frames finish migrating to native files (prevents loss on crash)
    expect(storage.getItem('magicphotobooth.settings.v7')).toBeNull()
    expect(storage.getItem('magicphotobooth.settings.v6')).not.toBeNull()

    await settings.hydrateBackendConfig()

    expect(savedSlots).toEqual(['4x6', '2x6'])
    expect(storage.getItem('magicphotobooth.settings.v6')).toBeNull()
    const rawV7 = storage.getItem('magicphotobooth.settings.v7') ?? ''
    expect(rawV7).toContain('Wesele Testowe')
    expect(rawV7).not.toContain('data:image/png')
    expect(settings.frame4x6DataUrl).toBe(SAMPLE_PNG_DATA_URL)
    expect(settings.frame2x6DataUrl).toBe(SAMPLE_PNG_DATA_URL)
  })

  it('preserves legacy v6 key for retry on next boot if native frame save fails during migration', async () => {
    const storage = createMemoryStorage()
    storage.setItem(
      'magicphotobooth.settings.v6',
      JSON.stringify({
        eventName: 'Wesele Awaryjne',
        frame4x6DataUrl: SAMPLE_PNG_DATA_URL,
      }),
    )
    installWindow(storage)

    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let failSave = true
    const printer: PrinterPort = {
      ...basePorts.printer,
      async saveCustomFrame(slot: CustomFrameSlot, pngBase64: string) {
        if (failSave) {
          return err({ kind: 'archive_io', message: 'Disk temporarily locked' })
        }
        return basePorts.printer.saveCustomFrame(slot, pngBase64)
      },
    }
    setHardwarePortsForTests({ ...basePorts, printer })

    const firstBoot = useSettingsStore()
    await firstBoot.hydrateBackendConfig()
    expect(storage.getItem('magicphotobooth.settings.v6')).not.toBeNull()
    expect(firstBoot.lastSettingsError).toContain('Disk temporarily locked')

    // Simulate next app launch once disk is healthy -> migration succeeds cleanly
    failSave = false
    setActivePinia(createPinia())
    const secondBoot = useSettingsStore()
    await secondBoot.hydrateBackendConfig()
    expect(storage.getItem('magicphotobooth.settings.v6')).toBeNull()
    expect(storage.getItem('magicphotobooth.settings.v7')).toContain('Wesele Awaryjne')
    expect(secondBoot.frame4x6DataUrl).toBe(SAMPLE_PNG_DATA_URL)
  })

  it('saves and deletes custom PNG frames via native backend without bloating localStorage', async () => {
    const storage = createMemoryStorage()
    installWindow(storage)

    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    setHardwarePortsForTests(basePorts)

    const settings = useSettingsStore()
    const saved = await settings.setFrameForLayout('portrait_4x6', SAMPLE_PNG_DATA_URL)
    expect(saved).toBe(true)
    expect(settings.frame4x6DataUrl).toBe(SAMPLE_PNG_DATA_URL)
    expect(storage.getItem('magicphotobooth.settings.v7') ?? '').not.toContain(SAMPLE_PNG_BASE64)

    const loaded = await basePorts.printer.loadCustomFrame('4x6')
    expect(loaded).toEqual({ ok: true, value: SAMPLE_PNG_BASE64 })

    const deleted = await settings.setFrameForLayout('portrait_4x6', null)
    expect(deleted).toBe(true)
    expect(settings.frame4x6DataUrl).toBeNull()
    expect(await basePorts.printer.loadCustomFrame('4x6')).toEqual({ ok: true, value: null })
  })

  it('surfaces localStorage QuotaExceededError instead of silently flashing auto-saved', () => {
    const storage = createMemoryStorage({ throwOnSet: true })
    installWindow(storage)
    setHardwarePortsForTests(createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false }))

    const settings = useSettingsStore()
    settings.setCountdownDelayMs(600)

    expect(settings.autoSaveNotice).toBeNull()
    expect(settings.lastSettingsError).toContain('QuotaExceededError')
  })

  it('debounces updateEventName IPC calls and supports immediate commitEventName', async () => {
    const storage = createMemoryStorage()
    installWindow(storage)

    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    const sentNames: string[] = []
    const printer: PrinterPort = {
      ...basePorts.printer,
      async setArchiveEventName(name: string): Promise<Result<ArchivePaths, BackendError>> {
        sentNames.push(name)
        return basePorts.printer.setArchiveEventName(name)
      },
    }
    setHardwarePortsForTests({ ...basePorts, printer })

    const settings = useSettingsStore()
    settings.updateEventName('W')
    settings.updateEventName('We')
    settings.updateEventName('Wesele Ani')
    expect(sentNames).toEqual([])

    await vi.advanceTimersByTimeAsync(700)
    expect(sentNames).toEqual(['Wesele Ani'])

    settings.updateEventName('Wesele Ani i Tomka')
    await settings.commitEventName()
    expect(sentNames).toEqual(['Wesele Ani', 'Wesele Ani i Tomka'])
  })

  it('blocks runStudioTestShot while a guest session is active', async () => {
    const storage = createMemoryStorage()
    installWindow(storage)
    setHardwarePortsForTests(createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false }))

    const settings = useSettingsStore()
    const session = useSessionStore()

    session.startSession('portrait_4x6')
    const shotRes = await settings.runStudioTestShot()
    expect(shotRes).toBe(false)
    expect(settings.lastSettingsError).toContain('sesję gości')

    session.cancelSession()
  })

  it('coalesces overlapping refreshHardwareStatus calls and clears poll errors on recovery', async () => {
    const storage = createMemoryStorage()
    installWindow(storage)

    const basePorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    let statusCalls = 0
    let failFirst = true
    const camera = {
      ...basePorts.camera,
      async checkStatus() {
        statusCalls += 1
        if (failFirst) {
          return err<never, BackendError>({
            kind: 'camera_unreachable',
            message: 'Sidecar offline',
          })
        }
        return basePorts.camera.checkStatus()
      },
    }
    setHardwarePortsForTests({ ...basePorts, camera })

    const settings = useSettingsStore()
    await Promise.all([settings.refreshHardwareStatus(), settings.refreshHardwareStatus()])
    expect(statusCalls).toBe(1)
    expect(settings.lastSettingsError).toBe('Sidecar offline')

    failFirst = false
    await settings.refreshHardwareStatus()
    expect(statusCalls).toBe(2)
    expect(settings.lastSettingsError).toBeNull()
  })

  it('persists and rehydrates dynamic strip & landscape geometry in v7 storage and resets cleanly to defaults', () => {
    const storage = createMemoryStorage()
    installWindow(storage)
    setHardwarePortsForTests(createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false }))

    const settings = useSettingsStore()
    settings.updateStripGeometry({
      aspectRatio: '16:9',
      marginX: 44,
      marginY: 40,
      gap: 28,
      verticalAlign: 'bottom',
    })
    settings.updateLandscapeGeometry({
      aspectRatio: '4:3',
      marginX: 48,
      marginY: 36,
      extraBottomMargin: 180,
      photoAlign: 'left',
    })

    expect(settings.stripVerticalAlign).toBe('bottom')
    expect(settings.stripSheetPlan?.slots[0]?.dest.width).toBe(508)
    expect(settings.landscapeSheetPlan?.aspectRatio).toBe('4:3')
    expect(settings.landscapeSheetPlan?.freeZones.length).toBeGreaterThan(0)

    // Rehydrate on next launch
    setActivePinia(createPinia())
    const rebooted = useSettingsStore()
    expect(rebooted.stripGeometry).toEqual({
      aspectRatio: '16:9',
      marginX: 44,
      marginY: 40,
      gap: 28,
      verticalAlign: 'bottom',
    })
    expect(rebooted.landscapeGeometry).toEqual({
      aspectRatio: '4:3',
      marginX: 48,
      marginY: 36,
      extraBottomMargin: 180,
      photoAlign: 'left',
    })

    rebooted.resetStripGeometry()
    rebooted.resetLandscapeGeometry()
    expect(rebooted.stripSheetPlan?.slots[0]?.dest).toEqual({
      x: 56,
      y: 56,
      width: 532,
      height: 418,
    })
    expect(rebooted.landscapeSheetPlan?.slots[0]?.dest).toEqual({
      x: 0,
      y: 0,
      width: 1844,
      height: 1240,
    })
  })

  it('persists, clamps, and rehydrates configurable countdownSeconds and lookAtLensSeconds', () => {
    const storage = createMemoryStorage()
    installWindow(storage)
    setHardwarePortsForTests(createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false }))

    const settings = useSettingsStore()
    expect(settings.countdownSeconds).toBe(4)
    expect(settings.lookAtLensSeconds).toBe(2)

    settings.setCountdownSeconds(6)
    settings.setLookAtLensSeconds(3)
    expect(settings.countdownSeconds).toBe(6)
    expect(settings.lookAtLensSeconds).toBe(3)

    // Clamping bounds
    settings.setCountdownSeconds(99)
    expect(settings.countdownSeconds).toBe(10)
    settings.setCountdownSeconds(1)
    expect(settings.countdownSeconds).toBe(2)
    settings.setLookAtLensSeconds(99)
    expect(settings.lookAtLensSeconds).toBe(6)
    settings.setLookAtLensSeconds(-5)
    expect(settings.lookAtLensSeconds).toBe(0)

    settings.setCountdownSeconds(5)
    settings.setLookAtLensSeconds(4)

    setActivePinia(createPinia())
    const rebooted = useSettingsStore()
    expect(rebooted.countdownSeconds).toBe(5)
    expect(rebooted.lookAtLensSeconds).toBe(4)
  })
})
