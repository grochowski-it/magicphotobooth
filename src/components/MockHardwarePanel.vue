<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from 'vue'
import { FlaskConicalIcon, RotateCcwIcon } from '@lucide/vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  getMockFaultState,
  resetMockFaultState,
  setMockFaultState,
  subscribeMockFaultState,
  type ArchiveFault,
  type CameraFault,
  type MockFaultState,
  type PrinterFault,
  type RemoteFault,
} from '@/services/adapters/mockFaults'
import { useSettingsStore } from '@/stores/settings'

const settingsStore = useSettingsStore()
const { refreshHardwareStatus, refreshDiagnostics } = settingsStore

const mockState = shallowRef<MockFaultState>(getMockFaultState())
let unsubscribe: (() => void) | null = null

const CAMERA_FAULTS: readonly { readonly value: CameraFault; readonly label: string }[] = [
  { value: 'none', label: 'Sprawny (OK)' },
  { value: 'sidecar_unreachable', label: 'Sidecar :5513 nieosiągalny' },
  { value: 'canon_disconnected', label: 'Canon odłączony / uśpiony' },
  { value: 'liveview_unavailable', label: 'Brak Live View' },
  { value: 'af_failed', label: 'Błąd AF (CaptureNoAf fallback)' },
  { value: 'capture_timeout', label: 'Timeout migawki' },
  { value: 'non_jpeg_payload', label: 'Uszkodzony JPEG (non-JPEG)' },
  { value: 'basic_zone_slow_shutter', label: 'Preflight: Flash Off + migawka 1/15 s' },
  { value: 'af_mode_rejected', label: 'Preflight: odrzucony tryb AF (0xD1BA)' },
]

const PRINTER_FAULTS: readonly { readonly value: PrinterFault; readonly label: string }[] = [
  { value: 'none', label: 'Gotowa (DS-RX1 · 655 odbitek)' },
  { value: 'queue_not_found', label: 'Brak kolejki DS-RX1' },
  { value: 'offline', label: 'Drukarka offline' },
  { value: 'out_of_paper', label: 'Brak papieru / folii' },
  { value: 'paper_jam', label: 'Zacięcie papieru' },
  { value: 'door_open', label: 'Otwarta pokrywa' },
  { value: 'print_io_error', label: 'Błąd I/O spoolera Windows' },
]

const ARCHIVE_FAULTS: readonly { readonly value: ArchiveFault; readonly label: string }[] = [
  { value: 'none', label: 'Zapis OK' },
  { value: 'write_failed', label: 'Błąd zapisu archiwum' },
]

const REMOTE_FAULTS: readonly { readonly value: RemoteFault; readonly label: string }[] = [
  { value: 'none', label: 'Aktywny LAN (:3000)' },
  { value: 'port_busy', label: 'Port :3000 zajęty' },
  { value: 'no_lan', label: 'Brak sieci Wi-Fi / LAN' },
]

async function syncAfterFaultChange(): Promise<void> {
  await Promise.all([refreshHardwareStatus(), refreshDiagnostics()])
}

function handleCameraFaultChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as CameraFault
  setMockFaultState({ cameraFault: value })
  void syncAfterFaultChange()
}

function handlePrinterFaultChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as PrinterFault
  setMockFaultState({ printerFault: value })
  void syncAfterFaultChange()
}

function handleArchiveFaultChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as ArchiveFault
  setMockFaultState({ archiveFault: value })
  void syncAfterFaultChange()
}

function handleRemoteFaultChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as RemoteFault
  setMockFaultState({ remoteFault: value })
  void syncAfterFaultChange()
}

function handleResetFaults(): void {
  resetMockFaultState()
  void syncAfterFaultChange()
}

onMounted(() => {
  mockState.value = getMockFaultState()
  unsubscribe = subscribeMockFaultState((snapshot) => {
    mockState.value = snapshot
  })
})

onUnmounted(() => {
  unsubscribe?.()
  unsubscribe = null
})
</script>

<template>
  <section
    data-testid="mock-hardware-panel"
    class="flex flex-col gap-3 rounded-xl border border-primary/35 bg-surface-deep/90 p-4"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <FlaskConicalIcon class="size-4 shrink-0 text-primary" />
        <span class="text-base font-medium text-display-gold">Symulator sprzętu (TRYB MOCK)</span>
      </div>
      <Badge variant="secondary" class="text-xs tabular-nums">
        Wydruki: {{ mockState.mockPrintHistoryCount }}
      </Badge>
    </div>

    <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      <label class="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
        <span>Aparat Canon WPD (:5513)</span>
        <select
          :value="mockState.cameraFault"
          aria-label="Symulacja błędów aparatu"
          class="min-h-12 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm text-foreground"
          @change="handleCameraFaultChange"
        >
          <option v-for="opt in CAMERA_FAULTS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </label>

      <label class="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
        <span>Drukarka DNP DS-RX1</span>
        <select
          :value="mockState.printerFault"
          aria-label="Symulacja błędów drukarki"
          class="min-h-12 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm text-foreground"
          @change="handlePrinterFaultChange"
        >
          <option v-for="opt in PRINTER_FAULTS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </label>

      <label class="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
        <span>Archiwum RAW / Wydruki</span>
        <select
          :value="mockState.archiveFault"
          aria-label="Symulacja błędów archiwum"
          class="min-h-12 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm text-foreground"
          @change="handleArchiveFaultChange"
        >
          <option v-for="opt in ARCHIVE_FAULTS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </label>

      <label class="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
        <span>Pilot LAN (:3000)</span>
        <select
          :value="mockState.remoteFault"
          aria-label="Symulacja błędów pilota LAN"
          class="min-h-12 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm text-foreground"
          @change="handleRemoteFaultChange"
        >
          <option v-for="opt in REMOTE_FAULTS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </label>
    </div>

    <Button
      type="button"
      variant="secondary"
      class="touch-target min-h-12 w-full"
      @click="handleResetFaults"
    >
      <RotateCcwIcon data-icon="inline-start" />
      Resetuj błędy symulatora
    </Button>

    <div v-if="mockState.lastMockPrintPreviewUrl" class="flex flex-col gap-2 pt-1">
      <span class="text-xs font-medium text-text-meta">
        Ostatni wirtualny wydruk (arkusz #{{ mockState.mockPrintHistoryCount }})
      </span>
      <img
        :src="mockState.lastMockPrintPreviewUrl"
        alt="Podgląd ostatniego wirtualnego wydruku"
        class="max-h-52 w-full rounded-xl border border-primary/35 bg-card object-contain"
      />
    </div>
  </section>
</template>
