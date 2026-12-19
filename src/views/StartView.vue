<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { useSettingsStore } from '@/stores/settings'

const settingsStore = useSettingsStore()

const {
  selectedLayout,
  isCameraConnected,
  isPrinterReady,
  frame4x6DataUrl,
  frame2x6DataUrl,
} = storeToRefs(settingsStore)

const isHardwareReady = computed(() => isCameraConnected.value && isPrinterReady.value)
</script>

<template>
  <!-- Operator-only kiosk display (ADR-0004): zero guest clicks, zero technical jargon -->
  <div class="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground select-none">
    <header class="flex h-16 shrink-0 items-center justify-between border-b border-border px-8">
      <div class="flex items-center gap-3">
        <span
          :class="
            cn(
              'size-2.5 rounded-full',
              isHardwareReady ? 'bg-status-ok' : 'bg-primary/55',
            )
          "
        />
        <span class="text-xl font-medium tracking-[-0.015em] text-display-gold">
          Magiczny Moment
        </span>
        <span class="text-sm text-text-meta">Fotobudka</span>
      </div>
    </header>

    <main class="grid min-h-0 flex-1 grid-cols-[44%_56%]">
      <section class="flex flex-col justify-center gap-8 border-r border-border bg-background px-14 py-10">
        <div class="flex flex-col gap-4">
          <p class="text-xs font-medium tracking-[0.06em] text-primary">
            Pamiątka fotograficzna
          </p>
          <h1 class="text-5xl font-medium leading-[1.12] tracking-[-0.025em] text-display-gold">
            Ustaw się<br />przed obiektywem
          </h1>
          <p class="max-w-md text-lg leading-relaxed text-muted-foreground">
            {{
              isHardwareReady
                ? 'Uśmiechnij się i spójrz w obiektyw — za chwilę rozpoczniemy sesję zdjęciową.'
                : 'Chwileczkę — przygotowujemy stanowisko do kolejnych zdjęć.'
            }}
          </p>
        </div>

        <div class="flex flex-col gap-3 rounded-2xl border border-primary/35 bg-card/70 px-6 py-5">
          <span class="text-xs font-medium tracking-[0.04em] text-primary">
            Aktywny format wydruku
          </span>
          <span class="text-2xl font-medium text-foreground">
            {{ selectedLayout === 'portrait_4x6' ? 'Portret 10×15 cm' : 'Dwa paski 5×15 cm' }}
          </span>
          <span class="text-sm text-muted-foreground">
            {{
              selectedLayout === 'portrait_4x6'
                ? '1 duże zdjęcie pamiątkowe na papierze fotograficznym'
                : '3 zdjęcia w serii — jeden pasek dla Was, drugi do księgi gości'
            }}
          </span>
        </div>
      </section>

      <section class="relative flex flex-col items-center justify-center gap-6 bg-surface-deep p-12">
        <ViewfinderCorners inset-class="inset-10" size-class="size-8" />

        <div
          v-if="selectedLayout === 'portrait_4x6'"
          class="relative flex h-[540px] w-[363px] flex-col overflow-hidden rounded-[6px] bg-[#F7F5EF] p-4 shadow-2xl"
        >
          <div class="flex flex-1 flex-col items-center justify-center rounded-[3px] bg-card">
            <ApertureIcon class="size-12 text-primary/45" />
            <span class="mt-3 text-sm text-muted-foreground">Zdjęcie pamiątkowe 10×15 cm</span>
          </div>
          <img
            v-if="frame4x6DataUrl"
            :src="frame4x6DataUrl"
            alt="Podgląd wybranej ramki weselnej"
            class="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
        </div>

        <div
          v-else
          class="relative flex h-[540px] w-[363px] items-center justify-center overflow-hidden rounded-[6px] bg-[#F7F5EF] p-3 shadow-2xl"
        >
          <div class="grid h-full w-full grid-cols-2 gap-3">
            <div class="flex flex-col gap-2">
              <div class="flex-1 rounded-[2px] bg-card" />
              <div class="flex-1 rounded-[2px] bg-card" />
              <div class="flex-1 rounded-[2px] bg-card" />
              <p v-if="!frame2x6DataUrl" class="pt-1 text-center text-[11px] font-medium text-background">
                Magiczny Moment
              </p>
            </div>
            <div class="flex flex-col gap-2">
              <div class="flex-1 rounded-[2px] bg-card" />
              <div class="flex-1 rounded-[2px] bg-card" />
              <div class="flex-1 rounded-[2px] bg-card" />
              <p v-if="!frame2x6DataUrl" class="pt-1 text-center text-[11px] font-medium text-background">
                Magiczny Moment
              </p>
            </div>
          </div>
          <img
            v-if="frame2x6DataUrl"
            :src="frame2x6DataUrl"
            alt="Podgląd wybranej ramki pasków"
            class="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
        </div>
      </section>
    </main>
  </div>
</template>
