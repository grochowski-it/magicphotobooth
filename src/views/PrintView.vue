<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import {
  CheckCircle2Icon,
  MinusIcon,
  PlusIcon,
  PrinterIcon,
  RotateCcwIcon,
  SparklesIcon,
} from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { getLayoutSpec, MAX_COPIES, MIN_COPIES } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, composedSheet, isComposing, inactivitySecondsRemaining } = storeToRefs(sessionStore)
const { copies, isActiveHfpFolderReady } = storeToRefs(settingsStore)
const { incrementCopies, decrementCopies } = settingsStore
const { printCurrentSheet, restartSeries, cancelSession, dismissError } = sessionStore

const layoutSpec = computed(() => {
  if (state.value.kind === 'idle') return getLayoutSpec('strips_2x6')
  return getLayoutSpec(state.value.layout)
})

const isPrinting = computed(() => state.value.kind === 'printing')
const isPrinted = computed(() => state.value.kind === 'printed')
const isError = computed(() => state.value.kind === 'error')

const totalPhysicalPieces = computed(
  () => copies.value * layoutSpec.value.physicalPiecesPerSheet,
)

const copiesSummaryText = computed(() => {
  const sheetWord = copies.value === 1 ? 'arkusz' : copies.value < 5 ? 'arkusze' : 'arkuszy'
  if (layoutSpec.value.autoCut) {
    const stripWord =
      totalPhysicalPieces.value === 1
        ? 'pasek'
        : totalPhysicalPieces.value < 5
          ? 'paski'
          : 'pasków'
    return `${copies.value} ${sheetWord} = ${totalPhysicalPieces.value} fizyczne ${stripWord}`
  }
  return `${copies.value} ${sheetWord} 10×15 cm`
})
</script>

<template>
  <div class="grid h-screen w-screen grid-cols-[58%_42%] overflow-hidden bg-background text-foreground">
    <!-- Lewa kolumna: Złożony arkusz 1240 x 1844 px -->
    <section class="relative flex flex-col items-center justify-center gap-6 bg-surface-deep p-12">
      <ViewfinderCorners inset-class="inset-10" size-class="size-8" />

      <div
        v-if="isComposing"
        class="flex h-[680px] w-[457px] items-center justify-center rounded-xl border border-border bg-card/50 text-base text-muted-foreground"
      >
        Składanie arkusza 300 DPI
      </div>

      <div
        v-else-if="composedSheet"
        class="relative flex max-h-[78vh] items-center justify-center"
      >
        <img
          :src="composedSheet.previewUrl"
          alt="Podgląd gotowego arkusza do druku"
          class="max-h-[78vh] w-auto rounded-[6px] shadow-2xl"
        />
        <div
          v-if="layoutSpec.autoCut"
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-primary/70"
        />
      </div>

      <p class="text-xs tracking-[0.015em] text-text-meta tabular-nums">
        Arkusz 1240 × 1844 px · 300 DPI{{ layoutSpec.autoCut ? ' · linia cięcia gilotyny x = 620 px' : '' }}
      </p>
    </section>

    <!-- Prawa kolumna: Panel gościa -->
    <aside class="flex flex-col justify-between border-l border-border bg-card px-14 py-12">
      <div class="flex flex-col gap-8">
        <div class="flex flex-col gap-3">
          <div class="flex items-center gap-2 text-sm font-medium">
            <span
              :class="
                cn(
                  'size-2.5 rounded-full',
                  isActiveHfpFolderReady ? 'bg-status-ok' : 'bg-primary/60',
                )
              "
            />
            <span :class="isActiveHfpFolderReady ? 'text-status-ok' : 'text-muted-foreground'">
              {{ isActiveHfpFolderReady ? 'Drukarka gotowa' : 'Sprawdź folder wydruku w panelu operatora' }}
            </span>
          </div>

          <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
            Gotowe do wydruku
          </h1>
          <p class="text-base text-muted-foreground">
            {{
              layoutSpec.autoCut
                ? 'Dwa identyczne paski 5×15 cm z automatycznym rozcięciem.'
                : 'Pełny portret fotograficzny 10×15 cm bez cięcia.'
            }}
          </p>
        </div>

        <!-- Kompaktowy stepper liczby kopii -->
        <div class="flex items-center justify-between gap-4 rounded-2xl border border-border bg-background/60 px-6 py-5">
          <div class="flex flex-col gap-1">
            <span class="text-lg font-medium text-foreground">Liczba kopii</span>
            <span class="text-sm text-primary tabular-nums">{{ copiesSummaryText }}</span>
          </div>

          <div class="flex items-center gap-4 rounded-full border border-border bg-card px-2 py-1.5">
            <Button
              variant="secondary"
              size="icon-lg"
              aria-label="Zmniejsz liczbę kopii"
              :disabled="copies <= MIN_COPIES || isPrinting"
              @click="decrementCopies"
            >
              <MinusIcon />
            </Button>

            <span class="min-w-10 text-center text-3xl font-medium text-foreground tabular-nums">
              {{ copies }}
            </span>

            <Button
              variant="secondary"
              size="icon-lg"
              aria-label="Zwiększ liczbę kopii"
              :disabled="copies >= MAX_COPIES || isPrinting"
              @click="incrementCopies"
            >
              <PlusIcon />
            </Button>
          </div>
        </div>

        <Alert
          v-if="isPrinted && state.kind === 'printed'"
          class="border-status-ok/35 bg-status-ok-bg text-status-ok"
        >
          <CheckCircle2Icon />
          <AlertTitle>Wysłano do drukarki</AlertTitle>
          <AlertDescription class="flex flex-col gap-1 text-status-ok/90">
            <span>
              Zapisano {{ state.copiesPrinted }} {{ state.copiesPrinted === 1 ? 'plik' : 'pliki' }} JPEG w kolejce wydruku.
            </span>
            <span v-if="inactivitySecondsRemaining !== null" class="text-xs text-status-ok/75 tabular-nums">
              Automatyczny powrót na ekran startowy za {{ inactivitySecondsRemaining }} s
            </span>
          </AlertDescription>
        </Alert>

        <Alert
          v-else-if="isError && state.kind === 'error'"
          variant="destructive"
          class="border-destructive/35 bg-destructive-bg"
        >
          <AlertTitle>Nie udało się zapisać wydruku</AlertTitle>
          <AlertDescription class="flex flex-col gap-2">
            <span>{{ state.message }}</span>
            <Button variant="secondary" size="sm" class="self-start" @click="dismissError">
              Zamknij komunikat
            </Button>
          </AlertDescription>
        </Alert>
      </div>

      <div class="flex flex-col gap-6">
        <div class="flex flex-col gap-3">
          <Button
            class="h-16 w-full text-lg font-semibold"
            :disabled="isPrinting || isComposing || !composedSheet"
            @click="printCurrentSheet"
          >
            <PrinterIcon data-icon="inline-start" />
            {{
              isPrinting
                ? 'Wysyłanie do drukarki'
                : isPrinted
                  ? 'Drukuj kolejne kopie'
                  : 'Drukuj teraz'
            }}
          </Button>

          <div class="grid grid-cols-2 gap-3">
            <Button
              variant="secondary"
              class="h-14 text-base"
              :disabled="isPrinting"
              @click="restartSeries"
            >
              <RotateCcwIcon data-icon="inline-start" />
              Powtórz serię
            </Button>
            <Button
              variant="secondary"
              class="h-14 text-base"
              :disabled="isPrinting"
              @click="cancelSession"
            >
              <SparklesIcon data-icon="inline-start" />
              Nowa sesja
            </Button>
          </div>
        </div>

        <p class="text-center text-xs text-text-meta tabular-nums">
          DNP DS-RX1HS · {{ layoutSpec.hfpFolderName }}
        </p>
      </div>
    </aside>
  </div>
</template>
