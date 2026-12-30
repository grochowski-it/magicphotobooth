<script setup lang="ts">
interface GuideStep {
  readonly index: number
  readonly title: string
  readonly detail: string
  readonly showWrenchBadge?: boolean
}

withDefaults(
  defineProps<{
    compact?: boolean
  }>(),
  {
    compact: false,
  },
)

const steps: readonly GuideStep[] = [
  {
    index: 1,
    title: 'Naciśnij MENU',
    detail: 'Lewy górny róg tylnej ścianki Canon EOS 1300D',
  },
  {
    index: 2,
    title: 'Wybierz żółty klucz',
    detail: 'Przejdź strzałkami na pierwszą zakładkę ustawień',
    showWrenchBadge: true,
  },
  {
    index: 3,
    title: 'Auto power off → Disable',
    detail: 'Zatwierdź przyciskiem SET, aby aparat nie zasypiał',
  },
] as const

interface HardwareReminder {
  readonly label: string
  readonly value: string
  readonly hint: string
}

const reminders: readonly HardwareReminder[] = [
  {
    label: 'Obiektyw',
    value: 'AF',
    hint: 'Przełącznik na tubusie (automatyczny szybki 9-pkt autofokus przed zdjęciem)',
  },
  {
    label: 'Wi-Fi',
    value: 'Disable',
    hint: 'Wyłączone w menu aparatu (aktywne Wi-Fi blokuje port USB)',
  },
] as const
</script>

<template>
  <section
    aria-label="Instrukcja wyłączenia automatycznego usypiania Canon EOS 1300D"
    :class="[
      'flex flex-col rounded-2xl border border-border bg-[#0E1729] text-[#F1EFEA]',
      compact ? 'gap-4 p-4' : 'gap-5 p-5 sm:p-6',
    ]"
  >
    <header class="flex flex-wrap items-baseline justify-between gap-2">
      <div class="flex flex-col gap-0.5">
        <h3 class="text-base font-medium tracking-[-0.015em] text-[#DFC88A] sm:text-lg">
          Canon EOS 1300D — blokada usypiania
        </h3>
        <p class="text-xs leading-relaxed text-[#B6B9C2]">
          Ustaw raz przed imprezą, aby aparat utrzymywał stabilny podgląd Live View przez całą noc.
        </p>
      </div>
      <span
        class="inline-flex items-center gap-1.5 rounded-full border border-[#D6BA73]/30 bg-[#0B1220] px-2.5 py-1 text-[11px] font-medium tracking-[0.015em] text-[#DFC88A]"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          class="size-3.5 text-[#D6BA73]"
        >
          <path
            d="M10.8 2.2a3.4 3.4 0 0 0-4.3 4.3L2.6 10.4a1.2 1.2 0 1 0 1.7 1.7l3.9-3.9a3.4 3.4 0 0 0 4.3-4.3l-1.9 1.9-1.7-1.7 1.9-1.9Z"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        Zakładka 1
      </span>
    </header>

    <!-- Wektorowy ekran LCD Canon EOS 1300D w estetyce Editorial Atelier -->
    <div class="overflow-hidden rounded-xl border border-[#D6BA73]/25 bg-[#0B1220] p-2.5 sm:p-3">
      <svg
        role="img"
        aria-label="Ekran LCD Canon EOS 1300D z wybraną żółtą zakładką klucza 1 i podświetloną opcją Auto power off ustawioną na Disable"
        viewBox="0 0 520 318"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        class="block h-auto w-full select-none"
      >
        <!-- Obudowa ramki LCD -->
        <rect
          x="1"
          y="1"
          width="518"
          height="316"
          rx="12"
          fill="#0B1220"
          stroke="#D6BA73"
          stroke-opacity="0.24"
          stroke-width="1.2"
        />

        <!-- Cienkie znaczniki narożników wizjera (signature detail Editorial Atelier) -->
        <path d="M12 22V12H22" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
        <path d="M498 12H508V22" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
        <path d="M12 296V306H22" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />
        <path d="M498 306H508V296" stroke="#D6BA73" stroke-opacity="0.55" stroke-width="1.2" />

        <!-- Właściwy ekran LCD -->
        <rect
          x="18"
          y="18"
          width="484"
          height="262"
          rx="8"
          fill="#0E1729"
          stroke="#D6BA73"
          stroke-opacity="0.2"
          stroke-width="1"
        />

        <!-- Górny pasek zakładek menu Canon -->
        <rect x="19" y="19" width="482" height="44" rx="7" fill="#0B1220" />
        <line x1="19" y1="63" x2="501" y2="63" stroke="#D6BA73" stroke-opacity="0.35" stroke-width="1.2" />

        <!-- Zakładki fotografowania (czerwone ikony aparatu - nieaktywne) -->
        <g opacity="0.45">
          <rect x="32" y="34" width="16" height="12" rx="2" stroke="#E5484D" stroke-width="1.4" />
          <circle cx="40" cy="40" r="3" stroke="#E5484D" stroke-width="1.2" />
          <circle cx="62" cy="40" r="2.2" fill="#E5484D" />
          <circle cx="76" cy="40" r="2.2" fill="#E5484D" />
          <circle cx="90" cy="40" r="2.2" fill="#E5484D" />
        </g>

        <!-- Zakładki odtwarzania (niebieska ikona play - nieaktywne) -->
        <g opacity="0.45">
          <rect x="116" y="33" width="18" height="14" rx="2.5" stroke="#60A5FA" stroke-width="1.4" />
          <path d="M123 37L129 40L123 43V37Z" fill="#60A5FA" />
          <circle cx="148" cy="40" r="2.2" fill="#60A5FA" />
        </g>

        <!-- AKTYWNA ZAKŁADKA: Żółty klucz 1 (Setup 1) -->
        <g>
          <rect
            x="170"
            y="24"
            width="92"
            height="39"
            rx="6"
            fill="#D6BA73"
            fill-opacity="0.18"
            stroke="#D6BA73"
            stroke-width="1.6"
          />
          <!-- Złota belka pod aktywną zakładką -->
          <rect x="172" y="60" width="88" height="3.5" rx="1.5" fill="#DFC88A" />
          <!-- Wektorowy klucz (żółto-złoty) -->
          <path
            d="M204.2 33.4a5.2 5.2 0 0 0-6.4 6.5l-6.1 6.1a2 2 0 1 0 2.8 2.8l6.1-6.1a5.2 5.2 0 0 0 6.5-6.4l-2.9 2.9-2.9-2.9 2.9-2.9Z"
            fill="#FACC15"
            stroke="#0E1729"
            stroke-width="0.9"
            stroke-linejoin="round"
          />
          <!-- Cyfra 1 -->
          <text
            x="229"
            y="49"
            fill="#FACC15"
            font-family="Lora, Georgia, serif"
            font-size="19"
            font-weight="600"
          >
            1
          </text>
        </g>

        <!-- Pozostałe zakładki klucza (2, 3) oraz Moje Menu (gwiazdka) -->
        <g opacity="0.5">
          <text
            x="284"
            y="47"
            fill="#DFC88A"
            font-family="Lora, Georgia, serif"
            font-size="14"
            font-weight="500"
          >
            2
          </text>
          <text
            x="312"
            y="47"
            fill="#DFC88A"
            font-family="Lora, Georgia, serif"
            font-size="14"
            font-weight="500"
          >
            3
          </text>
          <path
            d="M352 33.5L354.1 37.8L358.8 38.5L355.4 41.8L356.2 46.5L352 44.3L347.8 46.5L348.6 41.8L345.2 38.5L349.9 37.8L352 33.5Z"
            stroke="#4CC38A"
            stroke-width="1.3"
            stroke-linejoin="round"
          />
        </g>

        <!-- Etykieta modelu w prawym rogu paska -->
        <text
          x="486"
          y="46"
          text-anchor="end"
          fill="#8E96A6"
          font-family="Lora, Georgia, serif"
          font-size="11"
          letter-spacing="0.4"
        >
          EOS 1300D
        </text>

        <!-- Wiersze menu Setup 1 -->
        <!-- Wiersz 1: Select folder -->
        <text
          x="42"
          y="94"
          fill="#8E96A6"
          font-family="Lora, Georgia, serif"
          font-size="15"
        >
          Select folder
        </text>
        <text
          x="476"
          y="94"
          text-anchor="end"
          fill="#7D8698"
          font-family="Lora, Georgia, serif"
          font-size="14"
        >
          100CANON
        </text>

        <!-- Wiersz 2: File numbering -->
        <text
          x="42"
          y="126"
          fill="#8E96A6"
          font-family="Lora, Georgia, serif"
          font-size="15"
        >
          File numbering
        </text>
        <text
          x="476"
          y="126"
          text-anchor="end"
          fill="#7D8698"
          font-family="Lora, Georgia, serif"
          font-size="14"
        >
          Continuous
        </text>

        <!-- Wiersz 3: Auto rotate -->
        <text
          x="42"
          y="158"
          fill="#8E96A6"
          font-family="Lora, Georgia, serif"
          font-size="15"
        >
          Auto rotate
        </text>
        <text
          x="476"
          y="158"
          text-anchor="end"
          fill="#7D8698"
          font-family="Lora, Georgia, serif"
          font-size="14"
        >
          On
        </text>

        <!-- Wiersz 4 (PODŚWIETLONY NA ZŁOTO): Auto power off -> Disable -->
        <g>
          <rect
            x="28"
            y="172"
            width="464"
            height="40"
            rx="8"
            fill="#D6BA73"
          />
          <!-- Znacznik wyboru po lewej -->
          <path d="M40 186L48 192L40 198V186Z" fill="#0E1729" />
          <text
            x="56"
            y="198"
            fill="#0E1729"
            font-family="Lora, Georgia, serif"
            font-size="16"
            font-weight="600"
          >
            Auto power off
          </text>
          <!-- Strzałka i pigułka Disable -->
          <path
            d="M342 192H362M357 187L362 192L357 197"
            stroke="#0E1729"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <rect x="374" y="179" width="104" height="26" rx="13" fill="#0E1729" />
          <text
            x="426"
            y="197"
            text-anchor="middle"
            fill="#DFC88A"
            font-family="Lora, Georgia, serif"
            font-size="14"
            font-weight="600"
          >
            Disable
          </text>
        </g>

        <!-- Wiersz 5: LCD brightness -->
        <text
          x="42"
          y="236"
          fill="#8E96A6"
          font-family="Lora, Georgia, serif"
          font-size="15"
        >
          LCD brightness
        </text>
        <g opacity="0.55">
          <rect x="410" y="227" width="66" height="8" rx="4" fill="#1F2B42" />
          <rect x="410" y="227" width="38" height="8" rx="4" fill="#DFC88A" />
        </g>

        <!-- Wiersz 6: Date/Time/Zone -->
        <text
          x="42"
          y="264"
          fill="#8E96A6"
          font-family="Lora, Georgia, serif"
          font-size="15"
        >
          Date/Time/Zone
        </text>
        <text
          x="476"
          y="264"
          text-anchor="end"
          fill="#7D8698"
          font-family="Lora, Georgia, serif"
          font-size="13"
        >
          19/12/26
        </text>

        <!-- Dolna legenda przycisków korpusu -->
        <g>
          <rect
            x="18"
            y="289"
            width="58"
            height="18"
            rx="9"
            fill="#162033"
            stroke="#D6BA73"
            stroke-opacity="0.35"
            stroke-width="1"
          />
          <text
            x="47"
            y="302"
            text-anchor="middle"
            fill="#DFC88A"
            font-family="Lora, Georgia, serif"
            font-size="10.5"
            font-weight="500"
          >
            MENU
          </text>

          <rect
            x="86"
            y="289"
            width="46"
            height="18"
            rx="9"
            fill="#162033"
            stroke="#D6BA73"
            stroke-opacity="0.35"
            stroke-width="1"
          />
          <text
            x="109"
            y="302"
            text-anchor="middle"
            fill="#DFC88A"
            font-family="Lora, Georgia, serif"
            font-size="10.5"
            font-weight="500"
          >
            SET
          </text>

          <text
            x="502"
            y="302"
            text-anchor="end"
            fill="#B6B9C2"
            font-family="Lora, Georgia, serif"
            font-size="11"
          >
            Wybierz Disable i potwierdź przyciskiem SET
          </text>
        </g>
      </svg>
    </div>

    <!-- 3 krótkie kroki po polsku -->
    <ol class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      <li
        v-for="step in steps"
        :key="step.index"
        class="flex flex-col gap-1.5 rounded-xl border border-border bg-[#162033]/80 p-3.5"
      >
        <div class="flex items-center gap-2">
          <span
            class="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[#D6BA73] text-xs font-semibold tabular-nums text-[#0E1729]"
          >
            {{ step.index }}
          </span>
          <span class="flex flex-wrap items-center gap-1 text-sm font-medium leading-snug text-[#F1EFEA]">
            <span>{{ step.title }}</span>
            <span
              v-if="step.showWrenchBadge"
              class="inline-flex items-center gap-0.5 rounded-md border border-[#FACC15]/40 bg-[#0B1220] px-1.5 py-0.5 text-xs font-semibold text-[#FACC15]"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                class="size-3"
              >
                <path
                  d="M10.8 2.2a3.4 3.4 0 0 0-4.3 4.3L2.6 10.4a1.2 1.2 0 1 0 1.7 1.7l3.9-3.9a3.4 3.4 0 0 0 4.3-4.3l-1.9 1.9-1.7-1.7 1.9-1.9Z"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>1</span>
            </span>
          </span>
        </div>
        <p class="text-xs leading-relaxed text-[#B6B9C2]">
          {{ step.detail }}
        </p>
      </li>
    </ol>

    <!-- Obowiązkowe przypomnienia: Obiektyw AF oraz Wi-Fi Disable -->
    <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <div
        v-for="item in reminders"
        :key="item.label"
        class="flex items-start justify-between gap-3 rounded-xl border border-[#D6BA73]/25 bg-[#0B1220] px-3.5 py-3"
      >
        <div class="flex flex-col gap-0.5">
          <span class="text-xs font-medium text-[#DFC88A]">
            {{ item.label }}: <strong class="font-semibold text-[#F1EFEA]">{{ item.value }}</strong>
          </span>
          <span class="text-[11px] leading-snug text-[#8E96A6]">
            {{ item.hint }}
          </span>
        </div>
        <span
          class="shrink-0 rounded-full border border-[#D6BA73]/40 bg-[#D6BA73]/15 px-2.5 py-0.5 text-xs font-semibold text-[#DFC88A]"
        >
          {{ item.value }}
        </span>
      </div>
    </div>
  </section>
</template>
