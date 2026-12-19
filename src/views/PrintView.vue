<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { CheckCircle2Icon, PrinterIcon } from '@lucide/vue'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { getLayoutSpec } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, composedSheet, isComposing, inactivitySecondsRemaining } = storeToRefs(sessionStore)
const { copies } = storeToRefs(settingsStore)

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
  return `${n} ${pluralPl(n, 'zdjęcie', 'zdjęcia', 'zdjęć')} 10×15 cm`
})
</script>

<template>
  <!-- Operator-only PrintView (ADR-0004): zero guest clicks, zero technical jargon -->
  <div class="grid h-screen w-screen grid-cols-[58%_42%] overflow-hidden bg-background text-foreground select-none">
    <section class="relative flex flex-col items-center justify-center gap-6 bg-surface-deep p-12">
      <ViewfinderCorners inset-class="inset-10" size-class="size-8" />

      <div
        v-if="isComposing"
        class="flex h-[680px] w-[457px] items-center justify-center rounded-xl border border-border bg-card/50 text-base text-muted-foreground"
      >
        Przygotowuję Twoje zdjęcie…
      </div>

      <div
        v-else-if="composedSheet"
        class="relative flex max-h-[82vh] items-center justify-center"
      >
        <img
          :src="composedSheet.previewUrl"
          alt="Podgląd gotowego zdjęcia do druku"
          class="max-h-[82vh] w-auto rounded-[6px] shadow-2xl"
        />
        <div
          v-if="layoutSpec.autoCut"
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-primary/65"
        />
      </div>
    </section>

    <aside class="flex flex-col justify-center gap-8 border-l border-border bg-card px-14 py-12">
      <div v-if="isError" class="flex flex-col gap-4">
        <h1 class="text-4xl font-medium leading-[1.15] tracking-[-0.02em] text-display-gold">
          Chwileczkę…
        </h1>
        <p class="text-lg leading-relaxed text-muted-foreground">
          Przygotowujemy wydruk — obsługa już czuwa nad drukarką.
        </p>
      </div>

      <div v-else-if="isPrinted && state.kind === 'printed'" class="flex flex-col gap-5">
        <div class="flex items-center gap-3 text-status-ok">
          <CheckCircle2Icon class="size-8" />
          <span class="text-base font-medium">Wysłano do drukarki</span>
        </div>
        <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
          Odbierz zdjęcia pod ekranem
        </h1>
        <p class="text-lg text-muted-foreground">
          Drukujemy {{ state.copiesPrinted }}
          {{ pluralPl(state.copiesPrinted, 'kopię', 'kopie', 'kopii') }} — gotowe za kilkanaście sekund.
        </p>
        <p v-if="inactivitySecondsRemaining !== null" class="text-sm text-text-meta tabular-nums">
          Powrót na ekran powitalny za {{ inactivitySecondsRemaining }} s
        </p>
      </div>

      <div v-else-if="isPrinting" class="flex flex-col gap-5">
        <div class="flex items-center gap-3 text-primary">
          <PrinterIcon class="size-8" />
          <span class="text-base font-medium">Drukowanie w toku</span>
        </div>
        <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
          Twoje zdjęcia już się drukują
        </h1>
        <p class="text-lg text-muted-foreground tabular-nums">
          {{ copiesSummaryText }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-5">
        <p class="text-xs font-medium tracking-[0.06em] text-primary">
          Gotowe do wydruku
        </p>
        <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
          Piękne ujęcia!
        </h1>
        <p class="text-lg leading-relaxed text-muted-foreground">
          {{
            layoutSpec.autoCut
              ? 'Dwa identyczne paski 5×15 cm z automatycznym rozcięciem.'
              : 'Pełny portret fotograficzny 10×15 cm.'
          }}
        </p>
        <div class="rounded-2xl border border-border bg-background/60 px-6 py-4 text-base text-display-gold tabular-nums">
          {{ copiesSummaryText }}
        </div>
      </div>
    </aside>
  </div>
</template>
