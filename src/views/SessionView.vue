<script setup lang="ts">
import { computed, onUnmounted, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon, ArrowUpIcon, CheckIcon, RotateCcwIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, liveViewUrl, isCountdownTicking, isChromeHidden } = storeToRefs(sessionStore)
const { acceptCurrentShot, retakeCurrentShot, cancelSession } = sessionStore
const {
  countdownSeconds,
  screenSoftboxEnabled,
  frame4x6DataUrl,
  frame4x6VeilUrl,
  stripSlotColorUrls,
  stripSlotVeilUrls,
} = storeToRefs(settingsStore)

const isSoftboxPreview = computed<boolean>(
  () =>
    screenSoftboxEnabled.value &&
    state.value.kind === 'countdown' &&
    isCountdownTicking.value &&
    state.value.secondsRemaining <= 2,
)

const isSoftboxFullExposure = computed<boolean>(
  () =>
    screenSoftboxEnabled.value &&
    (state.value.kind === 'shutter_iris' || state.value.kind === 'capturing'),
)

const isSoftboxActive = computed<boolean>(
  () => isSoftboxPreview.value || isSoftboxFullExposure.value,
)

const softboxPhase = computed<'off' | 'preview' | 'exposure'>(() => {
  if (isSoftboxFullExposure.value) return 'exposure'
  if (isSoftboxPreview.value) return 'preview'
  return 'off'
})

// Smooth 300 ms exit transition from warm-white Screen Softbox (#FFF8EE) into dark Review/Error.
const softboxFadeOutVisible = shallowRef<boolean>(false)
const softboxFadeOutFading = shallowRef<boolean>(false)
let softboxFadeRafId: number | null = null
let softboxFadeTimerId: number | null = null

function clearSoftboxFadeOut(): void {
  if (softboxFadeRafId !== null) {
    window.cancelAnimationFrame(softboxFadeRafId)
    softboxFadeRafId = null
  }
  if (softboxFadeTimerId !== null) {
    window.clearTimeout(softboxFadeTimerId)
    softboxFadeTimerId = null
  }
}

watch(
  () => state.value.kind,
  (nextKind, prevKind) => {
    const leavingExposure = prevKind === 'shutter_iris' || prevKind === 'capturing'
    const enteringDarkResult = nextKind === 'review' || nextKind === 'error'
    if (screenSoftboxEnabled.value && leavingExposure && enteringDarkResult) {
      clearSoftboxFadeOut()
      softboxFadeOutVisible.value = true
      softboxFadeOutFading.value = false
      softboxFadeRafId = window.requestAnimationFrame(() => {
        softboxFadeRafId = null
        softboxFadeOutFading.value = true
      })
      softboxFadeTimerId = window.setTimeout(() => {
        softboxFadeTimerId = null
        softboxFadeOutVisible.value = false
        softboxFadeOutFading.value = false
      }, 320)
    } else if (nextKind === 'countdown' || nextKind === 'idle') {
      clearSoftboxFadeOut()
      softboxFadeOutVisible.value = false
      softboxFadeOutFading.value = false
    }
  },
)

onUnmounted(() => {
  clearSoftboxFadeOut()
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

// Exact WYSIWYG container-query frame matching compositor.ts:
// 15x10 cm landscape = 1844x1240 (1.487), 2x 5x15 strip slot = 532x418 (1.273).
const activeWysiwygFrameClass = computed(() => {
  if (state.value.kind === 'idle') return 'wysiwyg-2x6-slot'
  return state.value.layout === 'portrait_4x6' ? 'wysiwyg-4x6' : 'wysiwyg-2x6-slot'
})

const activeLiveViewVeilUrl = computed<string | null>(() => {
  const cur = state.value
  if (cur.kind === 'idle') return null
  if (cur.layout === 'portrait_4x6') {
    return frame4x6VeilUrl.value
  }
  if (
    cur.kind === 'countdown' ||
    cur.kind === 'shutter_iris' ||
    cur.kind === 'capturing'
  ) {
    return stripSlotVeilUrls.value?.[cur.shotIndex] ?? null
  }
  return null
})

const showSafeMarginGuide4x6 = computed<boolean>(
  () =>
    state.value.kind !== 'idle' &&
    state.value.layout === 'portrait_4x6' &&
    !frame4x6DataUrl.value,
)

const activeReviewFrameUrl = computed<string | null>(() => {
  const cur = state.value
  if (cur.kind !== 'review') return null
  if (cur.layout === 'portrait_4x6') {
    return frame4x6DataUrl.value
  }
  return stripSlotColorUrls.value?.[cur.shotIndex] ?? null
})
</script>

<template>
  <div
    :data-softbox-phase="softboxPhase"
    class="relative h-dvh w-screen overflow-hidden"
  >
    <!-- Podstan 2A: Pełny podgląd Live View z osobnym górnym HUD (zero kolizji), lustrzanym odbiciem i Screen Softbox (#FFF8EE) -->
    <div
      v-if="isChromeHidden"
      :class="
        cn(
          'relative flex h-dvh w-screen flex-col overflow-hidden select-none transition-colors duration-500',
          isSoftboxActive
            ? 'bg-[#FFF8EE] text-[#0E1729]'
            : 'bg-surface-deep text-foreground',
        )
      "
    >
      <header
        class="flex shrink-0 flex-wrap items-center justify-between gap-3 px-[var(--kiosk-edge)] pt-[var(--kiosk-edge)] pb-2 pr-[var(--safe-op-r)] portrait-stack:pr-[var(--kiosk-edge)]"
      >
        <div
          :class="
            cn(
              'flex items-center gap-3 rounded-full border px-4 py-2 backdrop-blur-sm transition-colors duration-500',
              isSoftboxActive
                ? 'border-[#0E1729]/20 bg-[#FFF8EE]/90 text-[#0E1729]'
                : 'border-border bg-surface-deep/85 text-foreground',
            )
          "
        >
          <div class="flex items-center gap-2">
            <span
              v-for="n in totalShots"
              :key="n"
              :class="
                cn(
                  'size-2.5 rounded-full transition-colors duration-500',
                  isSoftboxActive
                    ? n < currentShotNumber
                      ? 'bg-emerald-700'
                      : n === currentShotNumber
                        ? 'bg-[#0E1729]'
                        : 'bg-[#0E1729]/25'
                    : n < currentShotNumber
                      ? 'bg-status-ok'
                      : n === currentShotNumber
                        ? 'bg-primary'
                        : 'bg-muted-foreground/35',
                )
              "
            />
          </div>
          <span class="text-[length:var(--text-body)] font-medium tabular-nums">
            Zdjęcie {{ currentShotNumber }} z {{ totalShots }}
          </span>
        </div>

        <div
          :class="
            cn(
              'flex items-center gap-2.5 rounded-full border-2 px-[clamp(1.25rem,3vmin,2.25rem)] py-[clamp(0.5rem,1.2vmin,0.875rem)] text-[length:var(--text-cta)] font-semibold backdrop-blur-sm transition-colors duration-500',
              isSoftboxActive
                ? 'border-[#0E1729]/30 bg-[#FFF8EE]/95 text-[#0E1729]'
                : 'border-primary/65 bg-surface-deep/90 text-display-gold',
            )
          "
        >
          <ArrowUpIcon class="size-[clamp(1.25rem,2.4vmin,1.75rem)] shrink-0" />
          <span>Patrz w obiektyw</span>
        </div>
      </header>

      <div
        class="wysiwyg-stage relative flex min-h-0 w-full flex-1 items-center justify-center p-[var(--kiosk-edge)] pt-2 portrait-stack:pb-[calc(var(--kiosk-edge)+3.75rem)]"
      >
        <ViewfinderCorners
          :class="cn('transition-opacity duration-500', isSoftboxActive && 'opacity-0')"
        />

        <div
          :class="
            cn(
              'relative flex items-center justify-center overflow-hidden rounded-xl border-2 transition-[transform,opacity,border-color,background-color] duration-500 ease-out',
              activeWysiwygFrameClass,
              isSoftboxFullExposure
                ? 'scale-[0.78] border-transparent opacity-0'
                : isSoftboxPreview
                  ? 'scale-[0.78] border-[#0E1729]/25 bg-background/15'
                  : 'border-primary/55 bg-background/30',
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
            :class="
              cn(
                'flex h-full w-full flex-col items-center gap-4 px-8 text-center',
                isCountdownTicking ? 'justify-end' : 'justify-center',
                isSoftboxActive ? 'text-[#0E1729]/80' : 'text-muted-foreground',
              )
            "
          >
            <ApertureIcon
              v-if="!isCountdownTicking"
              :class="
                cn(
                  'size-[clamp(2.5rem,6vmin,4rem)]',
                  isSoftboxActive ? 'text-[#0E1729]/45' : 'text-primary/45',
                )
              "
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

          <img
            v-if="activeLiveViewVeilUrl"
            :src="activeLiveViewVeilUrl"
            alt=""
            class="pointer-events-none absolute inset-0 z-10 h-full w-full scale-x-[-1] object-fill"
          />
          <div
            v-else-if="showSafeMarginGuide4x6"
            aria-hidden="true"
            :class="
              cn(
                'pointer-events-none absolute inset-x-[3.04%] inset-y-[4.52%] z-10 rounded-[4px] border border-dashed',
                isSoftboxActive ? 'border-[#0E1729]/30' : 'border-primary/35',
              )
            "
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
                :stroke="isSoftboxPreview ? 'rgba(14, 23, 41, 0.15)' : 'rgba(214, 186, 115, 0.25)'"
                stroke-width="4"
              />
              <circle
                cx="120"
                cy="120"
                r="108"
                fill="none"
                :stroke="isSoftboxPreview ? '#0E1729' : '#D6BA73'"
                stroke-width="6"
                stroke-linecap="round"
                :stroke-dasharray="ringCircumference"
                :stroke-dashoffset="ringDashOffset"
                class="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
              />
            </svg>
            <span
              :class="
                cn(
                  'absolute text-[clamp(4.25rem,13vmin,8.5rem)] font-semibold leading-none tabular-nums transition-colors duration-300',
                  isSoftboxPreview
                    ? 'text-[#0E1729] drop-shadow-[0_2px_12px_rgba(255,248,238,0.95)]'
                    : 'text-foreground drop-shadow-[0_4px_20px_rgba(11,18,32,0.9)]',
                )
              "
            >
              {{ state.secondsRemaining }}
            </span>
          </div>
        </div>

        <div
          v-else-if="state.kind === 'shutter_iris'"
          :class="
            cn(
              'pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-200',
              isSoftboxFullExposure ? 'bg-transparent' : 'bg-surface-deep/70',
            )
          "
        >
          <div
            :class="
              cn(
                'flex items-center justify-center rounded-full border-2',
                isSoftboxFullExposure
                  ? 'size-[clamp(5.5rem,13vmin,8.5rem)] border-[#0E1729]/20 bg-[#FFF8EE]/80'
                  : 'size-[clamp(9rem,24vmin,15rem)] border-primary bg-surface-deep/85',
              )
            "
          >
            <ApertureIcon
              :class="
                isSoftboxFullExposure
                  ? 'size-[clamp(2.5rem,6vmin,4rem)] text-[#0E1729]/80'
                  : 'size-[clamp(4rem,11vmin,7rem)] text-primary'
              "
            />
          </div>
        </div>

        <div
          v-else-if="state.kind === 'capturing'"
          :class="
            cn(
              'pointer-events-none absolute bottom-[clamp(1.25rem,3.5vmin,3.5rem)] rounded-full border-2 px-[clamp(1.25rem,3vmin,2rem)] py-[clamp(0.625rem,1.4vmin,1rem)] text-[length:var(--text-lead)] font-medium backdrop-blur-sm',
              isSoftboxFullExposure
                ? 'border-[#0E1729]/25 bg-[#FFF8EE]/90 text-[#0E1729]'
                : 'border-primary/50 bg-surface-deep/92 text-display-gold',
            )
          "
        >
          Zapisuję zdjęcie {{ currentShotNumber }} z {{ totalShots }}…
        </div>
      </div>
    </div>

  <!-- Podstan 2B: Recenzja bez odbicia lustrzanego — 100% WYSIWYG + panel decyzji w zasięgu dłoni -->
  <div
    v-else-if="state.kind === 'review'"
    class="grid h-dvh w-screen grid-cols-[minmax(0,1fr)_clamp(21rem,38%,33rem)] portrait-stack:grid-cols-1 portrait-stack:grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-background text-foreground select-none"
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
          :class="
            cn(
              'relative flex items-center justify-center overflow-hidden rounded-xl border-2 border-primary/45',
              activeWysiwygFrameClass,
            )
          "
        >
          <img
            :src="state.previewShot.previewUrl"
            :alt="`Podgląd zdjęcia ${state.shotIndex + 1}`"
            class="h-full w-full object-cover"
          />
          <img
            v-if="activeReviewFrameUrl"
            :src="activeReviewFrameUrl"
            alt=""
            class="pointer-events-none absolute inset-0 z-10 h-full w-full object-fill"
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
    </aside>
  </div>

  <!-- Spokojna plansza przerwy dla gości (szczegóły błędu lecą do Centrum Powiadomień) -->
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
        Przygotowujemy stanowisko do kolejnego ujęcia. Za moment wracamy.
      </p>
      <Button
        variant="secondary"
        size="lg"
        class="touch-target mt-2 min-h-[var(--btn-h)] rounded-full px-10 text-[length:var(--text-body)]"
        @click="cancelSession"
      >
        Wróć na ekran startowy
      </Button>
    </div>
  </div>

    <!-- Łagodne 300 ms wygaszanie ciepłej bieli Screen Softbox przy przejściu w ciemny podgląd Review -->
    <div
      v-if="softboxFadeOutVisible"
      aria-hidden="true"
      :class="
        cn(
          'pointer-events-none fixed inset-0 z-30 bg-[#FFF8EE] transition-opacity duration-300 ease-out',
          softboxFadeOutFading ? 'opacity-0' : 'opacity-100',
        )
      "
    />
  </div>
</template>
