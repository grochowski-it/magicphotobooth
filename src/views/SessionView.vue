<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon, CheckIcon, RotateCcwIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import { computeCoverCrop } from '@/domain/compositor'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const {
  state,
  liveViewUrl,
  isLookAtLensActive,
  isCountdownTicking,
  isChromeHidden,
  inactivitySecondsRemaining,
} = storeToRefs(sessionStore)
const { acceptCurrentShot, retakeCurrentShot, cancelSession, resetInactivityTimer } = sessionStore
const {
  countdownSeconds,
  stripSheetPlan,
  landscapeSheetPlan,
} = storeToRefs(settingsStore)

const liveViewNaturalWidth = shallowRef<number>(3)
const liveViewNaturalHeight = shallowRef<number>(2)

function handleLiveViewLoad(event: Event): void {
  const img = event.target as HTMLImageElement | null
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    liveViewNaturalWidth.value = img.naturalWidth
    liveViewNaturalHeight.value = img.naturalHeight
  }
}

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

const activePhotoSlot = computed(() => {
  if (state.value.kind !== 'idle' && state.value.layout === 'portrait_4x6') {
    return landscapeSheetPlan.value?.slots[0]?.dest ?? { x: 0, y: 0, width: 1844, height: 1240 }
  }
  return stripSheetPlan.value?.slots[0]?.dest ?? { x: 56, y: 56, width: 532, height: 418 }
})

// Exact target photo aspect ratio derived dynamically from buildSheetPlan() (single source of truth).
const activeWysiwygRatio = computed<number>(() => {
  const slot = activePhotoSlot.value
  return slot.height > 0 ? slot.width / slot.height : 532 / 418
})

const activeWysiwygStyle = computed<Record<string, string>>(() => ({
  '--wysiwyg-ratio': String(activeWysiwygRatio.value),
}))

// Live View container ratio matching actual camera feed (Canon 3:2) so guests are never cut off
// on portrait (9:16) or ultrawide screens, with exact crop boundary lines drawn on top.
const liveViewStageStyle = computed<Record<string, string>>(() => {
  const ratio =
    liveViewNaturalHeight.value > 0
      ? liveViewNaturalWidth.value / liveViewNaturalHeight.value
      : 1.5
  return { '--wysiwyg-ratio': String(ratio) }
})

interface NormalizedCropBox {
  readonly leftPct: number
  readonly topPct: number
  readonly widthPct: number
  readonly heightPct: number
  readonly rightPct: number
  readonly bottomPct: number
  readonly hasCropDiff: boolean
}

const liveViewCropBox = computed<NormalizedCropBox>(() => {
  const srcW = liveViewNaturalWidth.value
  const srcH = liveViewNaturalHeight.value
  const slot = activePhotoSlot.value
  const cropRes = computeCoverCrop(srcW, srcH, slot.width, slot.height)
  if (!cropRes.ok) {
    return {
      leftPct: 0,
      topPct: 0,
      widthPct: 100,
      heightPct: 100,
      rightPct: 0,
      bottomPct: 0,
      hasCropDiff: false,
    }
  }
  const c = cropRes.value
  const leftPct = (c.x / srcW) * 100
  const topPct = (c.y / srcH) * 100
  const widthPct = (c.width / srcW) * 100
  const heightPct = (c.height / srcH) * 100
  const rightPct = Math.max(0, 100 - leftPct - widthPct)
  const bottomPct = Math.max(0, 100 - topPct - heightPct)
  const hasCropDiff = leftPct > 0.5 || topPct > 0.5 || rightPct > 0.5 || bottomPct > 0.5
  return { leftPct, topPct, widthPct, heightPct, rightPct, bottomPct, hasCropDiff }
})
</script>

<template>
  <!-- Podstan 2A: Pełny podgląd Live View z osobnym górnym HUD (zero kolizji) i lustrzanym odbiciem -->
  <div
    v-if="isChromeHidden"
    class="relative flex h-dvh w-screen flex-col overflow-hidden bg-surface-deep text-foreground select-none"
  >
    <header
      class="flex shrink-0 flex-wrap items-center justify-between gap-3 px-[var(--kiosk-edge)] pt-[var(--kiosk-edge)] pb-2 pr-[var(--safe-op-r)] portrait-stack:pr-[var(--kiosk-edge)]"
    >
      <div class="flex items-center gap-3 rounded-full border border-border bg-surface-deep/85 px-4 py-2 backdrop-blur-sm">
        <div class="flex items-center gap-2">
          <span
            v-for="n in totalShots"
            :key="n"
            :class="
              cn(
                'size-2.5 rounded-full',
                n < currentShotNumber
                  ? 'bg-status-ok'
                  : n === currentShotNumber
                    ? 'bg-primary'
                    : 'bg-muted-foreground/35',
              )
            "
          />
        </div>
        <span class="text-[length:var(--text-body)] font-medium text-foreground tabular-nums">
          Zdjęcie {{ currentShotNumber }} z {{ totalShots }}
        </span>
      </div>
    </header>

    <div
      class="wysiwyg-stage relative flex min-h-0 w-full flex-1 items-center justify-center p-2 sm:p-4 portrait-stack:pb-[calc(var(--kiosk-edge)+3.5rem)]"
    >
      <div
        class="wysiwyg-dynamic relative flex items-center justify-center overflow-hidden rounded-xl bg-background/30"
        :style="liveViewStageStyle"
      >
        <img
          v-if="liveViewUrl"
          :src="liveViewUrl"
          alt="Podgląd na żywo"
          class="h-full w-full scale-x-[-1] object-fill"
          @load="handleLiveViewLoad"
        />
        <div
          v-else
          :class="
            cn(
              'flex h-full w-full flex-col items-center gap-4 px-8 text-center text-muted-foreground',
              isCountdownTicking ? 'justify-end' : 'justify-center',
            )
          "
        >
          <ApertureIcon
            v-if="!isCountdownTicking"
            class="size-[clamp(2.5rem,6vmin,4rem)] text-primary/45"
          />
          <span
            :class="
              cn(
                'text-[length:var(--text-lead)]',
                isCountdownTicking && 'mt-auto pb-6',
              )
            "
          >
            Ustawcie się przed obiektywem…
          </span>
        </div>

        <!-- Czyste linie ograniczające kadru (ignorują ozdobniki ramki PNG — pokazują dokładny obszar, który nie zostanie ucięty) -->
        <template v-if="liveViewCropBox.hasCropDiff">
          <div
            v-if="liveViewCropBox.topPct > 0.5"
            aria-hidden="true"
            class="pointer-events-none absolute inset-x-0 top-0 z-10 bg-surface-deep/70"
            :style="{ height: `${liveViewCropBox.topPct}%` }"
          />
          <div
            v-if="liveViewCropBox.bottomPct > 0.5"
            aria-hidden="true"
            class="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-surface-deep/70"
            :style="{ height: `${liveViewCropBox.bottomPct}%` }"
          />
          <div
            v-if="liveViewCropBox.leftPct > 0.5"
            aria-hidden="true"
            class="pointer-events-none absolute left-0 z-10 bg-surface-deep/70"
            :style="{
              top: `${liveViewCropBox.topPct}%`,
              height: `${liveViewCropBox.heightPct}%`,
              width: `${liveViewCropBox.leftPct}%`,
            }"
          />
          <div
            v-if="liveViewCropBox.rightPct > 0.5"
            aria-hidden="true"
            class="pointer-events-none absolute right-0 z-10 bg-surface-deep/70"
            :style="{
              top: `${liveViewCropBox.topPct}%`,
              height: `${liveViewCropBox.heightPct}%`,
              width: `${liveViewCropBox.rightPct}%`,
            }"
          />
        </template>
        <div
          data-testid="liveview-crop-guide"
          aria-hidden="true"
          class="pointer-events-none absolute z-10 border-2 border-dashed border-display-gold/85"
          :style="{
            left: `${liveViewCropBox.leftPct}%`,
            top: `${liveViewCropBox.topPct}%`,
            width: `${liveViewCropBox.widthPct}%`,
            height: `${liveViewCropBox.heightPct}%`,
          }"
        />
      </div>

      <div
        v-if="state.kind === 'countdown' && isCountdownTicking"
        class="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
      >
        <div class="relative flex items-center justify-center">
          <svg class="size-[clamp(8.5rem,22vmin,15rem)] -rotate-90" viewBox="0 0 240 240">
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
          <span
            class="absolute text-[clamp(4.25rem,13vmin,8.5rem)] font-semibold leading-none text-foreground drop-shadow-[0_4px_20px_rgba(11,18,32,0.9)] tabular-nums"
          >
            {{ state.secondsRemaining }}
          </span>
        </div>
      </div>

      <div
        v-else-if="state.kind === 'shutter_iris'"
        class="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-deep/70 transition-opacity duration-200"
      >
        <div
          class="flex size-[clamp(9rem,24vmin,15rem)] items-center justify-center rounded-full border-2 border-primary bg-surface-deep/85"
        >
          <ApertureIcon class="size-[clamp(4rem,11vmin,7rem)] text-primary" />
        </div>
      </div>

      <div
        v-else-if="state.kind === 'capturing'"
        class="pointer-events-none absolute bottom-[clamp(1.25rem,3.5vmin,3.5rem)] rounded-full border-2 border-primary/50 bg-surface-deep/92 px-[clamp(1.25rem,3vmin,2rem)] py-[clamp(0.625rem,1.4vmin,1rem)] text-[length:var(--text-lead)] font-medium text-display-gold backdrop-blur-sm"
      >
        Zapisuję zdjęcie {{ currentShotNumber }} z {{ totalShots }}…
      </div>
    </div>

    <!-- Pełnoekranowy overlay „Tu patrzymy!” z zakrzywioną strzałką wektorową przed startem odliczania -->
    <div
      v-if="state.kind === 'countdown' && isLookAtLensActive"
      data-testid="look-at-lens-overlay"
      class="pointer-events-none fixed inset-0 z-30 flex flex-col items-center justify-center gap-[clamp(1.25rem,3vmin,2.5rem)] bg-surface-deep/80 px-8 text-center backdrop-blur-[6px]"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 180 180"
        fill="none"
        class="h-[clamp(7.5rem,24vmin,15rem)] w-auto text-display-gold drop-shadow-[0_8px_28px_rgba(11,18,32,0.92)]"
      >
        <path
          d="M64 162 C 126 142, 130 82, 90 24"
          stroke="currentColor"
          stroke-width="9"
          stroke-linecap="round"
        />
        <path
          d="M62 56 Q 76 38 90 20 Q 104 38 118 56"
          stroke="currentColor"
          stroke-width="9"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <p
        class="font-sans text-[clamp(3.25rem,10vmin,7rem)] font-bold leading-[1.06] tracking-[-0.02em] text-display-gold drop-shadow-[0_8px_32px_rgba(11,18,32,0.95)]"
      >
        Tu patrzymy!
      </p>
    </div>
  </div>

  <!-- Podstan 2B: Recenzja bez odbicia lustrzanego — 100% WYSIWYG + panel decyzji w zasięgu dłoni -->
  <div
    v-else-if="state.kind === 'review'"
    class="grid h-dvh w-screen grid-cols-[minmax(0,1fr)_clamp(21rem,38%,33rem)] portrait-stack:grid-cols-1 portrait-stack:grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-background text-foreground select-none"
    @pointerdown="resetInactivityTimer"
  >
    <section class="relative flex min-h-0 flex-col gap-3 bg-surface-deep p-[var(--kiosk-edge)]">
      <div class="flex shrink-0 items-center justify-between pr-[var(--safe-op-r)] portrait-stack:pr-0">
        <span class="text-[length:var(--text-body)] font-medium text-muted-foreground tabular-nums">
          Podgląd · Zdjęcie {{ state.shotIndex + 1 }} z {{ state.totalShots }}
        </span>
      </div>

      <div
        class="wysiwyg-stage relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden p-[clamp(0.25rem,1vmin,0.75rem)]"
      >
        <div
          class="wysiwyg-dynamic relative flex items-center justify-center overflow-hidden rounded-xl border-2 border-primary/45"
          :style="activeWysiwygStyle"
        >
          <img
            :src="state.previewShot.previewUrl"
            :alt="`Podgląd zdjęcia ${state.shotIndex + 1}`"
            class="h-full w-full object-cover"
          />
        </div>
      </div>
    </section>

    <aside
      class="flex min-h-0 flex-col justify-center gap-[var(--gap-fluid)] border-l border-border bg-card p-[var(--kiosk-edge)] portrait-stack:border-l-0 portrait-stack:border-t portrait-stack:pb-[calc(var(--kiosk-edge)+4.25rem)]"
    >
      <div class="flex flex-col gap-[clamp(0.375rem,1vmin,0.875rem)]">
        <p class="text-[length:var(--text-meta)] font-medium text-primary tabular-nums">
          Zdjęcie {{ state.shotIndex + 1 }} z {{ state.totalShots }}
        </p>
        <h1
          class="text-[length:var(--text-title)] font-medium leading-[1.12] tracking-[-0.02em] text-display-gold text-balance"
        >
          Podoba się to ujęcie?
        </h1>
        <p class="text-[length:var(--text-lead)] leading-relaxed text-muted-foreground">
          Zatwierdź, aby przejść dalej, albo powtórz to ujęcie.
        </p>
      </div>

      <div class="flex flex-col gap-[var(--gap-safe)]">
        <Button
          size="lg"
          class="touch-target min-h-[var(--cta-h)] w-full rounded-full px-5 text-[length:var(--text-cta)] font-semibold"
          @click="acceptCurrentShot"
        >
          <CheckIcon class="size-[clamp(1.25rem,2.2vmin,1.75rem)]" data-icon="inline-start" />
          {{
            state.shotIndex + 1 >= state.totalShots
              ? 'Akceptuj i podgląd wydruku'
              : 'Akceptuj — kolejne zdjęcie'
          }}
        </Button>

        <Button
          variant="secondary"
          size="lg"
          class="touch-target min-h-[var(--btn-h)] w-full rounded-full px-5 text-[length:var(--text-body)] font-medium"
          @click="retakeCurrentShot"
        >
          <RotateCcwIcon class="size-[clamp(1.125rem,2vmin,1.5rem)]" data-icon="inline-start" />
          Powtórz to ujęcie
        </Button>
      </div>

      <div v-if="state.totalShots > 1" class="flex flex-col gap-2">
        <span class="text-[length:var(--text-meta)] font-medium tracking-[0.02em] text-text-meta">
          Postęp serii
        </span>
        <div class="grid grid-cols-3 gap-2.5">
          <div
            v-for="slotNum in state.totalShots"
            :key="slotNum"
            :class="
              cn(
                'flex h-[clamp(2.75rem,5.5vmin,4rem)] items-center justify-center gap-1.5 rounded-xl border text-[length:var(--text-body)] font-medium tabular-nums',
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
      <p
        v-if="inactivitySecondsRemaining !== null && inactivitySecondsRemaining <= 20"
        class="text-center text-[length:var(--text-meta)] text-text-meta tabular-nums"
      >
        Powrót na ekran powitalny za {{ inactivitySecondsRemaining }} s
      </p>
    </aside>
  </div>

  <!-- Spokojna plansza przerwy dla gości z opcją powtórzenia ujęcia bez utraty poprzednich zdjęć -->
  <div
    v-else-if="state.kind === 'error'"
    class="relative flex h-dvh w-screen items-center justify-center overflow-hidden bg-surface-deep p-[var(--kiosk-edge)] text-foreground select-none"
  >
    <ViewfinderCorners />
    <div class="flex max-w-2xl flex-col items-center gap-[var(--gap-fluid)] text-center">
      <ApertureIcon class="size-[clamp(3rem,7vmin,5rem)] text-primary/70" />
      <h1 class="text-[length:var(--text-display)] font-medium tracking-[-0.02em] text-display-gold">
        Chwileczkę…
      </h1>
      <p class="text-[length:var(--text-lead)] leading-relaxed text-muted-foreground">
        Nie udało się zapisać tego ujęcia. Możesz spróbować ponownie bez utraty wcześniejszych zdjęć.
      </p>
      <p
        v-if="inactivitySecondsRemaining !== null"
        class="text-[length:var(--text-meta)] text-text-meta tabular-nums"
      >
        Powrót na ekran powitalny za {{ inactivitySecondsRemaining }} s
      </p>
      <div class="mt-2 flex flex-wrap items-center justify-center gap-[var(--gap-safe)]">
        <Button
          size="lg"
          class="touch-target min-h-[var(--cta-h)] rounded-full px-10 text-[length:var(--text-cta)] font-semibold"
          @click="retakeCurrentShot"
        >
          <RotateCcwIcon class="size-[clamp(1.25rem,2.2vmin,1.75rem)]" data-icon="inline-start" />
          Spróbuj ponownie
        </Button>
        <Button
          variant="secondary"
          size="lg"
          class="touch-target min-h-[var(--btn-h)] rounded-full px-10 text-[length:var(--text-body)]"
          @click="cancelSession"
        >
          Wróć na ekran startowy
        </Button>
      </div>
    </div>
  </div>
</template>
