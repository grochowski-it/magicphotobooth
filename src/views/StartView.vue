<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon, CameraIcon, CheckIcon, Columns2Icon, ImageIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import {
  SHEET_HEIGHT_PX,
  SHEET_LANDSCAPE_HEIGHT_PX,
  SHEET_LANDSCAPE_WIDTH_PX,
  SHEET_WIDTH_PX,
} from '@/domain/compositor'
import type { PrintLayout } from '@/domain/types'
import { isMockHardwareEnabled } from '@/services/factories'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()

const {
  selectedLayout,
  stripSheetPlan,
  landscapeSheetPlan,
  isCameraConnected,
  isPrinterReady,
  frame4x6DataUrl,
  frame2x6DataUrl,
} = storeToRefs(settingsStore)
const { setSelectedLayout } = settingsStore
const { startSession } = sessionStore

const isMockMode = isMockHardwareEnabled()
const isHardwareReady = computed(() => isCameraConnected.value && isPrinterReady.value)

const startCtaLabel = computed(() => {
  if (!isCameraConnected.value) {
    return 'Podłączanie aparatu Canon…'
  }
  return selectedLayout.value === 'portrait_4x6'
    ? 'Zrób zdjęcie (15×10 cm)'
    : 'Zrób zdjęcia (2× 5×15 cm)'
})

function handleChooseLayout(layout: PrintLayout): void {
  setSelectedLayout(layout)
}

function handleStartSession(): void {
  if (!isCameraConnected.value) return
  startSession(selectedLayout.value)
}
</script>

<template>
  <!-- Ekran startowy: Fluid RWD + ergonomia dotyku IR (landscape 16:9/4:3/16:10 + portrait-stack 9:16/3:4) -->
  <div class="flex h-dvh w-screen flex-col overflow-hidden bg-background text-foreground select-none">
    <header
      class="flex min-h-[calc(var(--kiosk-edge)*2+3rem)] shrink-0 items-center justify-between gap-3 border-b border-border px-[var(--kiosk-edge)] pr-[var(--safe-op-r)] portrait-stack:pr-[var(--kiosk-edge)]"
    >
      <div class="flex min-w-0 items-center gap-3">
        <span
          :class="
            cn(
              'size-3 shrink-0 rounded-full',
              isHardwareReady ? 'bg-status-ok' : 'bg-primary/55',
            )
          "
        />
        <span class="truncate text-[clamp(1.15rem,2.4vmin,1.875rem)] font-medium tracking-[-0.015em] text-display-gold">
          Magiczny Moment
        </span>
        <span class="hidden text-[length:var(--text-meta)] text-text-meta sm:inline">Fotobudka</span>
      </div>

      <span
        v-if="isMockMode"
        class="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-[length:var(--text-meta)] font-medium text-display-gold"
      >
        Tryb testowy (Mock)
      </span>
    </header>

    <main
      class="grid min-h-0 flex-1 grid-cols-[minmax(22rem,46%)_minmax(0,1fr)] portrait-stack:grid-cols-1 portrait-stack:grid-rows-[minmax(0,1fr)_auto]"
    >
      <section
        class="flex min-h-0 flex-col justify-center gap-[var(--gap-fluid)] border-r border-border bg-background p-[var(--kiosk-edge)] portrait-stack:order-2 portrait-stack:border-r-0 portrait-stack:border-t portrait-stack:pb-[calc(var(--kiosk-edge)+4.25rem)]"
      >
        <div class="flex flex-col gap-[clamp(0.5rem,1.2vmin,1rem)]">
          <p class="text-[length:var(--text-meta)] font-medium tracking-[0.04em] text-primary">
            Pamiątka fotograficzna
          </p>
          <h1
            class="text-[length:var(--text-display)] font-medium leading-[1.08] tracking-[-0.025em] text-display-gold text-balance"
          >
            Ustaw się<br />przed obiektywem
          </h1>
          <p class="max-w-xl text-[length:var(--text-lead)] leading-relaxed text-muted-foreground">
            {{
              isHardwareReady
                ? 'Wybierz format wydruku poniżej i rozpocznij sesję zdjęciową.'
                : 'Przygotowujemy aparat i drukarkę — możesz już wybrać format wydruku.'
            }}
          </p>
        </div>

        <!-- Klikalny wybór formatu wydruku z wysokim komfortem dotyku IR -->
        <div class="grid grid-cols-2 gap-[clamp(1.25rem,2vmin,1.5rem)]">
          <button
            type="button"
            :aria-pressed="selectedLayout === 'portrait_4x6'"
            :class="
              cn(
                'touch-target flex min-h-[clamp(4.5rem,9vmin,7rem)] min-w-0 cursor-pointer flex-col items-start justify-center gap-1.5 rounded-2xl border-2 px-[clamp(0.875rem,1.8vmin,1.5rem)] py-[clamp(0.75rem,1.6vmin,1.25rem)] text-left transition-[transform,color,background-color,border-color] duration-200',
                selectedLayout === 'portrait_4x6'
                  ? 'border-primary bg-card text-foreground'
                  : 'border-border bg-surface-deep/70 text-muted-foreground hover:border-primary/45 hover:text-foreground',
              )
            "
            @click="handleChooseLayout('portrait_4x6')"
          >
            <span
              v-if="selectedLayout === 'portrait_4x6'"
              aria-hidden="true"
              class="absolute top-2.5 right-2.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
            >
              <CheckIcon class="size-3.5" />
            </span>
            <div class="flex items-center gap-2 pr-6 text-[length:var(--text-cta)] font-semibold leading-tight text-foreground">
              <ImageIcon class="size-[clamp(1.25rem,2.2vmin,1.75rem)] shrink-0 text-primary" />
              <span>Zdjęcie 15×10</span>
            </div>
            <span class="text-[length:var(--text-meta)] leading-snug text-muted-foreground">
              1 duże poziome zdjęcie · pełny kadr bez cięcia
            </span>
          </button>

          <button
            type="button"
            :aria-pressed="selectedLayout === 'strips_2x6'"
            :class="
              cn(
                'touch-target flex min-h-[clamp(4.5rem,9vmin,7rem)] min-w-0 cursor-pointer flex-col items-start justify-center gap-1.5 rounded-2xl border-2 px-[clamp(0.875rem,1.8vmin,1.5rem)] py-[clamp(0.75rem,1.6vmin,1.25rem)] text-left transition-[transform,color,background-color,border-color] duration-200',
                selectedLayout === 'strips_2x6'
                  ? 'border-primary bg-card text-foreground'
                  : 'border-border bg-surface-deep/70 text-muted-foreground hover:border-primary/45 hover:text-foreground',
              )
            "
            @click="handleChooseLayout('strips_2x6')"
          >
            <span
              v-if="selectedLayout === 'strips_2x6'"
              aria-hidden="true"
              class="absolute top-2.5 right-2.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
            >
              <CheckIcon class="size-3.5" />
            </span>
            <div class="flex items-center gap-2 pr-6 text-[length:var(--text-cta)] font-semibold leading-tight text-foreground">
              <Columns2Icon class="size-[clamp(1.25rem,2.2vmin,1.75rem)] shrink-0 text-primary" />
              <span>2 paski 5×15</span>
            </div>
            <span class="text-[length:var(--text-meta)] leading-snug text-muted-foreground">
              3 zdjęcia w serii · cięte gilotyną na 2 paski
            </span>
          </button>
        </div>

        <Button
          size="lg"
          :disabled="!isCameraConnected"
          class="touch-target min-h-[var(--cta-h)] w-full rounded-full px-6 text-[length:var(--text-cta)] font-semibold tracking-[0.01em]"
          @click="handleStartSession"
        >
          <CameraIcon class="size-[clamp(1.35rem,2.4vmin,1.85rem)]" data-icon="inline-start" />
          {{ startCtaLabel }}
        </Button>
      </section>

      <section
        class="relative flex min-h-0 flex-col items-center justify-center gap-[var(--gap-fluid)] bg-surface-deep p-[var(--kiosk-edge)] portrait-stack:order-1 portrait-stack:border-b portrait-stack:border-border"
      >
        <ViewfinderCorners />

        <div class="wysiwyg-stage flex min-h-0 w-full flex-1 items-center justify-center">
          <!-- Podgląd poziomego zdjęcia 15x10 cm (1844 x 1240 px) z dynamiczną geometrią -->
          <div
            v-if="selectedLayout === 'portrait_4x6'"
            :class="
              cn(
                'wysiwyg-4x6 relative overflow-hidden rounded-[8px] shadow-2xl',
                frame4x6DataUrl ? 'bg-card' : 'bg-[#F7F5EF]',
              )
            "
          >
            <template v-if="landscapeSheetPlan">
              <div
                v-for="(slot, idx) in landscapeSheetPlan.slots"
                :key="`land-slot-${idx}`"
                class="absolute flex flex-col items-center justify-center rounded-[3px] bg-card px-4 text-center"
                :style="{
                  left: `${(slot.dest.x / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                  top: `${(slot.dest.y / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                  width: `${(slot.dest.width / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                  height: `${(slot.dest.height / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                }"
              >
                <ApertureIcon class="size-[clamp(2rem,5vmin,3.75rem)] text-primary/45" />
                <span class="mt-2 text-[length:var(--text-body)] font-medium text-muted-foreground">
                  Zdjęcie 15×10 cm
                </span>
              </div>
              <div
                v-for="(zone, zIdx) in landscapeSheetPlan.freeZones"
                v-show="!frame4x6DataUrl"
                :key="`land-zone-${zIdx}`"
                class="absolute rounded-[3px] border border-dashed border-background/30"
                :style="{
                  left: `${(zone.x / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                  top: `${(zone.y / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                  width: `${(zone.width / SHEET_LANDSCAPE_WIDTH_PX) * 100}%`,
                  height: `${(zone.height / SHEET_LANDSCAPE_HEIGHT_PX) * 100}%`,
                }"
              />
            </template>
            <img
              v-if="frame4x6DataUrl"
              :src="frame4x6DataUrl"
              alt="Podgląd wybranej ramki 15x10"
              class="pointer-events-none absolute inset-0 z-10 h-full w-full object-fill"
            />
          </div>

          <!-- Podgląd dwóch pasków 5x15 cm (1240 x 1844 px) z dynamiczną geometrią i linią cięcia -->
          <div
            v-else
            :class="
              cn(
                'wysiwyg-2x6-sheet relative overflow-hidden rounded-[8px] shadow-2xl',
                frame2x6DataUrl ? 'bg-card' : 'bg-[#F7F5EF]',
              )
            "
          >
            <template v-if="stripSheetPlan">
              <div
                v-for="(slot, idx) in stripSheetPlan.slots"
                :key="`strip-slot-${idx}`"
                class="absolute rounded-[3px] bg-card"
                :style="{
                  left: `${(slot.dest.x / SHEET_WIDTH_PX) * 100}%`,
                  top: `${(slot.dest.y / SHEET_HEIGHT_PX) * 100}%`,
                  width: `${(slot.dest.width / SHEET_WIDTH_PX) * 100}%`,
                  height: `${(slot.dest.height / SHEET_HEIGHT_PX) * 100}%`,
                }"
              />
              <div
                v-for="(zone, zIdx) in stripSheetPlan.freeZones"
                v-show="!frame2x6DataUrl"
                :key="`strip-zone-${zIdx}`"
                class="absolute rounded-[3px] border border-dashed border-background/30"
                :style="{
                  left: `${(zone.x / SHEET_WIDTH_PX) * 100}%`,
                  top: `${(zone.y / SHEET_HEIGHT_PX) * 100}%`,
                  width: `${(zone.width / SHEET_WIDTH_PX) * 100}%`,
                  height: `${(zone.height / SHEET_HEIGHT_PX) * 100}%`,
                }"
              />
            </template>
            <img
              v-if="frame2x6DataUrl"
              :src="frame2x6DataUrl"
              alt="Podgląd wybranej ramki pasków"
              class="pointer-events-none absolute inset-0 z-10 h-full w-full object-fill"
            />
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-y-0 left-1/2 z-20 -translate-x-1/2 border-l-2 border-dashed border-primary/65"
            />
          </div>
        </div>

        <p class="shrink-0 text-center text-[length:var(--text-body)] text-muted-foreground">
          {{
            selectedLayout === 'portrait_4x6'
              ? frame4x6DataUrl
                ? 'Aktywna ramka weselna 15×10 cm'
                : 'Format 15×10 cm · kadr zgodny z obiektywem'
              : frame2x6DataUrl
                ? 'Aktywna ramka weselna 2× 5×15 cm'
                : 'Format 2× 5×15 cm · automatyczne cięcie gilotyną'
          }}
        </p>
      </section>
    </main>
  </div>
</template>
