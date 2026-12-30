import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import {
  clampCopies,
  clampCountdownDelayMs,
  DEFAULT_AF_MODE,
  DEFAULT_CALIBRATION_SETTINGS,
  DEFAULT_SLIDESHOW_IDLE_SECONDS,
  DEFAULT_STRIP_VERTICAL_ALIGN,
  getLayoutSpec,
  type CameraAfMode,
  type CameraIsoOption,
  type CameraTvOption,
  type PrintLayout,
  type SlideshowIdleSeconds,
  type StripVerticalAlign,
} from '@/domain/types'
import {
  checkCameraStatus,
  fetchCameraCapturedImage,
  getLastCapturedFilename,
  minimizeCameraWindows,
  setCameraAfMode,
  setCameraIso,
  setCameraTv,
  triggerCameraAutofocus,
  triggerCameraCapture,
  type CameraStatus,
} from '@/services/camera'
import { isTauriRuntime } from '@/services/factories'
import {
  getHotspotStatus,
  regenerateHotspotPassphrase as regenerateHotspotPassphraseService,
  startHotspot,
  stopHotspot,
  updateHotspotConfig,
  type HotspotStatus,
} from '@/services/hotspot'
import {
  clearDiagnosticAlert,
  exitToDesktop,
  getAutostartEnabled,
  getDiagnosticLogs,
  pushDiagnosticLog,
  resolveDiagnosticEntry,
  setAutostartEnabled,
  softRestartCameraBackend,
  type DiagnosticEntry,
} from '@/services/orchestrator'
import {
  getArchivePaths,
  getDirectPrinterStatus,
  getHfpFolders,
  setArchiveEventName,
  setHfpFolders,
  submitPrintSheet,
  type ArchivePaths,
  type DirectPrinterStatus,
  type HfpFolderStatus,
} from '@/services/printer'
import {
  getRemoteServerInfo,
  publishRemoteTestShot,
  regenerateRemoteToken,
  type RemoteServerInfo,
} from '@/services/remote'
import {
  buildFrameVeilOverlay,
  bytesToBase64,
  extractStripSlotOverlays,
  renderPrintSheet,
} from '@/services/sheetRenderer'

const STORAGE_KEY = 'magicphotobooth.settings.v6'
const LEGACY_STORAGE_KEY_V5 = 'magicphotobooth.settings.v5'
const LEGACY_STORAGE_KEY_V4 = 'magicphotobooth.settings.v4'

interface PersistedSettings {
  readonly countdownDelayMs?: number
  readonly selectedLayout?: PrintLayout
  readonly stripVerticalAlign?: StripVerticalAlign
  readonly slideshowIdleSeconds?: SlideshowIdleSeconds
  readonly eventName?: string
  readonly autoPowerOffConfirmed?: boolean
  readonly afMode?: CameraAfMode
  readonly useAutofocus?: boolean
  readonly autoDenoiseEnabled?: boolean
  readonly screenSoftboxEnabled?: boolean
  readonly frame4x6DataUrl?: string | null
  readonly frame2x6DataUrl?: string | null
  readonly frame2x6IsBuiltInMock?: boolean
}

function parsePersistedAfMode(value: unknown): CameraAfMode | undefined {
  return value === 'quick' || value === 'live_face' || value === 'manual' ? value : undefined
}

function parsePersistedStripVerticalAlign(value: unknown): StripVerticalAlign | undefined {
  return value === 'top' || value === 'center' || value === 'bottom' ? value : undefined
}

function parsePersistedSlideshowIdleSeconds(value: unknown): SlideshowIdleSeconds | undefined {
  return value === 0 || value === 30 || value === 60 || value === 120 ? value : undefined
}

function parsePersistedRecord(raw: string, includeDelay: boolean): PersistedSettings {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) return {}
  const rec = parsed as Record<string, unknown>
  return {
    countdownDelayMs:
      includeDelay && typeof rec.countdownDelayMs === 'number' ? rec.countdownDelayMs : undefined,
    selectedLayout:
      rec.selectedLayout === 'portrait_4x6' || rec.selectedLayout === 'strips_2x6'
        ? rec.selectedLayout
        : undefined,
    stripVerticalAlign: parsePersistedStripVerticalAlign(rec.stripVerticalAlign),
    slideshowIdleSeconds: parsePersistedSlideshowIdleSeconds(rec.slideshowIdleSeconds),
    eventName: typeof rec.eventName === 'string' ? rec.eventName : undefined,
    autoPowerOffConfirmed:
      typeof rec.autoPowerOffConfirmed === 'boolean' ? rec.autoPowerOffConfirmed : undefined,
    afMode: parsePersistedAfMode(rec.afMode),
    useAutofocus: typeof rec.useAutofocus === 'boolean' ? rec.useAutofocus : undefined,
    autoDenoiseEnabled:
      typeof rec.autoDenoiseEnabled === 'boolean' ? rec.autoDenoiseEnabled : undefined,
    screenSoftboxEnabled:
      typeof rec.screenSoftboxEnabled === 'boolean' ? rec.screenSoftboxEnabled : undefined,
    frame4x6DataUrl: typeof rec.frame4x6DataUrl === 'string' ? rec.frame4x6DataUrl : null,
    frame2x6DataUrl: typeof rec.frame2x6DataUrl === 'string' ? rec.frame2x6DataUrl : null,
    frame2x6IsBuiltInMock:
      typeof rec.frame2x6IsBuiltInMock === 'boolean' ? rec.frame2x6IsBuiltInMock : undefined,
  }
}

function readPersistedSettings(): PersistedSettings {
  try {
    const rawV6 = window.localStorage.getItem(STORAGE_KEY)
    if (rawV6) {
      return parsePersistedRecord(rawV6, true)
    }
    // One-time migration from v5/v4: preserve frames, event name, layout, strip alignment,
    // slideshow preference, and AF mode while resetting countdownDelayMs from legacy 120 ms
    // to 450 ms (Wariant Y: StopLiveView ~376 ms + OVF shutter ~60 ms).
    const rawLegacy =
      window.localStorage.getItem(LEGACY_STORAGE_KEY_V5) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY_V4)
    if (rawLegacy) {
      const migrated = parsePersistedRecord(rawLegacy, false)
      writePersistedSettings({
        ...migrated,
        countdownDelayMs: DEFAULT_CALIBRATION_SETTINGS.countdownDelayMs,
      })
      return migrated
    }
    return {}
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

function formatShutterSpeed(raw: string): string {
  const trimmed = raw.trim()
  if (
    trimmed.includes('"') ||
    trimmed.toLowerCase().endsWith('s') ||
    trimmed.toLowerCase() === 'bulb'
  ) {
    return trimmed
  }
  return `${trimmed} s`
}

function readImageDimensions(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/**
 * Persisted kiosk configuration, ZERO-GUI hardware telemetry (`DS-RX1`, Canon `:5513`),
 * custom wedding PNG frames (`1240x1844`), event archive folder, and studio test shots.
 */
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
  const stripVerticalAlign = shallowRef<StripVerticalAlign>(
    initial.stripVerticalAlign ?? DEFAULT_STRIP_VERTICAL_ALIGN,
  )
  const slideshowIdleSeconds = shallowRef<SlideshowIdleSeconds>(
    initial.slideshowIdleSeconds ?? DEFAULT_SLIDESHOW_IDLE_SECONDS,
  )
  const eventName = shallowRef<string>(initial.eventName ?? '')
  const autoPowerOffConfirmed = shallowRef<boolean>(initial.autoPowerOffConfirmed ?? false)
  const afMode = shallowRef<CameraAfMode>(
    initial.afMode ?? (initial.useAutofocus === false ? 'manual' : DEFAULT_AF_MODE),
  )
  const useAutofocus = computed<boolean>(() => afMode.value !== 'manual')
  const autoDenoiseEnabled = shallowRef<boolean>(initial.autoDenoiseEnabled ?? true)
  const screenSoftboxEnabled = shallowRef<boolean>(initial.screenSoftboxEnabled ?? true)
  const frame4x6DataUrl = shallowRef<string | null>(initial.frame4x6DataUrl ?? null)
  const frame2x6DataUrl = shallowRef<string | null>(initial.frame2x6DataUrl ?? null)
  const frame2x6IsBuiltInMock = shallowRef<boolean>(initial.frame2x6IsBuiltInMock ?? false)
  const frame4x6VeilUrl = shallowRef<string | null>(null)
  const stripSlotColorUrls = shallowRef<readonly [string, string, string] | null>(null)
  const stripSlotVeilUrls = shallowRef<
    readonly [string | null, string | null, string | null] | null
  >(null)

  const cameraStatus = shallowRef<CameraStatus | null>(null)
  const printerStatus = shallowRef<DirectPrinterStatus | null>(null)
  const hfpStatus = shallowRef<HfpFolderStatus | null>(null)
  const folder4x6 = shallowRef<string>(DEFAULT_CALIBRATION_SETTINGS.folder4x6)
  const folder2x6 = shallowRef<string>(DEFAULT_CALIBRATION_SETTINGS.folder2x6)
  const isSavingFolders = shallowRef<boolean>(false)
  const archivePaths = shallowRef<ArchivePaths | null>(null)
  const remoteInfo = shallowRef<RemoteServerInfo | null>(null)
  const hotspotStatus = shallowRef<HotspotStatus | null>(null)
  const isTogglingHotspot = shallowRef<boolean>(false)
  const autostartEnabled = shallowRef<boolean>(false)
  const diagnosticLogs = shallowRef<readonly DiagnosticEntry[]>([])
  const lastSettingsError = shallowRef<string | null>(null)
  const autoSaveNotice = shallowRef<string | null>(null)

  const testShotPreviewUrl = shallowRef<string | null>(null)
  const testShotInfo = shallowRef<string | null>(null)
  const isRunningTestShot = shallowRef<boolean>(false)
  const isRunningTestPrint = shallowRef<boolean>(false)
  const isRestartingCamera = shallowRef<boolean>(false)
  const isFocusingCamera = shallowRef<boolean>(false)
  const isUpdatingExposure = shallowRef<boolean>(false)

  let autoSaveTimer: number | null = null
  let lastSyncedAfMode: CameraAfMode | null = null
  let frame4x6OverlayGen = 0
  let frame2x6OverlayGen = 0

  async function recomputeFrame4x6Overlays(): Promise<void> {
    const gen = ++frame4x6OverlayGen
    const url = frame4x6DataUrl.value
    if (!url) {
      frame4x6VeilUrl.value = null
      return
    }
    const veil = await buildFrameVeilOverlay(url, 922, 620)
    if (gen !== frame4x6OverlayGen) return
    frame4x6VeilUrl.value = veil
  }

  async function recomputeFrame2x6Overlays(): Promise<void> {
    const gen = ++frame2x6OverlayGen
    const url = frame2x6DataUrl.value
    if (!url) {
      stripSlotColorUrls.value = null
      stripSlotVeilUrls.value = null
      return
    }
    const overlays = await extractStripSlotOverlays(url, stripVerticalAlign.value)
    if (gen !== frame2x6OverlayGen) return
    if (!overlays) {
      stripSlotColorUrls.value = null
      stripSlotVeilUrls.value = null
      return
    }
    stripSlotColorUrls.value = overlays.colorUrls
    stripSlotVeilUrls.value = overlays.veilUrls
  }

  if (frame4x6DataUrl.value) {
    void recomputeFrame4x6Overlays()
  }
  if (frame2x6DataUrl.value) {
    void recomputeFrame2x6Overlays()
  }

  const activeLayoutSpec = computed(() => getLayoutSpec(selectedLayout.value))
  const isCameraConnected = computed(() => cameraStatus.value?.connected ?? false)
  const isPrinterReady = computed(() => printerStatus.value?.ready ?? false)
  const isActiveHfpFolderReady = computed(() => isPrinterReady.value)
  const activeFrameDataUrl = computed(() =>
    selectedLayout.value === 'portrait_4x6' ? frame4x6DataUrl.value : frame2x6DataUrl.value,
  )
  const totalPhysicalPieces = computed(
    () => copies.value * activeLayoutSpec.value.physicalPiecesPerSheet,
  )

  function flashAutoSaved(label = 'Zapisano automatycznie'): void {
    autoSaveNotice.value = label
    if (autoSaveTimer !== null) {
      window.clearTimeout(autoSaveTimer)
    }
    autoSaveTimer = window.setTimeout(() => {
      autoSaveNotice.value = null
      autoSaveTimer = null
    }, 2200)
  }

  function persist(showNotice = false): void {
    writePersistedSettings({
      countdownDelayMs: countdownDelayMs.value,
      selectedLayout: selectedLayout.value,
      stripVerticalAlign: stripVerticalAlign.value,
      slideshowIdleSeconds: slideshowIdleSeconds.value,
      eventName: eventName.value,
      autoPowerOffConfirmed: autoPowerOffConfirmed.value,
      afMode: afMode.value,
      useAutofocus: useAutofocus.value,
      autoDenoiseEnabled: autoDenoiseEnabled.value,
      screenSoftboxEnabled: screenSoftboxEnabled.value,
      frame4x6DataUrl: frame4x6DataUrl.value,
      frame2x6DataUrl: frame2x6DataUrl.value,
      frame2x6IsBuiltInMock: frame2x6IsBuiltInMock.value,
    })
    if (showNotice) {
      flashAutoSaved()
    }
  }

  function setCountdownDelayMs(ms: number): void {
    countdownDelayMs.value = clampCountdownDelayMs(ms)
    persist(true)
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

  function setStripVerticalAlign(align: StripVerticalAlign): void {
    if (stripVerticalAlign.value === align) return
    stripVerticalAlign.value = align
    persist(true)
    if (frame2x6IsBuiltInMock.value && frame2x6DataUrl.value) {
      void loadMockFrameForLayout('strips_2x6')
    } else {
      void recomputeFrame2x6Overlays()
    }
  }

  function setSlideshowIdleSeconds(seconds: SlideshowIdleSeconds): void {
    if (slideshowIdleSeconds.value === seconds) return
    slideshowIdleSeconds.value = seconds
    persist(true)
  }

  function setAutoDenoiseEnabled(enabled: boolean): void {
    autoDenoiseEnabled.value = enabled
    persist(true)
  }

  function setScreenSoftboxEnabled(enabled: boolean): void {
    screenSoftboxEnabled.value = enabled
    persist(true)
  }

  async function setAfMode(mode: CameraAfMode): Promise<void> {
    afMode.value = mode
    persist(true)
    const res = await setCameraAfMode(mode)
    lastSyncedAfMode = res.ok ? mode : null
    if (!res.ok) {
      lastSettingsError.value = res.error.message
    } else {
      lastSettingsError.value = null
    }
    const statusRes = await checkCameraStatus()
    if (statusRes.ok) {
      cameraStatus.value = statusRes.value
    }
  }

  function setUseAutofocus(enabled: boolean): void {
    void setAfMode(enabled ? 'quick' : 'manual')
  }

  async function applyCameraTv(tv: CameraTvOption): Promise<boolean> {
    if (isUpdatingExposure.value) return false
    isUpdatingExposure.value = true
    lastSettingsError.value = null
    try {
      const res = await setCameraTv(tv)
      if (!res.ok) {
        lastSettingsError.value = res.error.message
        return false
      }
      flashAutoSaved(`Ustawiono migawkę ${res.value} s`)
      return true
    } finally {
      const statusRes = await checkCameraStatus()
      if (statusRes.ok) {
        cameraStatus.value = statusRes.value
      }
      isUpdatingExposure.value = false
    }
  }

  async function applyCameraIso(iso: CameraIsoOption): Promise<boolean> {
    if (isUpdatingExposure.value) return false
    isUpdatingExposure.value = true
    lastSettingsError.value = null
    try {
      const res = await setCameraIso(iso)
      if (!res.ok) {
        lastSettingsError.value = res.error.message
        return false
      }
      flashAutoSaved(res.value === 'auto' ? 'Ustawiono ISO Auto' : `Ustawiono ISO ${res.value}`)
      return true
    } finally {
      const statusRes = await checkCameraStatus()
      if (statusRes.ok) {
        cameraStatus.value = statusRes.value
      }
      isUpdatingExposure.value = false
    }
  }

  async function runCameraAutofocus(): Promise<boolean> {
    if (isFocusingCamera.value) return false
    isFocusingCamera.value = true
    lastSettingsError.value = null
    try {
      const res = await triggerCameraAutofocus()
      if (!res.ok) {
        lastSettingsError.value = res.error.message
        return false
      }
      flashAutoSaved('Ustawiono ostrość (AF)')
      return true
    } finally {
      isFocusingCamera.value = false
      const statusRes = await checkCameraStatus()
      if (statusRes.ok) {
        cameraStatus.value = statusRes.value
      }
    }
  }

  async function loadMockFrameForLayout(layout: PrintLayout): Promise<boolean> {
    const cacheBust = Date.now()
    const candidatePaths =
      layout === 'portrait_4x6'
        ? [`/frames/mock-wedding-4x6.png?v=${cacheBust}`]
        : [
            `/frames/mock-wedding-2x6-${stripVerticalAlign.value}.png?v=${cacheBust}`,
            `/frames/mock-wedding-2x6.png?v=${cacheBust}`,
          ]
    try {
      let response: Response | null = null
      for (const candidate of candidatePaths) {
        const res = await fetch(candidate)
        if (res.ok) {
          response = res
          break
        }
      }
      if (!response) {
        lastSettingsError.value = 'Nie udało się załadować ramki mock (404)'
        return false
      }
      const blob = await response.blob()
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result)
          else reject(new Error('Niepoprawny odczyt pliku PNG'))
        }
        reader.onerror = () => reject(new Error('Błąd odczytu ramki mock'))
        reader.readAsDataURL(blob)
      })
      setFrameForLayout(layout, dataUrl, true)
      return true
    } catch (err) {
      lastSettingsError.value =
        err instanceof Error ? err.message : 'Nie udało się załadować ramki mock'
      return false
    }
  }

  function setAutoPowerOffConfirmed(confirmed: boolean): void {
    autoPowerOffConfirmed.value = confirmed
    persist(true)
  }

  function setFrameForLayout(
    layout: PrintLayout,
    dataUrl: string | null,
    isBuiltInMock = false,
  ): void {
    if (layout === 'portrait_4x6') {
      frame4x6DataUrl.value = dataUrl
      void recomputeFrame4x6Overlays()
    } else {
      frame2x6DataUrl.value = dataUrl
      frame2x6IsBuiltInMock.value = dataUrl !== null && isBuiltInMock
      void recomputeFrame2x6Overlays()
    }
    persist(true)
  }

  function getFrameForLayout(layout: PrintLayout): string | null {
    return layout === 'portrait_4x6' ? frame4x6DataUrl.value : frame2x6DataUrl.value
  }

  async function updateEventName(nextName: string): Promise<void> {
    eventName.value = nextName
    persist(true)
    const res = await setArchiveEventName(nextName)
    if (res.ok) {
      archivePaths.value = res.value
    }
  }

  async function saveHfpFolders(next4x6: string, next2x6: string): Promise<boolean> {
    isSavingFolders.value = true
    const res = await setHfpFolders(next4x6, next2x6)
    isSavingFolders.value = false
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }
    hfpStatus.value = res.value
    folder4x6.value = res.value.folder4x6
    folder2x6.value = res.value.folder2x6
    return true
  }

  async function hydrateBackendConfig(): Promise<void> {
    const targetAfMode = afMode.value
    void recomputeFrame4x6Overlays()
    void recomputeFrame2x6Overlays()
    const [archRes, autoRes, hfpRes, afRes] = await Promise.all([
      setArchiveEventName(eventName.value),
      getAutostartEnabled(),
      getHfpFolders(),
      setCameraAfMode(targetAfMode),
    ])
    if (archRes.ok) {
      archivePaths.value = archRes.value
    }
    if (autoRes.ok) {
      autostartEnabled.value = autoRes.value
    }
    if (hfpRes.ok) {
      hfpStatus.value = hfpRes.value
    }
    if (afRes.ok) {
      lastSyncedAfMode = targetAfMode
    }
  }

  async function refreshHardwareStatus(): Promise<void> {
    // Fetch hotspot status strictly BEFORE remote server info so backend synchronizes
    // preferred SoftAP adapter IP before computing pilot URLs / QR codes.
    const hotspotThenRemote = (async () => {
      const hotspotRes = await getHotspotStatus()
      const remoteRes = await getRemoteServerInfo()
      return [hotspotRes, remoteRes] as const
    })()

    const [camRes, prnRes, [hotspotRes, remoteRes], archRes] = await Promise.all([
      checkCameraStatus(),
      getDirectPrinterStatus(),
      hotspotThenRemote,
      archivePaths.value ? Promise.resolve(null) : getArchivePaths(),
    ])

    if (camRes.ok) {
      cameraStatus.value = camRes.value
      if (!camRes.value.connected) {
        lastSyncedAfMode = null
      } else if (lastSyncedAfMode !== afMode.value) {
        const targetMode = afMode.value
        const syncRes = await setCameraAfMode(targetMode)
        if (syncRes.ok) {
          lastSyncedAfMode = targetMode
        }
      }
    } else {
      lastSyncedAfMode = null
      cameraStatus.value = {
        connected: false,
        baseUrl: cameraStatus.value?.baseUrl ?? 'http://127.0.0.1:5513',
        lastCaptured: null,
      }
      lastSettingsError.value = camRes.error.message
    }

    if (prnRes.ok) {
      printerStatus.value = prnRes.value
    } else {
      printerStatus.value = {
        queueName: printerStatus.value?.queueName ?? 'DS-RX1',
        found: false,
        ready: false,
        isOffline: true,
        isInError: true,
        isOutOfPaper: false,
        isPaperJammed: false,
        isDoorOpened: false,
        jobs: 0,
        detail: prnRes.error.message,
      }
      lastSettingsError.value = prnRes.error.message
    }

    if (remoteRes.ok) {
      remoteInfo.value = remoteRes.value
    } else {
      remoteInfo.value = {
        active: false,
        lanAvailable: false,
        port: remoteInfo.value?.port ?? 3000,
        url: '',
        operatorUrl: '',
        token: '',
        error: remoteRes.error.message,
        httpsActive: false,
        httpsPort: remoteInfo.value?.httpsPort ?? 3443,
        httpsHostname: remoteInfo.value?.httpsHostname ?? 'fotobudka.local',
        httpsUrl: '',
        httpsOperatorUrl: '',
        httpsIpOperatorUrl: '',
        caSetupUrl: '',
        caCertUrl: '',
        mdnsActive: false,
        httpsError: remoteRes.error.message,
      }
    }

    if (hotspotRes.ok) {
      hotspotStatus.value = hotspotRes.value
    } else {
      hotspotStatus.value = {
        state: 'error',
        active: false,
        ssid: hotspotStatus.value?.ssid ?? 'DIRECT-MM-Fotobudka',
        passphrase: hotspotStatus.value?.passphrase ?? '',
        wifiQrPayload: hotspotStatus.value?.wifiQrPayload ?? '',
        adapterIp: null,
        expectedIp: hotspotStatus.value?.expectedIp ?? '192.168.137.1',
        connectedClients: 0,
        autoStart: hotspotStatus.value?.autoStart ?? false,
        error: hotspotRes.error.message,
      }
    }

    if (archRes && archRes.ok) {
      archivePaths.value = archRes.value
    }
  }

  async function refreshDiagnostics(): Promise<void> {
    const res = await getDiagnosticLogs()
    if (res.ok) {
      diagnosticLogs.value = res.value
    }
  }

  async function resolveDiagnostic(id: string): Promise<boolean> {
    lastSettingsError.value = null
    const res = await resolveDiagnosticEntry(id)
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }
    await refreshDiagnostics()
    return res.value
  }

  async function clearAlert(): Promise<void> {
    await clearDiagnosticAlert()
  }

  async function regeneratePilotQr(): Promise<void> {
    const res = await regenerateRemoteToken()
    if (res.ok) {
      remoteInfo.value = res.value
      flashAutoSaved('Wygenerowano nowy kod QR')
    }
  }

  async function toggleHotspot(enable: boolean): Promise<boolean> {
    if (isTogglingHotspot.value) return false
    isTogglingHotspot.value = true
    lastSettingsError.value = null
    try {
      const res = enable ? await startHotspot() : await stopHotspot()
      if (!res.ok) {
        lastSettingsError.value = res.error.message
        await refreshHardwareStatus()
        return false
      }
      hotspotStatus.value = res.value
      if (res.value.error) {
        lastSettingsError.value = res.value.error
      } else {
        flashAutoSaved(
          res.value.active ? 'Uruchomiono hotspot Wi-Fi laptopa' : 'Wyłączono hotspot Wi-Fi',
        )
      }
      await refreshHardwareStatus()
      return res.value.active === enable
    } finally {
      isTogglingHotspot.value = false
    }
  }

  async function toggleHotspotAutoStart(enabled: boolean): Promise<boolean> {
    lastSettingsError.value = null
    const res = await updateHotspotConfig({ autoStart: enabled })
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }
    hotspotStatus.value = res.value
    if (res.value.error) {
      lastSettingsError.value = res.value.error
      return false
    }
    flashAutoSaved(
      res.value.autoStart
        ? 'Hotspot będzie uruchamiany przy starcie'
        : 'Wyłączono autostart hotspota',
    )
    return true
  }

  async function regenerateHotspotPassphrase(): Promise<boolean> {
    lastSettingsError.value = null
    const res = await regenerateHotspotPassphraseService()
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }
    hotspotStatus.value = res.value
    if (res.value.error) {
      lastSettingsError.value = res.value.error
      return false
    }
    flashAutoSaved('Wygenerowano nowe hasło hotspota')
    return true
  }

  async function toggleAutostart(enabled: boolean): Promise<void> {
    lastSettingsError.value = null
    const res = await setAutostartEnabled(enabled)
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return
    }
    autostartEnabled.value = res.value
    flashAutoSaved(res.value ? 'Włączono autostart Windows' : 'Wyłączono autostart Windows')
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

  async function softRestartCamera(): Promise<boolean> {
    isRestartingCamera.value = true
    lastSettingsError.value = null
    const res = await softRestartCameraBackend()
    isRestartingCamera.value = false
    lastSyncedAfMode = null
    await refreshHardwareStatus()
    await refreshDiagnostics()
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return false
    }
    flashAutoSaved(res.value.detail)
    return res.value.dccReachable
  }

  async function quitToWindowsDesktop(): Promise<void> {
    lastSettingsError.value = null
    const res = await exitToDesktop()
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return
    }
    if (!isTauriRuntime()) {
      flashAutoSaved('Zwolniono kamerę · w przeglądarce zamknij kartę (Ctrl+W)')
    }
  }

  /**
   * Takes a single live studio test photo (Chmurka 5-1), displays the actual photo +
   * resolution in OperatorDrawer, AND publishes it to the phone pilot for light/frame inspection.
   */
  async function runStudioTestShot(): Promise<boolean> {
    if (isRunningTestShot.value) return false
    isRunningTestShot.value = true
    lastSettingsError.value = null
    testShotInfo.value = 'Wyzwalanie aparatu…'

    let statusRefreshed = false

    try {
      if (useAutofocus.value) {
        testShotInfo.value = 'Ustawianie ostrości (AF)…'
        const afRes = await triggerCameraAutofocus()
        if (!afRes.ok) {
          void pushDiagnosticLog(
            'warn',
            'test-shot',
            `Autofokus przed zdjęciem próbnym nie powiódł się: ${afRes.error.message}`,
          )
        }
      }

      testShotInfo.value = 'Wyzwalanie aparatu…'
      const capRes = await triggerCameraCapture(false)
      if (!capRes.ok) {
        lastSettingsError.value = capRes.error.message
        testShotInfo.value = 'Nie udało się wyzwolić migawki'
        void pushDiagnosticLog('error', 'test-shot', capRes.error.message)
        return false
      }

      const directName = capRes.value.trim()
      let capturedName: string | null =
        directName.length > 0 && directName !== '-' && directName !== '?' ? directName : null
      if (!capturedName) {
        const lastRes = await getLastCapturedFilename()
        if (lastRes.ok) {
          const fallbackName = lastRes.value.trim()
          if (fallbackName.length > 0 && fallbackName !== '-' && fallbackName !== '?') {
            capturedName = fallbackName
          }
        }
      }

      if (!capturedName) {
        const msg = 'Aparat nie zwrócił nazwy próbnego zdjęcia'
        lastSettingsError.value = msg
        testShotInfo.value = msg
        void pushDiagnosticLog('error', 'test-shot', msg)
        return false
      }

      const imgRes = await fetchCameraCapturedImage(capturedName, autoDenoiseEnabled.value)
      if (!imgRes.ok) {
        lastSettingsError.value = imgRes.error.message
        testShotInfo.value = 'Nie udało się pobrać pliku zdjęcia'
        void pushDiagnosticLog('error', 'test-shot', imgRes.error.message)
        return false
      }

      const bytes = new Uint8Array(imgRes.value)
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
      const prevUrl = testShotPreviewUrl.value
      testShotPreviewUrl.value = blobUrl
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl)
      }

      await refreshHardwareStatus()
      statusRefreshed = true

      const cam = cameraStatus.value
      const exposureParts: string[] = []
      if (cam?.shutterSpeed) {
        exposureParts.push(formatShutterSpeed(cam.shutterSpeed))
        if (cam.aperture) {
          exposureParts.push(cam.aperture)
        }
        if (typeof cam.iso === 'number' && Number.isFinite(cam.iso)) {
          exposureParts.push(`ISO ${cam.iso}`)
        }
      }
      const exposureSuffix = exposureParts.length > 0 ? ` · ${exposureParts.join(' ')}` : ''

      const dims = await readImageDimensions(blobUrl)
      const sizeKb = Math.round(bytes.byteLength / 1024)
      const baseLabel = dims
        ? `${capturedName} · ${dims.width}×${dims.height} px · ${sizeKb} KB`
        : `${capturedName} · ${sizeKb} KB`
      const label = `${baseLabel}${exposureSuffix}`
      testShotInfo.value = label

      await publishRemoteTestShot(bytesToBase64(bytes), label)
      void pushDiagnosticLog('info', 'test-shot', `Próbne zdjęcie OK: ${label}`)
      return true
    } finally {
      isRunningTestShot.value = false
      if (!statusRefreshed) {
        void refreshHardwareStatus()
      }
    }
  }

  /** Prints 1 calibration/test sheet using the latest test shot + active custom PNG frame. */
  async function runStudioTestPrint(): Promise<boolean> {
    if (isRunningTestPrint.value) return false
    if (!testShotPreviewUrl.value) {
      const okShot = await runStudioTestShot()
      if (!okShot || !testShotPreviewUrl.value) return false
    }

    isRunningTestPrint.value = true
    lastSettingsError.value = null
    try {
      const layout = selectedLayout.value
      const needed = getLayoutSpec(layout).shotCount
      const urls = Array.from({ length: needed }, () => testShotPreviewUrl.value as string)
      const composed = await renderPrintSheet(
        layout,
        urls,
        getFrameForLayout(layout),
        stripVerticalAlign.value,
      )
      if (!composed.ok) {
        lastSettingsError.value = composed.error
        void pushDiagnosticLog('error', 'test-print', composed.error)
        return false
      }
      URL.revokeObjectURL(composed.value.previewUrl)

      const printRes = await submitPrintSheet({
        layout,
        copies: 1,
        sheetJpegBase64: composed.value.jpegBase64,
      })
      if (!printRes.ok) {
        lastSettingsError.value = printRes.error.message
        void pushDiagnosticLog('error', 'test-print', printRes.error.message)
        return false
      }

      flashAutoSaved('Wysłano 1 próbny wydruk do DS-RX1')
      return true
    } finally {
      isRunningTestPrint.value = false
      void refreshHardwareStatus()
    }
  }

  return {
    countdownDelayMs,
    countdownSeconds,
    copies,
    selectedLayout,
    stripVerticalAlign,
    slideshowIdleSeconds,
    eventName,
    autoPowerOffConfirmed,
    afMode,
    useAutofocus,
    autoDenoiseEnabled,
    screenSoftboxEnabled,
    frame4x6DataUrl,
    frame2x6DataUrl,
    frame4x6VeilUrl,
    stripSlotColorUrls,
    stripSlotVeilUrls,
    cameraStatus,
    printerStatus,
    hfpStatus,
    folder4x6,
    folder2x6,
    isSavingFolders,
    archivePaths,
    remoteInfo,
    hotspotStatus,
    isTogglingHotspot,
    autostartEnabled,
    diagnosticLogs,
    lastSettingsError,
    autoSaveNotice,
    testShotPreviewUrl,
    testShotInfo,
    isRunningTestShot,
    isRunningTestPrint,
    isRestartingCamera,
    isFocusingCamera,
    isUpdatingExposure,
    activeLayoutSpec,
    isCameraConnected,
    isPrinterReady,
    isActiveHfpFolderReady,
    activeFrameDataUrl,
    totalPhysicalPieces,
    setCountdownDelayMs,
    adjustCountdownDelay,
    setCopies,
    incrementCopies,
    decrementCopies,
    setSelectedLayout,
    setStripVerticalAlign,
    setSlideshowIdleSeconds,
    setAutoDenoiseEnabled,
    setScreenSoftboxEnabled,
    setAutoPowerOffConfirmed,
    setAfMode,
    setUseAutofocus,
    applyCameraTv,
    applyCameraIso,
    runCameraAutofocus,
    loadMockFrameForLayout,
    setFrameForLayout,
    getFrameForLayout,
    updateEventName,
    hydrateBackendConfig,
    hydrateBackendFolders: hydrateBackendConfig,
    saveHfpFolders,
    refreshHardwareStatus,
    refreshDiagnostics,
    resolveDiagnostic,
    clearAlert,
    regeneratePilotQr,
    toggleHotspot,
    toggleHotspotAutoStart,
    regenerateHotspotPassphrase,
    toggleAutostart,
    minimizeCameraApp,
    softRestartCamera,
    quitToWindowsDesktop,
    runStudioTestShot,
    runStudioTestPrint,
  }
})
