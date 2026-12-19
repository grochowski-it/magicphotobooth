<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import {
  CameraIcon,
  Minimize2Icon,
  SaveIcon,
  WifiIcon,
} from '@lucide/vue'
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
import { Slider } from '@/components/ui/slider'
import {
  COUNTDOWN_DELAY_STEP_MS,
  MAX_COUNTDOWN_DELAY_MS,
  MIN_COUNTDOWN_DELAY_MS,
} from '@/domain/types'
import { triggerCameraCapture } from '@/services/camera'
import { useSettingsStore } from '@/stores/settings'

const open = defineModel<boolean>('open', { required: true })

const settingsStore = useSettingsStore()
const {
  countdownDelayMs,
  folder4x6,
  folder2x6,
  hfpStatus,
  remoteInfo,
  isCameraConnected,
  isSavingFolders,
  lastSettingsError,
} = storeToRefs(settingsStore)
const {
  setCountdownDelayMs,
  adjustCountdownDelay,
  refreshHardwareStatus,
  saveHfpFolders,
  minimizeCameraApp,
} = settingsStore

const draft4x6 = shallowRef(folder4x6.value)
const draft2x6 = shallowRef(folder2x6.value)
const testShotMessage = shallowRef<string | null>(null)
const isTestingShot = shallowRef(false)
const saveFeedback = shallowRef<string | null>(null)

const sliderValue = computed<number[]>({
  get: () => [countdownDelayMs.value],
  set: (vals: number[]) => {
    const first = vals[0]
    if (first !== undefined) {
      setCountdownDelayMs(first)
    }
  },
})

const delayInputValue = computed<number>({
  get: () => countdownDelayMs.value,
  set: (val: string | number) => {
    setCountdownDelayMs(Number(val))
  },
})

watch(
  open,
  (isOpen) => {
    if (isOpen) {
      draft4x6.value = folder4x6.value
      draft2x6.value = folder2x6.value
      testShotMessage.value = null
      saveFeedback.value = null
      void refreshHardwareStatus()
    }
  },
)

async function handleSave(): Promise<void> {
  saveFeedback.value = null
  const ok = await saveHfpFolders(draft4x6.value, draft2x6.value)
  if (ok) {
    saveFeedback.value = 'Zapisano konfigurację'
  }
}

async function handleTestShot(): Promise<void> {
  isTestingShot.value = true
  testShotMessage.value = null
  const res = await triggerCameraCapture()
  isTestingShot.value = false
  testShotMessage.value = res.ok
    ? 'Wysłano komendę Capture do :5513'
    : res.error.message
  void refreshHardwareStatus()
}

async function handleMinimizeCamera(): Promise<void> {
  testShotMessage.value = null
  const ok = await minimizeCameraApp()
  if (ok) {
    testShotMessage.value = 'Zminimalizowano okna digiCamControl'
  }
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      class="flex w-full flex-col justify-between border-l border-border bg-card p-8 sm:max-w-[560px]"
    >
      <div class="flex flex-col gap-6 overflow-y-auto pr-1">
        <SheetHeader class="p-0">
          <SheetTitle class="text-3xl font-medium tracking-[-0.02em] text-display-gold">
            Panel operatora
          </SheetTitle>
          <SheetDescription class="text-sm text-muted-foreground">
            Kalibracja stoperem, aparat Canon EOS 1300D, foldery HFP i pilot LAN
          </SheetDescription>
        </SheetHeader>

        <Separator />

        <!-- 1. Opóźnienie odliczania (ms) -->
        <section class="flex flex-col gap-4">
          <div class="flex items-center justify-between">
            <span class="text-base font-medium text-foreground">Opóźnienie odliczania</span>
            <span class="text-base font-medium text-display-gold tabular-nums">
              {{ countdownDelayMs }} ms
            </span>
          </div>

          <Slider
            v-model="sliderValue"
            :min="MIN_COUNTDOWN_DELAY_MS"
            :max="MAX_COUNTDOWN_DELAY_MS"
            :step="COUNTDOWN_DELAY_STEP_MS"
          />

          <div class="grid grid-cols-[auto_1fr_auto] items-center gap-3">
            <Button
              variant="secondary"
              class="h-11 px-4 tabular-nums"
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
              class="h-11 bg-surface-deep text-center text-base tabular-nums"
              aria-label="Opóźnienie odliczania w milisekundach"
            />
            <Button
              variant="secondary"
              class="h-11 px-4 tabular-nums"
              @click="adjustCountdownDelay(COUNTDOWN_DELAY_STEP_MS)"
            >
              +50 ms
            </Button>
          </div>

          <p class="text-xs leading-relaxed text-text-meta">
            Pokaż stoper w telefonie do obiektywu. Zwiększ wartość, jeśli strzał migawki pada po zerze.
          </p>
        </section>

        <Separator />

        <!-- 2. Aparat Canon EOS 1300D -->
        <section class="flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex flex-col gap-0.5">
              <span class="text-base font-medium text-foreground">Canon EOS 1300D</span>
              <span class="text-xs text-text-meta tabular-nums">
                http://localhost:5513 · MF · Wi-Fi OFF
              </span>
            </div>
            <Badge :variant="isCameraConnected ? 'success' : 'destructive'">
              {{ isCameraConnected ? 'Połączono :5513' : 'Offline :5513' }}
            </Badge>
          </div>

          <div class="grid grid-cols-2 gap-3 pt-1">
            <Button
              variant="secondary"
              class="h-11"
              @click="handleMinimizeCamera"
            >
              <Minimize2Icon data-icon="inline-start" />
              Minimalizuj okna
            </Button>
            <Button
              variant="outline"
              class="h-11"
              :disabled="isTestingShot"
              @click="handleTestShot"
            >
              <CameraIcon data-icon="inline-start" />
              {{ isTestingShot ? 'Wyzwolenie' : 'Test strzału' }}
            </Button>
          </div>

          <p v-if="testShotMessage" class="text-xs text-muted-foreground">
            {{ testShotMessage }}
          </p>
        </section>

        <Separator />

        <!-- 3. Foldery DNP Hot Folder Print -->
        <section class="flex flex-col gap-4">
          <span class="text-base font-medium text-foreground">Foldery DNP Hot Folder Print</span>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between text-xs">
              <label for="hfp-4x6" class="text-muted-foreground">Portret 10×15 (folder s4x6)</label>
              <span
                :class="
                  hfpStatus?.folder4x6Ready ? 'text-status-ok' : 'text-destructive'
                "
              >
                {{ hfpStatus?.folder4x6Ready ? 'Dostępny' : 'Brak folderu' }}
              </span>
            </div>
            <Input
              id="hfp-4x6"
              v-model="draft4x6"
              class="h-11 bg-surface-deep text-sm tabular-nums"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between text-xs">
              <label for="hfp-2x6" class="text-muted-foreground">Dwa paski 5×15 (folder s6x2_2 · cięcie)</label>
              <span
                :class="
                  hfpStatus?.folder2x6Ready ? 'text-status-ok' : 'text-destructive'
                "
              >
                {{ hfpStatus?.folder2x6Ready ? 'Dostępny' : 'Brak folderu' }}
              </span>
            </div>
            <Input
              id="hfp-2x6"
              v-model="draft2x6"
              class="h-11 bg-surface-deep text-sm tabular-nums"
            />
          </div>

          <p v-if="lastSettingsError" class="text-xs text-destructive">
            {{ lastSettingsError }}
          </p>
          <p v-else-if="saveFeedback" class="text-xs text-status-ok">
            {{ saveFeedback }}
          </p>
        </section>

        <Separator />

        <!-- 4. Pilot LAN (axum :3000) -->
        <section class="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface-deep p-4">
          <div class="flex flex-col gap-1">
            <span class="text-xs text-text-meta">
              Pilot LAN (otwórz w przeglądarce telefonu)
            </span>
            <span class="text-base font-medium text-foreground tabular-nums">
              {{ remoteInfo?.url ?? 'http://localhost:3000' }}
            </span>
          </div>
          <Badge :variant="remoteInfo?.active ? 'success' : 'outline'">
            <WifiIcon data-icon="inline-start" />
            {{ remoteInfo?.active ? 'Aktywny' : 'Nieaktywny' }}
          </Badge>
        </section>
      </div>

      <SheetFooter class="flex flex-row items-center justify-end gap-3 border-t border-border p-0 pt-5">
        <Button variant="secondary" class="h-12 px-6" @click="open = false">
          Zamknij
        </Button>
        <Button
          class="h-12 px-7 font-semibold"
          :disabled="isSavingFolders"
          @click="handleSave"
        >
          <SaveIcon data-icon="inline-start" />
          Zapisz konfigurację
        </Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
