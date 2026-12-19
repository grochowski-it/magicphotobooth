<script setup lang="ts">
import { computed, onUnmounted, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon, SlidersHorizontalIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import { LAYOUT_SPECS, type PrintLayout } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const emit = defineEmits<{
  openOperator: []
}>()

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()

const {
  selectedLayout,
  activeLayoutSpec,
  isCameraConnected,
  isActiveHfpFolderReady,
  remoteInfo,
} = storeToRefs(settingsStore)
const { setSelectedLayout } = settingsStore
const { startSession } = sessionStore

const layoutOptions = computed(() => [
  LAYOUT_SPECS.portrait_4x6,
  LAYOUT_SPECS.strips_2x6,
])

const remoteDisplayUrl = computed(
  () => remoteInfo.value?.url ?? 'http://localhost:3000',
)

const OPERATOR_HOLD_MS = 3000
const isHoldingOperator = shallowRef(false)
let operatorHoldTimer: number | null = null

function cancelOperatorHold(): void {
  isHoldingOperator.value = false
  if (operatorHoldTimer !== null) {
    window.clearTimeout(operatorHoldTimer)
    operatorHoldTimer = null
  }
}

function startOperatorHold(): void {
  cancelOperatorHold()
  isHoldingOperator.value = true
  operatorHoldTimer = window.setTimeout(() => {
    cancelOperatorHold()
    emit('openOperator')
  }, OPERATOR_HOLD_MS)
}

onUnmounted(() => {
  cancelOperatorHold()
})

function selectFormat(layout: PrintLayout): void {
  setSelectedLayout(layout)
}

function handleStart(): void {
  startSession()
}
</script>

<template>
  <div class="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
    <header class="flex h-16 shrink-0 items-center justify-between border-b border-border px-8">
      <div class="flex items-center gap-3">
        <span
          :class="
            cn(
              'size-2.5 rounded-full',
              isCameraConnected ? 'bg-status-ok' : 'bg-primary/60',
            )
          "
        />
        <span class="text-xl font-medium tracking-[-0.015em] text-display-gold">
          Magiczny Moment
        </span>
        <span class="text-sm text-text-meta">Fotobudka</span>
      </div>

      <Button
        variant="outline"
        size="icon-lg"
        aria-label="Przytrzymaj 3 sekundy, aby otworzyć panel operatora"
        title="Przytrzymaj 3 s (lub Ctrl+Shift+O)"
        :class="cn(isHoldingOperator && 'border-primary bg-primary/20 text-primary')"
        @pointerdown="startOperatorHold"
        @pointerup="cancelOperatorHold"
        @pointerleave="cancelOperatorHold"
        @pointercancel="cancelOperatorHold"
      >
        <SlidersHorizontalIcon />
      </Button>
    </header>

    <main class="grid min-h-0 flex-1 grid-cols-[42%_58%]">
      <section class="flex flex-col justify-center gap-8 border-r border-border bg-background px-14 py-10">
        <div class="flex flex-col gap-3">
          <p class="text-xs font-medium tracking-[0.04em] text-primary tabular-nums">
            Wydruk fotograficzny · 300 DPI
          </p>
          <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.025em] text-display-gold">
            Wybierz format<br />swojej pamiątki
          </h1>
          <p class="max-w-md text-base leading-relaxed text-muted-foreground">
            Czyste kadry bez ramek na papierze fotograficznym. Dotknij formatu, aby podejrzeć układ arkusza.
          </p>
        </div>

        <div role="radiogroup" aria-label="Format wydruku" class="flex flex-col gap-4">
          <button
            v-for="option in layoutOptions"
            :key="option.id"
            type="button"
            role="radio"
            :aria-checked="selectedLayout === option.id"
            :class="
              cn(
                'flex items-center justify-between gap-4 rounded-2xl border px-6 py-5 text-left transition-colors duration-200 cursor-pointer',
                selectedLayout === option.id
                  ? 'border-primary bg-card'
                  : 'border-border bg-card/45 hover:bg-card/75',
              )
            "
            @click="selectFormat(option.id)"
          >
            <div class="flex flex-col gap-1">
              <span class="text-2xl font-medium text-foreground">
                {{ option.label }}
              </span>
              <span class="text-sm text-muted-foreground tabular-nums">
                {{ option.description }}
              </span>
            </div>

            <span
              :class="
                cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors',
                  selectedLayout === option.id
                    ? 'border-primary bg-primary'
                    : 'border-muted-foreground/45 bg-transparent',
                )
              "
            >
              <span
                v-if="selectedLayout === option.id"
                class="size-2.5 rounded-full bg-primary-foreground"
              />
            </span>
          </button>
        </div>

        <div class="pt-2">
          <Button
            class="h-16 px-10 text-lg font-semibold"
            @click="handleStart"
          >
            <ApertureIcon data-icon="inline-start" />
            Rozpocznij sesję
          </Button>
        </div>
      </section>

      <section class="relative flex flex-col items-center justify-center gap-8 bg-surface-deep p-12">
        <ViewfinderCorners inset-class="inset-10" size-class="size-8" />

        <div
          v-if="selectedLayout === 'portrait_4x6'"
          class="flex h-[520px] w-[350px] flex-col rounded-[6px] bg-[#F7F5EF] p-4 shadow-2xl transition-transform duration-200"
        >
          <div class="flex flex-1 flex-col items-center justify-center rounded-[3px] bg-card">
            <ApertureIcon class="size-12 text-primary/45" />
            <span class="mt-3 text-sm text-muted-foreground">Pełny kadr 10×15</span>
          </div>
        </div>

        <div
          v-else
          class="relative flex items-center justify-center gap-6"
        >
          <div class="flex h-[520px] w-[178px] -rotate-1 flex-col gap-2.5 rounded-[5px] bg-[#F7F5EF] p-3 shadow-2xl">
            <div class="flex-1 rounded-[2px] bg-card" />
            <div class="flex-1 rounded-[2px] bg-card" />
            <div class="flex-1 rounded-[2px] bg-card" />
            <p class="pt-1 text-center text-xs font-medium text-background">
              Magiczny Moment
            </p>
          </div>

          <div
            aria-hidden="true"
            class="h-[548px] border-l border-dashed border-primary/55"
          />

          <div class="flex h-[520px] w-[178px] rotate-1 flex-col gap-2.5 rounded-[5px] bg-[#F7F5EF] p-3 shadow-2xl">
            <div class="flex-1 rounded-[2px] bg-card" />
            <div class="flex-1 rounded-[2px] bg-card" />
            <div class="flex-1 rounded-[2px] bg-card" />
            <p class="pt-1 text-center text-xs font-medium text-background">
              Magiczny Moment
            </p>
          </div>
        </div>

        <p class="text-xs tracking-[0.015em] text-text-meta tabular-nums">
          1240 × 1844 px · {{ activeLayoutSpec.hfpFolderName }} · bezpieczny margines 36 px
        </p>
      </section>
    </main>

    <footer class="flex h-11 shrink-0 items-center justify-between border-t border-border bg-surface-deep px-8 text-xs tracking-[0.015em] text-text-meta tabular-nums">
      <div class="flex items-center gap-2">
        <span
          :class="
            cn('size-2 rounded-full', isCameraConnected ? 'bg-status-ok' : 'bg-muted-foreground/40')
          "
        />
        <span>Canon EOS 1300D · :5513</span>
      </div>
      <div class="flex items-center gap-2">
        <span
          :class="
            cn('size-2 rounded-full', isActiveHfpFolderReady ? 'bg-status-ok' : 'bg-muted-foreground/40')
          "
        />
        <span>DNP DS-RX1HS · Hot Folder Print</span>
      </div>
      <div>Pilot LAN · {{ remoteDisplayUrl }}</div>
    </footer>
  </div>
</template>
