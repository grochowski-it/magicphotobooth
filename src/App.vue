<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import { SlidersHorizontalIcon } from '@lucide/vue'
import { cn } from 'cn'
import OperatorDrawer from '@/components/OperatorDrawer.vue'
import PrintView from '@/views/PrintView.vue'
import SessionView from '@/views/SessionView.vue'
import StartView from '@/views/StartView.vue'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const OPERATOR_HOLD_MS = 3000
const RING_CIRCUMFERENCE = 2 * Math.PI * 22

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()

const { state } = storeToRefs(sessionStore)
const { diagnosticLogs } = storeToRefs(settingsStore)
const { initRemoteTriggerListener, disposeRemoteTriggerListener } = sessionStore
const { hydrateBackendConfig, refreshHardwareStatus, refreshDiagnostics } = settingsStore

const isOperatorOpen = shallowRef(false)
const isHoldingOperator = shallowRef(false)
const holdProgress = shallowRef(0)
const tapHintVisible = shallowRef(false)

let statusPollId: number | null = null
let holdRafId: number | null = null
let holdStartedAt = 0
let tapHintTimer: number | null = null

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

function stopOperatorHold(showHintIfShort: boolean): void {
  const wasHolding = isHoldingOperator.value
  const elapsed = wasHolding ? performance.now() - holdStartedAt : 0
  isHoldingOperator.value = false
  holdProgress.value = 0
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

function startOperatorHold(): void {
  stopOperatorHold(false)
  tapHintVisible.value = false
  isHoldingOperator.value = true
  holdStartedAt = performance.now()
  holdRafId = window.requestAnimationFrame(tickOperatorHold)
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'o') {
    event.preventDefault()
    isOperatorOpen.value = !isOperatorOpen.value
  }
}

onMounted(() => {
  void (async () => {
    await hydrateBackendConfig()
    await refreshHardwareStatus()
    await refreshDiagnostics()
  })()
  void initRemoteTriggerListener()
  window.addEventListener('keydown', handleKeydown)
  statusPollId = window.setInterval(() => {
    if (state.value.kind === 'idle') {
      void refreshHardwareStatus()
      void refreshDiagnostics()
    }
  }, 5000)
})

onUnmounted(() => {
  stopOperatorHold(false)
  if (tapHintTimer !== null) {
    window.clearTimeout(tapHintTimer)
    tapHintTimer = null
  }
  window.removeEventListener('keydown', handleKeydown)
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

  <!-- Global discreet 3-second hold operator trigger available on EVERY screen (closes 6-A1/6-A2) -->
  <div class="fixed top-4 right-5 z-40 flex items-center gap-3">
    <span
      v-if="tapHintVisible"
      class="rounded-full border border-primary/40 bg-surface-deep/90 px-4 py-1.5 text-xs text-display-gold shadow-lg backdrop-blur-sm"
    >
      Przytrzymaj 3 sekundy, aby otworzyć panel operatora
    </span>

    <button
      type="button"
      aria-label="Przytrzymaj 3 sekundy, aby otworzyć panel operatora"
      :class="
        cn(
          'relative flex size-12 items-center justify-center rounded-full border bg-surface-deep/75 text-muted-foreground transition-colors backdrop-blur-sm cursor-pointer select-none',
          isHoldingOperator
            ? 'border-primary text-primary'
            : 'border-border/70 hover:border-primary/50 hover:text-foreground',
        )
      "
      @pointerdown.prevent="startOperatorHold"
      @pointerup="stopOperatorHold(true)"
      @pointerleave="stopOperatorHold(false)"
      @pointercancel="stopOperatorHold(false)"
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

  <OperatorDrawer v-model:open="isOperatorOpen" />
</template>
