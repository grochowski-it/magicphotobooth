<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import {
  CheckCircle2Icon,
  HomeIcon,
  MinusIcon,
  PlusIcon,
  PrinterIcon,
  RotateCcwIcon,
} from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import { getLayoutSpec, MAX_COPIES, MIN_COPIES } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, composedSheet, isComposing, inactivitySecondsRemaining } = storeToRefs(sessionStore)
const { printCurrentSheet, cancelSession, restartSeries, resetInactivityTimer } = sessionStore
const { copies } = storeToRefs(settingsStore)
const { incrementCopies, decrementCopies } = settingsStore

function handleIncrementCopies(): void {
  resetInactivityTimer()
  incrementCopies()
}

function handleDecrementCopies(): void {
  resetInactivityTimer()
  decrementCopies()
}

const layoutSpec = computed(() => {
  if (state.value.kind === 'idle') return getLayoutSpec('strips_2x6')
  return getLayoutSpec(state.value.layout)
})

const sheetAspectClass = computed(() =>
  layoutSpec.value.id === 'portrait_4x6' ? 'wysiwyg-4x6' : 'wysiwyg-2x6-sheet',
)

const isPrinting = computed(() => state.value.kind === 'printing')
const isPrinted = computed(() => state.value.kind === 'printed')
const isError = computed(() => state.value.kind === 'error')

function pluralPl(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return few
  }
  return many
}

const copiesSummaryText = computed(() => {
  const n = copies.value
  const sheetWord = pluralPl(n, 'arkusz', 'arkusze', 'arkuszy')
  if (layoutSpec.value.autoCut) {
    const pieces = n * 2
    const stripWord = pluralPl(pieces, 'pasek', 'paski', 'pasków')
    return `${n} ${sheetWord} · ${pieces} ${stripWord} 5×15 cm`
  }
  return `${n} ${pluralPl(n, 'zdjęcie', 'zdjęcia', 'zdjęć')} 15×10 cm`
})
</script>

<template>
  <!-- Ekran podsumowania i druku: 100% WYSIWYG container queries + ergonomia dotyku IR -->
  <div
    class="grid h-dvh w-screen grid-cols-[minmax(0,1fr)_clamp(21.5rem,42%,36rem)] portrait-stack:grid-cols-1 portrait-stack:grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-background text-foreground select-none"
    @pointerdown="resetInactivityTimer"
  >
    <section
      class="relative flex min-h-0 flex-col items-center justify-center bg-surface-deep p-[var(--kiosk-edge)]"
    >
      <ViewfinderCorners />

      <div class="wysiwyg-stage flex min-h-0 w-full flex-1 items-center justify-center">
        <div
          v-if="isComposing"
          :class="
            cn(
              'flex items-center justify-center rounded-xl border border-border bg-card/50 px-6 text-center text-[length:var(--text-lead)] text-muted-foreground',
              sheetAspectClass,
            )
          "
        >
          Przygotowuję Twoje zdjęcie…
        </div>

        <div
          v-else-if="composedSheet"
          :class="
            cn(
              'relative flex items-center justify-center overflow-hidden rounded-[8px] shadow-2xl',
              sheetAspectClass,
            )
          "
        >
          <img
            :src="composedSheet.previewUrl"
            alt="Podgląd gotowego zdjęcia do druku"
            class="h-full w-full object-contain"
          />
          <div
            v-if="layoutSpec.autoCut"
            aria-hidden="true"
            class="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-primary/70"
          />
        </div>
      </div>
    </section>

    <aside
      class="flex min-h-0 flex-col justify-center gap-[var(--gap-fluid)] border-l border-border bg-card p-[var(--kiosk-edge)] portrait-stack:border-l-0 portrait-stack:border-t portrait-stack:pb-[calc(var(--kiosk-edge)+4.25rem)]"
    >
      <!-- Recovery po błędzie druku bez utraty skomponowanych zdjęć -->
      <div v-if="isError" class="flex flex-col gap-[var(--gap-fluid)]">
        <div class="flex flex-col gap-2">
          <h1 class="text-[length:var(--text-title)] font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
            Chwileczkę…
          </h1>
          <p class="text-[length:var(--text-lead)] leading-relaxed text-muted-foreground">
            Przygotowujemy wydruk — sprawdź drukarkę w Panelu Operatora, a następnie ponów druk.
          </p>
        </div>

        <div class="flex flex-col gap-[var(--gap-safe)]">
          <Button
            size="lg"
            :disabled="isComposing"
            class="touch-target min-h-[var(--cta-h)] w-full rounded-full px-5 text-[length:var(--text-cta)] font-semibold"
            @click="printCurrentSheet"
          >
            <PrinterIcon class="size-[clamp(1.25rem,2.2vmin,1.75rem)]" data-icon="inline-start" />
            Spróbuj wydrukować ponownie
          </Button>

          <Button
            variant="secondary"
            size="lg"
            class="touch-target min-h-[var(--btn-h)] w-full rounded-full px-5 text-[length:var(--text-body)]"
            @click="cancelSession"
          >
            <HomeIcon class="size-[clamp(1.125rem,2vmin,1.5rem)]" data-icon="inline-start" />
            Wróć na ekran startowy
          </Button>
        </div>
      </div>

      <div v-else-if="isPrinted && state.kind === 'printed'" class="flex flex-col gap-[var(--gap-fluid)]">
        <div class="flex items-center gap-3 text-status-ok">
          <CheckCircle2Icon class="size-[clamp(1.75rem,3.4vmin,2.5rem)] shrink-0" />
          <span class="text-[length:var(--text-lead)] font-medium">Wysłano do drukarki</span>
        </div>
        <h1 class="text-[length:var(--text-title)] font-medium leading-[1.1] tracking-[-0.02em] text-display-gold text-balance">
          Odbierz zdjęcia pod ekranem
        </h1>
        <p class="text-[length:var(--text-lead)] text-muted-foreground">
          Drukujemy {{ state.copiesPrinted }}
          {{ pluralPl(state.copiesPrinted, 'kopię', 'kopie', 'kopii') }} — gotowe za kilkanaście sekund.
        </p>
        <p v-if="inactivitySecondsRemaining !== null" class="text-[length:var(--text-meta)] text-text-meta tabular-nums">
          Powrót na ekran powitalny za {{ inactivitySecondsRemaining }} s
        </p>
        <Button
          size="lg"
          class="touch-target min-h-[var(--cta-h)] w-full rounded-full px-5 text-[length:var(--text-cta)] font-semibold"
          @click="cancelSession"
        >
          Nowa sesja zdjęciowa
        </Button>
      </div>

      <div v-else-if="isPrinting" class="flex flex-col gap-[var(--gap-fluid)]">
        <div class="flex items-center gap-3 text-primary">
          <PrinterIcon class="size-[clamp(1.75rem,3.4vmin,2.5rem)] shrink-0" />
          <span class="text-[length:var(--text-lead)] font-medium">Drukowanie w toku</span>
        </div>
        <h1 class="text-[length:var(--text-title)] font-medium leading-[1.1] tracking-[-0.02em] text-display-gold text-balance">
          Twoje zdjęcia już się drukują
        </h1>
        <p class="text-[length:var(--text-lead)] text-muted-foreground tabular-nums">
          {{ copiesSummaryText }}
        </p>
        <Button
          variant="secondary"
          size="lg"
          class="touch-target mt-2 min-h-[var(--btn-h)] w-full rounded-full px-5 text-[length:var(--text-body)]"
          @click="cancelSession"
        >
          <HomeIcon class="size-5" data-icon="inline-start" />
          Anuluj i wróć na start
        </Button>
      </div>

      <div v-else class="flex flex-col gap-[var(--gap-fluid)]">
        <div class="flex flex-col gap-[clamp(0.375rem,1vmin,0.75rem)]">
          <p class="text-[length:var(--text-meta)] font-medium tracking-[0.04em] text-primary">
            Gotowe do wydruku
          </p>
          <h1 class="text-[length:var(--text-title)] font-medium leading-[1.1] tracking-[-0.02em] text-display-gold">
            Piękne ujęcia
          </h1>
          <p class="text-[length:var(--text-body)] leading-relaxed text-muted-foreground">
            {{
              layoutSpec.autoCut
                ? 'Dwa identyczne paski 5×15 cm z automatycznym rozcięciem gilotyną.'
                : 'Pełne poziome zdjęcie fotograficzne 15×10 cm.'
            }}
          </p>
        </div>

        <!-- Stepper liczby kopii z czytelną etykietą i dużymi celami IR -->
        <div class="flex flex-col gap-2 rounded-2xl border border-border bg-background/60 px-[clamp(0.875rem,1.8vmin,1.5rem)] py-[clamp(0.625rem,1.4vmin,1rem)]">
          <span class="text-center text-[length:var(--text-meta)] font-medium text-text-meta">
            Liczba kopii
          </span>
          <div class="flex items-center justify-between gap-3">
            <Button
              variant="secondary"
              size="icon"
              class="touch-target min-h-[clamp(3.25rem,5.8vmin,3.75rem)] min-w-[clamp(3.25rem,5.8vmin,3.75rem)] rounded-full"
              :disabled="copies <= MIN_COPIES"
              aria-label="Zmniejsz liczbę kopii"
              @click="handleDecrementCopies"
            >
              <MinusIcon class="size-6" />
            </Button>
            <span class="min-w-0 flex-1 text-center text-[length:var(--text-lead)] font-semibold text-display-gold text-balance tabular-nums">
              {{ copiesSummaryText }}
            </span>
            <Button
              variant="secondary"
              size="icon"
              class="touch-target min-h-[clamp(3.25rem,5.8vmin,3.75rem)] min-w-[clamp(3.25rem,5.8vmin,3.75rem)] rounded-full"
              :disabled="copies >= MAX_COPIES"
              aria-label="Zwiększ liczbę kopii"
              @click="handleIncrementCopies"
            >
              <PlusIcon class="size-6" />
            </Button>
          </div>
        </div>

        <div class="flex flex-col gap-[var(--gap-safe)]">
          <Button
            size="lg"
            class="touch-target min-h-[var(--cta-h)] w-full rounded-full px-5 text-[length:var(--text-cta)] font-semibold"
            :disabled="isComposing || !composedSheet"
            @click="printCurrentSheet"
          >
            <PrinterIcon class="size-[clamp(1.25rem,2.2vmin,1.75rem)]" data-icon="inline-start" />
            Drukuj teraz
          </Button>

          <div class="grid grid-cols-2 gap-[clamp(1.25rem,2vmin,1.5rem)]">
            <Button
              variant="secondary"
              size="lg"
              class="touch-target min-h-[var(--btn-h)] w-full rounded-full px-4 text-[length:var(--text-body)]"
              @click="restartSeries"
            >
              <RotateCcwIcon class="size-5" data-icon="inline-start" />
              Powtórz sesję
            </Button>
            <Button
              variant="secondary"
              size="lg"
              class="touch-target min-h-[var(--btn-h)] w-full rounded-full px-4 text-[length:var(--text-body)]"
              @click="cancelSession"
            >
              <HomeIcon class="size-5" data-icon="inline-start" />
              Ekran startowy
            </Button>
          </div>
          <p
            v-if="inactivitySecondsRemaining !== null && inactivitySecondsRemaining <= 20"
            class="text-center text-[length:var(--text-meta)] text-text-meta tabular-nums"
          >
            Powrót na ekran powitalny za {{ inactivitySecondsRemaining }} s
          </p>
        </div>
      </div>
    </aside>
  </div>
</template>
