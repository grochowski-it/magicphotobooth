# Specyfikacja projektu: Dynamiczne proporcje zdjęć (aspect ratio), marginesy i szablon PNG 300 DPI

> **Data:** `2026-12-30` · **Wybrany wariant:** Wariant A (presety proporcji + zwięzłe suwaki marginesów + pozycja wolnej strefy) · **Status:** Do zatwierdzenia przed planem wdrożenia.

---

## 1. Cel i przepływ pracy operatora
Operator ustawia w Panelu Operatora proporcję okien zdjęć (`16:9`, `3:2`, `4:3`, `5:4`, `1:1` lub `Auto/Pełny`) oraz marginesy dla pasków `5×15` i poziomu `15×10`. Wszystkie wskazania, podglądy i kadrowanie w fotobudce aktualizują się na żywo z jednego źródła prawdy (`buildSheetPlan()`). Następnie operator pobiera dynamicznie wygenerowany **szablon PNG 300 DPI** z:
- **prawdziwą przezroczystością `alpha = 0`** w oknach zdjęć (0 zabrudzonych pikseli w środku otworów),
- **jasnozieloną przestrzenią ramki** (widoczny obszar wydruku po docięciu),
- **wyraźnie oznaczonymi pustymi miejscami na grafiki** (`freeZones`, wynikającymi z proporcji, marginesów i wyrównania),
- **stałym, wyraźnie zaznaczonym spadem `24 px`** i liniami cięcia (`X = 620 px` na paskach + obrys cięcia zewnętrznego).

Na bazie tego pliku operator rysuje własną ramkę weselną (Canva / Photoshop / Inkscape) i wgrywa ją z powrotem do aplikacji.

## 2. Ograniczenia sprzętowe i nie-cele
- **Stały spad DNP (`OUTER_BLEED = 24 px` / `2,0 mm` na 4 zewnętrznych krawędziach) oraz nóż gilotyny (`X = 620 px`, `0 px` spadu)** są fizyczną cechą drukarki DNP DS-RX1HS — nie podlegają edycji i są jawnie oznaczone jako stałe zarówno w tabeli, jak i na szablonie PNG.
- **100% wsteczna zgodność:** wartości domyślne (`strips_2x6`: `auto`, `marginX = 32`, `marginY = 32`, `gap = 20`, `verticalAlign = 'top'`; `portrait_4x6`: `auto`, `marginX = 0`, `marginY = 0`, `extraBottomMargin = 0`, `photoAlign = 'center'`) odtwarzają co do piksela dotychczasowe arkusze (`532×418` i pełny kadr `1844×1240`).
- **Nie-cele:** brak ręcznego wpisywania ułamków `W:H`, brak 4 niezależnych asymetrycznych marginesów na paskach (zachowujemy symetrię po cięciu gilotyną), brak zmian w backendzie Rust / natywnym druku `DS-RX1`.

## 3. Rozważane podejścia
- **Wariant A (wybrany):** Presety proporcji (`Auto/Pełny`, `16:9`, `3:2`, `4:3`, `5:4`, `1:1`) + zwięzłe suwaki marginesów (boczny, góra/dół, odstęp na paskach, opcjonalny dolny pas pod Polaroid na `15×10`) + wyrównanie bloku zdjęć. Najlepszy balans prostoty Panelu Operatora, symetrii pasków i pełnej kontroli DTP.
- **Wariant B (odrzucony):** 4 niezależne marginesy (`góra/dół/lewo/prawo`) + ręczne proporcje liczbowe — niepotrzebnie rozbudowuje Panel Operatora i grozi asymetrią pasków po cięciu.
- **Wariant C (odrzucony):** Same 3 sztywne presety stylu marginesów — nie daje realnego sterowania marginesami.

## 4. Model domeny (`src/domain/types.ts` i `src/domain/compositor.ts`)
- `PhotoAspectRatio = 'auto' | '16:9' | '3:2' | '4:3' | '5:4' | '1:1'`
- `LandscapePhotoAlign = 'center' | 'top' | 'bottom' | 'left' | 'right'`
- `StripGeometryConfig`:
  - `aspectRatio` (domyślnie `'auto'` = równa siatka 3+1),
  - `marginX` (`0–100 px`, domyślnie `32 px`),
  - `marginY` (`0–120 px`, domyślnie `32 px`),
  - `gap` (`0–80 px`, domyślnie `20 px`),
  - `verticalAlign` (`'top' | 'center' | 'bottom'`, domyślnie `'top'`).
- `LandscapeGeometryConfig`:
  - `aspectRatio` (domyślnie `'auto'`),
  - `marginX` (`0–220 px`, domyślnie `0 px`),
  - `marginY` (`0–220 px`, domyślnie `0 px`),
  - `extraBottomMargin` (`0–360 px`, domyślnie `0 px` — opcjonalny dolny pas na podpis / styl Polaroid),
  - `photoAlign` (`'center' | 'top' | 'bottom' | 'left' | 'right'`, domyślnie `'center'`).
- `buildSheetPlan(layout, photoCount, options?)`:
  - Przyjmuje spójną konfigurację (z zachowaniem pełnej kompatybilności domyślnej), zwraca dokładne `slots`, `freeZones` (z odstępem bezpieczeństwa `>= gap` i progiem widoczności `>= 36 px`), `bleedX/Y = 24`, `marginX/Y`, `gap`, `aspectRatio`.
  - Dla pasków `2×6`: `availW = 596 - 2*marginX`, `availH = 1796 - 2*marginY`; jeśli wybrane `aspectRatio` przekroczyłoby `maxSlotH = floor((availH - 2*gap) / 3)`, bezpiecznie dopasowuje wysokość i centruje okna w osi paska (`322` / `918`, stałe przesunięcie `+596 px`).
  - Dla poziomu `15×10`: przy zerowych marginesach i `aspectRatio === 'auto'` zachowuje pełny kadr `1844×1240`; przy marginesach lub innym `aspectRatio` umieszcza okno wewnątrz bezpiecznego obszaru (`[24+marginX .. 1820-marginX]`, `[24+marginY .. 1216-marginY-extraBottomMargin]`), a pozostałe wolne pasy (dolny pas Polaroid i/lub pas z różnicy proporcji) trafiają do `freeZones`.

## 5. Generator szablonu PNG 300 DPI (`src/services/frameTemplateGenerator.ts`)
- Generuje 1:1 `1240×1844` (paski) lub `1844×1240` (poziom) z `pHYs = 11811 px/m` (`300 DPI`).
- Kolejność warstw:
  1. **Przestrzeń ramki** (cały widoczny obszar po docięciu `24..w-24, 24..h-24`): wypełniona **na jasnozielono (`#BBF7D0`)**.
  2. **Stały spad zewnętrzny (`0..24 px`)**: czerwone kreskowanie (`#4A141C` + `#E5484D`) z czytelnym opisem na pasie spadu (`SPAD 24 px — STAŁY, UCINANY PRZEZ DNP`).
  3. **Puste miejsca na grafiki (`plan.freeZones`)**: wyraźnie wydzielone jasne/puste prostokąty z przerywaną ramką i opisem wymiarów (`W × H px · mm`) — gotowe pod napisy/monogram.
  4. **Linie cięcia i marginesów**: zielona przerywana linia cięcia (`24 px`), gilotyna `X = 620 px` na paskach, niebieska cienka linia marginesu wewnętrznego + legenda w bezpiecznym miejscu poza oknami zdjęć.
  5. **Okna zdjęć (`plan.slots`) — rysowane jako ostatnie:** `ctx.clearRect(slot)` gwarantujące **100% prawdziwe `alpha = 0`** na każdym pikselu wewnątrz okna + cienki obrys `2 px` rysowany wyłącznie **na zewnątrz** otworu (zero pikseli w środku).
- Nazwa pliku dynamiczna z proporcją i układem (np. `szablon-ramki-2x6-16x9-gora-300dpi.png`, `szablon-ramki-15x10-4x3-300dpi.png`, domyślne `auto` zachowuje dotychczasowe nazwy).

## 6. Dynamiczne wskazania, WYSIWYG i trwałość ustawień
- **`settings.ts`:** zapis `stripGeometry` i `landscapeGeometry` w `localStorage v7` (z automatyczną migracją starego `stripVerticalAlign`), przeliczanie nakładek Live View/Review przy każdej zmianie geometrii, eksport computed `stripSheetPlan` i `landscapeSheetPlan`.
- **`sheetRenderer.ts`:** `renderPrintSheet`, `extractStripSlotOverlays` oraz `buildFrameVeilOverlay` / `extractLandscapeSlotOverlay` korzystają w 100% z dynamicznego `buildSheetPlan()` (w tym wycinanie okna `slot.dest` z ramki `15×10` dla Live View i Review!).
- **`SessionView.vue` + `style.css`:** dynamiczna zmienna CSS `--wysiwyg-ratio` (obliczana z `slot.dest.width / slot.dest.height`) zamiast sztywnych proporcji `532/418` i `1844/1240` — goście zawsze kadrują dokładnie pod aktualne aspect ratio!
- **`StartView.vue`:** oba podglądy (`15×10` i `2×6`) rysowane z procentowych współrzędnych `buildSheetPlan()` (okna + jasnozielone tło ramki + puste strefy grafiki + aktywna ramka PNG).
- **`OperatorDrawer.vue`:** zwarty blok konfiguracji geometrii w Sekcji 2 (przełącznik `2× 5×15` / `15×10`, przyciski proporcji, suwaki marginesów z podglądem `px` i `mm`, wyrównanie, przycisk `Domyślne`), dynamiczny mini-podgląd dla **obu** formatów (z jasnozieloną ramką, czerwonym spadem, oknami i strefami grafiki) oraz dynamiczna tabela `Wymiary i strefy bezpieczne PNG` z aktualnymi wartościami.

## 7. Weryfikacja
- Testy jednostkowe Vitest: `compositor.test.ts` (wszystkie presety proporcji, clampowanie przy dużych marginesach, `15×10` full-bleed vs marginesy/Polaroid, `freeZones`, wsteczna zgodność), `frameTemplateGenerator.test.ts` (nazwy plików + test pikseli Canvas potwierdzający `alpha === 0` wewnątrz okien i jasnozielony kolor w obszarze ramki), `settings.test.ts` (trwałość i migracja `v7`).
- Bramki: `pnpm exec vue-tsc --noEmit` (0 błędów) i pełny `pnpm test` (Vitest PASS).
