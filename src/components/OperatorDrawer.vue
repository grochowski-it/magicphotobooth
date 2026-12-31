<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, shallowRef, useTemplateRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import QRCode from 'qrcode'
import {
  BellIcon,
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Columns2Icon,
  DownloadIcon,
  FolderArchiveIcon,
  ImageIcon,
  ImagePlusIcon,
  KeyRoundIcon,
  LogOutIcon,
  PlayIcon,
  PrinterIcon,
  RadioIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  WifiIcon,
} from '@lucide/vue'
import CanonAutoPowerOffGuide from '@/components/CanonAutoPowerOffGuide.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  OUTER_BLEED_X_PX,
  OUTER_BLEED_Y_PX,
  SHEET_HEIGHT_PX,
  SHEET_LANDSCAPE_HEIGHT_PX,
  SHEET_LANDSCAPE_WIDTH_PX,
  SHEET_WIDTH_PX,
  STRIP_COPY_SHIFT_X_PX,
  STRIP_CUT_X_PX,
  STRIP_SINGLE_TEMPLATE_HEIGHT_PX,
  STRIP_SINGLE_TEMPLATE_WIDTH_PX,
} from '@/domain/compositor'
import {
  CAMERA_EV_OPTIONS,
  CAMERA_ISO_OPTIONS,
  CAMERA_TV_OPTIONS,
  COUNTDOWN_DELAY_STEP_MS,
  COUNTDOWN_SECONDS_OPTIONS,
  LANDSCAPE_EXTRA_BOTTOM_MAX_PX,
  LANDSCAPE_EXTRA_BOTTOM_MIN_PX,
  LANDSCAPE_MARGIN_X_MAX_PX,
  LANDSCAPE_MARGIN_X_MIN_PX,
  LANDSCAPE_MARGIN_Y_MAX_PX,
  LANDSCAPE_MARGIN_Y_MIN_PX,
  LOOK_AT_LENS_SECONDS_OPTIONS,
  MAX_COUNTDOWN_DELAY_MS,
  MIN_COUNTDOWN_DELAY_MS,
  PHOTO_ASPECT_RATIO_OPTIONS,
  STRIP_GAP_MAX_PX,
  STRIP_GAP_MIN_PX,
  STRIP_MARGIN_X_MAX_PX,
  STRIP_MARGIN_X_MIN_PX,
  STRIP_MARGIN_Y_MAX_PX,
  STRIP_MARGIN_Y_MIN_PX,
  type CameraEvOption,
  type LandscapePhotoAlign,
  type PhotoAspectRatio,
  type PrintLayout,
  type SlideshowIdleSeconds,
  type StripVerticalAlign,
} from '@/domain/types'
import {
  buildFrameTemplateFilename,
  renderFrameTemplatePng,
} from '@/services/frameTemplateGenerator'
import { saveFrameTemplate } from '@/services/printer'
import { normalizeStripFrameUpload } from '@/services/sheetRenderer'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const MockHardwarePanel =
  import.meta.env.VITE_MOCK_HARDWARE === 'true'
    ? defineAsyncComponent(() => import('@/components/MockHardwarePanel.vue'))
    : null

const MAX_UPLOAD_FRAME_BYTES = 25 * 1024 * 1024

const SLIDESHOW_IDLE_OPTIONS: readonly {
  readonly value: SlideshowIdleSeconds
  readonly label: string
}[] = [
  { value: 0, label: 'Wyłączony' },
  { value: 30, label: '30 s' },
  { value: 60, label: '60 s' },
  { value: 120, label: '120 s' },
]

const STRIP_ALIGN_OPTIONS: readonly {
  readonly id: StripVerticalAlign
  readonly label: string
  readonly hint: string
}[] = [
  { id: 'top', label: 'Zdjęcia góra', hint: 'miejsce na dole' },
  { id: 'center', label: 'Środek', hint: 'góra + dół' },
  { id: 'bottom', label: 'Zdjęcia dół', hint: 'miejsce u góry' },
]

const LANDSCAPE_ALIGN_OPTIONS: readonly {
  readonly id: LandscapePhotoAlign
  readonly label: string
}[] = [
  { id: 'center', label: 'Środek' },
  { id: 'top', label: 'Góra' },
  { id: 'bottom', label: 'Dół' },
  { id: 'left', label: 'Lewo' },
  { id: 'right', label: 'Prawo' },
]

const open = defineModel<boolean>('open', { required: true })

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()

const {
  selectedLayout,
  stripGeometry,
  landscapeGeometry,
  stripVerticalAlign,
  sheetGeometryOptions,
  stripSheetPlan,
  landscapeSheetPlan,
  slideshowIdleSeconds,
  countdownSeconds,
  lookAtLensSeconds,
  countdownDelayMs,
  eventName,
  autoPowerOffConfirmed,
  frame4x6DataUrl,
  frame2x6DataUrl,
  cameraStatus,
  printerStatus,
  archivePaths,
  remoteInfo,
  hotspotStatus,
  isTogglingHotspot,
  autostartEnabled,
  diagnosticLogs,
  isCameraConnected,
  isPrinterReady,
  lastSettingsError,
  autoSaveNotice,
  testShotPreviewUrl,
  testShotInfo,
  isRunningTestShot,
  isRunningTestPrint,
  isRestartingCamera,
  isApplyingExposure,
} = storeToRefs(settingsStore)
const {
  setSelectedLayout,
  setStripVerticalAlign,
  updateStripGeometry,
  resetStripGeometry,
  updateLandscapeGeometry,
  resetLandscapeGeometry,
  setSlideshowIdleSeconds,
  setCountdownSeconds,
  setLookAtLensSeconds,
  setCountdownDelayMs,
  adjustCountdownDelay,
  setAutoPowerOffConfirmed,
  loadMockFrameForLayout,
  setFrameForLayout,
  updateEventName,
  commitEventName,
  refreshHardwareStatus,
  refreshDiagnostics,
  resolveDiagnostic,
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
} = settingsStore

const { state: sessionState } = storeToRefs(sessionStore)
const { startSession, cancelSession } = sessionStore

const frame4x6Input = useTemplateRef<HTMLInputElement>('frame4x6Input')
const frame2x6Input = useTemplateRef<HTMLInputElement>('frame2x6Input')

type PilotQrMode = 'https_mdns' | 'https_ip' | 'http'

const qrDataUrl = shallowRef<string>('')
const caSetupQrDataUrl = shallowRef<string>('')
const wifiQrDataUrl = shallowRef<string>('')
const pilotQrMode = shallowRef<PilotQrMode>('https_mdns')
const showPngSpecs = shallowRef<boolean>(false)
const showAdvanced = shallowRef<boolean>(false)
const showPilotSection = shallowRef<boolean>(false)
const showCaInstallCard = shallowRef<boolean>(false)
const showHotspotDetails = shallowRef<boolean>(false)
const frameNotice = shallowRef<string | null>(null)
const frameWarning = shallowRef<string | null>(null)
const geometryEditorLayout = shallowRef<PrintLayout>(selectedLayout.value)
const downloadingTemplateLayout = shallowRef<PrintLayout | null>(null)
const exitArmed = shallowRef(false)
let exitTimer: number | null = null

watch(selectedLayout, (nextLayout) => {
  geometryEditorLayout.value = nextLayout
})

const windowWidth = shallowRef<number>(typeof window !== 'undefined' ? window.innerWidth : 1920)
const windowHeight = shallowRef<number>(typeof window !== 'undefined' ? window.innerHeight : 1080)

function syncWindowDimensions(): void {
  if (typeof window === 'undefined') return
  windowWidth.value = window.innerWidth
  windowHeight.value = window.innerHeight
}

function describeAspectRatio(width: number, height: number): string {
  if (width <= 0 || height <= 0) return '—'
  const r = width / height
  const known: readonly { readonly label: string; readonly value: number }[] = [
    { label: '16:9', value: 16 / 9 },
    { label: '16:10', value: 16 / 10 },
    { label: '3:2', value: 3 / 2 },
    { label: '4:3', value: 4 / 3 },
    { label: '5:4', value: 5 / 4 },
    { label: '1:1', value: 1 },
    { label: '4:5', value: 4 / 5 },
    { label: '3:4', value: 3 / 4 },
    { label: '2:3', value: 2 / 3 },
    { label: '9:16', value: 9 / 16 },
  ]
  for (const k of known) {
    if (Math.abs(r - k.value) / k.value < 0.045) {
      return k.label
    }
  }
  return `${r.toFixed(2)}:1`
}

const activeScreenVsPhotoNotice = computed(() => {
  const winW = windowWidth.value
  const winH = windowHeight.value
  const slot =
    selectedLayout.value === 'portrait_4x6' ? activeLandscapeSlot.value : activeStripSlot.value
  if (!slot || winW <= 0 || winH <= 0 || slot.height <= 0) return null

  const winRatio = winW / winH
  const slotRatio = slot.width / slot.height
  const diff = Math.abs(winRatio - slotRatio) / Math.max(winRatio, slotRatio)
  const winLabel = describeAspectRatio(winW, winH)
  const slotLabel = describeAspectRatio(slot.width, slot.height)
  const needsCropLines = diff > 0.06

  return {
    needsCropLines,
    text: needsCropLines
      ? `Okno aplikacji: ${winW}×${winH} (${winLabel}) vs kadr zdjęcia ${slotLabel} — w podglądzie na żywo aktywne są linie ograniczające kadrowania (bez nakładania ozdobników ramki).`
      : `Okno aplikacji: ${winW}×${winH} (${winLabel}) — proporcje zbliżone do kadru zdjęcia (${slotLabel}).`,
  }
})

const isSessionIdle = computed(() => sessionState.value.kind === 'idle')

const stripPreviewPlan = stripSheetPlan
const landscapePreviewPlan = landscapeSheetPlan

function pxToMm(px: number): string {
  return ((px / 300) * 25.4).toFixed(1)
}

function aspectRatioLabel(ratio: PhotoAspectRatio, layout: PrintLayout): string {
  if (ratio === 'auto') {
    return layout === 'portrait_4x6' ? 'Pełny / Auto' : 'Auto (3+1)'
  }
  return ratio
}

const activeStripSlot = computed(() => stripPreviewPlan.value?.slots[0]?.dest ?? null)
const activeStripRightSlot = computed(() => stripPreviewPlan.value?.slots[3]?.dest ?? null)
const activeLandscapeSlot = computed(() => landscapePreviewPlan.value?.slots[0]?.dest ?? null)

/** Derived strictly from `buildSheetPlan()` so UI labels can never drift from compositor/templates. */
const activeStripAlignCoordsSummary = computed(() => {
  const alignLabel =
    STRIP_ALIGN_OPTIONS.find((option) => option.id === stripVerticalAlign.value)?.label ??
    'Zdjęcia góra'
  const plan = stripPreviewPlan.value
  if (!plan) {
    return { alignLabel, slotsY: '', freeLabel: '' }
  }

  const leftSlots = plan.slots.slice(0, 3)
  const slotsY = `${leftSlots.map((slot) => slot.dest.y).join(', ')} px`
  const leftFreeZones = plan.freeZones.filter((zone) => zone.x < STRIP_CUT_X_PX)

  if (leftFreeZones.length === 0) {
    return {
      alignLabel,
      slotsY,
      freeLabel:
        'Paski 2×6: brak dodatkowej strefy na grafikę (zdjęcia wypełniają całą dostępną wysokość paska).',
    }
  }

  if (stripVerticalAlign.value === 'center' && leftFreeZones.length >= 2) {
    const topZone = leftFreeZones[0]!
    const bottomZone = leftFreeZones[1]!
    return {
      alignLabel,
      slotsY,
      freeLabel: `Paski 2×6 — puste miejsca na grafiki (odstęp ${plan.gap} px): góra ${topZone.width}×${topZone.height} px (${pxToMm(topZone.width)}×${pxToMm(topZone.height)} mm, y=${topZone.y}..${topZone.y + topZone.height}) · dół ${bottomZone.width}×${bottomZone.height} px (${pxToMm(bottomZone.width)}×${pxToMm(bottomZone.height)} mm, y=${bottomZone.y}..${bottomZone.y + bottomZone.height})`,
    }
  }

  const zone = leftFreeZones[0]!
  const zonePrefix = stripVerticalAlign.value === 'bottom' ? 'Wolna góra' : 'Wolny dół'
  return {
    alignLabel,
    slotsY,
    freeLabel: `Paski 2×6 — ${zonePrefix}: ${zone.width}×${zone.height} px (${pxToMm(zone.width)}×${pxToMm(zone.height)} mm, y=${zone.y}..${zone.y + zone.height} px, odstęp ${plan.gap} px)`,
  }
})

const activeLandscapeFreeZonesSummary = computed<string>(() => {
  const plan = landscapePreviewPlan.value
  if (!plan || plan.freeZones.length === 0) {
    return 'Poziom 15×10: brak wydzielonej pustej strefy (zwiększ dolny pas Polaroid lub wybierz proporcję np. 4:3 / 1:1 / 16:9).'
  }
  const parts = plan.freeZones.map(
    (z, idx) =>
      `#${idx + 1}: ${z.width}×${z.height} px (${pxToMm(z.width)}×${pxToMm(z.height)} mm, x=${z.x}..${z.x + z.width}, y=${z.y}..${z.y + z.height})`,
  )
  return `Poziom 15×10 — puste miejsca na grafiki: ${parts.join(' · ')}`
})

const QUICK_EV_PRESETS: readonly CameraEvOption[] = ['-2.0', '-1.0', '0', '+1.0', '+2.0'] as const

const activeCameraEv = computed<CameraEvOption>(() => {
  const raw = cameraStatus.value?.exposureCompensation?.trim()
  if (!raw) return '0'
  const match = CAMERA_EV_OPTIONS.find((opt) => opt === raw)
  return match ?? '0'
})

const activeCameraEvIndex = computed<number>(() => {
  const idx = CAMERA_EV_OPTIONS.indexOf(activeCameraEv.value)
  return idx >= 0 ? idx : CAMERA_EV_OPTIONS.indexOf('0')
})

const activeCameraEvLabel = computed<string>(() => {
  const cur = cameraStatus.value?.exposureCompensation?.trim()
  if (!cur || cur === '0') return '0.0 EV'
  return `${cur} EV`
})

const isCameraManualAe = computed<boolean>(() => {
  const mode = cameraStatus.value?.aeMode?.trim().toLowerCase() ?? ''
  return mode === 'm' || mode === 'manual' || mode.startsWith('manual ')
})

const canAdjustCameraEv = computed<boolean>(
  () =>
    isCameraConnected.value &&
    isSessionIdle.value &&
    !isApplyingExposure.value &&
    cameraStatus.value?.isBasicZone !== true &&
    !isCameraManualAe.value,
)

async function stepCameraEv(delta: -1 | 1): Promise<void> {
  if (!canAdjustCameraEv.value) return
  const nextIdx = Math.max(
    0,
    Math.min(CAMERA_EV_OPTIONS.length - 1, activeCameraEvIndex.value + delta),
  )
  const target = CAMERA_EV_OPTIONS[nextIdx]
  if (target) {
    await applyCameraEv(target)
  }
}

const activeNotifications = computed(() =>
  diagnosticLogs.value.filter((entry) => !entry.resolved),
)
const archivedNotifications = computed(() =>
  diagnosticLogs.value.filter((entry) => entry.resolved).slice(0, 12),
)

const printerFlags = computed<readonly { readonly label: string; readonly alert: boolean }[]>(() => {
  const status = printerStatus.value
  if (!status) return []
  const items: { label: string; alert: boolean }[] = []
  if (!status.found) items.push({ label: 'Brak kolejki', alert: true })
  if (status.isOffline) items.push({ label: 'Offline', alert: true })
  if (status.isOutOfPaper) items.push({ label: 'Brak papieru', alert: true })
  if (status.isOutOfRibbon) items.push({ label: 'Brak folii', alert: true })
  if (status.isPaperJammed) items.push({ label: 'Zacięcie papieru', alert: true })
  if (status.isDoorOpened) items.push({ label: 'Otwarta pokrywa', alert: true })
  if (status.isInError) items.push({ label: 'Stan błędu', alert: true })
  if (status.printerStatusLabel && status.ready) {
    items.push({ label: status.printerStatusLabel, alert: false })
  }
  items.push({ label: `Zadania: ${status.jobs}`, alert: false })
  return items
})

interface PrinterMediaGauge {
  readonly remaining: number
  readonly capacity: number | null
  readonly percent: number | null
  readonly mediaType: string | null
  readonly firmwareVersion: string | null
  readonly tone: 'ok' | 'warn' | 'error'
  readonly warningText: string | null
}

const printerMediaGauge = computed<PrinterMediaGauge | null>(() => {
  const status = printerStatus.value
  if (!status || !status.found || status.isOffline) return null
  if (typeof status.mediaRemaining !== 'number' || !Number.isFinite(status.mediaRemaining)) {
    return null
  }
  const remaining = Math.max(0, Math.round(status.mediaRemaining))
  const capacity =
    typeof status.mediaCapacity === 'number' &&
    Number.isFinite(status.mediaCapacity) &&
    status.mediaCapacity > 0
      ? Math.round(status.mediaCapacity)
      : null
  const percent =
    capacity !== null ? Math.min(100, Math.max(0, Math.round((remaining / capacity) * 100))) : null

  let tone: 'ok' | 'warn' | 'error' = 'ok'
  let warningText: string | null = null
  if (status.isOutOfPaper || status.isOutOfRibbon || remaining <= 20) {
    tone = 'error'
    warningText =
      remaining === 0
        ? 'Koniec rolki — wymień papier i folię przed kolejną sesją'
        : 'Krytycznie niski stan papieru i folii — przygotuj nową rolkę'
  } else if (remaining <= 100) {
    tone = 'warn'
    warningText = 'Kończy się papier i folia — miej w pogotowiu zapasową rolkę'
  }

  return {
    remaining,
    capacity,
    percent,
    mediaType: status.mediaType ?? null,
    firmwareVersion: status.firmwareVersion ?? null,
    tone,
    warningText,
  }
})

type TelemetryPillTone = 'neutral' | 'ok' | 'warn' | 'error'

interface CameraTelemetryPill {
  readonly key: string
  readonly label: string
  readonly tone: TelemetryPillTone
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

function formatWarningCountLabel(count: number): string {
  if (count === 1) return '1 ostrzeżenie'
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} ostrzeżenia`
  }
  return `${count} ostrzeżeń`
}

const cameraTelemetryPills = computed<readonly CameraTelemetryPill[]>(() => {
  const status = cameraStatus.value
  if (!status || !status.connected) return []
  const pills: CameraTelemetryPill[] = []

  if (status.aeMode) {
    pills.push({
      key: 'aeMode',
      label: `Tryb: ${status.aeMode}`,
      tone: status.isBasicZone ? 'warn' : 'neutral',
    })
  }
  if (status.shutterSpeed) {
    const shutterTone: TelemetryPillTone =
      typeof status.shutterSpeedUs === 'number'
        ? status.shutterSpeedUs > 25000
          ? 'error'
          : status.shutterSpeedUs > 17000
            ? 'warn'
            : 'ok'
        : 'neutral'
    pills.push({
      key: 'shutter',
      label: `Migawka: ${formatShutterSpeed(status.shutterSpeed)}`,
      tone: shutterTone,
    })
  }
  if (status.aperture) {
    pills.push({
      key: 'aperture',
      label: `Przysłona: ${status.aperture}`,
      tone: 'neutral',
    })
  }
  if (typeof status.iso === 'number' && Number.isFinite(status.iso)) {
    pills.push({
      key: 'iso',
      label: `ISO ${status.iso}`,
      tone: 'neutral',
    })
  }
  if (status.exposureCompensation && status.exposureCompensation !== '0') {
    pills.push({
      key: 'ev',
      label: `EV ${status.exposureCompensation}`,
      tone: 'neutral',
    })
  }
  if (status.battery) {
    pills.push({
      key: 'battery',
      label: `Bateria: ${status.battery}`,
      tone: 'neutral',
    })
  }
  if (status.lensManualFocus === true) {
    pills.push({
      key: 'lensMf',
      label: 'Obiektyw: MF',
      tone: 'warn',
    })
  }
  if (typeof status.lastAfInFocus === 'boolean') {
    const elapsed =
      typeof status.lastAfElapsedMs === 'number' && Number.isFinite(status.lastAfElapsedMs)
        ? ` (${Math.round(status.lastAfElapsedMs)} ms)`
        : ''
    pills.push({
      key: 'lastAf',
      label: status.lastAfInFocus ? `AF OK${elapsed}` : 'AF brak locka',
      tone: status.lastAfInFocus ? 'ok' : 'warn',
    })
  }

  return pills
})

const cameraPreflightWarnings = computed(() => cameraStatus.value?.warnings ?? [])
const hasCameraPreflightError = computed(() =>
  cameraPreflightWarnings.value.some((warning) => warning.severity === 'error'),
)

function telemetryPillClass(tone: TelemetryPillTone): string {
  switch (tone) {
    case 'error':
      return 'rounded-full border border-destructive/45 bg-destructive-bg px-3.5 py-1 text-lg font-medium text-[var(--destructive-text)] tabular-nums'
    case 'warn':
      return 'rounded-full border border-amber-500/45 bg-amber-500/15 px-3.5 py-1 text-lg font-medium text-amber-200 tabular-nums'
    case 'ok':
      return 'rounded-full border border-status-ok/45 bg-status-ok/15 px-3.5 py-1 text-lg font-medium text-status-ok tabular-nums'
    default:
      return 'rounded-full border border-border bg-card px-3.5 py-1 text-lg text-muted-foreground tabular-nums'
  }
}

const effectivePilotQrMode = computed<PilotQrMode>(() => {
  const info = remoteInfo.value
  if (!info || !info.httpsActive) return 'http'
  if (pilotQrMode.value === 'https_mdns' && !info.mdnsActive) return 'https_ip'
  return pilotQrMode.value
})

const activePilotQrUrl = computed<string>(() => {
  const info = remoteInfo.value
  if (!info) return ''
  switch (effectivePilotQrMode.value) {
    case 'https_mdns':
      return info.httpsOperatorUrl || info.httpsIpOperatorUrl || info.operatorUrl
    case 'https_ip':
      return info.httpsIpOperatorUrl || info.httpsOperatorUrl || info.operatorUrl
    case 'http':
      return info.operatorUrl
  }
})

const activePilotDisplayUrl = computed<string>(() => {
  const info = remoteInfo.value
  if (!info) return 'http://127.0.0.1:3000'
  switch (effectivePilotQrMode.value) {
    case 'https_mdns':
      return info.httpsUrl || `https://${info.httpsHostname}:${info.httpsPort}`
    case 'https_ip':
      return (info.httpsIpOperatorUrl.split('?')[0] ?? '').replace(/\/$/, '') || info.httpsUrl
    case 'http':
      return info.url || 'http://127.0.0.1:3000'
  }
})

const hotspotStateLabel = computed<string>(() => {
  const st = hotspotStatus.value
  if (!st) return 'Sprawdzanie…'
  if (st.active) {
    const ipPart = st.adapterIp
      ? st.adapterIp
      : `oczekiwanie na IP adaptera (${st.expectedIp})`
    return `Aktywny · ${ipPart} · Połączone telefony: ${st.connectedClients}`
  }
  if (st.state === 'starting') return 'Uruchamianie sieci Wi-Fi…'
  if (st.state === 'unsupported') return 'Karta Wi-Fi nie obsługuje SoftAP'
  if (st.state === 'error') return 'Błąd uruchamiania hotspota'
  return 'Wyłączony'
})

const delayInputValue = computed<number>({
  get: () => countdownDelayMs.value,
  set: (val: string | number) => {
    setCountdownDelayMs(Number(val))
  },
})

const eventNameInput = computed<string>({
  get: () => eventName.value,
  set: (val: string) => {
    updateEventName(val)
  },
})

async function buildQrDataUrl(payload: string | undefined, width = 280): Promise<string> {
  if (!payload) return ''
  try {
    return await QRCode.toDataURL(payload, {
      margin: 2,
      width,
      color: { dark: '#0E1729', light: '#F7F5EF' },
    })
  } catch {
    return ''
  }
}

watch(
  [showPilotSection, activePilotQrUrl],
  ([visible, url]) => {
    if (visible) {
      void buildQrDataUrl(url, 280).then((data) => {
        qrDataUrl.value = data
      })
    }
  },
  { immediate: true },
)

watch(
  [showPilotSection, showCaInstallCard, () => remoteInfo.value?.caSetupUrl],
  ([pilotVisible, caVisible, url]) => {
    if (pilotVisible && caVisible) {
      void buildQrDataUrl(url, 220).then((data) => {
        caSetupQrDataUrl.value = data
      })
    }
  },
)

watch(
  [
    showPilotSection,
    showHotspotDetails,
    () => hotspotStatus.value?.active,
    () => hotspotStatus.value?.wifiQrPayload,
  ],
  ([pilotVisible, detailsVisible, isActive, payload]) => {
    if (pilotVisible && (isActive || detailsVisible)) {
      void buildQrDataUrl(payload, 240).then((data) => {
        wifiQrDataUrl.value = data
      })
    }
  },
)

watch(open, (isOpen) => {
  if (isOpen) {
    frameWarning.value = null
    frameNotice.value = null
    exitArmed.value = false
    void refreshHardwareStatus()
    void refreshDiagnostics()
  } else if (exitTimer !== null) {
    window.clearTimeout(exitTimer)
    exitTimer = null
    exitArmed.value = false
  }
})

onMounted(() => {
  syncWindowDimensions()
  window.addEventListener('resize', syncWindowDimensions)
})

onUnmounted(() => {
  window.removeEventListener('resize', syncWindowDimensions)
  if (exitTimer !== null) {
    window.clearTimeout(exitTimer)
    exitTimer = null
  }
})

function handleSelectLayout(layout: PrintLayout): void {
  setSelectedLayout(layout)
}

function handleStartSessionFromPanel(): void {
  if (!isCameraConnected.value) return
  open.value = false
  startSession(selectedLayout.value)
}

function handleCancelSessionFromPanel(): void {
  cancelSession()
}

function openFramePicker(layout: PrintLayout): void {
  const input = layout === 'portrait_4x6' ? frame4x6Input.value : frame2x6Input.value
  input?.click()
}

async function handleLoadMockFrame(layout: PrintLayout): Promise<void> {
  frameWarning.value = null
  frameNotice.value = null
  const ok = await loadMockFrameForLayout(layout)
  if (ok) {
    frameNotice.value =
      layout === 'portrait_4x6'
        ? 'Załadowano ramkę testową (Mock) 15×10 cm (1844×1240 px @ 300 DPI).'
        : 'Załadowano ramkę testową (Mock) 2× 5×15 cm (1240×1844 px @ 300 DPI).'
  }
}

async function handleDeleteFrame(layout: PrintLayout): Promise<void> {
  frameWarning.value = null
  frameNotice.value = null
  await setFrameForLayout(layout, null)
}

async function handleDownloadFrameTemplate(layout: PrintLayout): Promise<void> {
  if (downloadingTemplateLayout.value !== null) return
  downloadingTemplateLayout.value = layout
  frameWarning.value = null
  frameNotice.value = null
  try {
    const filename = buildFrameTemplateFilename(layout, sheetGeometryOptions.value)
    const pngBytes = await renderFrameTemplatePng(layout, sheetGeometryOptions.value)
    const res = await saveFrameTemplate(filename, pngBytes)
    if (!res.ok) {
      frameWarning.value = res.error
      return
    }
    frameNotice.value = `Zapisano szablon 300 DPI: ${res.value}`
  } catch (cause: unknown) {
    frameWarning.value =
      cause instanceof Error
        ? cause.message
        : 'Nie udało się wygenerować szablonu ramki PNG 300 DPI.'
  } finally {
    downloadingTemplateLayout.value = null
  }
}

function handleFrameFileChange(layout: PrintLayout, event: Event): void {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) return
  frameWarning.value = null
  frameNotice.value = null

  if (file.size > MAX_UPLOAD_FRAME_BYTES) {
    frameWarning.value = 'Wybrany plik PNG przekracza maksymalny rozmiar 25 MB.'
    if (input) input.value = ''
    return
  }

  const expectedW = layout === 'portrait_4x6' ? SHEET_LANDSCAPE_WIDTH_PX : SHEET_WIDTH_PX
  const expectedH = layout === 'portrait_4x6' ? SHEET_LANDSCAPE_HEIGHT_PX : SHEET_HEIGHT_PX

  const reader = new FileReader()
  reader.onerror = () => {
    frameWarning.value = 'Nie udało się odczytać wybranego pliku PNG z dysku.'
  }
  reader.onload = () => {
    const dataUrl = typeof reader.result === 'string' ? reader.result : null
    if (!dataUrl) {
      frameWarning.value = 'Wybrany plik nie zawiera poprawnych danych obrazu PNG.'
      return
    }

    if (layout === 'strips_2x6') {
      void normalizeStripFrameUpload(dataUrl)
        .then(async (normalized) => {
          const saved = await setFrameForLayout(layout, normalized.dataUrl)
          if (!saved) return
          if (normalized.duplicated) {
            const bleedHint = normalized.bleedAutoFilled
              ? ' (automatycznie dopełniono brakujący spad 24 px).'
              : '.'
            frameNotice.value = normalized.usedBleedTemplate
              ? `Wykryto szablon 1 paska „${file.name}” (${normalized.sourceWidth}×${normalized.sourceHeight} px ze spadem) — złożono 1:1 na 2 paski (${expectedW}×${expectedH} px)${bleedHint}`
              : `Wykryto ramkę 1 paska „${file.name}” (${normalized.sourceWidth}×${normalized.sourceHeight} px) — automatycznie powielono na 2 paski (${expectedW}×${expectedH} px)${bleedHint}`
          } else if (
            normalized.sourceWidth !== expectedW ||
            normalized.sourceHeight !== expectedH
          ) {
            frameWarning.value = `Wgrana ramka ma wymiary ${normalized.sourceWidth}×${normalized.sourceHeight} px (zalecane 1 pasek ze spadem ${STRIP_SINGLE_TEMPLATE_WIDTH_PX}×${STRIP_SINGLE_TEMPLATE_HEIGHT_PX} px lub 2 paski ${expectedW}×${expectedH} px @ 300 DPI).`
          } else {
            const bleedHint = normalized.bleedAutoFilled
              ? ' (automatycznie dopełniono brakujący spad 24 px).'
              : '.'
            frameNotice.value = `Ramka „${file.name}” (${normalized.sourceWidth}×${normalized.sourceHeight} px) zapisana i aktywna${bleedHint}`
          }
        })
        .catch(() => {
          frameWarning.value = 'Nie udało się odczytać wybranego pliku PNG.'
        })
      return
    }

    const probe = new Image()
    probe.onload = () => {
      const width = probe.naturalWidth
      const height = probe.naturalHeight
      void setFrameForLayout(layout, dataUrl).then((saved) => {
        if (!saved) return
        if (width !== expectedW || height !== expectedH) {
          frameWarning.value = `Wgrana ramka ma wymiary ${width}×${height} px (zalecane ${expectedW}×${expectedH} px @ 300 DPI).`
        } else {
          frameNotice.value = `Ramka „${file.name}” (${width}×${height} px) zapisana i aktywna.`
        }
      })
    }
    probe.onerror = () => {
      frameWarning.value = 'Nie udało się odczytać wybranego pliku PNG.'
    }
    probe.src = dataUrl
  }
  reader.readAsDataURL(file)
  if (input) input.value = ''
}

function formatNotificationTimestamp(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return ''
  const d = new Date(timestampMs)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function handleResolveNotification(id: string): Promise<void> {
  await resolveDiagnostic(id)
}

async function handleExitToDesktop(): Promise<void> {
  if (!exitArmed.value) {
    exitArmed.value = true
    if (exitTimer !== null) window.clearTimeout(exitTimer)
    exitTimer = window.setTimeout(() => {
      exitArmed.value = false
      exitTimer = null
    }, 5000)
    return
  }
  if (exitTimer !== null) {
    window.clearTimeout(exitTimer)
    exitTimer = null
  }
  exitArmed.value = false
  await quitToWindowsDesktop()
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="fullscreen"
      class="operator-fullscreen flex h-dvh w-screen max-w-none flex-col justify-between overflow-x-hidden border-0 bg-card p-6 text-lg leading-normal sm:p-8"
    >
      <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto px-1 sm:px-2">
        <div class="flex w-full flex-col gap-6">
          <SheetHeader class="p-0">
            <div class="flex flex-wrap items-center justify-between gap-3 pr-16">
              <SheetTitle class="text-3xl font-semibold tracking-[-0.02em] text-display-gold sm:text-4xl">
                Panel operatora
              </SheetTitle>
              <Badge v-if="autoSaveNotice" variant="success" class="px-3.5 py-1.5 text-lg">
                <CheckIcon data-icon="inline-start" class="size-5" />
                {{ autoSaveNotice }}
              </Badge>
            </div>
            <SheetDescription class="text-lg text-muted-foreground">
              Pełny ekran sterowania · Canon EOS + druk bezpośredni DS-RX1 · skrót Ctrl+Shift+O
            </SheetDescription>
          </SheetHeader>

          <p
            v-if="lastSettingsError"
            class="rounded-xl border border-destructive/40 bg-destructive-bg px-4 py-3 text-lg font-medium text-[var(--destructive-text)]"
          >
            {{ lastSettingsError }}
          </p>

          <component :is="MockHardwarePanel" v-if="MockHardwarePanel" />

          <Separator />

          <div class="grid grid-cols-1 items-start gap-8 xl:grid-cols-2">
            <!-- Lewa kolumna: 1. Format, sesja, czasy odliczania, sprzęt i jasność EV -->
            <div class="flex min-w-0 flex-col gap-6">
              <!-- 1. Format wydruku, sesja i szybki test sprzętu -->
              <section class="flex flex-col gap-4">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <span class="text-2xl font-semibold text-foreground">1. Format, sesja i sprzęt</span>
                  <div class="flex flex-wrap items-center gap-2.5">
                    <Badge :variant="isCameraConnected ? 'success' : 'destructive'" class="px-3.5 py-1 text-lg">
                      Aparat: {{ isCameraConnected ? 'OK' : 'Brak' }}
                    </Badge>
                    <Badge :variant="isPrinterReady ? 'success' : 'destructive'" class="px-3.5 py-1 text-lg">
                      DS-RX1: {{ isPrinterReady ? 'OK' : 'Sprawdź' }}
                    </Badge>
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <button
                    type="button"
                    :class="[
                      'touch-target flex min-h-20 min-w-0 cursor-pointer flex-col items-start justify-center gap-1 rounded-xl border-2 p-4 text-left transition-colors',
                      selectedLayout === 'portrait_4x6'
                        ? 'border-primary bg-primary/15 text-foreground'
                        : 'border-border bg-surface-deep text-muted-foreground hover:border-primary/40 hover:text-foreground',
                    ]"
                    @click="handleSelectLayout('portrait_4x6')"
                  >
                    <div class="flex items-center gap-2.5 text-xl font-semibold">
                      <ImageIcon class="size-6 shrink-0 text-primary" />
                      <span>Pełne zdjęcie 15×10</span>
                    </div>
                    <span class="text-lg opacity-85">1 kadr · poziom 1844×1240</span>
                  </button>

                  <button
                    type="button"
                    :class="[
                      'touch-target flex min-h-20 min-w-0 cursor-pointer flex-col items-start justify-center gap-1 rounded-xl border-2 p-4 text-left transition-colors',
                      selectedLayout === 'strips_2x6'
                        ? 'border-primary bg-primary/15 text-foreground'
                        : 'border-border bg-surface-deep text-muted-foreground hover:border-primary/40 hover:text-foreground',
                    ]"
                    @click="handleSelectLayout('strips_2x6')"
                  >
                    <div class="flex items-center gap-2.5 text-xl font-semibold">
                      <Columns2Icon class="size-6 shrink-0 text-primary" />
                      <span>Dwa paski 5×15</span>
                    </div>
                    <span class="text-lg opacity-85">3 kadry · pion 1240×1844 · cięcie</span>
                  </button>
                </div>

                <div class="flex flex-wrap gap-3">
                  <Button
                    v-if="isSessionIdle"
                    :disabled="!isCameraConnected"
                    class="touch-target min-h-14 flex-1 text-lg font-semibold"
                    @click="handleStartSessionFromPanel"
                  >
                    <PlayIcon data-icon="inline-start" class="size-5" />
                    Rozpocznij sesję ({{ selectedLayout === 'portrait_4x6' ? '15×10' : '2× 5×15' }})
                  </Button>
                  <Button
                    v-else
                    variant="secondary"
                    class="touch-target min-h-14 flex-1 text-lg font-semibold"
                    @click="handleCancelSessionFromPanel"
                  >
                    <RotateCcwIcon data-icon="inline-start" class="size-5" />
                    Przerwij bieżącą sesję i wróć do startu
                  </Button>
                </div>

                <!-- Czasy sesji: overlay „Tu patrzymy!” oraz czas odliczania -->
                <div class="flex flex-col gap-4 rounded-xl border border-border bg-surface-deep p-4">
                  <div class="flex flex-col gap-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-lg font-medium text-foreground">
                        Plansza „Tu patrzymy!” przed odliczaniem
                      </span>
                      <span class="font-mono text-lg font-semibold text-display-gold tabular-nums">
                        {{ lookAtLensSeconds === 0 ? 'Wyłączona' : `${lookAtLensSeconds} s` }}
                      </span>
                    </div>
                    <div
                      class="grid grid-cols-3 gap-2.5 sm:grid-cols-6"
                      role="radiogroup"
                      aria-label="Czas wyświetlania planszy Tu patrzymy"
                    >
                      <button
                        v-for="sec in LOOK_AT_LENS_SECONDS_OPTIONS"
                        :key="`look-sec-${sec}`"
                        type="button"
                        role="radio"
                        :aria-checked="lookAtLensSeconds === sec"
                        :class="[
                          'touch-target min-h-12 cursor-pointer rounded-xl border px-2 text-lg font-medium transition-colors tabular-nums',
                          lookAtLensSeconds === sec
                            ? 'border-primary bg-primary/15 text-display-gold'
                            : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                        ]"
                        @click="setLookAtLensSeconds(sec)"
                      >
                        {{ sec === 0 ? 'Wył.' : `${sec} s` }}
                      </button>
                    </div>
                  </div>

                  <div class="flex flex-col gap-2 border-t border-border/60 pt-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-lg font-medium text-foreground">
                        Czas odliczania przed zdjęciem
                      </span>
                      <span class="font-mono text-lg font-semibold text-display-gold tabular-nums">
                        {{ countdownSeconds }} s
                      </span>
                    </div>
                    <div
                      class="grid grid-cols-3 gap-2.5 sm:grid-cols-6"
                      role="radiogroup"
                      aria-label="Czas odliczania przed zdjęciem w sekundach"
                    >
                      <button
                        v-for="sec in COUNTDOWN_SECONDS_OPTIONS"
                        :key="`cd-sec-${sec}`"
                        type="button"
                        role="radio"
                        :aria-checked="countdownSeconds === sec"
                        :class="[
                          'touch-target min-h-12 cursor-pointer rounded-xl border px-2 text-lg font-medium transition-colors tabular-nums',
                          countdownSeconds === sec
                            ? 'border-primary bg-primary/15 text-display-gold'
                            : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                        ]"
                        @click="setCountdownSeconds(sec)"
                      >
                        {{ sec }} s
                      </button>
                    </div>
                  </div>
                </div>

          <!-- Kompaktowy status sprzętu + Strażnik ostrości (tylko odczyt — bez ręcznych suwaków) -->
          <div
            v-if="cameraPreflightWarnings.length > 0"
            data-testid="camera-preflight-guard"
            :class="[
              'flex flex-col gap-2 rounded-xl border p-3.5',
              hasCameraPreflightError
                ? 'border-destructive/50 bg-destructive-bg'
                : 'border-amber-500/50 bg-amber-500/10',
            ]"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <TriangleAlertIcon
                  :class="[
                    'size-4 shrink-0',
                    hasCameraPreflightError ? 'text-[var(--destructive-text)]' : 'text-amber-300',
                  ]"
                />
                <span
                  :class="[
                    'text-lg font-semibold',
                    hasCameraPreflightError ? 'text-[var(--destructive-text)]' : 'text-amber-200',
                  ]"
                >
                  Sprawdź ustawienie aparatu
                </span>
              </div>
              <Badge :variant="hasCameraPreflightError ? 'destructive' : 'secondary'">
                {{ formatWarningCountLabel(cameraPreflightWarnings.length) }}
              </Badge>
            </div>

            <div class="flex flex-col gap-1.5">
              <div
                v-for="warning in cameraPreflightWarnings"
                :key="warning.code"
                :class="[
                  'flex flex-col gap-0.5 rounded-lg border px-3 py-2',
                  warning.severity === 'error'
                    ? 'border-destructive/40 bg-card/55'
                    : 'border-amber-500/35 bg-card/55',
                ]"
              >
                <p
                  :class="[
                    'text-lg font-semibold',
                    warning.severity === 'error'
                      ? 'text-[var(--destructive-text)]'
                      : 'text-amber-200',
                  ]"
                >
                  {{ warning.message }}
                </p>
                <p class="text-lg leading-relaxed text-foreground/90">
                  {{ warning.action }}
                </p>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3.5">
            <div
              v-if="cameraStatus?.connected && cameraTelemetryPills.length > 0"
              data-testid="camera-telemetry-card"
              class="flex flex-wrap items-center gap-1.5"
            >
              <span class="text-lg font-medium text-foreground">
                {{ cameraStatus.model || 'Canon EOS' }}:
              </span>
              <span
                v-for="pill in cameraTelemetryPills"
                :key="pill.key"
                :class="telemetryPillClass(pill.tone)"
              >
                {{ pill.label }}
              </span>
            </div>
            <p v-else class="text-lg text-muted-foreground">
              Aparat Canon: {{ cameraStatus?.lastError || 'oczekiwanie na połączenie USB…' }}
            </p>

            <div v-if="printerStatus" class="flex flex-col gap-2 border-t border-border/60 pt-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-lg font-medium text-foreground">
                  Kolejka {{ printerStatus.queueName }}:
                </span>
                <span
                  v-for="flag in printerFlags"
                  :key="flag.label"
                  :class="
                    flag.alert
                      ? 'rounded-full border border-destructive/40 bg-destructive-bg px-2.5 py-0.5 text-lg font-medium text-[var(--destructive-text)]'
                      : 'rounded-full border border-border bg-card px-2.5 py-0.5 text-lg text-muted-foreground tabular-nums'
                  "
                >
                  {{ flag.label }}
                </span>
              </div>

              <!-- Stan papieru i folii DNP DS-RX1HS (odczyt RFID po USBPRINT) -->
              <div
                v-if="printerMediaGauge"
                data-testid="printer-media-gauge"
                class="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-card/65 px-3 py-2"
              >
                <div class="flex flex-wrap items-center justify-between gap-2 text-lg tabular-nums">
                  <span class="font-medium text-foreground">
                    Papier i folia{{ printerMediaGauge.mediaType ? ` (${printerMediaGauge.mediaType})` : '' }}
                  </span>
                  <span
                    :class="[
                      'font-mono font-semibold',
                      printerMediaGauge.tone === 'error'
                        ? 'text-[var(--destructive-text)]'
                        : printerMediaGauge.tone === 'warn'
                          ? 'text-amber-300'
                          : 'text-status-ok',
                    ]"
                  >
                    {{ printerMediaGauge.remaining }}{{ printerMediaGauge.capacity ? ` / ${printerMediaGauge.capacity}` : '' }} szt.{{ printerMediaGauge.percent !== null ? ` (${printerMediaGauge.percent}%)` : '' }}
                  </span>
                </div>

                <div
                  v-if="printerMediaGauge.percent !== null"
                  class="h-2 w-full overflow-hidden rounded-full bg-surface-deep"
                  role="progressbar"
                  :aria-valuenow="printerMediaGauge.remaining"
                  :aria-valuemin="0"
                  :aria-valuemax="printerMediaGauge.capacity ?? 700"
                  aria-label="Pozostała liczba wydruków (papier i folia)"
                >
                  <div
                    :class="[
                      'h-full rounded-full transition-[width] duration-300',
                      printerMediaGauge.tone === 'error'
                        ? 'bg-destructive'
                        : printerMediaGauge.tone === 'warn'
                          ? 'bg-amber-400'
                          : 'bg-status-ok',
                    ]"
                    :style="{ width: `${printerMediaGauge.percent}%` }"
                  />
                </div>

                <p
                  v-if="printerMediaGauge.warningText"
                  :class="[
                    'text-lg font-medium',
                    printerMediaGauge.tone === 'error'
                      ? 'text-[var(--destructive-text)]'
                      : 'text-amber-200',
                  ]"
                >
                  {{ printerMediaGauge.warningText }}
                </p>
                <p
                  v-else-if="printerMediaGauge.firmwareVersion"
                  class="text-lg text-text-meta tabular-nums"
                >
                  {{ printerMediaGauge.firmwareVersion }} · licznik RFID folii (odczyt USB)
                </p>
              </div>
              <p
                v-else-if="printerStatus.found && !printerStatus.isOffline"
                class="text-lg text-text-meta"
              >
                Stan papieru i folii: odczyt z drukarki niedostępny (sprawdź połączenie USB).
              </p>

              <p
                v-if="!printerStatus.ready"
                class="rounded-lg border border-destructive/40 bg-destructive-bg px-3 py-1.5 text-lg font-medium text-[var(--destructive-text)]"
              >
                {{ printerStatus.detail }}
              </p>
            </div>
          </div>

          <!-- Prosta korekcja jasności zdjęcia (EV, Canon PTP 0xD104) na wierzchu -->
          <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-lg font-medium text-foreground">
                Jasność zdjęcia (EV)
              </span>
              <span class="font-mono text-lg font-semibold text-display-gold tabular-nums">
                {{ activeCameraEvLabel }}
              </span>
            </div>

            <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                class="touch-target min-h-12 text-lg"
                :disabled="!canAdjustCameraEv || activeCameraEvIndex <= 0"
                @click="stepCameraEv(-1)"
              >
                − Ciemniej
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="touch-target min-h-12 px-3 font-mono text-lg tabular-nums"
                :disabled="!canAdjustCameraEv || activeCameraEv === '0'"
                @click="applyCameraEv('0')"
              >
                0.0
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                class="touch-target min-h-12 text-lg"
                :disabled="!canAdjustCameraEv || activeCameraEvIndex >= CAMERA_EV_OPTIONS.length - 1"
                @click="stepCameraEv(1)"
              >
                + Jaśniej
              </Button>
            </div>

            <div class="grid grid-cols-5 gap-1.5">
              <button
                v-for="evPreset in QUICK_EV_PRESETS"
                :key="`ev-${evPreset}`"
                type="button"
                :disabled="!canAdjustCameraEv"
                :class="[
                  'touch-target min-h-12 cursor-pointer rounded-lg border px-1.5 font-mono text-lg font-medium transition-colors tabular-nums disabled:cursor-not-allowed disabled:opacity-45',
                  activeCameraEv === evPreset
                    ? 'border-primary bg-primary/15 text-display-gold'
                    : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                ]"
                @click="applyCameraEv(evPreset)"
              >
                {{ evPreset === '0' ? '0' : evPreset }}
              </button>
            </div>

            <p v-if="isCameraManualAe" class="text-lg text-amber-200">
              Pokrętło aparatu stoi na trybie M — jasność reguluj Migawką (Tv) lub ISO w sekcji Zaawansowane.
            </p>
            <p v-else-if="cameraStatus?.isBasicZone" class="text-lg text-amber-200">
              Przekręć pokrętło Canona na P lub Tv, aby odblokować regulację jasności (EV).
            </p>
            <p v-else class="text-lg text-text-meta">
              Działa od razu w trybie P / Tv / Av · kliknij np. −1.0 przy zbyt jasnym zdjęciu.
            </p>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <Button
              class="touch-target min-h-12 w-full px-3 text-lg sm:text-lg"
              :disabled="isRunningTestShot || !isSessionIdle || !isCameraConnected"
              @click="runStudioTestShot"
            >
              <CameraIcon data-icon="inline-start" />
              {{ isRunningTestShot ? 'Robię zdjęcie…' : 'Próbne zdjęcie' }}
            </Button>
            <Button
              variant="secondary"
              class="touch-target min-h-12 w-full px-3 text-lg sm:text-lg"
              :disabled="isRunningTestPrint || !isSessionIdle"
              @click="runStudioTestPrint"
            >
              <PrinterIcon data-icon="inline-start" />
              {{ isRunningTestPrint ? 'Drukowanie…' : 'Wydruk próbny (1 szt.)' }}
            </Button>
          </div>

          <p v-if="testShotInfo" class="text-lg text-muted-foreground tabular-nums">
            {{ testShotInfo }}
          </p>
          <img
            v-if="testShotPreviewUrl"
            :src="testShotPreviewUrl"
            alt="Podgląd próbnego zdjęcia"
            class="max-h-72 w-full rounded-xl border border-primary/35 bg-surface-deep object-contain"
          />
        </section>
            </div>

            <!-- Prawa kolumna: 2. Ramki PNG i układ, 3. Impreza i pokaz slajdów, 4. Powiadomienia i serwis -->
            <div class="flex min-w-0 flex-col gap-6">
        <!-- 2. Customowe ramki weselne PNG i pozycjonowanie pasków -->
        <section class="flex flex-col gap-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-2xl font-semibold text-foreground">2. Ramki weselne PNG i układ</span>
            <span class="text-lg text-text-meta">300 DPI · przezroczyste okna</span>
          </div>

          <p
            v-if="frameWarning"
            class="rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-lg text-primary"
          >
            {{ frameWarning }}
          </p>
          <p
            v-else-if="frameNotice"
            class="rounded-lg border border-status-ok/40 bg-status-ok/10 px-3 py-2 text-lg text-status-ok"
          >
            {{ frameNotice }}
          </p>

          <input
            ref="frame4x6Input"
            type="file"
            accept="image/png"
            class="hidden"
            @change="(e) => handleFrameFileChange('portrait_4x6', e)"
          />
          <input
            ref="frame2x6Input"
            type="file"
            accept="image/png"
            class="hidden"
            @change="(e) => handleFrameFileChange('strips_2x6', e)"
          />

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface-deep p-3.5">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-lg font-medium text-foreground">Zdjęcie 15×10 (1844×1240)</span>
                <Badge :variant="frame4x6DataUrl ? 'success' : 'secondary'" class="shrink-0 text-lg">
                  {{ frame4x6DataUrl ? 'Wgrana' : 'Brak' }}
                </Badge>
              </div>

              <!-- Żywy mini-podgląd poziomu 15×10 (stały czerwony spad + jasnozielona przestrzeń ramki + okno + wolne strefy) -->
              <div
                v-if="landscapePreviewPlan"
                data-testid="landscape-frame-live-preview"
                class="relative mx-auto aspect-[1844/1240] h-44 max-w-full overflow-hidden rounded border border-border bg-[#4A141C]"
              >
                <div
                  class="absolute bg-[#BBF7D0]"
                  :style="{
                    left: `${(OUTER_BLEED_X_PX / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    top: `${(OUTER_BLEED_Y_PX / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                    width: `${((SHEET_LANDSCAPE_WIDTH_PX - OUTER_BLEED_X_PX * 2) / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    height: `${((SHEET_LANDSCAPE_HEIGHT_PX - OUTER_BLEED_Y_PX * 2) / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                  }"
                />
                <div
                  v-for="(zone, zIdx) in landscapePreviewPlan.freeZones"
                  :key="`land-preview-zone-${zIdx}`"
                  class="absolute rounded-[2px] border border-dashed border-emerald-800/80 bg-white/80"
                  :style="{
                    left: `${(zone.x / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    top: `${(zone.y / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                    width: `${(zone.width / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    height: `${(zone.height / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                  }"
                />
                <div
                  v-for="(slot, idx) in landscapePreviewPlan.slots"
                  :key="`land-preview-slot-${idx}`"
                  class="absolute flex items-center justify-center rounded-[2px] border border-background/85 bg-card/90 text-lg font-semibold text-display-gold tabular-nums"
                  :style="{
                    left: `${(slot.dest.x / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    top: `${(slot.dest.y / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                    width: `${(slot.dest.width / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    height: `${(slot.dest.height / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                  }"
                >
                  {{ slot.dest.width }}×{{ slot.dest.height }}
                </div>
                <div
                  aria-hidden="true"
                  class="pointer-events-none absolute z-[5] border border-dashed border-destructive/75"
                  :style="{
                    left: `${(OUTER_BLEED_X_PX / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    top: `${(OUTER_BLEED_Y_PX / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                    width: `${((SHEET_LANDSCAPE_WIDTH_PX - OUTER_BLEED_X_PX * 2) / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                    height: `${((SHEET_LANDSCAPE_HEIGHT_PX - OUTER_BLEED_Y_PX * 2) / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                  }"
                />
                <img
                  v-if="frame4x6DataUrl"
                  :src="frame4x6DataUrl"
                  alt="Ramka 15x10"
                  class="pointer-events-none absolute inset-0 z-10 h-full w-full object-fill"
                />
              </div>

              <div class="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="touch-target min-h-12 flex-1 px-3 text-lg"
                  @click="openFramePicker('portrait_4x6')"
                >
                  <ImagePlusIcon data-icon="inline-start" />
                  Wgraj PNG
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="touch-target min-h-12 px-3.5 text-lg"
                  @click="handleLoadMockFrame('portrait_4x6')"
                >
                  <SparklesIcon data-icon="inline-start" />
                  Mock
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="download-template-4x6"
                  :disabled="downloadingTemplateLayout !== null"
                  class="touch-target min-h-12 w-full px-3.5 text-lg"
                  @click="handleDownloadFrameTemplate('portrait_4x6')"
                >
                  <DownloadIcon data-icon="inline-start" />
                  {{
                    downloadingTemplateLayout === 'portrait_4x6'
                      ? 'Generuję szablon 300 DPI…'
                      : 'Szablon PNG'
                  }}
                </Button>
                <Button
                  v-if="frame4x6DataUrl"
                  type="button"
                  variant="destructive"
                  size="sm"
                  class="touch-target min-h-12 w-full px-3.5 text-lg"
                  aria-label="Usuń ramkę 15×10"
                  @click="handleDeleteFrame('portrait_4x6')"
                >
                  <Trash2Icon data-icon="inline-start" class="size-4" />
                  Usuń ramkę
                </Button>
              </div>
            </div>

            <div class="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface-deep p-3.5">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-lg font-medium text-foreground">2 paski 5×15 (szablon 1 paska 644×1844)</span>
                <Badge :variant="frame2x6DataUrl ? 'success' : 'secondary'" class="shrink-0 text-lg">
                  {{ frame2x6DataUrl ? 'Wgrana' : 'Brak' }}
                </Badge>
              </div>

              <!-- Żywy mini-podgląd 3 slotów (stały czerwony spad + jasnozielona przestrzeń ramki paska + okna + strefy) -->
              <div
                v-if="stripPreviewPlan"
                data-testid="strip-frame-live-preview"
                class="relative mx-auto aspect-[1240/1844] h-52 overflow-hidden rounded border border-border bg-[#4A141C]"
              >
                <div
                  class="absolute bg-[#BBF7D0]"
                  :style="{
                    left: `${(OUTER_BLEED_X_PX / SHEET_WIDTH_PX) * 100}%`,
                    top: `${(OUTER_BLEED_Y_PX / SHEET_HEIGHT_PX) * 100}%`,
                    width: `${((SHEET_WIDTH_PX - OUTER_BLEED_X_PX * 2) / SHEET_WIDTH_PX) * 100}%`,
                    height: `${((SHEET_HEIGHT_PX - OUTER_BLEED_Y_PX * 2) / SHEET_HEIGHT_PX) * 100}%`,
                  }"
                />
                <div
                  v-for="(zone, zIdx) in stripPreviewPlan.freeZones"
                  :key="`zone-${zIdx}`"
                  class="absolute rounded-[2px] border border-dashed border-emerald-800/80 bg-white/80"
                  :style="{
                    left: `${(zone.x / SHEET_WIDTH_PX) * 100}%`,
                    top: `${(zone.y / SHEET_HEIGHT_PX) * 100}%`,
                    width: `${(zone.width / SHEET_WIDTH_PX) * 100}%`,
                    height: `${(zone.height / SHEET_HEIGHT_PX) * 100}%`,
                  }"
                />
                <div
                  v-for="(slot, idx) in stripPreviewPlan.slots"
                  :key="`slot-${idx}`"
                  class="absolute flex items-center justify-center rounded-[2px] border border-background/85 bg-card/90 text-xs font-semibold text-display-gold tabular-nums"
                  :style="{
                    left: `${(slot.dest.x / SHEET_WIDTH_PX) * 100}%`,
                    top: `${(slot.dest.y / SHEET_HEIGHT_PX) * 100}%`,
                    width: `${(slot.dest.width / SHEET_WIDTH_PX) * 100}%`,
                    height: `${(slot.dest.height / SHEET_HEIGHT_PX) * 100}%`,
                  }"
                >
                  {{ slot.shotIndex + 1 }}
                </div>
                <img
                  v-if="frame2x6DataUrl"
                  :src="frame2x6DataUrl"
                  alt="Ramka 5x15"
                  class="pointer-events-none absolute inset-0 z-10 h-full w-full object-fill"
                />
                <div
                  aria-hidden="true"
                  class="pointer-events-none absolute inset-y-0 left-1/2 z-20 -translate-x-1/2 border-l border-dashed border-emerald-700"
                />
              </div>

              <div class="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="touch-target min-h-12 flex-1 px-3 text-lg"
                  @click="openFramePicker('strips_2x6')"
                >
                  <ImagePlusIcon data-icon="inline-start" />
                  Wgraj PNG
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="touch-target min-h-12 px-3.5 text-lg"
                  @click="handleLoadMockFrame('strips_2x6')"
                >
                  <SparklesIcon data-icon="inline-start" />
                  Mock
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="download-template-2x6"
                  :disabled="downloadingTemplateLayout !== null"
                  class="touch-target min-h-12 w-full px-3.5 text-lg"
                  @click="handleDownloadFrameTemplate('strips_2x6')"
                >
                  <DownloadIcon data-icon="inline-start" />
                  {{
                    downloadingTemplateLayout === 'strips_2x6'
                      ? 'Generuję szablon 1 paska…'
                      : 'Szablon PNG (1 pasek)'
                  }}
                </Button>
                <Button
                  v-if="frame2x6DataUrl"
                  type="button"
                  variant="destructive"
                  size="sm"
                  class="touch-target min-h-12 w-full px-3.5 text-lg"
                  aria-label="Usuń ramkę 5×15"
                  @click="handleDeleteFrame('strips_2x6')"
                >
                  <Trash2Icon data-icon="inline-start" class="size-4" />
                  Usuń ramkę
                </Button>
              </div>
            </div>
          </div>

          <!-- Dynamiczne proporcje (aspect ratio) i marginesy (paski 5×15 + poziom 15×10) -->
          <div class="flex flex-col gap-3 rounded-xl border border-border bg-surface-deep p-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-lg font-medium text-foreground">
                Proporcje zdjęć i marginesy (dynamiczny szablon)
              </span>
              <span class="rounded-full border border-destructive/40 bg-destructive-bg px-2.5 py-0.5 text-lg font-medium text-[var(--destructive-text)] tabular-nums">
                Spad stały: {{ OUTER_BLEED_X_PX }} px ({{ pxToMm(OUTER_BLEED_X_PX) }} mm · DNP)
              </span>
            </div>

            <p
              v-if="activeScreenVsPhotoNotice"
              data-testid="screen-vs-photo-aspect-notice"
              :class="[
                'rounded-xl border px-3.5 py-2.5 text-lg leading-snug tabular-nums',
                activeScreenVsPhotoNotice.needsCropLines
                  ? 'border-amber-500/45 bg-amber-500/10 text-amber-200'
                  : 'border-border bg-card/60 text-muted-foreground',
              ]"
            >
              {{ activeScreenVsPhotoNotice.text }}
            </p>

            <div class="flex items-center justify-between gap-2">
              <div class="grid flex-1 grid-cols-2 gap-2" role="tablist" aria-label="Wybierz format do konfiguracji geometrii">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="geometryEditorLayout === 'strips_2x6'"
                  :class="[
                    'touch-target min-h-12 cursor-pointer rounded-lg border px-2.5 text-lg font-medium transition-colors',
                    geometryEditorLayout === 'strips_2x6'
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  ]"
                  @click="geometryEditorLayout = 'strips_2x6'"
                >
                  Paski 2× 5×15
                  <span v-if="activeStripSlot" class="ml-1 text-lg opacity-80 tabular-nums">
                    ({{ activeStripSlot.width }}×{{ activeStripSlot.height }})
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="geometryEditorLayout === 'portrait_4x6'"
                  :class="[
                    'touch-target min-h-12 cursor-pointer rounded-lg border px-2.5 text-lg font-medium transition-colors',
                    geometryEditorLayout === 'portrait_4x6'
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  ]"
                  @click="geometryEditorLayout = 'portrait_4x6'"
                >
                  Poziom 15×10
                  <span v-if="activeLandscapeSlot" class="ml-1 text-lg opacity-80 tabular-nums">
                    ({{ activeLandscapeSlot.width }}×{{ activeLandscapeSlot.height }})
                  </span>
                </button>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="touch-target min-h-12 px-2.5 text-lg"
                @click="
                  geometryEditorLayout === 'strips_2x6'
                    ? resetStripGeometry()
                    : resetLandscapeGeometry()
                "
              >
                <RotateCcwIcon class="size-3.5" data-icon="inline-start" />
                Domyślne
              </Button>
            </div>

            <!-- Sterowanie paskami 2× 5×15 -->
            <template v-if="geometryEditorLayout === 'strips_2x6'">
              <div class="flex flex-col gap-1.5">
                <span class="text-lg font-medium text-muted-foreground">
                  Proporcja okien zdjęć (paski)
                </span>
                <div
                  class="grid grid-cols-3 gap-2 sm:grid-cols-6"
                  role="radiogroup"
                  aria-label="Proporcja zdjęć na paskach 5×15"
                >
                  <button
                    v-for="opt in PHOTO_ASPECT_RATIO_OPTIONS"
                    :key="`strip-ar-${opt.id}`"
                    type="button"
                    role="radio"
                    :aria-checked="stripGeometry.aspectRatio === opt.id"
                    :class="[
                      'touch-target min-h-12 cursor-pointer rounded-lg border px-2 text-lg font-medium transition-colors tabular-nums',
                      stripGeometry.aspectRatio === opt.id
                        ? 'border-primary bg-primary/15 text-display-gold'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                    ]"
                    @click="updateStripGeometry({ aspectRatio: opt.id })"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1">
                  <div class="flex items-center justify-between text-lg tabular-nums">
                    <span class="text-muted-foreground">Margines boczny</span>
                    <span class="font-mono text-foreground">{{ stripGeometry.marginX }} px ({{ pxToMm(stripGeometry.marginX) }} mm)</span>
                  </div>
                  <input
                    type="range"
                    :min="STRIP_MARGIN_X_MIN_PX"
                    :max="STRIP_MARGIN_X_MAX_PX"
                    step="2"
                    :value="stripGeometry.marginX"
                    class="h-8 w-full cursor-pointer accent-primary"
                    @input="
                      updateStripGeometry({
                        marginX: Number(($event.target as HTMLInputElement).value),
                      })
                    "
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex items-center justify-between text-lg tabular-nums">
                    <span class="text-muted-foreground">Margines góra/dół</span>
                    <span class="font-mono text-foreground">{{ stripGeometry.marginY }} px ({{ pxToMm(stripGeometry.marginY) }} mm)</span>
                  </div>
                  <input
                    type="range"
                    :min="STRIP_MARGIN_Y_MIN_PX"
                    :max="STRIP_MARGIN_Y_MAX_PX"
                    step="2"
                    :value="stripGeometry.marginY"
                    class="h-8 w-full cursor-pointer accent-primary"
                    @input="
                      updateStripGeometry({
                        marginY: Number(($event.target as HTMLInputElement).value),
                      })
                    "
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex items-center justify-between text-lg tabular-nums">
                    <span class="text-muted-foreground">Odstęp między zdj.</span>
                    <span class="font-mono text-foreground">{{ stripGeometry.gap }} px ({{ pxToMm(stripGeometry.gap) }} mm)</span>
                  </div>
                  <input
                    type="range"
                    :min="STRIP_GAP_MIN_PX"
                    :max="STRIP_GAP_MAX_PX"
                    step="2"
                    :value="stripGeometry.gap"
                    class="h-8 w-full cursor-pointer accent-primary"
                    @input="
                      updateStripGeometry({
                        gap: Number(($event.target as HTMLInputElement).value),
                      })
                    "
                  />
                </label>
              </div>

              <div
                class="grid grid-cols-3 gap-3"
                role="radiogroup"
                aria-label="Położenie pionowe 3 zdjęć na paskach 5×15 cm"
              >
                <button
                  v-for="opt in STRIP_ALIGN_OPTIONS"
                  :key="opt.id"
                  type="button"
                  role="radio"
                  :aria-checked="stripVerticalAlign === opt.id"
                  :class="[
                    'touch-target flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors',
                    stripVerticalAlign === opt.id
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  ]"
                  @click="setStripVerticalAlign(opt.id)"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 18 30"
                    class="h-7 w-4 shrink-0"
                    fill="none"
                  >
                    <rect x="1" y="1" width="16" height="28" rx="2" stroke="currentColor" stroke-opacity="0.45" stroke-width="1" />
                    <template v-if="opt.id === 'top'">
                      <rect x="3" y="3" width="12" height="5" rx="0.8" fill="currentColor" />
                      <rect x="3" y="9.5" width="12" height="5" rx="0.8" fill="currentColor" />
                      <rect x="3" y="16" width="12" height="5" rx="0.8" fill="currentColor" />
                      <rect x="3" y="22.5" width="12" height="4.5" rx="0.8" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="1.5 1.5" />
                    </template>
                    <template v-else-if="opt.id === 'center'">
                      <rect x="3" y="3" width="12" height="2.8" rx="0.8" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="1.5 1.5" />
                      <rect x="3" y="7" width="12" height="4.8" rx="0.8" fill="currentColor" />
                      <rect x="3" y="12.8" width="12" height="4.8" rx="0.8" fill="currentColor" />
                      <rect x="3" y="18.6" width="12" height="4.8" rx="0.8" fill="currentColor" />
                      <rect x="3" y="24.4" width="12" height="2.6" rx="0.8" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="1.5 1.5" />
                    </template>
                    <template v-else>
                      <rect x="3" y="3" width="12" height="4.5" rx="0.8" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="1.5 1.5" />
                      <rect x="3" y="9" width="12" height="5" rx="0.8" fill="currentColor" />
                      <rect x="3" y="15.5" width="12" height="5" rx="0.8" fill="currentColor" />
                      <rect x="3" y="22" width="12" height="5" rx="0.8" fill="currentColor" />
                    </template>
                  </svg>
                  <div class="flex min-w-0 flex-col">
                    <span class="truncate text-lg font-semibold leading-tight">{{ opt.label }}</span>
                    <span class="truncate text-lg leading-tight opacity-75">{{ opt.hint }}</span>
                  </div>
                </button>
              </div>
            </template>

            <!-- Sterowanie poziomem 15×10 -->
            <template v-else>
              <div class="flex flex-col gap-1.5">
                <span class="text-lg font-medium text-muted-foreground">
                  Proporcja okna zdjęcia (poziom 15×10)
                </span>
                <div
                  class="grid grid-cols-3 gap-2 sm:grid-cols-6"
                  role="radiogroup"
                  aria-label="Proporcja zdjęcia na poziomie 15×10"
                >
                  <button
                    v-for="opt in PHOTO_ASPECT_RATIO_OPTIONS"
                    :key="`land-ar-${opt.id}`"
                    type="button"
                    role="radio"
                    :aria-checked="landscapeGeometry.aspectRatio === opt.id"
                    :class="[
                      'touch-target min-h-12 cursor-pointer rounded-lg border px-2 text-lg font-medium transition-colors tabular-nums',
                      landscapeGeometry.aspectRatio === opt.id
                        ? 'border-primary bg-primary/15 text-display-gold'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                    ]"
                    @click="updateLandscapeGeometry({ aspectRatio: opt.id })"
                  >
                    {{ opt.id === 'auto' ? 'Pełny' : opt.label }}
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1">
                  <div class="flex items-center justify-between text-lg tabular-nums">
                    <span class="text-muted-foreground">Margines boczny</span>
                    <span class="font-mono text-foreground">{{ landscapeGeometry.marginX }} px ({{ pxToMm(landscapeGeometry.marginX) }} mm)</span>
                  </div>
                  <input
                    type="range"
                    :min="LANDSCAPE_MARGIN_X_MIN_PX"
                    :max="LANDSCAPE_MARGIN_X_MAX_PX"
                    step="4"
                    :value="landscapeGeometry.marginX"
                    class="h-8 w-full cursor-pointer accent-primary"
                    @input="
                      updateLandscapeGeometry({
                        marginX: Number(($event.target as HTMLInputElement).value),
                      })
                    "
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex items-center justify-between text-lg tabular-nums">
                    <span class="text-muted-foreground">Margines góra/dół</span>
                    <span class="font-mono text-foreground">{{ landscapeGeometry.marginY }} px ({{ pxToMm(landscapeGeometry.marginY) }} mm)</span>
                  </div>
                  <input
                    type="range"
                    :min="LANDSCAPE_MARGIN_Y_MIN_PX"
                    :max="LANDSCAPE_MARGIN_Y_MAX_PX"
                    step="4"
                    :value="landscapeGeometry.marginY"
                    class="h-8 w-full cursor-pointer accent-primary"
                    @input="
                      updateLandscapeGeometry({
                        marginY: Number(($event.target as HTMLInputElement).value),
                      })
                    "
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex items-center justify-between text-lg tabular-nums">
                    <span class="text-muted-foreground">Pas dolny (Polaroid)</span>
                    <span class="font-mono text-foreground">{{ landscapeGeometry.extraBottomMargin }} px ({{ pxToMm(landscapeGeometry.extraBottomMargin) }} mm)</span>
                  </div>
                  <input
                    type="range"
                    :min="LANDSCAPE_EXTRA_BOTTOM_MIN_PX"
                    :max="LANDSCAPE_EXTRA_BOTTOM_MAX_PX"
                    step="4"
                    :value="landscapeGeometry.extraBottomMargin"
                    class="h-8 w-full cursor-pointer accent-primary"
                    @input="
                      updateLandscapeGeometry({
                        extraBottomMargin: Number(($event.target as HTMLInputElement).value),
                      })
                    "
                  />
                </label>
              </div>

              <div class="flex flex-col gap-1.5">
                <span class="text-lg font-medium text-muted-foreground">
                  Położenie zdjęcia (gdy proporcja zostawia wolne miejsce na grafikę)
                </span>
                <div
                  class="grid grid-cols-5 gap-2"
                  role="radiogroup"
                  aria-label="Położenie zdjęcia w arkuszu 15×10"
                >
                  <button
                    v-for="opt in LANDSCAPE_ALIGN_OPTIONS"
                    :key="`land-align-${opt.id}`"
                    type="button"
                    role="radio"
                    :aria-checked="landscapeGeometry.photoAlign === opt.id"
                    :class="[
                      'touch-target min-h-12 cursor-pointer rounded-lg border px-2 text-lg font-medium transition-colors',
                      landscapeGeometry.photoAlign === opt.id
                        ? 'border-primary bg-primary/15 text-display-gold'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                    ]"
                    @click="updateLandscapeGeometry({ photoAlign: opt.id })"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>
            </template>
          </div>

          <!-- Zwijana specyfikacja wymiarów i stref bezpiecznych PNG dla grafika (100% dynamiczna) -->
          <div class="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-surface-deep/75 p-3">
            <button
              type="button"
              class="touch-target flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 text-left text-lg font-medium text-display-gold"
              :aria-expanded="showPngSpecs"
              @click="showPngSpecs = !showPngSpecs"
            >
              <span>Wymiary i strefy bezpieczne PNG (300 DPI dla grafika)</span>
              <ChevronUpIcon v-if="showPngSpecs" class="size-4 shrink-0 text-muted-foreground" />
              <ChevronDownIcon v-else class="size-4 shrink-0 text-muted-foreground" />
            </button>

            <div
              v-if="showPngSpecs"
              data-testid="png-safe-zone-specs"
              class="flex flex-col gap-2.5 border-t border-border/60 pt-3 text-lg text-muted-foreground"
            >
              <p class="rounded-lg border border-primary/35 bg-primary/10 px-3 py-2 text-lg text-foreground">
                Pobrany szablon pasków ma rozmiar <strong>1 paska ({{ STRIP_SINGLE_TEMPLATE_WIDTH_PX }}×{{ STRIP_SINGLE_TEMPLATE_HEIGHT_PX }} px)</strong> z prawdziwie przezroczystymi oknami (<code class="font-mono text-display-gold">alpha = 0</code>), jasnozieloną ramką i stałym czerwonym spadem {{ OUTER_BLEED_X_PX }} px. <strong>Tło ramki maluj zawsze do samej krawędzi pliku (przykryj czerwony spad)</strong> — bez napisów i logo na spadzie; po wgraniu aplikacja sama złoży 2 paski 1:1.
              </p>

              <div class="overflow-x-auto">
                <table class="w-full border-collapse text-left text-lg tabular-nums">
                  <thead>
                    <tr class="border-b border-border text-text-meta">
                      <th class="py-1.5 pr-2 font-medium">Parametr</th>
                      <th class="py-1.5 pr-2 font-medium">Piksele (300 DPI)</th>
                      <th class="py-1.5 font-medium">Milimetry</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-border/50">
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Szablon 1 paska (do edycji)</td>
                      <td class="py-1.5 pr-2 font-mono">{{ STRIP_SINGLE_TEMPLATE_WIDTH_PX }} × {{ STRIP_SINGLE_TEMPLATE_HEIGHT_PX }} px (symetryczny)</td>
                      <td class="py-1.5">{{ pxToMm(STRIP_SINGLE_TEMPLATE_WIDTH_PX) }} × {{ pxToMm(STRIP_SINGLE_TEMPLATE_HEIGHT_PX) }} mm</td>
                    </tr>
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Spad zewnętrzny (stały DNP)</td>
                      <td class="py-1.5 pr-2 font-mono">{{ OUTER_BLEED_X_PX }} px (wszystkie 4 krawędzie)</td>
                      <td class="py-1.5">{{ pxToMm(OUTER_BLEED_X_PX) }} mm</td>
                    </tr>
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Arkusz 2× 5×15 (pion)</td>
                      <td class="py-1.5 pr-2 font-mono">{{ SHEET_WIDTH_PX }} × {{ SHEET_HEIGHT_PX }} px</td>
                      <td class="py-1.5">{{ pxToMm(SHEET_WIDTH_PX) }} × {{ pxToMm(SHEET_HEIGHT_PX) }} mm</td>
                    </tr>
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Linia cięcia gilotyny</td>
                      <td class="py-1.5 pr-2 font-mono">x = {{ STRIP_CUT_X_PX }} px (kopia +{{ STRIP_COPY_SHIFT_X_PX }} px)</td>
                      <td class="py-1.5">{{ pxToMm(STRIP_CUT_X_PX) }} mm</td>
                    </tr>
                    <tr v-if="activeStripSlot">
                      <td class="py-1.5 pr-2 text-foreground">Okno zdjęcia 2×6 ({{ aspectRatioLabel(stripGeometry.aspectRatio, 'strips_2x6') }})</td>
                      <td class="py-1.5 pr-2 font-mono">{{ activeStripSlot.width }} × {{ activeStripSlot.height }} px (odstęp {{ stripGeometry.gap }} px)</td>
                      <td class="py-1.5">{{ pxToMm(activeStripSlot.width) }} × {{ pxToMm(activeStripSlot.height) }} mm</td>
                    </tr>
                    <tr v-if="activeStripSlot && activeStripRightSlot">
                      <td class="py-1.5 pr-2 text-foreground">Pozycje X pasków (L / P)</td>
                      <td class="py-1.5 pr-2 font-mono">x = {{ activeStripSlot.x }} / {{ activeStripRightSlot.x }} px (marg. {{ stripGeometry.marginX }}/{{ stripGeometry.marginY }})</td>
                      <td class="py-1.5">{{ pxToMm(activeStripSlot.x) }} / {{ pxToMm(activeStripRightSlot.x) }} mm</td>
                    </tr>
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Pozycje Y ({{ activeStripAlignCoordsSummary.alignLabel }})</td>
                      <td class="py-1.5 pr-2 font-mono">{{ activeStripAlignCoordsSummary.slotsY }}</td>
                      <td class="py-1.5">3 ujęcia</td>
                    </tr>
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Arkusz 15×10 (poziom)</td>
                      <td class="py-1.5 pr-2 font-mono">{{ SHEET_LANDSCAPE_WIDTH_PX }} × {{ SHEET_LANDSCAPE_HEIGHT_PX }} px</td>
                      <td class="py-1.5">{{ pxToMm(SHEET_LANDSCAPE_WIDTH_PX) }} × {{ pxToMm(SHEET_LANDSCAPE_HEIGHT_PX) }} mm</td>
                    </tr>
                    <tr v-if="activeLandscapeSlot">
                      <td class="py-1.5 pr-2 text-foreground">Okno zdjęcia 15×10 ({{ aspectRatioLabel(landscapeGeometry.aspectRatio, 'portrait_4x6') }})</td>
                      <td class="py-1.5 pr-2 font-mono">{{ activeLandscapeSlot.width }} × {{ activeLandscapeSlot.height }} px (x={{ activeLandscapeSlot.x }}, y={{ activeLandscapeSlot.y }})</td>
                      <td class="py-1.5">{{ pxToMm(activeLandscapeSlot.width) }} × {{ pxToMm(activeLandscapeSlot.height) }} mm</td>
                    </tr>
                    <tr>
                      <td class="py-1.5 pr-2 text-foreground">Marginesy 15×10 (L/P · G/D · dół)</td>
                      <td class="py-1.5 pr-2 font-mono">{{ landscapeGeometry.marginX }} / {{ landscapeGeometry.marginY }} / +{{ landscapeGeometry.extraBottomMargin }} px</td>
                      <td class="py-1.5">{{ pxToMm(landscapeGeometry.marginX) }} / {{ pxToMm(landscapeGeometry.marginY) }} / +{{ pxToMm(landscapeGeometry.extraBottomMargin) }} mm</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p class="text-lg leading-relaxed text-text-meta tabular-nums">
                {{ activeStripAlignCoordsSummary.freeLabel }}
              </p>
              <p class="text-lg leading-relaxed text-text-meta tabular-nums">
                {{ activeLandscapeFreeZonesSummary }}
              </p>
            </div>
          </div>
        </section>

        <Separator />

        <!-- 3. Nazwa imprezy, archiwum i pokaz slajdów -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center gap-2">
            <FolderArchiveIcon class="size-4 text-primary" />
            <span class="text-2xl font-semibold text-foreground">3. Impreza, archiwum i pokaz slajdów</span>
          </div>

          <Input
            v-model="eventNameInput"
            placeholder="Opcjonalna nazwa imprezy (np. Wesele Ani i Tomka)"
            class="min-h-12 bg-surface-deep text-lg"
            aria-label="Nazwa imprezy do folderu archiwum"
            @blur="commitEventName"
            @keydown.enter="commitEventName"
          />
          <p class="break-all text-lg text-text-meta tabular-nums">
            Folder: {{ archivePaths?.eventDir ?? 'C:\\Zapisy z fotobudki\\<data>' }} (podfoldery RAW i Wydruki)
          </p>

          <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-lg font-medium text-foreground">
                Pokaz slajdów RAW (wygaszacz na bezczynności)
              </span>
              <Badge :variant="slideshowIdleSeconds > 0 ? 'success' : 'secondary'">
                {{ slideshowIdleSeconds > 0 ? `Po ${slideshowIdleSeconds} s` : 'Wyłączony' }}
              </Badge>
            </div>

            <div
              role="radiogroup"
              aria-label="Czas bezczynności do pokazu slajdów RAW"
              class="grid grid-cols-2 gap-3 sm:grid-cols-4"
            >
              <button
                v-for="opt in SLIDESHOW_IDLE_OPTIONS"
                :key="opt.value"
                type="button"
                role="radio"
                :aria-checked="slideshowIdleSeconds === opt.value"
                :class="[
                  'touch-target flex min-h-12 items-center justify-center rounded-xl border px-3 text-lg font-medium transition-colors tabular-nums',
                  slideshowIdleSeconds === opt.value
                    ? 'border-primary bg-primary/15 text-display-gold'
                    : 'border-border bg-card/70 text-foreground/85 hover:border-primary/45',
                ]"
                @click="setSlideshowIdleSeconds(opt.value)"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
        </section>

        <Separator />

        <!-- 4. Powiadomienia i Zaawansowane (zwinięte domyślnie) -->
        <section class="flex flex-col gap-3 pb-2">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <BellIcon class="size-4 text-primary" />
              <span class="text-2xl font-semibold text-foreground">4. Powiadomienia i serwis</span>
            </div>
            <Badge :variant="activeNotifications.length > 0 ? 'destructive' : 'success'">
              Aktywne alerty: {{ activeNotifications.length }}
            </Badge>
          </div>

          <div v-if="activeNotifications.length > 0" class="flex flex-col gap-3">
            <div
              v-for="item in activeNotifications"
              :key="item.id"
              class="flex flex-col gap-2.5 rounded-xl border border-destructive/45 bg-destructive-bg p-3.5"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 text-lg font-semibold text-[var(--destructive-text)]">
                <span>● AKTYWNE · {{ item.source }}</span>
                <span class="font-normal text-text-meta tabular-nums">
                  {{ formatNotificationTimestamp(item.timestampMs) }}
                </span>
              </div>
              <p class="text-lg text-foreground">{{ item.message }}</p>
              <p v-if="item.instruction" class="text-lg leading-relaxed text-display-gold">
                {{ item.instruction }}
              </p>
              <Button
                variant="secondary"
                size="sm"
                class="touch-target min-h-12 self-start px-4"
                @click="handleResolveNotification(item.id)"
              >
                <CheckIcon data-icon="inline-start" />
                Oznacz jako wykonane
              </Button>
            </div>
          </div>
          <p v-else class="text-lg text-muted-foreground">
            Brak aktywnych alertów — wszystkie systemy sprawne.
          </p>

          <!-- Zwijana sekcja: Zaawansowane i serwis -->
          <div class="flex flex-col gap-3 rounded-xl border border-border bg-surface-deep/80 p-3.5">
            <button
              type="button"
              class="touch-target flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 text-left text-lg font-medium text-display-gold"
              :aria-expanded="showAdvanced"
              @click="showAdvanced = !showAdvanced"
            >
              <span class="flex items-center gap-2">
                <SlidersHorizontalIcon class="size-4 shrink-0 text-primary" />
                <span>Zaawansowane i serwis (kalibracja, Canon, autostart)</span>
              </span>
              <ChevronUpIcon v-if="showAdvanced" class="size-4 shrink-0 text-muted-foreground" />
              <ChevronDownIcon v-else class="size-4 shrink-0 text-muted-foreground" />
            </button>

            <div v-if="showAdvanced" class="flex flex-col gap-4 border-t border-border/60 pt-3">
              <!-- Ręczna ekspozycja aparatu (Migawka Tv + ISO — pod ciemne sale w trybie Tv/M) -->
              <div class="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-card/55 p-3">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-lg font-medium text-foreground">
                    Ręczna ekspozycja aparatu (Tv / ISO)
                  </span>
                  <span class="font-mono text-lg text-text-meta tabular-nums">
                    {{ cameraStatus?.shutterSpeed ?? '—' }} · ISO {{ cameraStatus?.iso ?? 'Auto' }}
                  </span>
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class="text-lg text-muted-foreground">
                    Migawka (Tv) — działa gdy pokrętło stoi na Tv lub M (zalecane 1/60–1/100 s)
                  </span>
                  <div class="grid grid-cols-4 gap-1.5">
                    <button
                      v-for="tvOpt in CAMERA_TV_OPTIONS"
                      :key="`tv-${tvOpt}`"
                      type="button"
                      :disabled="!isCameraConnected || !isSessionIdle || isApplyingExposure"
                      :class="[
                        'touch-target min-h-12 cursor-pointer rounded-lg border px-2 font-mono text-lg font-medium transition-colors tabular-nums disabled:cursor-not-allowed disabled:opacity-45',
                        cameraStatus?.shutterSpeed === tvOpt
                          ? 'border-primary bg-primary/15 text-display-gold'
                          : 'border-border bg-surface-deep text-muted-foreground hover:border-primary/40 hover:text-foreground',
                      ]"
                      @click="applyCameraTv(tvOpt)"
                    >
                      {{ tvOpt }}
                    </button>
                  </div>
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class="text-lg text-muted-foreground">
                    Czułość ISO — w P i Tv zalecane Auto
                  </span>
                  <div class="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                    <button
                      v-for="isoOpt in CAMERA_ISO_OPTIONS"
                      :key="`iso-${isoOpt}`"
                      type="button"
                      :disabled="!isCameraConnected || !isSessionIdle || isApplyingExposure"
                      :class="[
                        'touch-target min-h-12 cursor-pointer rounded-lg border px-1.5 font-mono text-lg font-medium transition-colors tabular-nums disabled:cursor-not-allowed disabled:opacity-45',
                        (isoOpt === 'auto' && cameraStatus?.iso == null) ||
                        String(cameraStatus?.iso) === isoOpt
                          ? 'border-primary bg-primary/15 text-display-gold'
                          : 'border-border bg-surface-deep text-muted-foreground hover:border-primary/40 hover:text-foreground',
                      ]"
                      @click="applyCameraIso(isoOpt)"
                    >
                      {{ isoOpt === 'auto' ? 'Auto' : isoOpt }}
                    </button>
                  </div>
                </div>
              </div>

              <!-- Kalibracja opóźnienia migawki -->
              <div class="flex flex-col gap-2">
                <div class="flex items-center justify-between">
                  <span class="text-lg font-medium text-foreground">Opóźnienie migawki (ms)</span>
                  <span class="text-lg font-medium text-display-gold tabular-nums">
                    {{ countdownDelayMs }} ms
                  </span>
                </div>
                <div class="grid grid-cols-[auto_1fr_auto] items-center gap-3">
                  <Button
                    variant="secondary"
                    class="touch-target min-h-12 px-4 tabular-nums"
                    @click="adjustCountdownDelay(-COUNTDOWN_DELAY_STEP_MS)"
                  >
                    −50 ms
                  </Button>
                  <Input
                    v-model="delayInputValue"
                    type="number"
                    :min="MIN_COUNTDOWN_DELAY_MS"
                    :max="MAX_COUNTDOWN_DELAY_MS"
                    :step="COUNTDOWN_DELAY_STEP_MS"
                    class="min-h-12 bg-card text-center text-lg font-semibold text-display-gold tabular-nums"
                    aria-label="Opóźnienie odliczania w milisekundach"
                  />
                  <Button
                    variant="secondary"
                    class="touch-target min-h-12 px-4 tabular-nums"
                    @click="adjustCountdownDelay(COUNTDOWN_DELAY_STEP_MS)"
                  >
                    +50 ms
                  </Button>
                </div>
                <p class="text-lg text-text-meta">
                  Domyślnie 450 ms (Wariant Y). Zwiększ, jeśli zdjęcie wypada po zerze.
                </p>
              </div>

              <CanonAutoPowerOffGuide compact />

              <label class="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-card/70 px-4 py-2.5 text-lg sm:text-lg text-foreground">
                <input
                  type="checkbox"
                  :checked="autoPowerOffConfirmed"
                  class="size-5 shrink-0 accent-[#D6BA73]"
                  @change="(e) => setAutoPowerOffConfirmed((e.target as HTMLInputElement).checked)"
                />
                <span>Potwierdzam: wyłączyłem Auto Power Off w aparacie Canon</span>
              </label>

              <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-4 py-2.5 text-lg sm:text-lg text-foreground">
                <span>Uruchamiaj MagicPhotobooth przy starcie Windowsa</span>
                <input
                  type="checkbox"
                  :checked="autostartEnabled"
                  class="size-5 shrink-0 accent-[#D6BA73]"
                  @change="(e) => toggleAutostart((e.target as HTMLInputElement).checked)"
                />
              </label>

              <Button
                variant="secondary"
                class="touch-target min-h-12"
                :disabled="isRestartingCamera"
                @click="softRestartCamera"
              >
                <RefreshCwIcon data-icon="inline-start" />
                {{ isRestartingCamera ? 'Restartowanie aparatu…' : 'Miękki restart połączenia z aparatem' }}
              </Button>

              <div v-if="archivedNotifications.length > 0" class="flex flex-col gap-1.5">
                <span class="text-lg font-medium text-text-meta">Historia powiadomień</span>
                <div
                  v-for="item in archivedNotifications"
                  :key="item.id"
                  class="rounded-lg border border-border/60 bg-card/60 px-3 py-2 text-lg text-muted-foreground"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span class="font-medium text-status-ok">✓ Wykonane</span>
                      · <span>[{{ item.source }}]</span>
                    </span>
                    <span class="text-lg text-text-meta tabular-nums">
                      {{ formatNotificationTimestamp(item.timestampMs) }}
                    </span>
                  </div>
                  <p class="mt-0.5">{{ item.message }}</p>
                </div>
              </div>
            </div>
          </div>

          <!-- Zwijana sekcja: Pilot na telefon i Hotspot (odłożone do kolejnego etapu) -->
          <div class="flex flex-col gap-3 rounded-xl border border-border/75 bg-surface-deep/60 p-3.5">
            <button
              type="button"
              class="touch-target flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 text-left text-lg font-medium text-muted-foreground"
              :aria-expanded="showPilotSection"
              @click="showPilotSection = !showPilotSection"
            >
              <span class="flex items-center gap-2">
                <WifiIcon class="size-4 shrink-0 text-primary/80" />
                <span>Pilot na telefon i Hotspot Wi-Fi (opcjonalne)</span>
              </span>
              <ChevronUpIcon v-if="showPilotSection" class="size-4 shrink-0 text-muted-foreground" />
              <ChevronDownIcon v-else class="size-4 shrink-0 text-muted-foreground" />
            </button>

            <div v-if="showPilotSection" class="flex flex-col gap-4 border-t border-border/60 pt-3">
              <div class="flex flex-wrap items-center justify-between gap-4 sm:flex-nowrap">
                <div class="flex min-w-0 flex-1 flex-col gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <Badge :variant="remoteInfo?.active && remoteInfo?.lanAvailable ? 'success' : 'secondary'">
                      {{ remoteInfo?.active && remoteInfo?.lanAvailable ? 'Gotowy w Wi-Fi' : 'Brak sieci Wi-Fi' }}
                    </Badge>
                    <Badge v-if="remoteInfo?.httpsActive" variant="success">
                      <ShieldCheckIcon data-icon="inline-start" />
                      HTTPS :{{ remoteInfo.httpsPort }}
                    </Badge>
                  </div>

                  <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tryb adresu QR pilota operatora">
                    <button
                      type="button"
                      role="radio"
                      :disabled="!remoteInfo?.httpsActive || !remoteInfo?.mdnsActive"
                      :aria-checked="effectivePilotQrMode === 'https_mdns'"
                      :class="[
                        'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-lg font-semibold transition-colors disabled:opacity-40',
                        effectivePilotQrMode === 'https_mdns'
                          ? 'border-primary bg-primary/15 text-foreground'
                          : 'border-border bg-card text-muted-foreground',
                      ]"
                      @click="pilotQrMode = 'https_mdns'"
                    >
                      fotobudka.local
                    </button>
                    <button
                      type="button"
                      role="radio"
                      :disabled="!remoteInfo?.httpsActive"
                      :aria-checked="effectivePilotQrMode === 'https_ip'"
                      :class="[
                        'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-lg font-semibold transition-colors disabled:opacity-40',
                        effectivePilotQrMode === 'https_ip'
                          ? 'border-primary bg-primary/15 text-foreground'
                          : 'border-border bg-card text-muted-foreground',
                      ]"
                      @click="pilotQrMode = 'https_ip'"
                    >
                      IP (HTTPS)
                    </button>
                    <button
                      type="button"
                      role="radio"
                      :aria-checked="effectivePilotQrMode === 'http'"
                      :class="[
                        'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-lg font-semibold transition-colors',
                        effectivePilotQrMode === 'http'
                          ? 'border-primary bg-primary/15 text-foreground'
                          : 'border-border bg-card text-muted-foreground',
                      ]"
                      @click="pilotQrMode = 'http'"
                    >
                      HTTP :3000
                    </button>
                  </div>

                  <span class="truncate text-lg text-text-meta tabular-nums">
                    {{ activePilotDisplayUrl }}
                  </span>

                  <div class="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      class="touch-target min-h-12 px-3.5 text-lg"
                      @click="regeneratePilotQr"
                    >
                      <RefreshCwIcon data-icon="inline-start" />
                      Nowy QR
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      class="touch-target min-h-12 px-3.5 text-lg"
                      @click="showCaInstallCard = !showCaInstallCard"
                    >
                      <ShieldCheckIcon data-icon="inline-start" />
                      Certyfikat CA
                    </Button>
                  </div>
                </div>

                <div
                  v-if="qrDataUrl"
                  class="flex size-[140px] shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-[#F7F5EF] p-2"
                >
                  <img :src="qrDataUrl" alt="Kod QR pilota operatora" class="size-full object-contain" />
                </div>
              </div>

              <div
                v-if="showCaInstallCard"
                class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/70 p-3 sm:flex-nowrap"
              >
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <p class="break-all font-mono text-lg text-primary tabular-nums">
                    {{ remoteInfo?.caSetupUrl || 'http://127.0.0.1:3000/setup' }}
                  </p>
                  <p class="text-lg text-muted-foreground">
                    Jednorazowa instalacja certyfikatu CA odblokowuje PWA po HTTPS.
                  </p>
                </div>
                <div
                  v-if="caSetupQrDataUrl"
                  class="flex size-[104px] shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-[#F7F5EF] p-1.5"
                >
                  <img :src="caSetupQrDataUrl" alt="Kod QR instalacji CA" class="size-full object-contain" />
                </div>
              </div>

              <!-- Hotspot laptopa -->
              <div class="flex flex-col gap-2.5 border-t border-border/60 pt-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="flex items-center gap-2 text-lg font-medium text-foreground">
                    <RadioIcon class="size-4 text-primary" />
                    Hotspot Wi-Fi z laptopa
                  </span>
                  <Badge :variant="hotspotStatus?.active ? 'success' : 'secondary'">
                    {{ hotspotStatus?.active ? 'Aktywny' : 'Wyłączony' }}
                  </Badge>
                </div>
                <p class="text-lg text-muted-foreground tabular-nums">{{ hotspotStateLabel }}</p>

                <div class="flex flex-wrap items-center gap-3">
                  <Button
                    :variant="hotspotStatus?.active ? 'secondary' : 'default'"
                    size="sm"
                    class="touch-target min-h-12 flex-1 text-lg"
                    :disabled="isTogglingHotspot || hotspotStatus?.state === 'unsupported'"
                    @click="toggleHotspot(!hotspotStatus?.active)"
                  >
                    <RadioIcon data-icon="inline-start" />
                    {{ hotspotStatus?.active ? 'Wyłącz hotspot' : 'Włącz hotspot laptopa' }}
                  </Button>
                  <Button
                    v-if="!hotspotStatus?.active && hotspotStatus"
                    type="button"
                    variant="outline"
                    size="sm"
                    class="touch-target min-h-12 px-3 text-lg"
                    @click="showHotspotDetails = !showHotspotDetails"
                  >
                    {{ showHotspotDetails ? 'Ukryj dane' : 'Dane Wi-Fi' }}
                  </Button>
                </div>

                <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-card/60 px-3 py-2 text-lg text-foreground">
                  <span>Autostart hotspota przy starcie</span>
                  <input
                    type="checkbox"
                    :checked="hotspotStatus?.autoStart ?? false"
                    :disabled="hotspotStatus?.state === 'unsupported'"
                    class="size-4 shrink-0 accent-[#D6BA73]"
                    @change="(e) => toggleHotspotAutoStart((e.target as HTMLInputElement).checked)"
                  />
                </label>

                <div
                  v-if="hotspotStatus && (hotspotStatus.active || showHotspotDetails)"
                  class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/70 p-3 sm:flex-nowrap"
                >
                  <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span class="truncate font-mono text-lg font-semibold text-display-gold">
                      {{ hotspotStatus.ssid }}
                    </span>
                    <span class="truncate font-mono text-lg text-foreground tabular-nums">
                      Hasło: {{ hotspotStatus.passphrase || '—' }}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      class="touch-target min-h-12 self-start px-3 text-lg"
                      :disabled="isTogglingHotspot || hotspotStatus?.state === 'unsupported'"
                      @click="regenerateHotspotPassphrase"
                    >
                      <KeyRoundIcon data-icon="inline-start" />
                      Nowe hasło
                    </Button>
                  </div>
                  <div
                    v-if="wifiQrDataUrl"
                    class="flex size-[120px] shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-[#F7F5EF] p-1.5"
                  >
                    <img :src="wifiQrDataUrl" alt="Kod QR Wi-Fi hotspota" class="size-full object-contain" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
            </div>
          </div>
        </div>
      </div>

      <!-- Stała stopka: Wyjście z aplikacji zawsze widoczne bez przewijania -->
      <SheetFooter class="mx-auto flex w-full max-w-[1680px] flex-row items-center justify-between gap-4 border-t border-border px-1 pt-5 pb-0 sm:px-2">
        <Button
          variant="destructive"
          class="touch-target min-h-14 px-6 text-lg font-semibold"
          @click="handleExitToDesktop"
        >
          <LogOutIcon data-icon="inline-start" class="size-5" />
          {{ exitArmed ? 'Potwierdź wyjście z apki' : 'Wyjdź z aplikacji' }}
        </Button>

        <Button variant="secondary" class="touch-target min-h-14 px-8 text-lg font-semibold" @click="open = false">
          Zamknij panel
        </Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
