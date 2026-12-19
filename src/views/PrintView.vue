<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { CheckCircle2Icon, MinusIcon, PlusIcon, PrinterIcon, RotateCcwIcon } from '@lucide/vue'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import { getLayoutSpec, MAX_COPIES, MIN_COPIES } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, composedSheet, isComposing, inactivitySecondsRemaining } = storeToRefs(sessionStore)
const { printCurrentSheet, cancelSession, restartSeries } = sessionStore
const { copies } = storeToRefs(settingsStore)
const { incrementCopies, decrementCopies } = settingsStore

const layoutSpec = computed(() => {
  if (state.value.kind === 'idle') return getLayoutSpec('strips_2x6')
  return getLayoutSpec(state.value.layout)
})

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
  <!-- Ekran podsumowania i druku: duże napisy na 32" + pełne sterowanie na ekranie ORAZ z pilota -->
  <div class="grid h-screen w-screen grid-cols-[56%_44%] overflow-hidden bg-background text-foreground select-none">
    <section class="relative flex flex-col items-center justify-center gap-6 bg-surface-deep p-12">
      <ViewfinderCorners inset-class="inset-10" size-class="size-10" />

      <div
        v-if="isComposing"
        class="flex h-[560px] w-[420px] items-center justify-center rounded-xl border border-border bg-card/50 text-2xl text-muted-foreground"
      >
        Przygotowuję Twoje zdjęcie…
      </div>

      <div
        v-else-if="composedSheet"
        class="relative flex max-h-[82vh] max-w-full items-center justify-center"
      >
        <img
          :src="composedSheet.previewUrl"
          alt="Podgląd gotowego zdjęcia do druku"
          class="max-h-[82vh] max-w-full rounded-[8px] object-contain shadow-2xl"
        />
        <div
          v-if="layoutSpec.autoCut"
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-primary/70"
        />
      </div>
    </section>

    <aside class="flex flex-col justify-center gap-8 border-l border-border bg-card px-14 py-12">
      <div v-if="isError" class="flex flex-col gap-5">
        <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
          Chwileczkę…
        </h1>
        <p class="text-2xl leading-relaxed text-muted-foreground">
          Przygotowujemy wydruk — sprawdź drukarkę w Panelu Operatora.
        </p>
        <Button variant="secondary" size="lg" class="h-16 rounded-full text-xl" @click="cancelSession">
          Wróć na ekran startowy
        </Button>
      </div>

      <div v-else-if="isPrinted && state.kind === 'printed'" class="flex flex-col gap-6">
        <div class="flex items-center gap-3 text-status-ok">
          <CheckCircle2Icon class="size-10" />
          <span class="text-xl font-medium">Wysłano do drukarki</span>
        </div>
        <h1 class="text-5xl font-medium leading-[1.1] tracking-[-0.02em] text-display-gold xl:text-6xl">
          Odbierz zdjęcia pod ekranem
        </h1>
        <p class="text-2xl text-muted-foreground">
          Drukujemy {{ state.copiesPrinted }}
          {{ pluralPl(state.copiesPrinted, 'kopię', 'kopie', 'kopii') }} — gotowe za kilkanaście sekund.
        </p>
        <p v-if="inactivitySecondsRemaining !== null" class="text-lg text-text-meta tabular-nums">
          Powrót na ekran powitalny za {{ inactivitySecondsRemaining }} s
        </p>
        <Button size="lg" class="h-20 rounded-full text-2xl font-semibold" @click="cancelSession">
          Nowa sesja zdjęciowa
        </Button>
      </div>

      <div v-else-if="isPrinting" class="flex flex-col gap-6">
        <div class="flex items-center gap-3 text-primary">
          <PrinterIcon class="size-10" />
          <span class="text-xl font-medium">Drukowanie w toku</span>
        </div>
        <h1 class="text-5xl font-medium leading-[1.1] tracking-[-0.02em] text-display-gold xl:text-6xl">
          Twoje zdjęcia już się drukują
        </h1>
        <p class="text-2xl text-muted-foreground tabular-nums">
          {{ copiesSummaryText }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-6">
        <p class="text-base font-medium tracking-[0.06em] text-primary uppercase">
          Gotowe do wydruku
        </p>
        <h1 class="text-5xl font-medium leading-[1.1] tracking-[-0.02em] text-display-gold xl:text-6xl">
          Piękne ujęcia!
        </h1>
        <p class="text-xl leading-relaxed text-muted-foreground">
          {{
            layoutSpec.autoCut
              ? 'Dwa identyczne paski 5×15 cm z automatycznym rozcięciem gilotyną.'
              : 'Pełne poziome zdjęcie fotograficzne 15×10 cm.'
          }}
        </p>

        <!-- Stepper liczby kopii -->
        <div class="flex items-center justify-between gap-4 rounded-2xl border border-border bg-background/60 px-6 py-4">
          <Button
            variant="secondary"
            size="icon"
            class="size-14 rounded-full"
            :disabled="copies <= MIN_COPIES"
            aria-label="Zmniejsz liczbę kopii"
            @click="decrementCopies"
          >
            <MinusIcon class="size-6" />
          </Button>
          <span class="text-2xl font-semibold text-display-gold tabular-nums">
            {{ copiesSummaryText }}
          </span>
          <Button
            variant="secondary"
            size="icon"
            class="size-14 rounded-full"
            :disabled="copies >= MAX_COPIES"
            aria-label="Zwiększ liczbę kopii"
            @click="incrementCopies"
          >
            <PlusIcon class="size-6" />
          </Button>
        </div>

        <Button
          size="lg"
          class="h-20 w-full rounded-full text-2xl font-semibold shadow-xl"
          :disabled="isComposing || !composedSheet"
          @click="printCurrentSheet"
        >
          <PrinterIcon class="size-7" data-icon="inline-start" />
          Drukuj teraz
        </Button>

        <div class="grid grid-cols-2 gap-4">
          <Button
            variant="secondary"
            size="lg"
            class="h-14 rounded-full text-lg"
            @click="restartSeries"
          >
            <RotateCcwIcon class="size-5" data-icon="inline-start" />
            Powtórz sesję
          </Button>
          <Button
            variant="secondary"
            size="lg"
            class="h-14 rounded-full text-lg"
            @click="cancelSession"
          >
            Ekran startowy
          </Button>
        </div>
      </div>
    </aside>
  </div>
</template>
