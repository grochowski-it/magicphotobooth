import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { buildSheetPlan, type SheetPlan } from '@/domain/compositor'
import {
  clampCopies,
  clampCountdownDelayMs,
  clampCountdownSeconds,
  clampLookAtLensSeconds,
  DEFAULT_AF_MODE,
  DEFAULT_CALIBRATION_SETTINGS,
  DEFAULT_LANDSCAPE_GEOMETRY,
  DEFAULT_LOOK_AT_LENS_SECONDS,
  DEFAULT_SLIDESHOW_IDLE_SECONDS,
  DEFAULT_STRIP_GEOMETRY,
  getLayoutSpec,
  normalizeLandscapeGeometry,
  normalizeStripGeometry,
  type CameraAfMode,
  type CameraEvOption,
  type CameraIsoOption,
  type CameraTvOption,
  type LandscapeGeometryConfig,
  type PrintLayout,
  type SheetGeometryConfig,
  type SlideshowIdleSeconds,
  type StripGeometryConfig,
  type StripVerticalAlign,
} from '@/domain/types'
import {
  checkCameraStatus,
  fetchCameraCapturedImage,
  getLastCapturedFilename,
  setCameraAfMode,
  setCameraEv,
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
  deleteCustomFrame,
  getArchivePaths,
  getDirectPrinterStatus,
  loadCustomFrame,
  saveCustomFrame,
  setArchiveEventName,
  submitPrintSheet,
  type ArchivePaths,
  type CustomFrameSlot,
  type DirectPrinterStatus,
} from '@/services/printer'
import {
  getRemoteServerInfo,
  publishRemoteTestShot,
  regenerateRemoteToken,
  type RemoteServerInfo,
} from '@/services/remote'
import {
  bytesToBase64,
  extractLandscapeSlotOverlay,
  extractStripSlotOverlays,
  normalizeStripFrameUpload,
  renderPrintSheet,
} from '@/services/sheetRenderer'
import { useSessionStore } from '@/stores/session'

const STORAGE_KEY = 'magicphotobooth.settings.v7'
const LEGACY_STORAGE_KEYS = [
  'magicphotobooth.settings.v6',
  'magicphotobooth.settings.v5',
  'magicphotobooth.settings.v4',
] as const

const MAX_CUSTOM_FRAME_BYTES = 25 * 1024 * 1024
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'
const EVENT_NAME_DEBOUNCE_MS = 700

/** Lightweight metadata stored in localStorage (custom PNG frames live on disk via Tauri archive). */
interface PersistedSettings {
  readonly countdownDelayMs?: number
  readonly countdownSeconds?: number
  readonly lookAtLensSeconds?: number
  readonly selectedLayout?: PrintLayout
  readonly stripVerticalAlign?: StripVerticalAlign
  readonly stripGeometry?: Partial<StripGeometryConfig>
  readonly landscapeGeometry?: Partial<LandscapeGeometryConfig>
  readonly slideshowIdleSeconds?: SlideshowIdleSeconds
  readonly eventName?: string
  readonly autoPowerOffConfirmed?: boolean
  readonly frame2x6IsBuiltInMock?: boolean
}

interface LegacyPersistedFrames {
  readonly frame4x6DataUrl: string | null
  readonly frame2x6DataUrl: string | null
}

interface InitialReadResult {
  readonly settings: PersistedSettings
  readonly legacyFrames: LegacyPersistedFrames | null
  readonly hasLegacyKeys: boolean
}

function parsePersistedStripVerticalAlign(value: unknown): StripVerticalAlign | undefined {
  return value === 'top' || value === 'center' || value === 'bottom' ? value : undefined
}

function parsePersistedSlideshowIdleSeconds(value: unknown): SlideshowIdleSeconds | undefined {
  return value === 0 || value === 30 || value === 60 || value === 120 ? value : undefined
}

function parsePersistedStripGeometry(
  value: unknown,
  legacyAlign: StripVerticalAlign | undefined,
): StripGeometryConfig | undefined {
  if (typeof value === 'object' && value !== null) {
    return normalizeStripGeometry(value as Partial<StripGeometryConfig>)
  }
  if (legacyAlign) {
    return normalizeStripGeometry({ ...DEFAULT_STRIP_GEOMETRY, verticalAlign: legacyAlign })
  }
  return undefined
}

function parsePersistedLandscapeGeometry(value: unknown): LandscapeGeometryConfig | undefined {
  if (typeof value === 'object' && value !== null) {
    return normalizeLandscapeGeometry(value as Partial<LandscapeGeometryConfig>)
  }
  return undefined
}

function parsePersistedRecord(
  raw: string,
  includeDelay: boolean,
): { readonly settings: PersistedSettings; readonly legacyFrames: LegacyPersistedFrames } {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) {
    return { settings: {}, legacyFrames: { frame4x6DataUrl: null, frame2x6DataUrl: null } }
  }
  const rec = parsed as Record<string, unknown>
  const legacyAlign = parsePersistedStripVerticalAlign(rec.stripVerticalAlign)
  const stripGeometry = parsePersistedStripGeometry(rec.stripGeometry, legacyAlign)
  const landscapeGeometry = parsePersistedLandscapeGeometry(rec.landscapeGeometry)
  return {
    settings: {
      countdownDelayMs:
        includeDelay && typeof rec.countdownDelayMs === 'number' ? rec.countdownDelayMs : undefined,
      countdownSeconds:
        typeof rec.countdownSeconds === 'number' ? rec.countdownSeconds : undefined,
      lookAtLensSeconds:
        typeof rec.lookAtLensSeconds === 'number' ? rec.lookAtLensSeconds : undefined,
      selectedLayout:
        rec.selectedLayout === 'portrait_4x6' || rec.selectedLayout === 'strips_2x6'
          ? rec.selectedLayout
          : undefined,
      stripVerticalAlign: stripGeometry?.verticalAlign ?? legacyAlign,
      stripGeometry,
      landscapeGeometry,
      slideshowIdleSeconds: parsePersistedSlideshowIdleSeconds(rec.slideshowIdleSeconds),
      eventName: typeof rec.eventName === 'string' ? rec.eventName : undefined,
      autoPowerOffConfirmed:
        typeof rec.autoPowerOffConfirmed === 'boolean' ? rec.autoPowerOffConfirmed : undefined,
      frame2x6IsBuiltInMock:
        typeof rec.frame2x6IsBuiltInMock === 'boolean' ? rec.frame2x6IsBuiltInMock : undefined,
    },
    legacyFrames: {
      frame4x6DataUrl:
        typeof rec.frame4x6DataUrl === 'string' && rec.frame4x6DataUrl.length > 0
          ? rec.frame4x6DataUrl
          : null,
      frame2x6DataUrl:
        typeof rec.frame2x6DataUrl === 'string' && rec.frame2x6DataUrl.length > 0
          ? rec.frame2x6DataUrl
          : null,
    },
  }
}

function removeLegacyStorageKeys(): void {
  try {
    for (const key of LEGACY_STORAGE_KEYS) {
      window.localStorage.removeItem(key)
    }
  } catch {
    // Ignore restricted storage environments.
  }
}

function writePersistedSettings(
  settings: PersistedSettings,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    return { ok: true }
  } catch (cause: unknown) {
    const detail = cause instanceof Error ? cause.message : 'Przekroczono limit localStorage'
    return {
      ok: false,
      message: `Nie udało się zapisać ustawień lokalnych: ${detail}`,
    }
  }
}

function readPersistedSettings(): InitialReadResult {
  try {
    const rawV7 = window.localStorage.getItem(STORAGE_KEY)
    if (rawV7) {
      const parsedV7 = parsePersistedRecord(rawV7, true)
      // Belt-and-suspenders: if an unmigrated legacy key with PNG frames still sits alongside v7,
      // preserve it for hydrateCustomFrames() rather than deleting it prematurely.
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const rawLegacy = window.localStorage.getItem(legacyKey)
        if (!rawLegacy) continue
        const { legacyFrames } = parsePersistedRecord(rawLegacy, false)
        if (legacyFrames.frame4x6DataUrl !== null || legacyFrames.frame2x6DataUrl !== null) {
          return { settings: parsedV7.settings, legacyFrames, hasLegacyKeys: true }
        }
      }
      removeLegacyStorageKeys()
      return { settings: parsedV7.settings, legacyFrames: null, hasLegacyKeys: false }
    }

    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      const rawLegacy = window.localStorage.getItem(legacyKey)
      if (!rawLegacy) continue

      // Preserve countdownDelayMs from v6; reset legacy v4/v5 120 ms to Wariant Y 450 ms.
      const includeDelay = legacyKey === 'magicphotobooth.settings.v6'
      const { settings, legacyFrames } = parsePersistedRecord(rawLegacy, includeDelay)
      const normalized: PersistedSettings = {
        ...settings,
        countdownDelayMs:
          settings.countdownDelayMs ?? DEFAULT_CALIBRATION_SETTINGS.countdownDelayMs,
      }
      const hasLegacyFrames =
        legacyFrames.frame4x6DataUrl !== null || legacyFrames.frame2x6DataUrl !== null

      if (!hasLegacyFrames) {
        const writeRes = writePersistedSettings(normalized)
        if (writeRes.ok) {
          removeLegacyStorageKeys()
        }
      }
      // When legacy base64 frames exist, defer writing v7 and removing legacy keys until
      // hydrateCustomFrames() finishes saving PNGs to native disk (prevents frame/settings loss).
      return {
        settings: normalized,
        legacyFrames: hasLegacyFrames ? legacyFrames : null,
        hasLegacyKeys: hasLegacyFrames,
      }
    }

    return { settings: {}, legacyFrames: null, hasLegacyKeys: false }
  } catch {
    return { settings: {}, legacyFrames: null, hasLegacyKeys: false }
  }
}

function layoutToFrameSlot(layout: PrintLayout): CustomFrameSlot {
  return layout === 'portrait_4x6' ? '4x6' : '2x6'
}

function toPngDataUrl(rawBase64: string): string {
  const trimmed = rawBase64.trim()
  if (trimmed.startsWith('data:')) {
    return trimmed
  }
  return `${PNG_DATA_URL_PREFIX}${trimmed}`
}

function extractPngBase64FromDataUrl(
  dataUrl: string,
): { readonly ok: true; readonly base64: string } | { readonly ok: false; readonly message: string } {
  const trimmed = dataUrl.trim()
  let rawBase64 = trimmed
  if (trimmed.startsWith('data:')) {
    const commaIdx = trimmed.indexOf(',')
    if (commaIdx < 0) {
      return { ok: false, message: 'Niepoprawny format danych ramki PNG' }
    }
    const header = trimmed.slice(0, commaIdx).toLowerCase()
    if (!header.startsWith('data:image/png') || !header.includes(';base64')) {
      return { ok: false, message: 'Ramka musi być plikiem PNG z kanałem przezroczystości' }
    }
    rawBase64 = trimmed.slice(commaIdx + 1).trim()
  }

  if (rawBase64.length === 0) {
    return { ok: false, message: 'Plik ramki PNG jest pusty' }
  }

  const estimatedBytes = Math.floor((rawBase64.length * 3) / 4)
  if (estimatedBytes > MAX_CUSTOM_FRAME_BYTES) {
    return {
      ok: false,
      message: 'Plik ramki PNG jest zbyt duży (maksymalnie 25 MB)',
    }
  }

  return { ok: true, base64: rawBase64 }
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
 * custom wedding PNG frames stored as native files (never bloating `localStorage`),
 * event archive folder, and studio test shots.
 */
export const useSettingsStore = defineStore('settings', () => {
  const initialRead = readPersistedSettings()
  const initial = initialRead.settings
  let pendingLegacyFrames: LegacyPersistedFrames | null = initialRead.legacyFrames
  let hasUnremovedLegacyKeys = initialRead.hasLegacyKeys

  const countdownDelayMs = shallowRef<number>(
    clampCountdownDelayMs(
      initial.countdownDelayMs ?? DEFAULT_CALIBRATION_SETTINGS.countdownDelayMs,
    ),
  )
  const countdownSeconds = shallowRef<number>(
    clampCountdownSeconds(
      initial.countdownSeconds ?? DEFAULT_CALIBRATION_SETTINGS.countdownSeconds,
    ),
  )
  const lookAtLensSeconds = shallowRef<number>(
    clampLookAtLensSeconds(initial.lookAtLensSeconds ?? DEFAULT_LOOK_AT_LENS_SECONDS),
  )
  const copies = shallowRef<number>(DEFAULT_CALIBRATION_SETTINGS.copies)
  const selectedLayout = shallowRef<PrintLayout>(
    initial.selectedLayout ?? DEFAULT_CALIBRATION_SETTINGS.selectedLayout,
  )
  const stripGeometry = shallowRef<StripGeometryConfig>(
    normalizeStripGeometry(
      initial.stripGeometry ??
        (initial.stripVerticalAlign ? { verticalAlign: initial.stripVerticalAlign } : undefined),
    ),
  )
  const landscapeGeometry = shallowRef<LandscapeGeometryConfig>(
    normalizeLandscapeGeometry(initial.landscapeGeometry),
  )
  const stripVerticalAlign = computed<StripVerticalAlign>(() => stripGeometry.value.verticalAlign)
  const sheetGeometryOptions = computed<SheetGeometryConfig>(() => ({
    strip: stripGeometry.value,
    landscape: landscapeGeometry.value,
  }))
  const stripSheetPlan = computed<SheetPlan | null>(() => {
    const res = buildSheetPlan('strips_2x6', 3, { strip: stripGeometry.value })
    return res.ok ? res.value : null
  })
  const landscapeSheetPlan = computed<SheetPlan | null>(() => {
    const res = buildSheetPlan('portrait_4x6', 1, { landscape: landscapeGeometry.value })
    return res.ok ? res.value : null
  })
  const slideshowIdleSeconds = shallowRef<SlideshowIdleSeconds>(
    initial.slideshowIdleSeconds ?? DEFAULT_SLIDESHOW_IDLE_SECONDS,
  )
  const eventName = shallowRef<string>(initial.eventName ?? '')
  const autoPowerOffConfirmed = shallowRef<boolean>(initial.autoPowerOffConfirmed ?? false)

  // Camera AF is handled automatically (9-pt phase Quick AF); no manual clutter in OperatorDrawer.
  const afMode = computed<CameraAfMode>(() => DEFAULT_AF_MODE)
  const useAutofocus = computed<boolean>(() => true)

  const frame4x6DataUrl = shallowRef<string | null>(
    pendingLegacyFrames?.frame4x6DataUrl ?? null,
  )
  const frame2x6DataUrl = shallowRef<string | null>(
    pendingLegacyFrames?.frame2x6DataUrl ?? null,
  )
  const frame2x6IsBuiltInMock = shallowRef<boolean>(initial.frame2x6IsBuiltInMock ?? false)
  const frame4x6SlotColorUrl = shallowRef<string | null>(null)
  const frame4x6VeilUrl = shallowRef<string | null>(null)
  const stripSlotColorUrls = shallowRef<readonly [string, string, string] | null>(null)
  const stripSlotVeilUrls = shallowRef<
    readonly [string | null, string | null, string | null] | null
  >(null)

  const cameraStatus = shallowRef<CameraStatus | null>(null)
  const printerStatus = shallowRef<DirectPrinterStatus | null>(null)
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
  const isApplyingExposure = shallowRef<boolean>(false)

  let autoSaveTimer: number | null = null
  let eventNameDebounceTimer: number | null = null
  let eventNameSyncSeq = 0
  let lastSyncedAfMode: CameraAfMode | null = null
  let frame4x6OverlayGen = 0
  let frame2x6OverlayGen = 0
  let frame4x6WriteGen = 0
  let frame2x6WriteGen = 0
  let frame4x6OpChain: Promise<void> = Promise.resolve()
  let frame2x6OpChain: Promise<void> = Promise.resolve()
  let refreshHardwareInFlight: Promise<void> | null = null
  let hardwarePollErrorActive = false

  function setSettingsError(message: string): void {
    lastSettingsError.value = message
    hardwarePollErrorActive = false
  }

  function enqueueFrameDiskOp(
    layout: PrintLayout,
    op: () => Promise<boolean>,
  ): Promise<boolean> {
    const prev = layout === 'portrait_4x6' ? frame4x6OpChain : frame2x6OpChain
    const run = prev.catch(() => {}).then(op)
    const settled = run.then(
      () => {},
      () => {},
    )
    if (layout === 'portrait_4x6') {
      frame4x6OpChain = settled
    } else {
      frame2x6OpChain = settled
    }
    return run
  }

  async function recomputeFrame4x6Overlays(): Promise<void> {
    const gen = ++frame4x6OverlayGen
    const url = frame4x6DataUrl.value
    if (!url) {
      frame4x6SlotColorUrl.value = null
      frame4x6VeilUrl.value = null
      return
    }
    const overlay = await extractLandscapeSlotOverlay(url, { landscape: landscapeGeometry.value })
    if (gen !== frame4x6OverlayGen) return
    frame4x6SlotColorUrl.value = overlay?.colorUrl ?? url
    frame4x6VeilUrl.value = overlay?.veilUrl ?? null
  }

  async function recomputeFrame2x6Overlays(): Promise<void> {
    const gen = ++frame2x6OverlayGen
    const url = frame2x6DataUrl.value
    if (!url) {
      stripSlotColorUrls.value = null
      stripSlotVeilUrls.value = null
      return
    }
    const overlays = await extractStripSlotOverlays(url, { strip: stripGeometry.value })
    if (gen !== frame2x6OverlayGen) return
    if (!overlays) {
      stripSlotColorUrls.value = null
      stripSlotVeilUrls.value = null
      return
    }
    stripSlotColorUrls.value = overlays.colorUrls
    stripSlotVeilUrls.value = overlays.veilUrls
  }

  const activeLayoutSpec = computed(() => getLayoutSpec(selectedLayout.value))
  const isCameraConnected = computed(() => cameraStatus.value?.connected ?? false)
  const isPrinterReady = computed(() => printerStatus.value?.ready ?? false)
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

  function persist(showNotice = false): boolean {
    const res = writePersistedSettings({
      countdownDelayMs: countdownDelayMs.value,
      countdownSeconds: countdownSeconds.value,
      lookAtLensSeconds: lookAtLensSeconds.value,
      selectedLayout: selectedLayout.value,
      stripVerticalAlign: stripGeometry.value.verticalAlign,
      stripGeometry: stripGeometry.value,
      landscapeGeometry: landscapeGeometry.value,
      slideshowIdleSeconds: slideshowIdleSeconds.value,
      eventName: eventName.value,
      autoPowerOffConfirmed: autoPowerOffConfirmed.value,
      frame2x6IsBuiltInMock: frame2x6IsBuiltInMock.value,
    })
    if (!res.ok) {
      lastSettingsError.value = res.message
      hardwarePollErrorActive = false
      return false
    }
    if (showNotice) {
      flashAutoSaved()
    }
    return true
  }

  function setCountdownDelayMs(ms: number): void {
    countdownDelayMs.value = clampCountdownDelayMs(ms)
    persist(true)
  }

  function setCountdownSeconds(seconds: number): void {
    const clamped = clampCountdownSeconds(seconds)
    if (countdownSeconds.value === clamped) return
    countdownSeconds.value = clamped
    persist(true)
  }

  function setLookAtLensSeconds(seconds: number): void {
    const clamped = clampLookAtLensSeconds(seconds)
    if (lookAtLensSeconds.value === clamped) return
    lookAtLensSeconds.value = clamped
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

  function updateStripGeometry(patch: Partial<StripGeometryConfig>): void {
    const prev = stripGeometry.value
    const next = normalizeStripGeometry({ ...prev, ...patch })
    if (
      prev.aspectRatio === next.aspectRatio &&
      prev.marginX === next.marginX &&
      prev.marginY === next.marginY &&
      prev.gap === next.gap &&
      prev.verticalAlign === next.verticalAlign
    ) {
      return
    }
    const alignOnlyChanged =
      prev.verticalAlign !== next.verticalAlign &&
      next.aspectRatio === DEFAULT_STRIP_GEOMETRY.aspectRatio &&
      next.marginX === DEFAULT_STRIP_GEOMETRY.marginX &&
      next.marginY === DEFAULT_STRIP_GEOMETRY.marginY &&
      next.gap === DEFAULT_STRIP_GEOMETRY.gap
    stripGeometry.value = next
    persist(true)
    if (alignOnlyChanged && frame2x6IsBuiltInMock.value && frame2x6DataUrl.value) {
      void loadMockFrameForLayout('strips_2x6')
    } else {
      void recomputeFrame2x6Overlays()
    }
  }

  function resetStripGeometry(): void {
    updateStripGeometry({ ...DEFAULT_STRIP_GEOMETRY })
  }

  function setStripVerticalAlign(align: StripVerticalAlign): void {
    updateStripGeometry({ verticalAlign: align })
  }

  function updateLandscapeGeometry(patch: Partial<LandscapeGeometryConfig>): void {
    const prev = landscapeGeometry.value
    const next = normalizeLandscapeGeometry({ ...prev, ...patch })
    if (
      prev.aspectRatio === next.aspectRatio &&
      prev.marginX === next.marginX &&
      prev.marginY === next.marginY &&
      prev.extraBottomMargin === next.extraBottomMargin &&
      prev.photoAlign === next.photoAlign
    ) {
      return
    }
    landscapeGeometry.value = next
    persist(true)
    void recomputeFrame4x6Overlays()
  }

  function resetLandscapeGeometry(): void {
    updateLandscapeGeometry({ ...DEFAULT_LANDSCAPE_GEOMETRY })
  }

  function setSlideshowIdleSeconds(seconds: SlideshowIdleSeconds): void {
    if (slideshowIdleSeconds.value === seconds) return
    slideshowIdleSeconds.value = seconds
    persist(true)
  }

  function setAutoPowerOffConfirmed(confirmed: boolean): void {
    autoPowerOffConfirmed.value = confirmed
    persist(true)
  }

  async function setFrameForLayout(
    layout: PrintLayout,
    dataUrl: string | null,
    isBuiltInMock = false,
  ): Promise<boolean> {
    const slot = layoutToFrameSlot(layout)
    const writeGen = layout === 'portrait_4x6' ? ++frame4x6WriteGen : ++frame2x6WriteGen
    const isLatest = (): boolean =>
      layout === 'portrait_4x6' ? writeGen === frame4x6WriteGen : writeGen === frame2x6WriteGen

    lastSettingsError.value = null
    hardwarePollErrorActive = false

    let extractedBase64: string | null = null
    if (dataUrl !== null) {
      const extracted = extractPngBase64FromDataUrl(dataUrl)
      if (!extracted.ok) {
        setSettingsError(extracted.message)
        return false
      }
      extractedBase64 = extracted.base64
    }

    // Serialize disk IPC per slot so a slower save can never overwrite a newer delete on disk.
    return enqueueFrameDiskOp(layout, async () => {
      if (!isLatest()) return false

      if (extractedBase64 === null) {
        const delRes = await deleteCustomFrame(slot)
        if (!isLatest()) return false
        if (!delRes.ok) {
          setSettingsError(delRes.error.message)
          return false
        }
        if (layout === 'portrait_4x6') {
          frame4x6DataUrl.value = null
          void recomputeFrame4x6Overlays()
        } else {
          frame2x6DataUrl.value = null
          frame2x6IsBuiltInMock.value = false
          void recomputeFrame2x6Overlays()
        }
        persist(true)
        return true
      }

      const saveRes = await saveCustomFrame(slot, extractedBase64)
      if (!isLatest()) return false
      if (!saveRes.ok) {
        setSettingsError(saveRes.error.message)
        return false
      }

      const normalizedUrl = toPngDataUrl(extractedBase64)
      if (layout === 'portrait_4x6') {
        frame4x6DataUrl.value = normalizedUrl
        void recomputeFrame4x6Overlays()
      } else {
        frame2x6DataUrl.value = normalizedUrl
        frame2x6IsBuiltInMock.value = isBuiltInMock
        void recomputeFrame2x6Overlays()
      }
      persist(true)
      return true
    })
  }

  async function loadMockFrameForLayout(layout: PrintLayout): Promise<boolean> {
    const cacheBust = Date.now()
    const targetAlign = stripVerticalAlign.value
    const candidatePaths =
      layout === 'portrait_4x6'
        ? [`/frames/mock-wedding-4x6.png?v=${cacheBust}`]
        : [
            `/frames/mock-wedding-2x6-${targetAlign}.png?v=${cacheBust}`,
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
        setSettingsError('Nie udało się załadować ramki mock (404)')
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
      if (layout === 'strips_2x6' && stripVerticalAlign.value !== targetAlign) {
        return false
      }
      return await setFrameForLayout(layout, dataUrl, true)
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : 'Nie udało się załadować ramki mock',
      )
      return false
    }
  }

  function getFrameForLayout(layout: PrintLayout): string | null {
    return layout === 'portrait_4x6' ? frame4x6DataUrl.value : frame2x6DataUrl.value
  }

  async function syncEventNameToBackend(nameToSync: string, showNotice: boolean): Promise<void> {
    const seq = ++eventNameSyncSeq
    const res = await setArchiveEventName(nameToSync)
    if (seq !== eventNameSyncSeq) return
    if (res.ok) {
      archivePaths.value = res.value
      if (showNotice) {
        flashAutoSaved('Zaktualizowano folder imprezy')
      }
    } else {
      lastSettingsError.value = res.error.message
      hardwarePollErrorActive = false
    }
  }

  function updateEventName(nextName: string): void {
    eventName.value = nextName
    persist(false)
    if (eventNameDebounceTimer !== null) {
      window.clearTimeout(eventNameDebounceTimer)
    }
    eventNameDebounceTimer = window.setTimeout(() => {
      eventNameDebounceTimer = null
      void syncEventNameToBackend(eventName.value, true)
    }, EVENT_NAME_DEBOUNCE_MS)
  }

  async function commitEventName(): Promise<void> {
    if (eventNameDebounceTimer !== null) {
      window.clearTimeout(eventNameDebounceTimer)
      eventNameDebounceTimer = null
    }
    persist(false)
    await syncEventNameToBackend(eventName.value, true)
  }

  async function hydrateCustomFrames(): Promise<void> {
    const legacy = pendingLegacyFrames
    if (legacy) {
      let migrationOk = true

      if (legacy.frame4x6DataUrl && frame4x6WriteGen === 0) {
        const extracted = extractPngBase64FromDataUrl(legacy.frame4x6DataUrl)
        if (extracted.ok) {
          const saveRes = await saveCustomFrame('4x6', extracted.base64)
          if (!saveRes.ok) {
            migrationOk = false
            setSettingsError(saveRes.error.message)
          } else if (frame4x6WriteGen === 0) {
            frame4x6DataUrl.value = toPngDataUrl(extracted.base64)
          }
        } else if (frame4x6WriteGen === 0) {
          frame4x6DataUrl.value = null
        }
      }

      if (legacy.frame2x6DataUrl && frame2x6WriteGen === 0) {
        let candidateUrl = legacy.frame2x6DataUrl
        try {
          const normalized = await normalizeStripFrameUpload(candidateUrl)
          candidateUrl = normalized.dataUrl
        } catch {
          // Keep original URL if DOM canvas is unavailable (e.g. headless unit tests).
        }
        const extracted = extractPngBase64FromDataUrl(candidateUrl)
        if (extracted.ok) {
          const saveRes = await saveCustomFrame('2x6', extracted.base64)
          if (!saveRes.ok) {
            migrationOk = false
            setSettingsError(saveRes.error.message)
          } else if (frame2x6WriteGen === 0) {
            frame2x6DataUrl.value = toPngDataUrl(extracted.base64)
          }
        } else if (frame2x6WriteGen === 0) {
          frame2x6DataUrl.value = null
        }
      }

      if (migrationOk) {
        pendingLegacyFrames = null
        if (hasUnremovedLegacyKeys) {
          // Remove heavy legacy keys FIRST to free localStorage quota, then persist lightweight v7.
          removeLegacyStorageKeys()
          hasUnremovedLegacyKeys = false
        }
        persist(false)
      }
    } else {
      const [loaded4x6, loaded2x6] = await Promise.all([
        loadCustomFrame('4x6'),
        loadCustomFrame('2x6'),
      ])
      if (loaded4x6.ok && frame4x6WriteGen === 0) {
        frame4x6DataUrl.value = loaded4x6.value ? toPngDataUrl(loaded4x6.value) : null
      }
      if (loaded2x6.ok && frame2x6WriteGen === 0) {
        if (loaded2x6.value) {
          const rawUrl = toPngDataUrl(loaded2x6.value)
          try {
            const normalized = await normalizeStripFrameUpload(rawUrl)
            if (frame2x6WriteGen === 0) {
              frame2x6DataUrl.value = normalized.dataUrl
              if (normalized.duplicated) {
                const extracted = extractPngBase64FromDataUrl(normalized.dataUrl)
                if (extracted.ok) {
                  void saveCustomFrame('2x6', extracted.base64)
                }
              }
            }
          } catch {
            if (frame2x6WriteGen === 0) {
              frame2x6DataUrl.value = rawUrl
            }
          }
        } else {
          frame2x6DataUrl.value = null
        }
      }
    }

    await Promise.all([
      frame4x6DataUrl.value ? recomputeFrame4x6Overlays() : Promise.resolve(),
      frame2x6DataUrl.value ? recomputeFrame2x6Overlays() : Promise.resolve(),
    ])
  }

  async function hydrateBackendConfig(): Promise<void> {
    // Do NOT call setCameraAfMode before sidecar :5513 finishes starting — refreshHardwareStatus()
    // syncs DEFAULT_AF_MODE automatically once camRes.ok && camRes.value.connected.
    const [archRes, autoRes] = await Promise.all([
      setArchiveEventName(eventName.value),
      getAutostartEnabled(),
      hydrateCustomFrames(),
    ])
    if (archRes.ok) {
      archivePaths.value = archRes.value
    }
    if (autoRes.ok) {
      autostartEnabled.value = autoRes.value
    }
  }

  async function executeHardwareStatusRefresh(): Promise<void> {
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

    let pollError: string | null = null

    if (camRes.ok) {
      cameraStatus.value = camRes.value
      if (!camRes.value.connected) {
        lastSyncedAfMode = null
      } else if (lastSyncedAfMode !== DEFAULT_AF_MODE) {
        const syncRes = await setCameraAfMode(DEFAULT_AF_MODE)
        if (syncRes.ok) {
          lastSyncedAfMode = DEFAULT_AF_MODE
        }
      }
    } else {
      lastSyncedAfMode = null
      cameraStatus.value = {
        connected: false,
        baseUrl: cameraStatus.value?.baseUrl ?? 'http://127.0.0.1:5513',
        lastCaptured: null,
        lastError: camRes.error.message,
      }
      pollError = camRes.error.message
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
        isOutOfRibbon: false,
        isPaperJammed: false,
        isDoorOpened: false,
        jobs: 0,
        mediaRemaining: null,
        mediaCapacity: null,
        mediaType: null,
        firmwareVersion: null,
        printerStatusCode: null,
        printerStatusLabel: null,
        detail: prnRes.error.message,
      }
      pollError = pollError ?? prnRes.error.message
    }

    if (pollError !== null) {
      lastSettingsError.value = pollError
      hardwarePollErrorActive = true
    } else if (hardwarePollErrorActive) {
      lastSettingsError.value = null
      hardwarePollErrorActive = false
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

  function refreshHardwareStatus(): Promise<void> {
    if (refreshHardwareInFlight) {
      return refreshHardwareInFlight
    }
    const task = executeHardwareStatusRefresh().finally(() => {
      if (refreshHardwareInFlight === task) {
        refreshHardwareInFlight = null
      }
    })
    refreshHardwareInFlight = task
    return task
  }

  async function refreshDiagnostics(): Promise<void> {
    const res = await getDiagnosticLogs()
    if (res.ok) {
      diagnosticLogs.value = res.value
    }
  }

  async function resolveDiagnostic(id: string): Promise<boolean> {
    lastSettingsError.value = null
    hardwarePollErrorActive = false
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
    hardwarePollErrorActive = false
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
    hardwarePollErrorActive = false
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
    hardwarePollErrorActive = false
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
    hardwarePollErrorActive = false
    const res = await setAutostartEnabled(enabled)
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return
    }
    autostartEnabled.value = res.value
    flashAutoSaved(res.value ? 'Włączono autostart Windows' : 'Wyłączono autostart Windows')
  }

  async function applyCameraEv(ev: CameraEvOption): Promise<boolean> {
    if (isApplyingExposure.value) return false
    isApplyingExposure.value = true
    lastSettingsError.value = null
    hardwarePollErrorActive = false
    try {
      const res = await setCameraEv(ev)
      if (!res.ok) {
        setSettingsError(res.error.message)
        return false
      }
      flashAutoSaved(`Jasność aparatu: ${res.value === '0' ? '0.0' : res.value} EV`)
      await refreshHardwareStatus()
      return true
    } finally {
      isApplyingExposure.value = false
    }
  }

  async function applyCameraTv(tv: CameraTvOption): Promise<boolean> {
    if (isApplyingExposure.value) return false
    isApplyingExposure.value = true
    lastSettingsError.value = null
    hardwarePollErrorActive = false
    try {
      const res = await setCameraTv(tv)
      if (!res.ok) {
        setSettingsError(res.error.message)
        return false
      }
      flashAutoSaved(`Migawka aparatu: ${res.value} s`)
      await refreshHardwareStatus()
      return true
    } finally {
      isApplyingExposure.value = false
    }
  }

  async function applyCameraIso(iso: CameraIsoOption): Promise<boolean> {
    if (isApplyingExposure.value) return false
    isApplyingExposure.value = true
    lastSettingsError.value = null
    hardwarePollErrorActive = false
    try {
      const res = await setCameraIso(iso)
      if (!res.ok) {
        setSettingsError(res.error.message)
        return false
      }
      flashAutoSaved(`ISO aparatu: ${res.value === 'auto' ? 'Auto' : res.value}`)
      await refreshHardwareStatus()
      return true
    } finally {
      isApplyingExposure.value = false
    }
  }

  async function softRestartCamera(): Promise<boolean> {
    isRestartingCamera.value = true
    lastSettingsError.value = null
    hardwarePollErrorActive = false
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
    hardwarePollErrorActive = false
    const res = await exitToDesktop()
    if (!res.ok) {
      lastSettingsError.value = res.error.message
      return
    }
    if (!isTauriRuntime()) {
      flashAutoSaved('Zwolniono kamerę · w przeglądarce zamknij kartę (Ctrl+W)')
    }
  }

  function isGuestSessionActive(): boolean {
    try {
      return useSessionStore().state.kind !== 'idle'
    } catch {
      return false
    }
  }

  /**
   * Takes a single live studio test photo, displays the actual photo +
   * resolution in OperatorDrawer, and publishes it to the phone pilot.
   * Guarded so it never collides with an active guest session.
   */
  async function runStudioTestShot(): Promise<boolean> {
    if (isRunningTestShot.value) return false
    if (isGuestSessionActive()) {
      lastSettingsError.value = 'Najpierw zakończ lub przerwij trwającą sesję gości'
      hardwarePollErrorActive = false
      return false
    }

    isRunningTestShot.value = true
    lastSettingsError.value = null
    hardwarePollErrorActive = false
    testShotInfo.value = 'Ustawianie ostrości (AF)…'

    let statusRefreshed = false

    try {
      const afRes = await triggerCameraAutofocus()
      if (!afRes.ok) {
        void pushDiagnosticLog(
          'warn',
          'test-shot',
          `Autofokus przed zdjęciem próbnym nie powiódł się: ${afRes.error.message}`,
        )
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

      const imgRes = await fetchCameraCapturedImage(capturedName)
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
    if (isGuestSessionActive()) {
      setSettingsError('Najpierw zakończ lub przerwij trwającą sesję gości')
      return false
    }

    isRunningTestPrint.value = true
    lastSettingsError.value = null
    hardwarePollErrorActive = false
    try {
      if (!testShotPreviewUrl.value) {
        const okShot = await runStudioTestShot()
        if (!okShot || !testShotPreviewUrl.value) return false
      }
      if (isGuestSessionActive()) {
        setSettingsError('Przerwano wydruk próbny — rozpoczęła się sesja gości')
        return false
      }

      const layout = selectedLayout.value
      const needed = getLayoutSpec(layout).shotCount
      const urls = Array.from({ length: needed }, () => testShotPreviewUrl.value as string)
      const composed = await renderPrintSheet(
        layout,
        urls,
        getFrameForLayout(layout),
        sheetGeometryOptions.value,
      )
      if (!composed.ok) {
        setSettingsError(composed.error)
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
        setSettingsError(printRes.error.message)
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
    lookAtLensSeconds,
    copies,
    selectedLayout,
    stripGeometry,
    landscapeGeometry,
    stripVerticalAlign,
    sheetGeometryOptions,
    stripSheetPlan,
    landscapeSheetPlan,
    slideshowIdleSeconds,
    eventName,
    autoPowerOffConfirmed,
    afMode,
    useAutofocus,
    frame4x6DataUrl,
    frame2x6DataUrl,
    frame4x6SlotColorUrl,
    frame4x6VeilUrl,
    stripSlotColorUrls,
    stripSlotVeilUrls,
    cameraStatus,
    printerStatus,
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
    isApplyingExposure,
    activeLayoutSpec,
    isCameraConnected,
    isPrinterReady,
    activeFrameDataUrl,
    totalPhysicalPieces,
    setCountdownDelayMs,
    setCountdownSeconds,
    setLookAtLensSeconds,
    adjustCountdownDelay,
    setCopies,
    incrementCopies,
    decrementCopies,
    setSelectedLayout,
    setStripVerticalAlign,
    updateStripGeometry,
    resetStripGeometry,
    updateLandscapeGeometry,
    resetLandscapeGeometry,
    setSlideshowIdleSeconds,
    setAutoPowerOffConfirmed,
    loadMockFrameForLayout,
    setFrameForLayout,
    getFrameForLayout,
    updateEventName,
    commitEventName,
    hydrateBackendConfig,
    refreshHardwareStatus,
    refreshDiagnostics,
    resolveDiagnostic,
    clearAlert,
    regeneratePilotQr,
    toggleHotspot,
    toggleHotspotAutoStart,
    regenerateHotspotPassphrase,
    toggleAutostart,
    applyCameraEv,
    applyCameraTv,
    applyCameraIso,
    softRestartCamera,
    quitToWindowsDesktop,
    runStudioTestShot,
    runStudioTestPrint,
  }
})
