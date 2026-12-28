<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import QRCode from 'qrcode'
import {
  BellIcon,
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Columns2Icon,
  FocusIcon,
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
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  WifiIcon,
} from '@lucide/vue'
import CanonAutoPowerOffGuide from '@/components/CanonAutoPowerOffGuide.vue'
import MockHardwarePanel from '@/components/MockHardwarePanel.vue'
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
  COUNTDOWN_DELAY_STEP_MS,
  MAX_COUNTDOWN_DELAY_MS,
  MIN_COUNTDOWN_DELAY_MS,
  type CameraAfMode,
  type PrintLayout,
} from '@/domain/types'
import { isMockHardwareEnabled } from '@/services/factories'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const open = defineModel<boolean>('open', { required: true })

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()

const isMockMode = isMockHardwareEnabled()

const {
  selectedLayout,
  countdownDelayMs,
  eventName,
  autoPowerOffConfirmed,
  afMode,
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
  isFocusingCamera,
} = storeToRefs(settingsStore)
const {
  setSelectedLayout,
  setCountdownDelayMs,
  adjustCountdownDelay,
  setAutoPowerOffConfirmed,
  setAfMode,
  runCameraAutofocus,
  loadMockFrameForLayout,
  setFrameForLayout,
  updateEventName,
  refreshHardwareStatus,
  refreshDiagnostics,
  resolveDiagnostic,
  regeneratePilotQr,
  toggleHotspot,
  toggleHotspotAutoStart,
  regenerateHotspotPassphrase,
  toggleAutostart,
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
const showCaInstallCard = shallowRef<boolean>(false)
const showHotspotDetails = shallowRef<boolean>(false)
const frameNotice = shallowRef<string | null>(null)
const frameWarning = shallowRef<string | null>(null)
const exitArmed = shallowRef(false)
let exitTimer: number | null = null

const effectivePilotQrMode = computed<PilotQrMode>(() => {
  const info = remoteInfo.value
  if (!info || !info.httpsActive) {
    return 'http'
  }
  if (pilotQrMode.value === 'https_mdns' && !info.mdnsActive) {
    return 'https_ip'
  }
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
    const ip = st.adapterIp ?? st.expectedIp
    return `Aktywny · ${ip} · Połączone telefony: ${st.connectedClients}`
  }
  if (st.state === 'starting') return 'Uruchamianie sieci Wi-Fi…'
  if (st.state === 'unsupported') return 'Karta Wi-Fi nie obsługuje SoftAP'
  if (st.state === 'error') return 'Błąd uruchamiania hotspota'
  return 'Wyłączony'
})

const isSessionIdle = computed(() => sessionState.value.kind === 'idle')

const AF_MODE_OPTIONS: readonly {
  readonly id: CameraAfMode
  readonly label: string
  readonly description: string
}[] = [
  {
    id: 'quick',
    label: 'Szybki 9-pkt',
    description: 'Czujnik fazowy ~0,4 s (najlepszy w ciemnej sali)',
  },
  {
    id: 'live_face',
    label: 'Twarze',
    description: 'Wykrywanie twarzy w Live View (cichy, do 3,2 s)',
  },
  {
    id: 'manual',
    label: 'Stała (MF)',
    description: 'Bez AF między ujęciami — stała ostrość',
  },
]

const activeAfModeDescription = computed(
  () => AF_MODE_OPTIONS.find((option) => option.id === afMode.value)?.description ?? '',
)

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
  if (status.isOutOfPaper) items.push({ label: 'Brak papieru / folii', alert: true })
  if (status.isPaperJammed) items.push({ label: 'Zacięcie papieru', alert: true })
  if (status.isDoorOpened) items.push({ label: 'Otwarta pokrywa', alert: true })
  if (status.isInError) items.push({ label: 'Stan błędu', alert: true })
  items.push({ label: `Zadania: ${status.jobs}`, alert: false })
  return items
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
      tone: status.isBasicZone ? 'error' : 'neutral',
    })
  }
  if (status.shutterSpeed) {
    const shutterTone: TelemetryPillTone =
      typeof status.shutterSpeedUs === 'number'
        ? status.shutterSpeedUs > 10000
          ? 'error'
          : status.shutterSpeedUs > 8000
            ? 'warn'
            : 'neutral'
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
      return 'rounded-full border border-destructive/45 bg-destructive-bg px-2.5 py-0.5 text-xs font-medium text-[var(--destructive-text)] tabular-nums'
    case 'warn':
      return 'rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-200 tabular-nums'
    case 'ok':
      return 'rounded-full border border-status-ok/45 bg-status-ok/15 px-2.5 py-0.5 text-xs font-medium text-status-ok tabular-nums'
    default:
      return 'rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums'
  }
}

const delayInputValue = computed<number>({
  get: () => countdownDelayMs.value,
  set: (val: string | number) => {
    setCountdownDelayMs(Number(val))
  },
})

const eventNameInput = computed<string>({
  get: () => eventName.value,
  set: (val: string) => {
    void updateEventName(val)
  },
})

async function buildQrDataUrl(payload: string | undefined, width = 280): Promise<string> {
  if (!payload) {
    return ''
  }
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

async function renderQrImage(url: string | undefined): Promise<void> {
  qrDataUrl.value = await buildQrDataUrl(url, 280)
}

async function renderCaSetupQrImage(url: string | undefined): Promise<void> {
  caSetupQrDataUrl.value = await buildQrDataUrl(url, 220)
}

async function renderWifiQrImage(payload: string | undefined): Promise<void> {
  wifiQrDataUrl.value = await buildQrDataUrl(payload, 240)
}

watch(
  activePilotQrUrl,
  (url) => {
    void renderQrImage(url)
  },
  { immediate: true },
)

watch(
  () => remoteInfo.value?.caSetupUrl,
  (url) => {
    void renderCaSetupQrImage(url)
  },
  { immediate: true },
)

watch(
  () => hotspotStatus.value?.wifiQrPayload,
  (payload) => {
    void renderWifiQrImage(payload)
  },
  { immediate: true },
)

watch(open, (isOpen) => {
  if (isOpen) {
    frameWarning.value = null
    frameNotice.value = null
    exitArmed.value = false
    void refreshHardwareStatus()
    void refreshDiagnostics()
    void renderQrImage(activePilotQrUrl.value)
    void renderCaSetupQrImage(remoteInfo.value?.caSetupUrl)
    void renderWifiQrImage(hotspotStatus.value?.wifiQrPayload)
  }
})

function handleSelectLayout(layout: PrintLayout): void {
  setSelectedLayout(layout)
}

async function handleStartSessionFromPanel(): Promise<void> {
  open.value = false
  await startSession(selectedLayout.value)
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

function handleFrameFileChange(layout: PrintLayout, event: Event): void {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) return
  frameWarning.value = null
  frameNotice.value = null

  const expectedW = layout === 'portrait_4x6' ? 1844 : 1240
  const expectedH = layout === 'portrait_4x6' ? 1240 : 1844

  const reader = new FileReader()
  reader.onload = () => {
    const dataUrl = typeof reader.result === 'string' ? reader.result : null
    if (!dataUrl) return

    const probe = new Image()
    probe.onload = () => {
      if (probe.naturalWidth !== expectedW || probe.naturalHeight !== expectedH) {
        frameWarning.value = `Wgrana ramka ma wymiary ${probe.naturalWidth}×${probe.naturalHeight} px (zalecane ${expectedW}×${expectedH} px @ 300 DPI).`
      } else {
        frameNotice.value = `Ramka „${file.name}” (${probe.naturalWidth}×${probe.naturalHeight} px) aktywna.`
      }
      setFrameForLayout(layout, dataUrl)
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
  exitArmed.value = false
  await quitToWindowsDesktop()
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      class="flex h-full w-[min(100vw,640px)] flex-col justify-between overflow-x-hidden border-l border-border bg-card p-5 sm:p-6 data-[side=right]:w-[min(100vw,640px)] data-[side=right]:sm:max-w-[640px]"
    >
      <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto px-2.5">
        <SheetHeader class="p-0">
          <div class="flex flex-wrap items-center justify-between gap-2 pr-14">
            <SheetTitle class="text-2xl font-medium tracking-[-0.02em] text-display-gold">
              Panel operatora
            </SheetTitle>
            <Badge v-if="autoSaveNotice" variant="success">
              <CheckIcon data-icon="inline-start" />
              {{ autoSaveNotice }}
            </Badge>
          </div>
          <SheetDescription class="text-xs text-muted-foreground">
            Wszystkie zmiany zapisują się automatycznie · tryb ZERO-GUI · skrót Ctrl+Shift+O
          </SheetDescription>
        </SheetHeader>

        <p
          v-if="lastSettingsError"
          class="rounded-lg border border-destructive/40 bg-destructive-bg px-3.5 py-2.5 text-xs font-medium text-[var(--destructive-text)]"
        >
          {{ lastSettingsError }}
        </p>

        <MockHardwarePanel v-if="isMockMode" />

        <Separator />

        <!-- 1. Format wydruku (15x10 poziom / 2x 5x15 paski) + szybki start sesji -->
        <section class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-base font-medium text-foreground">Format wydruku i sesja</span>
            <span class="text-xs text-text-meta">
              {{ selectedLayout === 'portrait_4x6' ? 'Poziom 15×10 (bez cięcia)' : 'Pion 2× 5×15 (gilotyna)' }}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-4">
            <button
              type="button"
              :class="[
                'touch-target flex min-h-16 min-w-0 cursor-pointer flex-col items-start justify-center gap-1 rounded-xl border p-3.5 text-left transition-colors',
                selectedLayout === 'portrait_4x6'
                  ? 'border-primary bg-primary/15 text-foreground'
                  : 'border-border bg-surface-deep text-muted-foreground hover:border-primary/40 hover:text-foreground',
              ]"
              @click="handleSelectLayout('portrait_4x6')"
            >
              <div class="flex items-center gap-2 text-sm font-semibold">
                <ImageIcon class="size-4 shrink-0 text-primary" />
                <span>Pełne zdjęcie 15×10</span>
              </div>
              <span class="text-xs opacity-80">1 kadr · poziom 1844×1240</span>
            </button>

            <button
              type="button"
              :class="[
                'touch-target flex min-h-16 min-w-0 cursor-pointer flex-col items-start justify-center gap-1 rounded-xl border p-3.5 text-left transition-colors',
                selectedLayout === 'strips_2x6'
                  ? 'border-primary bg-primary/15 text-foreground'
                  : 'border-border bg-surface-deep text-muted-foreground hover:border-primary/40 hover:text-foreground',
              ]"
              @click="handleSelectLayout('strips_2x6')"
            >
              <div class="flex items-center gap-2 text-sm font-semibold">
                <Columns2Icon class="size-4 shrink-0 text-primary" />
                <span>Dwa paski 5×15</span>
              </div>
              <span class="text-xs opacity-80">3 kadry · pion 1240×1844 · cięcie</span>
            </button>
          </div>

          <div class="flex flex-wrap gap-4">
            <Button
              v-if="isSessionIdle"
              class="touch-target min-h-12 flex-1"
              @click="handleStartSessionFromPanel"
            >
              <PlayIcon data-icon="inline-start" />
              Rozpocznij sesję ({{ selectedLayout === 'portrait_4x6' ? '15×10' : '2× 5×15' }})
            </Button>
            <Button
              v-else
              variant="secondary"
              class="touch-target min-h-12 flex-1"
              @click="handleCancelSessionFromPanel"
            >
              <RotateCcwIcon data-icon="inline-start" />
              Przerwij bieżącą sesję i wróć do startu
            </Button>
          </div>
        </section>

        <Separator />

        <!-- 2. Customowe ramki weselne PNG + przycisk Mock -->
        <section class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-base font-medium text-foreground">Ramki weselne PNG</span>
            <span class="text-xs text-text-meta">300 DPI · przezroczyste okna</span>
          </div>

          <p v-if="frameWarning" class="rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs text-primary">
            {{ frameWarning }}
          </p>
          <p v-else-if="frameNotice" class="rounded-lg border border-status-ok/40 bg-status-ok/10 px-3 py-2 text-xs text-status-ok">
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

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div class="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface-deep p-3.5">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-xs font-medium text-foreground">Zdjęcie 15×10 (1844×1240)</span>
                <Badge :variant="frame4x6DataUrl ? 'success' : 'secondary'" class="shrink-0 text-[10px]">
                  {{ frame4x6DataUrl ? 'Wgrana' : 'Brak' }}
                </Badge>
              </div>
              <img
                v-if="frame4x6DataUrl"
                :src="frame4x6DataUrl"
                alt="Ramka 15x10"
                class="h-24 w-full rounded border border-border bg-card object-contain"
              />
              <div class="flex flex-wrap items-center gap-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="touch-target min-h-12 flex-1 px-3 text-xs"
                  @click="openFramePicker('portrait_4x6')"
                >
                  <ImagePlusIcon data-icon="inline-start" />
                  Wgraj PNG
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="touch-target min-h-12 px-3.5 text-xs"
                  @click="handleLoadMockFrame('portrait_4x6')"
                >
                  <SparklesIcon data-icon="inline-start" />
                  Mock
                </Button>
                <Button
                  v-if="frame4x6DataUrl"
                  type="button"
                  variant="destructive"
                  size="sm"
                  class="touch-target min-h-12 px-3.5 text-xs"
                  aria-label="Usuń ramkę 15×10"
                  @click="setFrameForLayout('portrait_4x6', null)"
                >
                  <Trash2Icon data-icon="inline-start" class="size-4" />
                  Usuń
                </Button>
              </div>
            </div>

            <div class="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface-deep p-3.5">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-xs font-medium text-foreground">2 paski 5×15 (1240×1844)</span>
                <Badge :variant="frame2x6DataUrl ? 'success' : 'secondary'" class="shrink-0 text-[10px]">
                  {{ frame2x6DataUrl ? 'Wgrana' : 'Brak' }}
                </Badge>
              </div>
              <img
                v-if="frame2x6DataUrl"
                :src="frame2x6DataUrl"
                alt="Ramka 5x15"
                class="h-24 w-full rounded border border-border bg-card object-contain"
              />
              <div class="flex flex-wrap items-center gap-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="touch-target min-h-12 flex-1 px-3 text-xs"
                  @click="openFramePicker('strips_2x6')"
                >
                  <ImagePlusIcon data-icon="inline-start" />
                  Wgraj PNG
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="touch-target min-h-12 px-3.5 text-xs"
                  @click="handleLoadMockFrame('strips_2x6')"
                >
                  <SparklesIcon data-icon="inline-start" />
                  Mock
                </Button>
                <Button
                  v-if="frame2x6DataUrl"
                  type="button"
                  variant="destructive"
                  size="sm"
                  class="touch-target min-h-12 px-3.5 text-xs"
                  aria-label="Usuń ramkę 5×15"
                  @click="setFrameForLayout('strips_2x6', null)"
                >
                  <Trash2Icon data-icon="inline-start" class="size-4" />
                  Usuń
                </Button>
              </div>
            </div>
          </div>
        </section>

        <Separator />

        <!-- 3. Pilot operatora (ADR-0006: Lokalny HTTPS :3443 + mDNS + fallback IP/HTTP + instalator CA) -->
        <section class="flex flex-col gap-3.5 rounded-xl border border-border bg-surface-deep p-4">
          <div class="flex flex-wrap items-center justify-between gap-4 sm:flex-nowrap">
            <div class="flex min-w-0 flex-1 flex-col gap-2.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-base font-medium text-foreground">Pilot na telefon</span>
                <Badge :variant="remoteInfo?.active && remoteInfo?.lanAvailable ? 'success' : 'destructive'">
                  <WifiIcon data-icon="inline-start" />
                  {{
                    remoteInfo?.active && remoteInfo?.lanAvailable
                      ? 'Gotowy w Wi-Fi'
                      : !remoteInfo?.active
                        ? 'Port :3000 nieaktywny'
                        : 'Brak sieci Wi-Fi'
                  }}
                </Badge>
                <Badge
                  v-if="remoteInfo?.httpsActive"
                  variant="success"
                >
                  <ShieldCheckIcon data-icon="inline-start" />
                  {{ remoteInfo.mdnsActive ? `HTTPS :${remoteInfo.httpsPort} + mDNS` : `HTTPS :${remoteInfo.httpsPort} (IP)` }}
                </Badge>
                <Badge v-else variant="secondary">
                  HTTP :{{ remoteInfo?.port ?? 3000 }} (Plan B)
                </Badge>
              </div>

              <p class="text-xs leading-relaxed text-muted-foreground">
                Zeskanuj kod QR aparatem telefonu. Dostęp zabezpieczony tokenem (wyłącznie dla operatora).
              </p>

              <!-- Przełącznik trybu QR Pilota -->
              <div
                class="grid grid-cols-3 gap-2"
                role="radiogroup"
                aria-label="Tryb adresu QR pilota operatora"
              >
                <button
                  type="button"
                  role="radio"
                  :disabled="!remoteInfo?.httpsActive || !remoteInfo?.mdnsActive"
                  :aria-checked="effectivePilotQrMode === 'https_mdns'"
                  :class="[
                    'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 py-1.5 text-center text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                    effectivePilotQrMode === 'https_mdns'
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  ]"
                  @click="pilotQrMode = 'https_mdns'"
                >
                  fotobudka.local (HTTPS)
                </button>
                <button
                  type="button"
                  role="radio"
                  :disabled="!remoteInfo?.httpsActive"
                  :aria-checked="effectivePilotQrMode === 'https_ip'"
                  :class="[
                    'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 py-1.5 text-center text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                    effectivePilotQrMode === 'https_ip'
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  ]"
                  @click="pilotQrMode = 'https_ip'"
                >
                  Adres IP (HTTPS)
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="effectivePilotQrMode === 'http'"
                  :class="[
                    'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 py-1.5 text-center text-xs font-semibold transition-colors',
                    effectivePilotQrMode === 'http'
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  ]"
                  @click="pilotQrMode = 'http'"
                >
                  HTTP :3000
                </button>
              </div>

              <p
                v-if="remoteInfo?.error"
                class="rounded-lg border border-destructive/40 bg-destructive-bg px-3 py-2 text-xs font-medium text-[var(--destructive-text)]"
              >
                {{ remoteInfo.error }}
              </p>
              <p
                v-if="remoteInfo?.httpsError"
                class="rounded-lg border border-destructive/40 bg-destructive-bg px-3 py-2 text-xs font-medium text-[var(--destructive-text)]"
              >
                HTTPS fallback: {{ remoteInfo.httpsError }} — użyj trybu HTTP :3000.
              </p>

              <span class="truncate text-xs text-text-meta tabular-nums">
                {{ activePilotDisplayUrl }}
              </span>

              <Button
                variant="secondary"
                size="sm"
                class="touch-target min-h-12 self-start px-4"
                @click="regeneratePilotQr"
              >
                <RefreshCwIcon data-icon="inline-start" />
                Nowy kod QR
              </Button>
            </div>

            <div
              v-if="qrDataUrl"
              class="flex size-[156px] shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-[#F7F5EF] p-2"
            >
              <img
                :src="qrDataUrl"
                alt="Kod QR pilota operatora"
                class="size-full object-contain"
              />
            </div>
          </div>

          <!-- Zwijana karta jednorazowej instalacji certyfikatu CA (/setup) -->
          <div class="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-card/70 p-3">
            <button
              type="button"
              class="touch-target flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 text-left text-xs font-medium text-display-gold"
              :aria-expanded="showCaInstallCard"
              @click="showCaInstallCard = !showCaInstallCard"
            >
              <span class="flex items-center gap-2">
                <ShieldCheckIcon class="size-4 shrink-0 text-primary" />
                <span>Jednorazowa instalacja certyfikatu (30 s — odblokuje natywne PWA i biometrię)</span>
              </span>
              <ChevronUpIcon v-if="showCaInstallCard" class="size-4 shrink-0 text-muted-foreground" />
              <ChevronDownIcon v-else class="size-4 shrink-0 text-muted-foreground" />
            </button>

            <div
              v-if="showCaInstallCard"
              class="flex flex-wrap items-center justify-between gap-4 border-t border-border/60 pt-3 sm:flex-nowrap"
            >
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <p class="break-all font-mono text-xs text-primary tabular-nums">
                  {{ remoteInfo?.caSetupUrl || 'http://127.0.0.1:3000/setup' }}
                </p>
                <p class="text-xs leading-relaxed text-muted-foreground">
                  Android: pobierz certyfikat i zainstaluj w <em>Ustawienia → Certyfikat CA</em>.
                  iOS: otwórz w Safari → <em>Pobrano profil</em> → włącz zaufanie w <em>Ustawienia zaufania certyfikatów</em>.
                </p>
              </div>

              <div
                v-if="caSetupQrDataUrl"
                class="flex size-[116px] shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-[#F7F5EF] p-1.5"
              >
                <img
                  :src="caSetupQrDataUrl"
                  alt="Kod QR strony instalacji certyfikatu CA"
                  class="size-full object-contain"
                />
              </div>
            </div>
          </div>
        </section>

        <!-- 3b. Hotspot Wi-Fi z laptopa (ADR-0007: 100% offline — bez routera sali) -->
        <section class="flex flex-col gap-3.5 rounded-xl border border-border bg-surface-deep p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <RadioIcon class="size-4 shrink-0 text-primary" />
              <span class="text-base font-medium text-foreground">
                Hotspot Wi-Fi z laptopa (100% offline — bez routera sali)
              </span>
            </div>
            <Badge
              :variant="
                hotspotStatus?.active
                  ? 'success'
                  : hotspotStatus?.state === 'error' || hotspotStatus?.state === 'unsupported'
                    ? 'destructive'
                    : 'secondary'
              "
            >
              {{
                hotspotStatus?.active
                  ? 'Aktywny'
                  : hotspotStatus?.state === 'starting'
                    ? 'Startuje…'
                    : hotspotStatus?.state === 'error'
                      ? 'Błąd'
                      : hotspotStatus?.state === 'unsupported'
                        ? 'Nieobsługiwany'
                        : 'Wyłączony'
              }}
            </Badge>
          </div>

          <p class="text-xs text-muted-foreground tabular-nums">
            {{ hotspotStateLabel }}
          </p>

          <p
            v-if="hotspotStatus?.error"
            class="rounded-lg border border-destructive/40 bg-destructive-bg px-3 py-2 text-xs font-medium text-[var(--destructive-text)]"
          >
            {{ hotspotStatus.error }} — wskazówka: wyłącz systemowy „Mobile Hotspot” w ustawieniach Windows i sprawdź, czy karta Wi-Fi jest włączona.
          </p>

          <div class="flex flex-wrap items-center gap-3">
            <Button
              :variant="hotspotStatus?.active ? 'secondary' : 'default'"
              class="touch-target min-h-12 flex-1"
              :disabled="isTogglingHotspot || hotspotStatus?.state === 'unsupported'"
              @click="toggleHotspot(!hotspotStatus?.active)"
            >
              <RadioIcon data-icon="inline-start" />
              {{
                isTogglingHotspot
                  ? hotspotStatus?.active
                    ? 'Zatrzymywanie hotspota…'
                    : 'Uruchamianie hotspota…'
                  : hotspotStatus?.active
                    ? 'Wyłącz hotspot'
                    : 'Włącz hotspot laptopa'
              }}
            </Button>

            <Button
              v-if="!hotspotStatus?.active && hotspotStatus"
              type="button"
              variant="outline"
              size="sm"
              class="touch-target min-h-12 px-3.5 text-xs"
              @click="showHotspotDetails = !showHotspotDetails"
            >
              {{ showHotspotDetails ? 'Ukryj dane Wi-Fi' : 'Dane sieci i QR' }}
            </Button>
          </div>

          <label
            :class="[
              'flex min-h-12 items-center justify-between gap-3 rounded-xl border border-border bg-card/60 px-4 py-2.5 text-xs sm:text-sm text-foreground',
              hotspotStatus?.state === 'unsupported' ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
            ]"
          >
            <span>Uruchamiaj hotspot automatycznie przy starcie</span>
            <input
              type="checkbox"
              :checked="hotspotStatus?.autoStart ?? false"
              :disabled="hotspotStatus?.state === 'unsupported'"
              class="size-5 shrink-0 accent-[#D6BA73] disabled:cursor-not-allowed"
              @change="(e) => toggleHotspotAutoStart((e.target as HTMLInputElement).checked)"
            />
          </label>

          <div
            v-if="hotspotStatus && (hotspotStatus.active || showHotspotDetails)"
            class="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border/80 bg-card/70 p-3.5 sm:flex-nowrap"
          >
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <div class="flex flex-col gap-0.5">
                <span class="text-[11px] text-text-meta">Nazwa sieci (SSID)</span>
                <span class="truncate font-mono text-sm font-semibold text-display-gold">
                  {{ hotspotStatus.ssid }}
                </span>
              </div>
              <div class="flex flex-col gap-0.5">
                <span class="text-[11px] text-text-meta">Hasło WPA2</span>
                <span class="truncate font-mono text-sm font-semibold text-foreground tabular-nums">
                  {{ hotspotStatus.passphrase || '—' }}
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                class="touch-target min-h-12 self-start px-4"
                :disabled="isTogglingHotspot || hotspotStatus?.state === 'unsupported'"
                @click="regenerateHotspotPassphrase"
              >
                <KeyRoundIcon data-icon="inline-start" />
                Nowe hasło
              </Button>
            </div>

            <div
              v-if="wifiQrDataUrl"
              class="flex size-[140px] shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-[#F7F5EF] p-2"
            >
              <img
                :src="wifiQrDataUrl"
                alt="Kod QR połączenia z siecią Wi-Fi hotspota"
                class="size-full object-contain"
              />
            </div>
          </div>
        </section>

        <!-- 4. Opóźnienie odliczania (pole liczbowe + ±50 ms) -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <span class="text-base font-medium text-foreground">Opóźnienie migawki (ms)</span>
            <span class="text-sm font-medium text-display-gold tabular-nums">
              {{ countdownDelayMs }} ms
            </span>
          </div>

          <div class="grid grid-cols-[auto_1fr_auto] items-center gap-4">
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
              class="min-h-12 bg-surface-deep text-center text-lg font-semibold text-display-gold tabular-nums"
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

          <p class="text-xs text-text-meta">
            Domyślnie 120 ms (zmierzony cykl Canon EOS 1300D WPD :5513). Zwiększ, jeśli zdjęcie wypada po zerze.
          </p>
        </section>

        <Separator />

        <!-- 5. Test światła, ostrości AF i druku + pełne flagi DS-RX1 -->
        <section class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-base font-medium text-foreground">Test światła, ostrości i druku</span>
            <div class="flex flex-wrap items-center gap-2">
              <Badge :variant="isCameraConnected ? 'success' : 'destructive'">
                Aparat: {{ isCameraConnected ? 'OK' : 'Brak' }}
              </Badge>
              <Badge :variant="isPrinterReady ? 'success' : 'destructive'">
                DS-RX1: {{ isPrinterReady ? 'OK' : 'Sprawdź' }}
              </Badge>
            </div>
          </div>

          <!-- Jawne flagi sprzętowe drukarki DS-RX1 -->
          <div
            v-if="printerStatus"
            class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3.5"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-medium text-foreground">
                Kolejka {{ printerStatus.queueName }}:
              </span>
              <span
                v-for="flag in printerFlags"
                :key="flag.label"
                :class="
                  flag.alert
                    ? 'rounded-full border border-destructive/40 bg-destructive-bg px-2.5 py-0.5 text-xs font-medium text-[var(--destructive-text)]'
                    : 'rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums'
                "
              >
                {{ flag.label }}
              </span>
            </div>
            <p
              :class="
                printerStatus.ready
                  ? 'text-xs text-muted-foreground'
                  : 'rounded-lg border border-destructive/40 bg-destructive-bg px-3 py-2 text-xs font-medium text-[var(--destructive-text)]'
              "
            >
              {{ printerStatus.detail }}
            </p>
          </div>

          <!-- Telemetria ekspozycji i ostrości aparatu Canon -->
          <div
            v-if="cameraStatus?.connected && cameraTelemetryPills.length > 0"
            data-testid="camera-telemetry-card"
            class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3.5"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-medium text-foreground">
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
          </div>

          <!-- Strażnik ostrości i ekspozycji (Preflight Guard) -->
          <div
            v-if="cameraPreflightWarnings.length > 0"
            data-testid="camera-preflight-guard"
            :class="[
              'flex flex-col gap-2.5 rounded-xl border p-3.5',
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
                    'text-xs font-semibold',
                    hasCameraPreflightError ? 'text-[var(--destructive-text)]' : 'text-amber-200',
                  ]"
                >
                  Strażnik ostrości i ekspozycji
                </span>
              </div>
              <Badge :variant="hasCameraPreflightError ? 'destructive' : 'secondary'">
                {{ formatWarningCountLabel(cameraPreflightWarnings.length) }}
              </Badge>
            </div>

            <div class="flex flex-col gap-2">
              <div
                v-for="warning in cameraPreflightWarnings"
                :key="warning.code"
                :class="[
                  'flex flex-col gap-1 rounded-lg border px-3 py-2',
                  warning.severity === 'error'
                    ? 'border-destructive/40 bg-card/55'
                    : 'border-amber-500/35 bg-card/55',
                ]"
              >
                <p
                  :class="[
                    'text-xs font-semibold',
                    warning.severity === 'error'
                      ? 'text-[var(--destructive-text)]'
                      : 'text-amber-200',
                  ]"
                >
                  {{ warning.message }}
                </p>
                <p class="text-xs leading-relaxed text-foreground/90">
                  {{ warning.action }}
                </p>
              </div>
            </div>
          </div>

          <!-- Sterowanie autofokusem Canon (3 tryby USB 0xD1BA) -->
          <div class="flex flex-col gap-3 rounded-xl border border-border bg-surface-deep p-3.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-foreground">Tryb ostrości (Canon AF)</span>
              <span class="text-[11px] text-text-meta">Sterowane po USB</span>
            </div>

            <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tryb autofokusu aparatu Canon">
              <button
                v-for="option in AF_MODE_OPTIONS"
                :key="option.id"
                type="button"
                role="radio"
                :aria-checked="afMode === option.id"
                :class="[
                  'touch-target flex min-h-12 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-xs font-semibold transition-colors',
                  afMode === option.id
                    ? 'border-primary bg-primary/15 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                ]"
                @click="setAfMode(option.id)"
              >
                {{ option.label }}
              </button>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <p class="min-w-0 flex-1 text-xs text-muted-foreground">
                {{ activeAfModeDescription }}
              </p>
              <Button
                variant="outline"
                size="sm"
                class="touch-target min-h-12 shrink-0 px-3.5 text-xs"
                :disabled="isFocusingCamera"
                @click="runCameraAutofocus"
              >
                <FocusIcon data-icon="inline-start" />
                {{ isFocusingCamera ? 'Ostrzenie…' : 'Ustaw ostrość (AF)' }}
              </Button>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-4">
            <Button
              class="touch-target min-h-12 w-full px-3 text-xs sm:text-sm"
              :disabled="isRunningTestShot"
              @click="runStudioTestShot"
            >
              <CameraIcon data-icon="inline-start" />
              {{ isRunningTestShot ? 'Robię zdjęcie…' : 'Próbne zdjęcie' }}
            </Button>
            <Button
              variant="secondary"
              class="touch-target min-h-12 w-full px-3 text-xs sm:text-sm"
              :disabled="isRunningTestPrint"
              @click="runStudioTestPrint"
            >
              <PrinterIcon data-icon="inline-start" />
              {{ isRunningTestPrint ? 'Drukowanie…' : 'Wydruk próbny (1 szt.)' }}
            </Button>
          </div>

          <p v-if="testShotInfo" class="text-xs text-muted-foreground tabular-nums">
            {{ testShotInfo }}
          </p>
          <img
            v-if="testShotPreviewUrl"
            :src="testShotPreviewUrl"
            alt="Podgląd próbnego zdjęcia"
            class="max-h-56 w-full rounded-xl border border-primary/35 bg-surface-deep object-contain"
          />
        </section>

        <Separator />

        <!-- 6. Archiwum imprezy -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center gap-2">
            <FolderArchiveIcon class="size-4 text-primary" />
            <span class="text-base font-medium text-foreground">Zapisy z fotobudki</span>
          </div>
          <Input
            v-model="eventNameInput"
            placeholder="Opcjonalna nazwa imprezy (np. Wesele Ani i Tomka)"
            class="min-h-12 bg-surface-deep text-sm"
            aria-label="Nazwa imprezy do folderu archiwum"
          />
          <p class="break-all text-xs text-text-meta tabular-nums">
            Folder: {{ archivePaths?.eventDir ?? 'C:\\Zapisy z fotobudki\\<data>' }} (podfoldery RAW i Wydruki)
          </p>
        </section>

        <Separator />

        <!-- 7. Instrukcja Canon Auto Power Off + miękki restart + Autostart -->
        <section class="flex flex-col gap-3">
          <CanonAutoPowerOffGuide />

          <label class="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface-deep px-4 py-2.5 text-sm text-foreground">
            <input
              type="checkbox"
              :checked="autoPowerOffConfirmed"
              class="size-5 shrink-0 accent-[#D6BA73]"
              @change="(e) => setAutoPowerOffConfirmed((e.target as HTMLInputElement).checked)"
            />
            <span>Potwierdzam: wyłączyłem Auto Power Off w aparacie Canon</span>
          </label>

          <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface-deep px-4 py-2.5 text-sm text-foreground">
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
        </section>

        <Separator />

        <!-- 8. Centrum Powiadomień i Historii Błędów -->
        <section class="flex flex-col gap-3 pb-2">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <BellIcon class="size-4 text-primary" />
              <span class="text-base font-medium text-foreground">Powiadomienia i błędy</span>
            </div>
            <Badge :variant="activeNotifications.length > 0 ? 'destructive' : 'success'">
              Aktywne: {{ activeNotifications.length }}
            </Badge>
          </div>

          <div v-if="activeNotifications.length > 0" class="flex flex-col gap-3">
            <div
              v-for="item in activeNotifications"
              :key="item.id"
              class="flex flex-col gap-2.5 rounded-xl border border-destructive/45 bg-destructive-bg p-3.5"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--destructive-text)]">
                <span>● AKTYWNE · {{ item.source }}</span>
                <span class="font-normal text-text-meta tabular-nums">
                  {{ formatNotificationTimestamp(item.timestampMs) }}
                </span>
              </div>
              <p class="text-sm text-foreground">{{ item.message }}</p>
              <p v-if="item.instruction" class="text-xs leading-relaxed text-display-gold">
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
          <p v-else class="text-xs text-muted-foreground">
            Brak aktywnych alertów — wszystkie systemy sprawne.
          </p>

          <div v-if="archivedNotifications.length > 0" class="flex flex-col gap-1.5 pt-1">
            <span class="text-xs font-medium text-text-meta">Wykonane / Archiwum</span>
            <div
              v-for="item in archivedNotifications"
              :key="item.id"
              class="rounded-lg border border-border/60 bg-surface-deep/60 px-3 py-2 text-xs text-muted-foreground"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span class="font-medium text-status-ok">✓ Wykonane</span>
                  · <span>[{{ item.source }}]</span>
                </span>
                <span class="text-[11px] text-text-meta tabular-nums">
                  {{ formatNotificationTimestamp(item.timestampMs) }}
                </span>
              </div>
              <p class="mt-0.5">{{ item.message }}</p>
            </div>
          </div>
        </section>
      </div>

      <!-- Stała stopka: Wyjście z aplikacji zawsze widoczne bez przewijania -->
      <SheetFooter class="flex flex-row items-center justify-between gap-4 border-t border-border px-2.5 pt-4 pb-0">
        <Button
          variant="destructive"
          class="touch-target min-h-12 px-4 text-xs sm:text-sm"
          @click="handleExitToDesktop"
        >
          <LogOutIcon data-icon="inline-start" />
          {{ exitArmed ? 'Potwierdź wyjście z apki' : 'Wyjdź z aplikacji' }}
        </Button>

        <Button variant="secondary" class="touch-target min-h-12 px-6" @click="open = false">
          Zamknij panel
        </Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
