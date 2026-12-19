<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { ApertureIcon, CameraIcon, Columns2Icon, ImageIcon } from '@lucide/vue'
import { cn } from 'cn'
import ViewfinderCorners from '@/components/ViewfinderCorners.vue'
import { Button } from '@/components/ui/button'
import type { PrintLayout } from '@/domain/types'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()

const {
  selectedLayout,
  isCameraConnected,
  isPrinterReady,
  frame4x6DataUrl,
  frame2x6DataUrl,
} = storeToRefs(settingsStore)
const { setSelectedLayout } = settingsStore
const { startSession } = sessionStore

const isHardwareReady = computed(() => isCameraConnected.value && isPrinterReady.value)

function handleChooseLayout(layout: PrintLayout): void {
  setSelectedLayout(layout)
}

async function handleStartSession(): Promise<void> {
  await startSession(selectedLayout.value)
}
</script>

<template>
  <!-- Ekran startowy zoptymalizowany pod czytelność z 2 m na ekranie 32" + klikalny wybór formatu i start -->
  <div class="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground select-none">
    <header class="flex h-20 shrink-0 items-center justify-between border-b border-border px-10 pr-24">
      <div class="flex items-center gap-4">
        <span
          :class="
            cn(
              'size-3.5 rounded-full',
              isHardwareReady ? 'bg-status-ok' : 'bg-primary/55',
            )
          "
        />
        <span class="text-3xl font-medium tracking-[-0.015em] text-display-gold">
          Magiczny Moment
        </span>
        <span class="text-lg text-text-meta">Fotobudka</span>
      </div>
    </header>

    <main class="grid min-h-0 flex-1 grid-cols-[50%_50%]">
      <section class="flex flex-col justify-center gap-8 border-r border-border bg-background px-14 py-10">
        <div class="flex flex-col gap-4">
          <p class="text-base font-medium tracking-[0.08em] text-primary uppercase">
            Pamiątka fotograficzna
          </p>
          <h1 class="text-6xl font-medium leading-[1.08] tracking-[-0.025em] text-display-gold xl:text-7xl">
            Ustaw się<br />przed obiektywem
          </h1>
          <p class="max-w-xl text-2xl leading-relaxed text-muted-foreground">
            {{
              isHardwareReady
                ? 'Wybierz format wydruku poniżej i rozpocznij sesję zdjęciową.'
                : 'Przygotowujemy aparat i drukarkę — możesz już wybrać format wydruku.'
            }}
          </p>
        </div>

        <!-- Klikalny wybór formatu wydruku w głównym ekranie -->
        <div class="grid grid-cols-2 gap-5">
          <button
            type="button"
            :class="
              cn(
                'flex cursor-pointer flex-col items-start gap-2 rounded-2xl border-2 px-6 py-6 text-left transition',
                selectedLayout === 'portrait_4x6'
                  ? 'border-primary bg-primary/15 text-foreground shadow-lg'
                  : 'border-border bg-card/70 text-muted-foreground hover:border-primary/45 hover:text-foreground',
              )
            "
            @click="handleChooseLayout('portrait_4x6')"
          >
            <div class="flex items-center gap-3 text-2xl font-semibold text-foreground xl:text-3xl">
              <ImageIcon class="size-7 shrink-0 text-primary" />
              <span>Zdjęcie 15×10</span>
            </div>
            <span class="text-lg leading-snug text-muted-foreground">
              1 duże poziome zdjęcie · pełny kadr bez cięcia
            </span>
          </button>

          <button
            type="button"
            :class="
              cn(
                'flex cursor-pointer flex-col items-start gap-2 rounded-2xl border-2 px-6 py-6 text-left transition',
                selectedLayout === 'strips_2x6'
                  ? 'border-primary bg-primary/15 text-foreground shadow-lg'
                  : 'border-border bg-card/70 text-muted-foreground hover:border-primary/45 hover:text-foreground',
              )
            "
            @click="handleChooseLayout('strips_2x6')"
          >
            <div class="flex items-center gap-3 text-2xl font-semibold text-foreground xl:text-3xl">
              <Columns2Icon class="size-7 shrink-0 text-primary" />
              <span>2 paski 5×15</span>
            </div>
            <span class="text-lg leading-snug text-muted-foreground">
              3 zdjęcia w serii · cięte gilotyną na 2 paski
            </span>
          </button>
        </div>

        <Button
          size="lg"
          class="h-20 w-full rounded-full text-2xl font-semibold tracking-[0.01em] shadow-xl xl:text-3xl"
          @click="handleStartSession"
        >
          <CameraIcon class="size-8" data-icon="inline-start" />
          Zrób zdjęcia ({{ selectedLayout === 'portrait_4x6' ? '15×10 cm' : '2× 5×15 cm' }})
        </Button>
      </section>

      <section class="relative flex flex-col items-center justify-center gap-6 bg-surface-deep p-12">
        <ViewfinderCorners inset-class="inset-10" size-class="size-10" />

        <!-- Podgląd poziomego zdjęcia 15x10 cm (1844 x 1240 px) -->
        <div
          v-if="selectedLayout === 'portrait_4x6'"
          class="relative flex aspect-[1844/1240] w-[min(100%,640px)] flex-col overflow-hidden rounded-[8px] bg-[#F7F5EF] p-4 shadow-2xl"
        >
          <div class="flex flex-1 flex-col items-center justify-center rounded-[4px] bg-card">
            <ApertureIcon class="size-16 text-primary/45" />
            <span class="mt-4 text-xl font-medium text-muted-foreground">
              Pełne zdjęcie 15×10 cm (poziom)
            </span>
          </div>
          <img
            v-if="frame4x6DataUrl"
            :src="frame4x6DataUrl"
            alt="Podgląd wybranej ramki 15x10"
            class="pointer-events-none absolute inset-0 h-full w-full object-fill"
          />
        </div>

        <!-- Podgląd dwóch pasków 5x15 cm (1240 x 1844 px) -->
        <div
          v-else
          class="relative flex aspect-[1240/1844] h-[min(74vh,640px)] items-center justify-center overflow-hidden rounded-[8px] bg-[#F7F5EF] p-3 shadow-2xl"
        >
          <div class="grid h-full w-full grid-cols-2 gap-3">
            <div class="flex flex-col gap-2">
              <div class="flex-1 rounded-[3px] bg-card" />
              <div class="flex-1 rounded-[3px] bg-card" />
              <div class="flex-1 rounded-[3px] bg-card" />
              <p v-if="!frame2x6DataUrl" class="pt-1 text-center text-sm font-medium text-background">
                Magiczny Moment
              </p>
            </div>
            <div class="flex flex-col gap-2">
              <div class="flex-1 rounded-[3px] bg-card" />
              <div class="flex-1 rounded-[3px] bg-card" />
              <div class="flex-1 rounded-[3px] bg-card" />
              <p v-if="!frame2x6DataUrl" class="pt-1 text-center text-sm font-medium text-background">
                Magiczny Moment
              </p>
            </div>
          </div>
          <img
            v-if="frame2x6DataUrl"
            :src="frame2x6DataUrl"
            alt="Podgląd wybranej ramki pasków"
            class="pointer-events-none absolute inset-0 h-full w-full object-fill"
          />
        </div>

        <p class="text-xl text-muted-foreground">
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
