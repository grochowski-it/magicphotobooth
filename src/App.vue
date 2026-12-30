<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { SlidersHorizontalIcon } from '@lucide/vue'
import { cn } from 'cn'
import FullscreenSlideshow from '@/components/FullscreenSlideshow.vue'
import OperatorDrawer from '@/components/OperatorDrawer.vue'
import PrintView from '@/views/PrintView.vue'
import SessionView from '@/views/SessionView.vue'
import StartView from '@/views/StartView.vue'
import { listRawArchivePhotos } from '@/services/printer'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const OPERATOR_HOLD_MS = 3000
const OPERATOR_HOLD_SLOP_PX = 24
const RING_CIRCUMFERENCE = 2 * Math.PI * 22

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state, isChromeHidden, remoteDrawerDismissTick } = storeToRefs(sessionStore)
const { diagnosticLogs, slideshowIdleSeconds } = storeToRefs(settingsStore)
const { initRemoteTriggerListener, disposeRemoteTriggerListener } = sessionStore
const { hydrateBackendConfig, refreshHardwareStatus, refreshDiagnostics } = settingsStore

const isOperatorOpen = shallowRef(false)
const isHoldingOperator = shallowRef(false)
const holdProgress = shallowRef(0)
const tapHintVisible = shallowRef(false)
const isSlideshowActive = shallowRef(false)
const slideshowFilenames = shallowRef<readonly string[]>([])

let statusPollId: number | null = null
let slideshowIdleTimerId: number | null = null
let slideshowArmToken = 0
let holdRafId: number | null = null
let holdStartedAt = 0
let tapHintTimer: number | null = null
let activePointerId: number | null = null
let holdStartX = 0
let holdStartY = 0
let capturedEl: HTMLElement | null = null

function clearSlideshowIdleTimer(): void {
  slideshowArmToken += 1
  if (slideshowIdleTimerId !== null) {
    window.clearTimeout(slideshowIdleTimerId)
    slideshowIdleTimerId = null
  }
}

function dismissSlideshowImmediately(): void {
  if (!isSlideshowActive.value) return
  isSlideshowActive.value = false
  slideshowFilenames.value = []
}

function armSlideshowIdleTimer(): void {
  clearSlideshowIdleTimer()
  const idleSeconds = slideshowIdleSeconds.value
  if (
    idleSeconds <= 0 ||
    state.value.kind !== 'idle' ||
    isOperatorOpen.value ||
    isHoldingOperator.value ||
    isSlideshowActive.value
  ) {
    return
  }

  const token = slideshowArmToken
  slideshowIdleTimerId = window.setTimeout(() => {
    slideshowIdleTimerId = null
    if (
      token !== slideshowArmToken ||
      state.value.kind !== 'idle' ||
      isOperatorOpen.value ||
      isHoldingOperator.value ||
      isSlideshowActive.value ||
      slideshowIdleSeconds.value <= 0
    ) {
      return
    }
    void (async () => {
      const res = await listRawArchivePhotos()
      if (
        token !== slideshowArmToken ||
        state.value.kind !== 'idle' ||
        isOperatorOpen.value ||
        isHoldingOperator.value ||
        isSlideshowActive.value ||
        slideshowIdleSeconds.value <= 0
      ) {
        return
      }
      if (res.ok && res.value.length > 0) {
        slideshowFilenames.value = res.value
        isSlideshowActive.value = true
      } else {
        armSlideshowIdleTimer()
      }
    })()
  }, idleSeconds * 1000)
}

function handleSlideshowDismiss(): void {
  dismissSlideshowImmediately()
  armSlideshowIdleTimer()
}

function handleGlobalUserActivity(): void {
  if (!isSlideshowActive.value) {
    armSlideshowIdleTimer()
  }
}

watch(
  [() => state.value.kind, remoteDrawerDismissTick],
  ([nextKind, nextTick], [, prevTick]) => {
    const tickChanged = nextTick !== prevTick
    if (nextKind === 'countdown' || tickChanged) {
      isOperatorOpen.value = false
    }
    if (nextKind !== 'idle') {
      dismissSlideshowImmediately()
      clearSlideshowIdleTimer()
    } else if (tickChanged) {
      // Remote test shot/print dismissed slideshow while idle -> re-arm idle timer instead of leaving it dead.
      dismissSlideshowImmediately()
      armSlideshowIdleTimer()
    } else {
      armSlideshowIdleTimer()
    }
  },
)

watch(isChromeHidden, (hidden) => {
  if (hidden && isHoldingOperator.value) {
    stopOperatorHold(false)
  }
})

watch([isOperatorOpen, isHoldingOperator, slideshowIdleSeconds], () => {
  if (isOperatorOpen.value || isHoldingOperator.value || slideshowIdleSeconds.value <= 0) {
    dismissSlideshowImmediately()
    clearSlideshowIdleTimer()
  } else {
    armSlideshowIdleTimer()
  }
})

const activeAlertCount = computed(
  () => diagnosticLogs.value.filter((entry) => !entry.resolved).length,
)

const activeScreen = computed<'start' | 'session' | 'print'>(() => {
  switch (state.value.kind) {
    case 'idle':
      return 'start'
    case 'summary':
    case 'printing':
    case 'printed':
      return 'print'
    case 'error':
      return state.value.returnTo === 'summary' ? 'print' : 'session'
    default:
      return 'session'
  }
})

const holdDashOffset = computed(() => RING_CIRCUMFERENCE * (1 - holdProgress.value))

function showTapHint(): void {
  tapHintVisible.value = true
  if (tapHintTimer !== null) {
    window.clearTimeout(tapHintTimer)
  }
  tapHintTimer = window.setTimeout(() => {
    tapHintVisible.value = false
    tapHintTimer = null
  }, 2200)
}

function releaseActivePointerCapture(): void {
  if (capturedEl && activePointerId !== null) {
    try {
      if (capturedEl.hasPointerCapture(activePointerId)) {
        capturedEl.releasePointerCapture(activePointerId)
      }
    } catch {
      // Synthetic pointer events in headless tests may not own capture.
    }
  }
  capturedEl = null
  activePointerId = null
}

function stopOperatorHold(showHintIfShort: boolean): void {
  const wasHolding = isHoldingOperator.value
  const elapsed = wasHolding ? performance.now() - holdStartedAt : 0
  isHoldingOperator.value = false
  holdProgress.value = 0
  releaseActivePointerCapture()
  if (holdRafId !== null) {
    window.cancelAnimationFrame(holdRafId)
    holdRafId = null
  }
  if (showHintIfShort && wasHolding && elapsed < OPERATOR_HOLD_MS - 150) {
    showTapHint()
  }
}

function tickOperatorHold(): void {
  if (!isHoldingOperator.value) return
  const elapsed = performance.now() - holdStartedAt
  const progress = Math.min(1, elapsed / OPERATOR_HOLD_MS)
  holdProgress.value = progress
  if (progress >= 1) {
    stopOperatorHold(false)
    isOperatorOpen.value = true
    return
  }
  holdRafId = window.requestAnimationFrame(tickOperatorHold)
}

function startOperatorHold(event: PointerEvent): void {
  stopOperatorHold(false)
  tapHintVisible.value = false
  isHoldingOperator.value = true
  holdStartedAt = performance.now()
  activePointerId = event.pointerId
  holdStartX = event.clientX
  holdStartY = event.clientY
  const el = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  if (el) {
    capturedEl = el
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      // Ignore when pointerId is synthetic.
    }
  }
  holdRafId = window.requestAnimationFrame(tickOperatorHold)
}

function handleOperatorPointerMove(event: PointerEvent): void {
  if (!isHoldingOperator.value || activePointerId !== event.pointerId) return
  const distance = Math.hypot(event.clientX - holdStartX, event.clientY - holdStartY)
  if (distance > OPERATOR_HOLD_SLOP_PX) {
    stopOperatorHold(false)
  }
}

function handleOperatorPointerUp(event: PointerEvent): void {
  if (activePointerId !== null && activePointerId !== event.pointerId) return
  stopOperatorHold(true)
}

function handleOperatorPointerCancel(event: PointerEvent): void {
  if (activePointerId !== null && activePointerId !== event.pointerId) return
  stopOperatorHold(false)
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'o') {
    event.preventDefault()
    dismissSlideshowImmediately()
    isOperatorOpen.value = !isOperatorOpen.value
    return
  }
  if (isSlideshowActive.value) {
    event.preventDefault()
    handleSlideshowDismiss()
    return
  }
  armSlideshowIdleTimer()
}

onMounted(() => {
  void (async () => {
    await hydrateBackendConfig()
    await refreshHardwareStatus()
    await refreshDiagnostics()
  })()
  void initRemoteTriggerListener()
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('pointerdown', handleGlobalUserActivity, {
    capture: true,
    passive: true,
  })
  armSlideshowIdleTimer()
  statusPollId = window.setInterval(() => {
    if (state.value.kind === 'idle') {
      void refreshHardwareStatus()
      void refreshDiagnostics()
    }
  }, 5000)
})

onUnmounted(() => {
  stopOperatorHold(false)
  clearSlideshowIdleTimer()
  if (tapHintTimer !== null) {
    window.clearTimeout(tapHintTimer)
    tapHintTimer = null
  }
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('pointerdown', handleGlobalUserActivity, { capture: true })
  if (statusPollId !== null) {
    window.clearInterval(statusPollId)
    statusPollId = null
  }
  disposeRemoteTriggerListener()
})
</script>

<template>
  <StartView v-if="activeScreen === 'start'" />
  <SessionView v-else-if="activeScreen === 'session'" />
  <PrintView v-else />

  <!-- Global discreet 3-second hold operator trigger: hidden during active countdown/capture (Ctrl+Shift+O always active) -->
  <div
    v-if="!isChromeHidden"
    class="fixed top-[var(--kiosk-edge)] right-[var(--kiosk-edge)] portrait-stack:top-auto portrait-stack:bottom-[var(--kiosk-edge)] portrait-stack:right-[var(--kiosk-edge)] z-40 flex items-center gap-3"
  >
    <span
      v-if="tapHintVisible"
      class="rounded-full border border-primary/40 bg-surface-deep/92 px-4 py-1.5 text-[length:var(--text-meta)] text-display-gold backdrop-blur-sm"
    >
      Przytrzymaj 3 sekundy, aby otworzyć panel operatora
    </span>

    <button
      type="button"
      aria-label="Przytrzymaj 3 sekundy, aby otworzyć panel operatora"
      :class="
        cn(
          'relative flex size-12 cursor-pointer touch-none items-center justify-center rounded-full border bg-surface-deep/80 text-muted-foreground transition-colors backdrop-blur-sm select-none after:absolute after:-inset-2.5 after:content-[\'\']',
          isHoldingOperator
            ? 'border-primary text-primary'
            : 'border-border/70 hover:border-primary/50 hover:text-foreground',
        )
      "
      @pointerdown.prevent="startOperatorHold"
      @pointermove="handleOperatorPointerMove"
      @pointerup="handleOperatorPointerUp"
      @pointercancel="handleOperatorPointerCancel"
    >
      <svg
        v-if="isHoldingOperator"
        class="pointer-events-none absolute inset-0 size-12 -rotate-90"
        viewBox="0 0 48 48"
      >
        <circle
          cx="24"
          cy="24"
          r="22"
          fill="none"
          stroke="#D6BA73"
          stroke-width="3"
          stroke-linecap="round"
          :stroke-dasharray="RING_CIRCUMFERENCE"
          :stroke-dashoffset="holdDashOffset"
        />
      </svg>
      <SlidersHorizontalIcon class="size-5" />
      <span
        v-if="activeAlertCount > 0"
        class="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-white"
      >
        {{ activeAlertCount }}
      </span>
    </button>
  </div>

  <FullscreenSlideshow
    v-if="isSlideshowActive"
    :initial-filenames="slideshowFilenames"
    @dismiss="handleSlideshowDismiss"
  />

  <OperatorDrawer v-model:open="isOperatorOpen" />
</template>
