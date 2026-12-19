import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import {
  clampCopies,
  clampCountdownDelayMs,
  DEFAULT_CALIBRATION_SETTINGS,
  getLayoutSpec,
  type PrintLayout,
} from '@/domain/types'
import {
  checkCameraStatus,
  minimizeCameraWindows,
  type CameraStatus,
} from '@/services/camera'
import {
  getHfpFolders,
  setHfpFolders,
  type HfpFolderStatus,
} from '@/services/printer'
import {
  getRemoteServerInfo,
  type RemoteServerInfo,
} from '@/services/remote'

const STORAGE_KEY = 'magicphotobooth.settings.v1'

interface PersistedSettings {
  readonly countdownDelayMs?: number
  readonly selectedLayout?: PrintLayout
  readonly folder4x6?: string
  readonly folder2x6?: string
}

function readPersistedSettings(): PersistedSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const rec = parsed as Record<string, unknown>
    return {
      countdownDelayMs:
        typeof rec.countdownDelayMs === 'number' ? rec.countdownDelayMs : undefined,
      selectedLayout:
        rec.selectedLayout === 'portrait_4x6' || rec.selectedLayout === 'strips_2x6'
          ? rec.selectedLayout
          : undefined,
      folder4x6: typeof rec.folder4x6 === 'string' ? rec.folder4x6 : undefined,
      folder2x6: typeof rec.folder2x6 === 'string' ? rec.folder2x6 : undefined,
    }
  } catch {
    return {}
  }
}

function writePersistedSettings(settings: PersistedSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Ignore storage quota errors in restricted WebView contexts.
  }
}

/** Persisted kiosk configuration and live hardware telemetry (Pinia Setup Store). */
export const useSettingsStore = defineStore('settings', () => {
  const initial = readPersistedSettings()

  const countdownDelayMs = shallowRef<number>(
    clampCountdownDelayMs(
      initial.countdownDelayMs ?? DEFAULT_CALIBRATION_SETTINGS.countdownDelayMs,
    ),
  )
  const countdownSeconds = shallowRef<number>(DEFAULT_CALIBRATION_SETTINGS.countdownSeconds)
  const copies = shallowRef<number>(DEFAULT_CALIBRATION_SETTINGS.copies)
  const selectedLayout = shallowRef<PrintLayout>(
    initial.selectedLayout ?? DEFAULT_CALIBRATION_SETTINGS.selectedLayout,
  )
  const folder4x6 = shallowRef<string>(
    initial.folder4x6 ?? DEFAULT_CALIBRATION_SETTINGS.folder4x6,
  )
  const folder2x6 = shallowRef<string>(
    initial.folder2x6 ?? DEFAULT_CALIBRATION_SETTINGS.folder2x6,
  )

  const cameraStatus = shallowRef<CameraStatus | null>(null)
  const hfpStatus = shallowRef<HfpFolderStatus | null>(null)
  const remoteInfo = shallowRef<RemoteServerInfo | null>(null)
  const lastSettingsError = shallowRef<string | null>(null)
  const isSavingFolders = shallowRef<boolean>(false)

  const activeLayoutSpec = computed(() => getLayoutSpec(selectedLayout.value))
  const isCameraConnected = computed(() => cameraStatus.value?.connected ?? false)
  const isActiveHfpFolderReady = computed(() => {
    if (!hfpStatus.value) return false
    return selectedLayout.value === 'portrait_4x6'
      ? hfpStatus.value.folder4x6Ready
      : hfpStatus.value.folder2x6Ready
  })
  const totalPhysicalPieces = computed(
    () => copies.value * activeLayoutSpec.value.physicalPiecesPerSheet,
  )

  function persist(): void {
    writePersistedSettings({
      countdownDelayMs: countdownDelayMs.value,
      selectedLayout: selectedLayout.value,
      folder4x6: folder4x6.value,
      folder2x6: folder2x6.value,
    })
  }

  function setCountdownDelayMs(ms: number): void {
    countdownDelayMs.value = clampCountdownDelayMs(ms)
    persist()
  }

  function adjustCountdownDelay(deltaMs: number): void {
    setCountdownDelayMs(countdownDelayMs.value + deltaMs)
  }

  function setCopies(nextCopies: number): void {
    copies.value = clampCopies(nextCopies)
  }

  function incrementCopies(): void {
    setCopies(copies.value + 1)
  }

  function decrementCopies(): void {
    setCopies(copies.value - 1)
  }

  function setSelectedLayout(layout: PrintLayout): void {
    selectedLayout.value = layout
    persist()
  }

  /** Pushes persisted operator HFP folder paths into Rust before polling hardware status. */
  async function hydrateBackendFolders(): Promise<void> {
    const f4 = folder4x6.value.trim()
    const f2 = folder2x6.value.trim()
    if (!f4 || !f2) return
    const res = await setHfpFolders(f4, f2)
    if (res.ok) {
      hfpStatus.value = res.value
      folder4x6.value = res.value.folder4x6
      folder2x6.value = res.value.folder2x6
    }
  }

  async function refreshHardwareStatus(): Promise<void> {
    const [camRes, hfpRes, remoteRes] = await Promise.all([
      checkCameraStatus(),
      getHfpFolders(),
      getRemoteServerInfo(),
    ])

    if (camRes.ok) {
      cameraStatus.value = camRes.value
    }
    if (hfpRes.ok) {
      hfpStatus.value = hfpRes.value
      folder4x6.value = hfpRes.value.folder4x6
      folder2x6.value = hfpRes.value.folder2x6
    }
    if (remoteRes.ok) {
      remoteInfo.value = remoteRes.value
    }
  }

  async function saveHfpFolders(next4x6: string, next2x6: string): Promise<boolean> {
    isSavingFolders.value = true
    lastSettingsError.value = null
    const res = await setHfpFolders(next4x6, next2x6)
    isSavingFolders.value = false

    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }

    hfpStatus.value = res.value
    folder4x6.value = res.value.folder4x6
    folder2x6.value = res.value.folder2x6
    persist()
    return true
  }

  async function minimizeCameraApp(): Promise<boolean> {
    lastSettingsError.value = null
    const res = await minimizeCameraWindows()
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }
    return true
  }

  return {
    countdownDelayMs,
    countdownSeconds,
    copies,
    selectedLayout,
    folder4x6,
    folder2x6,
    cameraStatus,
    hfpStatus,
    remoteInfo,
    lastSettingsError,
    isSavingFolders,
    activeLayoutSpec,
    isCameraConnected,
    isActiveHfpFolderReady,
    totalPhysicalPieces,
    setCountdownDelayMs,
    adjustCountdownDelay,
    setCopies,
    incrementCopies,
    decrementCopies,
    setSelectedLayout,
    hydrateBackendFolders,
    refreshHardwareStatus,
    saveHfpFolders,
    minimizeCameraApp,
  }
})
