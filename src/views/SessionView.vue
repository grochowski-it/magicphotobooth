<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import {
  ApertureIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CheckIcon,
  RotateCcwIcon,
  XIcon,
} from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getLayoutSpec } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, liveViewUrl, isChromeHidden } = storeToRefs(sessionStore)
const { countdownDelayMs, countdownSeconds } = storeToRefs(settingsStore)
const {
  acceptCurrentShot,
  retakeCurrentShot,
  restartSeries,
  cancelSession,
  dismissError,
} = sessionStore

const activeLayoutLabel = computed(() => {
  if (state.value.kind === 'idle') return ''
  return getLayoutSpec(state.value.layout).label
})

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

const isLastShotInReview = computed(
  () =>
    state.value.kind === 'review' &&
    state.value.shotIndex + 1 >= state.value.totalShots,
)

const activeLayoutAspectClass = computed(() => {
  if (state.value.kind === 'idle') return 'aspect-[548/534]'
  return state.value.layout === 'portrait_4x6' ? 'aspect-[1240/1844]' : 'aspect-[548/534]'
})

const acceptLabel = computed(() => {
  if (state.value.kind !== 'review') return 'Kolejne zdjęcie'
  if (isLastShotInReview.value) {
    return 'Przejdź do wydruku'
  }
  return `Kolejne zdjęcie (${state.value.shotIndex + 2}/${state.value.totalShots})`
})
</script>

<template>
  <!-- Podstan 2A: Aktywne odliczanie, przesłona i przechwytywanie (GUI ukryte) -->
  <div
    v-if="isChromeHidden"
    class="relative flex h-screen w-screen items-center justify-center overflow-hidden bg-surface-deep text-foreground"
  >
    <div class="relative flex h-full w-full items-center justify-center">
      <div
        :class="
          cn(
            'relative flex max-h-full max-w-full items-center justify-center overflow-hidden border border-primary/50 bg-background/30',
            activeLayoutAspectClass,
            'h-full',
          )
        "
      >
        <img
          v-if="liveViewUrl"
          :src="liveViewUrl"
          alt="Podgląd na żywo z aparatu"
          class="h-full w-full object-cover"
        />
        <div
          v-else
          class="flex flex-col items-center gap-3 px-6 text-center text-muted-foreground"
        >
          <ApertureIcon class="size-12 text-primary/45" />
          <span class="text-base">Łączenie z podglądem aparatu</span>
        </div>
      </div>
    </div>

    <ViewfinderCorners inset-class="inset-8" size-class="size-10" />

    <div class="pointer-events-none absolute inset-x-0 top-8 flex items-center justify-between px-10">
      <div class="flex items-center gap-3 rounded-full border border-border bg-surface-deep/75 px-5 py-2.5 backdrop-blur-sm">
        <div class="flex items-center gap-1.5">
          <span
            v-for="n in totalShots"
            :key="n"
            :class="
              cn(
                'size-2 rounded-full',
                n < currentShotNumber
                  ? 'bg-status-ok'
                  : n === currentShotNumber
                    ? 'bg-primary'
                    : 'bg-muted-foreground/35',
              )
            "
          />
        </div>
        <span class="text-sm font-medium text-foreground tabular-nums">
          Ujęcie {{ currentShotNumber }} z {{ totalShots }}
        </span>
      </div>

      <div class="flex items-center gap-2 rounded-full border border-primary/55 bg-surface-deep/80 px-7 py-3 text-2xl font-medium text-display-gold backdrop-blur-sm">
        <ArrowUpIcon class="size-6" />
        <span>Patrz w obiektyw</span>
      </div>

      <Button
        variant="secondary"
        size="sm"
        class="pointer-events-auto"
        @click="cancelSession"
      >
        <XIcon data-icon="inline-start" />
        Anuluj
      </Button>
    </div>

    <div
      v-if="state.kind === 'countdown'"
      class="pointer-events-none absolute flex items-center justify-center"
    >
      <svg class="size-64 -rotate-90" viewBox="0 0 240 240">
        <circle
          cx="120"
          cy="120"
          r="108"
          fill="none"
          stroke="rgba(214, 186, 115, 0.22)"
          stroke-width="3"
        />
        <circle
          cx="120"
          cy="120"
          r="108"
          fill="none"
          stroke="#D6BA73"
          stroke-width="5"
          stroke-linecap="round"
          :stroke-dasharray="ringCircumference"
          :stroke-dashoffset="ringDashOffset"
          class="transition-[stroke-dashoffset] duration-300 ease-out"
        />
      </svg>
      <span class="absolute text-[148px] font-medium leading-none text-foreground drop-shadow-md tabular-nums">
        {{ state.secondsRemaining }}
      </span>
    </div>

    <div
      v-else-if="state.kind === 'shutter_iris'"
      class="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-deep/70 transition-opacity duration-200"
    >
      <div class="flex size-56 items-center justify-center rounded-full border-2 border-primary bg-surface-deep/85">
        <ApertureIcon class="size-24 text-primary" />
      </div>
    </div>

    <div
      v-else-if="state.kind === 'capturing'"
      class="pointer-events-none absolute bottom-16 rounded-full border border-primary/40 bg-surface-deep/85 px-6 py-3 text-base font-medium text-display-gold backdrop-blur-sm"
    >
      Zapisywanie ujęcia {{ currentShotNumber }} z {{ totalShots }}
    </div>

    <p class="pointer-events-none absolute bottom-6 text-xs text-text-meta tabular-nums">
      Synchronizacja migawki: opóźnienie {{ countdownDelayMs }} ms
    </p>
  </div>

  <!-- Podstan 2B: Recenzja 64% / 36% -->
  <div
    v-else-if="state.kind === 'review'"
    class="grid h-screen w-screen grid-cols-[64%_36%] overflow-hidden bg-background text-foreground"
  >
    <section class="relative flex flex-col bg-surface-deep p-8">
      <div class="flex items-center justify-between pb-4">
        <span class="text-sm font-medium text-muted-foreground tabular-nums">
          Podgląd · Ujęcie {{ state.shotIndex + 1 }} z {{ state.totalShots }}
        </span>
        <Button variant="secondary" size="sm" @click="cancelSession">
          <XIcon data-icon="inline-start" />
          Anuluj sesję
        </Button>
      </div>

      <div class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-background/40 p-4">
        <div
          :class="
            cn(
              'relative flex h-full max-h-full max-w-full items-center justify-center overflow-hidden rounded-xl border border-primary/45',
              activeLayoutAspectClass,
            )
          "
        >
          <img
            :src="state.previewShot.previewUrl"
            :alt="`Podgląd ujęcia ${state.shotIndex + 1}`"
            class="h-full w-full object-cover"
          />
        </div>
      </div>
    </section>

    <aside class="flex flex-col justify-between border-l border-border bg-card px-10 py-10">
      <div class="flex flex-col gap-8">
        <div class="flex flex-col gap-2">
          <p class="text-sm text-muted-foreground tabular-nums">
            {{ activeLayoutLabel }} · seria {{ state.totalShots }} {{ state.totalShots === 1 ? 'ujęcie' : 'ujęć' }}
          </p>
          <h1 class="text-4xl font-medium leading-[1.15] tracking-[-0.02em] text-display-gold">
            Podoba się to ujęcie?
          </h1>
        </div>

        <div class="flex flex-col gap-3">
          <span class="text-xs font-medium tracking-[0.02em] text-text-meta">
            Postęp serii
          </span>
          <div class="grid grid-cols-3 gap-3">
            <div
              v-for="slotNum in state.totalShots"
              :key="slotNum"
              :class="
                cn(
                  'flex h-16 items-center justify-center gap-1.5 rounded-xl border text-base font-medium tabular-nums',
                  slotNum < state.shotIndex + 1
                    ? 'border-status-ok/35 bg-status-ok-bg text-status-ok'
                    : slotNum === state.shotIndex + 1
                      ? 'border-primary bg-secondary text-foreground'
                      : 'border-dashed border-border bg-surface-deep/40 text-text-meta',
                )
              "
            >
              <span>{{ slotNum }}</span>
              <CheckIcon v-if="slotNum < state.shotIndex + 1" class="size-4" />
            </div>
          </div>
        </div>
      </div>

      <div class="flex flex-col gap-4">
        <Button
          class="h-16 w-full text-lg font-semibold"
          @click="acceptCurrentShot"
        >
          {{ acceptLabel }}
          <ArrowRightIcon data-icon="inline-end" />
        </Button>

        <Button
          variant="secondary"
          class="h-14 w-full text-base"
          @click="retakeCurrentShot"
        >
          <RotateCcwIcon data-icon="inline-start" />
          Powtórz to ujęcie
        </Button>

        <Button
          v-if="state.totalShots > 1"
          variant="ghost"
          class="mt-2 w-full text-sm text-muted-foreground"
          @click="restartSeries"
        >
          Zacznij całą serię od nowa
        </Button>
      </div>
    </aside>
  </div>

  <!-- Stan błędu przechwytywania -->
  <div
    v-else-if="state.kind === 'error'"
    class="flex h-screen w-screen items-center justify-center bg-background p-8 text-foreground"
  >
    <div class="flex w-full max-w-xl flex-col gap-6 rounded-2xl border border-destructive/35 bg-card p-8">
      <Badge variant="destructive">Błąd sesji</Badge>
      <h1 class="text-3xl font-medium text-display-gold">
        Nie udało się pobrać zdjęcia
      </h1>
      <p class="text-base text-muted-foreground">
        {{ state.message }}
      </p>
      <div class="flex items-center gap-4 pt-2">
        <Button class="h-14 flex-1 text-base" @click="retakeCurrentShot">
          <RotateCcwIcon data-icon="inline-start" />
          Spróbuj ponownie
        </Button>
        <Button variant="secondary" class="h-14 px-8 text-base" @click="dismissError">
          Wróć na start
        </Button>
      </div>
    </div>
  </div>
</template>
