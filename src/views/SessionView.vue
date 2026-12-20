<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon, ArrowUpIcon, CheckIcon, RotateCcwIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, liveViewUrl, isChromeHidden } = storeToRefs(sessionStore)
const { acceptCurrentShot, retakeCurrentShot, cancelSession } = sessionStore
const { countdownSeconds } = storeToRefs(settingsStore)

const currentShotNumber = computed(() => {
  if (
    state.value.kind === 'countdown' ||
    state.value.kind === 'shutter_iris' ||
    state.value.kind === 'capturing' ||
    state.value.kind === 'review'
  ) {
    return state.value.shotIndex + 1
  }
  return 1
})

const totalShots = computed(() => {
  if (
    state.value.kind === 'countdown' ||
    state.value.kind === 'shutter_iris' ||
    state.value.kind === 'capturing' ||
    state.value.kind === 'review'
  ) {
    return state.value.totalShots
  }
  return 1
})

const ringCircumference = 2 * Math.PI * 108

const ringDashOffset = computed(() => {
  if (state.value.kind !== 'countdown') return 0
  const fraction = state.value.secondsRemaining / Math.max(1, countdownSeconds.value)
  return ringCircumference * (1 - fraction)
})

// Exact WYSIWYG aspect ratio matching compositor.ts:
// 15x10 cm landscape = 1844x1240 (~3:2), 2x 5x15 strip slot = 548x488 (with 2.5 cm footer)
const activeLayoutAspectClass = computed(() => {
  if (state.value.kind === 'idle') return 'aspect-[548/488]'
  return state.value.layout === 'portrait_4x6' ? 'aspect-[1844/1240]' : 'aspect-[548/488]'
})
</script>

<template>
  <!-- Podstan 2A: Pełny podgląd Live View z lustrzanym odbiciem (scale-x-[-1]) i czytelnym odliczaniem z 2 m -->
  <div
    v-if="isChromeHidden"
    class="relative flex h-screen w-screen items-center justify-center overflow-hidden bg-surface-deep text-foreground select-none"
  >
    <div class="relative flex h-full w-full items-center justify-center p-4">
      <div
        :class="
          cn(
            'relative flex h-full max-h-full max-w-full items-center justify-center overflow-hidden border-2 border-primary/55 bg-background/30',
            activeLayoutAspectClass,
          )
        "
      >
        <img
          v-if="liveViewUrl"
          :src="liveViewUrl"
          alt="Podgląd na żywo"
          class="h-full w-full scale-x-[-1] object-cover"
        />
        <div
          v-else
          class="flex flex-col items-center gap-4 px-8 text-center text-muted-foreground"
        >
          <ApertureIcon class="size-16 text-primary/45" />
          <span class="text-2xl">Uruchamiam podgląd na żywo…</span>
        </div>
      </div>
    </div>

    <ViewfinderCorners inset-class="inset-8" size-class="size-10" />

    <div class="pointer-events-none absolute inset-x-0 top-8 flex items-center justify-between px-10 pr-24">
      <div class="flex items-center gap-3.5 rounded-full border border-border bg-surface-deep/80 px-6 py-3 backdrop-blur-sm">
        <div class="flex items-center gap-2">
          <span
            v-for="n in totalShots"
            :key="n"
            :class="
              cn(
                'size-3 rounded-full',
                n < currentShotNumber
                  ? 'bg-status-ok'
                  : n === currentShotNumber
                    ? 'bg-primary'
                    : 'bg-muted-foreground/35',
              )
            "
          />
        </div>
        <span class="text-xl font-medium text-foreground tabular-nums">
          Zdjęcie {{ currentShotNumber }} z {{ totalShots }}
        </span>
      </div>

      <div class="flex items-center gap-3 rounded-full border-2 border-primary/65 bg-surface-deep/85 px-9 py-4 text-3xl font-semibold text-display-gold backdrop-blur-sm xl:text-4xl">
        <ArrowUpIcon class="size-8" />
        <span>Patrz w obiektyw</span>
      </div>

      <div class="w-24" />
    </div>

    <div
      v-if="state.kind === 'countdown'"
      class="pointer-events-none absolute flex items-center justify-center"
    >
      <svg class="size-72 -rotate-90" viewBox="0 0 240 240">
        <circle
          cx="120"
          cy="120"
          r="108"
          fill="none"
          stroke="rgba(214, 186, 115, 0.25)"
          stroke-width="4"
        />
        <circle
          cx="120"
          cy="120"
          r="108"
          fill="none"
          stroke="#D6BA73"
          stroke-width="6"
          stroke-linecap="round"
          :stroke-dasharray="ringCircumference"
          :stroke-dashoffset="ringDashOffset"
          class="transition-[stroke-dashoffset] duration-300 ease-out"
        />
      </svg>
      <span class="absolute text-[176px] font-semibold leading-none text-foreground drop-shadow-lg tabular-nums">
        {{ state.secondsRemaining }}
      </span>
    </div>

    <div
      v-else-if="state.kind === 'shutter_iris'"
      class="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-deep/70 transition-opacity duration-200"
    >
      <div class="flex size-64 items-center justify-center rounded-full border-2 border-primary bg-surface-deep/85">
        <ApertureIcon class="size-28 text-primary" />
      </div>
    </div>

    <div
      v-else-if="state.kind === 'capturing'"
      class="pointer-events-none absolute bottom-14 rounded-full border-2 border-primary/50 bg-surface-deep/90 px-8 py-4 text-2xl font-medium text-display-gold backdrop-blur-sm"
    >
      Zapisuję zdjęcie {{ currentShotNumber }} z {{ totalShots }}…
    </div>
  </div>

  <!-- Podstan 2B: Recenzja 64/36 bez odbicia lustrzanego — klikalna na ekranie ORAZ z pilota -->
  <div
    v-else-if="state.kind === 'review'"
    class="grid h-screen w-screen grid-cols-[62%_38%] overflow-hidden bg-background text-foreground select-none"
  >
    <section class="relative flex flex-col bg-surface-deep p-8">
      <div class="flex items-center justify-between pb-4">
        <span class="text-xl font-medium text-muted-foreground tabular-nums">
          Podgląd · Zdjęcie {{ state.shotIndex + 1 }} z {{ state.totalShots }}
        </span>
      </div>

      <div class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-background/40 p-4">
        <div
          :class="
            cn(
              'relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-xl border-2 border-primary/45',
              state.layout === 'portrait_4x6' ? 'w-full' : 'h-full',
              activeLayoutAspectClass,
            )
          "
        >
          <img
            :src="state.previewShot.previewUrl"
            :alt="`Podgląd zdjęcia ${state.shotIndex + 1}`"
            class="h-full w-full object-cover"
          />
        </div>
      </div>
    </section>

    <aside class="flex flex-col justify-center gap-8 border-l border-border bg-card px-12 py-10">
      <div class="flex flex-col gap-4">
        <p class="text-lg font-medium text-primary tabular-nums">
          Zdjęcie {{ state.shotIndex + 1 }} z {{ state.totalShots }}
        </p>
        <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.02em] text-display-gold">
          Podoba się to ujęcie?
        </h1>
        <p class="text-xl leading-relaxed text-muted-foreground">
          Zatwierdź, aby przejść dalej, albo powtórz to ujęcie.
        </p>
      </div>

      <div class="flex flex-col gap-4">
        <Button
          size="lg"
          class="h-20 w-full rounded-full text-2xl font-semibold"
          @click="acceptCurrentShot"
        >
          <CheckIcon class="size-7" data-icon="inline-start" />
          {{ state.shotIndex + 1 >= state.totalShots ? 'Akceptuj i podgląd wydruku' : 'Akceptuj — kolejne zdjęcie' }}
        </Button>

        <Button
          variant="secondary"
          size="lg"
          class="h-16 w-full rounded-full text-xl font-medium"
          @click="retakeCurrentShot"
        >
          <RotateCcwIcon class="size-6" data-icon="inline-start" />
          Powtórz to ujęcie
        </Button>
      </div>

      <div class="flex flex-col gap-3">
        <span class="text-sm font-medium tracking-[0.02em] text-text-meta">
          Postęp serii
        </span>
        <div class="grid grid-cols-3 gap-3">
          <div
            v-for="slotNum in state.totalShots"
            :key="slotNum"
            :class="
              cn(
                'flex h-16 items-center justify-center gap-1.5 rounded-xl border text-xl font-medium tabular-nums',
                slotNum < state.shotIndex + 1
                  ? 'border-status-ok/35 bg-status-ok-bg text-status-ok'
                  : slotNum === state.shotIndex + 1
                    ? 'border-primary bg-secondary text-foreground'
                    : 'border-dashed border-border bg-surface-deep/40 text-text-meta',
              )
            "
          >
            <span>{{ slotNum }}</span>
            <CheckIcon v-if="slotNum < state.shotIndex + 1" class="size-5" />
          </div>
        </div>
      </div>
    </aside>
  </div>

  <!-- Spokojna plansza przerwy dla gości (szczegóły błędu lecą do Centrum Powiadomień) -->
  <div
    v-else-if="state.kind === 'error'"
    class="relative flex h-screen w-screen items-center justify-center bg-surface-deep p-12 text-foreground select-none"
  >
    <ViewfinderCorners inset-class="inset-10" size-class="size-10" />
    <div class="flex max-w-2xl flex-col items-center gap-6 text-center">
      <ApertureIcon class="size-20 text-primary/70" />
      <h1 class="text-5xl font-medium tracking-[-0.02em] text-display-gold xl:text-6xl">
        Chwileczkę…
      </h1>
      <p class="text-2xl leading-relaxed text-muted-foreground">
        Przygotowujemy stanowisko do kolejnego ujęcia. Za moment wracamy!
      </p>
      <Button variant="secondary" size="lg" class="mt-2 h-16 rounded-full px-10 text-xl" @click="cancelSession">
        Wróć na ekran startowy
      </Button>
    </div>
  </div>
</template>
