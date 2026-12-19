<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import QRCode from 'qrcode'
import {
  BellIcon,
  CameraIcon,
  CheckIcon,
  FolderArchiveIcon,
  ImagePlusIcon,
  LogOutIcon,
  PrinterIcon,
  RefreshCwIcon,
  Trash2Icon,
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
  COUNTDOWN_DELAY_STEP_MS,
  MAX_COUNTDOWN_DELAY_MS,
  MIN_COUNTDOWN_DELAY_MS,
  type PrintLayout,
} from '@/domain/types'
import { resolveDiagnosticEntry } from '@/services/orchestrator'
import { useSettingsStore } from '@/stores/settings'

const open = defineModel<boolean>('open', { required: true })

const settingsStore = useSettingsStore()
const {
  countdownDelayMs,
  eventName,
  autoPowerOffConfirmed,
  frame4x6DataUrl,
  frame2x6DataUrl,
  printerStatus,
  archivePaths,
  remoteInfo,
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
} = storeToRefs(settingsStore)
const {
  setCountdownDelayMs,
  adjustCountdownDelay,
  setAutoPowerOffConfirmed,
  setFrameForLayout,
  updateEventName,
  refreshHardwareStatus,
  refreshDiagnostics,
  regeneratePilotQr,
  toggleAutostart,
  softRestartCamera,
  quitToWindowsDesktop,
  runStudioTestShot,
  runStudioTestPrint,
} = settingsStore

const qrSvgHtml = shallowRef<string>('')
const frameWarning = shallowRef<string | null>(null)
const exitArmed = shallowRef(false)
let exitTimer: number | null = null

const activeNotifications = computed(() =>
  diagnosticLogs.value.filter((entry) => !entry.resolved),
)
const archivedNotifications = computed(() =>
  diagnosticLogs.value.filter((entry) => entry.resolved).slice(0, 12),
)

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

async function renderQrSvg(url: string | undefined): Promise<void> {
  if (!url) {
    qrSvgHtml.value = ''
    return
  }
  try {
    qrSvgHtml.value = await QRCode.toString(url, {
      type: 'svg',
      margin: 1,
      width: 152,
      color: { dark: '#0E1729', light: '#F7F5EF' },
    })
  } catch {
    qrSvgHtml.value = ''
  }
}

watch(
  () => remoteInfo.value?.operatorUrl,
  (url) => {
    void renderQrSvg(url)
  },
  { immediate: true },
)

watch(open, (isOpen) => {
  if (isOpen) {
    frameWarning.value = null
    exitArmed.value = false
    void refreshHardwareStatus()
    void refreshDiagnostics()
    void renderQrSvg(remoteInfo.value?.operatorUrl)
  }
})

function handleFrameFileChange(layout: PrintLayout, event: Event): void {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) return
  frameWarning.value = null

  const reader = new FileReader()
  reader.onload = () => {
    const dataUrl = typeof reader.result === 'string' ? reader.result : null
    if (!dataUrl) return

    const probe = new Image()
    probe.onload = () => {
      if (probe.naturalWidth !== 1240 || probe.naturalHeight !== 1844) {
        frameWarning.value = `Wgrana ramka ma wymiary ${probe.naturalWidth}×${probe.naturalHeight} px (zalecane 1240×1844 px @ 300 DPI — sprawdź docs/design/FRAME_GUIDELINE.md).`
      }
      setFrameForLayout(layout, dataUrl)
    }
    probe.src = dataUrl
  }
  reader.readAsDataURL(file)
  if (input) input.value = ''
}

async function handleResolveNotification(id: string): Promise<void> {
  await resolveDiagnosticEntry(id)
  await refreshDiagnostics()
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
      class="flex w-full flex-col justify-between border-l border-border bg-card p-6 sm:max-w-[600px]"
    >
      <div class="flex flex-col gap-5 overflow-y-auto pr-1">
        <SheetHeader class="p-0">
          <div class="flex items-center justify-between gap-3 pr-8">
            <SheetTitle class="text-2xl font-medium tracking-[-0.02em] text-display-gold">
              Panel operatora
            </SheetTitle>
            <Badge v-if="autoSaveNotice" variant="success">
              <CheckIcon data-icon="inline-start" />
              {{ autoSaveNotice }}
            </Badge>
          </div>
          <SheetDescription class="text-xs text-muted-foreground">
            Wszystkie zmiany zapisują się automatycznie · tryb ZERO-GUI
          </SheetDescription>
        </SheetHeader>

        <p v-if="lastSettingsError" class="rounded-lg border border-destructive/40 bg-destructive-bg px-3 py-2 text-xs text-destructive">
          {{ lastSettingsError }}
        </p>

        <Separator />

        <!-- 1. Pilot operatora (QR + token offline) -->
        <section class="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface-deep p-4">
          <div class="flex flex-col gap-2">
            <div class="flex items-center gap-2">
              <span class="text-base font-medium text-foreground">Pilot na telefon</span>
              <Badge :variant="remoteInfo?.active && remoteInfo?.lanAvailable ? 'success' : 'destructive'">
                <WifiIcon data-icon="inline-start" />
                {{
                  remoteInfo?.active && remoteInfo?.lanAvailable
                    ? 'Gotowy w Wi-Fi'
                    : 'Brak sieci Wi-Fi'
                }}
              </Badge>
            </div>
            <p class="text-xs leading-relaxed text-muted-foreground">
              Zeskanuj kod QR aparatem telefonu. Dostęp zabezpieczony tokenem (wyłącznie dla operatora).
            </p>
            <span class="text-xs text-text-meta tabular-nums">
              {{ remoteInfo?.url ?? 'http://127.0.0.1:3000' }}
            </span>
            <Button variant="secondary" size="sm" class="self-start" @click="regeneratePilotQr">
              <RefreshCwIcon data-icon="inline-start" />
              Nowy kod QR
            </Button>
          </div>

          <div
            v-if="qrSvgHtml"
            class="size-[152px] shrink-0 overflow-hidden rounded-xl border border-primary/35 bg-[#F7F5EF] p-1.5"
            v-html="qrSvgHtml"
          />
        </section>

        <!-- 2. Opóźnienie odliczania (BEZ SUWAKA — pole liczbowe + ±50 ms!) -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <span class="text-base font-medium text-foreground">Opóźnienie migawki (ms)</span>
            <span class="text-sm font-medium text-display-gold tabular-nums">
              {{ countdownDelayMs }} ms
            </span>
          </div>

          <div class="grid grid-cols-[auto_1fr_auto] items-center gap-3">
            <Button
              variant="secondary"
              class="h-12 px-5 tabular-nums"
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
              class="h-12 bg-surface-deep text-center text-lg font-semibold text-display-gold tabular-nums"
              aria-label="Opóźnienie odliczania w milisekundach"
            />
            <Button
              variant="secondary"
              class="h-12 px-5 tabular-nums"
              @click="adjustCountdownDelay(COUNTDOWN_DELAY_STEP_MS)"
            >
              +50 ms
            </Button>
          </div>

          <p class="text-xs text-text-meta">
            Domyślnie 550 ms (zmierzony cykl Canon EOS 1300D). Zwiększ, jeśli zdjęcie wypada po zerze.
          </p>
        </section>

        <Separator />

        <!-- 3. Próbne zdjęcie + próbny wydruk (Chmurka 5-1: ocena światła i tła) -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <span class="text-base font-medium text-foreground">Test światła, kadru i druku</span>
            <div class="flex items-center gap-2">
              <Badge :variant="isCameraConnected ? 'success' : 'destructive'">
                Aparat: {{ isCameraConnected ? 'OK' : 'Brak' }}
              </Badge>
              <Badge :variant="isPrinterReady ? 'success' : 'destructive'">
                DS-RX1: {{ isPrinterReady ? 'OK' : 'Sprawdź' }}
              </Badge>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <Button
              class="h-12"
              :disabled="isRunningTestShot"
              @click="runStudioTestShot"
            >
              <CameraIcon data-icon="inline-start" />
              {{ isRunningTestShot ? 'Robię zdjęcie…' : 'Zrób próbne zdjęcie' }}
            </Button>
            <Button
              variant="secondary"
              class="h-12"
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

          <p v-if="printerStatus && !printerStatus.ready" class="text-xs text-destructive">
            Drukarka {{ printerStatus.queueName }}: {{ printerStatus.detail }}
          </p>
        </section>

        <Separator />

        <!-- 4. Archiwum imprezy (Chmurka 5-2: C:\Zapisy z fotobudki\<data nazwa>\RAW & Wydruki) -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center gap-2">
            <FolderArchiveIcon class="size-4 text-primary" />
            <span class="text-base font-medium text-foreground">Zapisy z fotobudki</span>
          </div>
          <Input
            v-model="eventNameInput"
            placeholder="Opcjonalna nazwa imprezy (np. Wesele Ani i Tomka)"
            class="h-12 bg-surface-deep text-sm"
            aria-label="Nazwa imprezy do folderu archiwum"
          />
          <p class="text-xs text-text-meta tabular-nums">
            Folder: {{ archivePaths?.eventDir ?? 'C:\\Zapisy z fotobudki\\<data>' }} (podfoldery RAW i Wydruki)
          </p>
        </section>

        <Separator />

        <!-- 5. Customowe ramki weselne PNG (1240 x 1844 px) -->
        <section class="flex flex-col gap-3">
          <span class="text-base font-medium text-foreground">Ramki weselne PNG (1240×1844 px)</span>
          <p v-if="frameWarning" class="text-xs text-primary">
            {{ frameWarning }}
          </p>

          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3">
              <span class="text-xs font-medium text-foreground">Portret 10×15 cm</span>
              <img
                v-if="frame4x6DataUrl"
                :src="frame4x6DataUrl"
                alt="Ramka 10x15"
                class="h-24 w-full rounded border border-border bg-card object-contain"
              />
              <div class="flex items-center gap-2">
                <label class="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-primary/40 bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary">
                  <ImagePlusIcon class="size-3.5" />
                  <span>{{ frame4x6DataUrl ? 'Zmień PNG' : 'Wgraj PNG' }}</span>
                  <input
                    type="file"
                    accept="image/png"
                    class="hidden"
                    @change="(e) => handleFrameFileChange('portrait_4x6', e)"
                  />
                </label>
                <Button
                  v-if="frame4x6DataUrl"
                  variant="ghost"
                  size="icon"
                  aria-label="Usuń ramkę 10×15"
                  @click="setFrameForLayout('portrait_4x6', null)"
                >
                  <Trash2Icon class="size-4" />
                </Button>
              </div>
            </div>

            <div class="flex flex-col gap-2 rounded-xl border border-border bg-surface-deep p-3">
              <span class="text-xs font-medium text-foreground">Dwa paski 5×15 cm</span>
              <img
                v-if="frame2x6DataUrl"
                :src="frame2x6DataUrl"
                alt="Ramka 5x15"
                class="h-24 w-full rounded border border-border bg-card object-contain"
              />
              <div class="flex items-center gap-2">
                <label class="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-primary/40 bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary">
                  <ImagePlusIcon class="size-3.5" />
                  <span>{{ frame2x6DataUrl ? 'Zmień PNG' : 'Wgraj PNG' }}</span>
                  <input
                    type="file"
                    accept="image/png"
                    class="hidden"
                    @change="(e) => handleFrameFileChange('strips_2x6', e)"
                  />
                </label>
                <Button
                  v-if="frame2x6DataUrl"
                  variant="ghost"
                  size="icon"
                  aria-label="Usuń ramkę 5×15"
                  @click="setFrameForLayout('strips_2x6', null)"
                >
                  <Trash2Icon class="size-4" />
                </Button>
              </div>
            </div>
          </div>
        </section>

        <Separator />

        <!-- 6. Instrukcja Canon Auto Power Off + miękki restart -->
        <section class="flex flex-col gap-3">
          <CanonAutoPowerOffGuide />

          <label class="flex cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface-deep px-4 py-3 text-sm text-foreground">
            <input
              type="checkbox"
              :checked="autoPowerOffConfirmed"
              class="size-4 accent-[#D6BA73]"
              @change="(e) => setAutoPowerOffConfirmed((e.target as HTMLInputElement).checked)"
            />
            <span>Potwierdzam: wyłączyłem Auto Power Off w aparacie Canon</span>
          </label>

          <Button
            variant="secondary"
            class="h-11"
            :disabled="isRestartingCamera"
            @click="softRestartCamera"
          >
            <RefreshCwIcon data-icon="inline-start" />
            {{ isRestartingCamera ? 'Restartowanie aparatu…' : 'Miękki restart połączenia z aparatem' }}
          </Button>
        </section>

        <Separator />

        <!-- 7. Centrum Powiadomień i Historii Błędów (Chmurka 5-3: ptaszek -> spada do archiwum) -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <BellIcon class="size-4 text-primary" />
              <span class="text-base font-medium text-foreground">Powiadomienia i błędy</span>
            </div>
            <Badge :variant="activeNotifications.length > 0 ? 'destructive' : 'success'">
              Aktywne: {{ activeNotifications.length }}
            </Badge>
          </div>

          <div v-if="activeNotifications.length > 0" class="flex flex-col gap-2">
            <div
              v-for="item in activeNotifications"
              :key="item.id"
              class="flex flex-col gap-2 rounded-xl border border-destructive/45 bg-destructive-bg p-3"
            >
              <div class="flex items-center justify-between text-xs font-semibold text-destructive">
                <span>● AKTYWNE · {{ item.source }}</span>
              </div>
              <p class="text-sm text-foreground">{{ item.message }}</p>
              <p v-if="item.instruction" class="text-xs leading-relaxed text-display-gold">
                {{ item.instruction }}
              </p>
              <Button
                variant="secondary"
                size="sm"
                class="self-start"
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
              <span class="font-medium text-status-ok">✓ Wykonane</span>
              · <span>[{{ item.source }}]</span> {{ item.message }}
            </div>
          </div>
        </section>

        <Separator />

        <!-- 8. System: Autostart Windows + awaryjne wyjście do pulpitu -->
        <section class="flex flex-col gap-3">
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-border bg-surface-deep px-4 py-3 text-sm text-foreground">
            <span>Uruchamiaj MagicPhotobooth przy starcie Windowsa</span>
            <input
              type="checkbox"
              :checked="autostartEnabled"
              class="size-4 accent-[#D6BA73]"
              @change="(e) => toggleAutostart((e.target as HTMLInputElement).checked)"
            />
          </label>

          <Button
            variant="destructive"
            class="h-11"
            @click="handleExitToDesktop"
          >
            <LogOutIcon data-icon="inline-start" />
            {{ exitArmed ? 'Kliknij ponownie, aby zamknąć aplikację' : 'Wyjdź do pulpitu Windowsa' }}
          </Button>
        </section>
      </div>

      <SheetFooter class="flex flex-row items-center justify-end border-t border-border p-0 pt-4">
        <Button variant="secondary" class="h-12 px-8" @click="open = false">
          Zamknij panel
        </Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
