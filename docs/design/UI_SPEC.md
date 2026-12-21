# Specyfikacja UI / UX — MagicPhotobooth (MVP `Snapshot v8` · Editorial Atelier)

> **Zakres:** Dokumentacja projektowa UI dla wersji MVP (`17–19.12.2026`) po rewizji **Editorial Atelier** (`PencilPlaybook` + `Unslop` + `shadcn-vue`), łącząca paletę marki **Magiczny Moment Event** z precyzją aparatów optycznych (bez kiczu i bez rozszerzania zakresu poza `Snapshot v8`: [`GEMINI.md`](../../GEMINI.md), [`ADR-0001`](../adr/0001-mvp-windows-stack.md), [`ADR-0002`](../adr/0002-workflow-skills-and-roast.md)).  
> **Poza zakresem MVP:** wgrywanie customowych ramek/presetów `2×2`, pokaz slajdów, dashboard materiałów eksploatacyjnych, motywy oraz QR cloud upload.

---

## 1. Kierunek wizualny: Editorial Atelier (bez kiczu)

### 1.1. Zasady przewodnie (`PencilPlaybook` + `Unslop`)
- **Produkt:** Dotykowy kiosk fotobudki dla marki **Magiczny Moment Event** (`1920×1080`, Windows 10/11) z bocznym panelem operatora (`Sheet`) oraz lekkim mobilnym pilotem LAN (`axum :3000`).
- **Charakter:** Wieczorowy, fotograficzny, powściągliwy (`midnight, tactile, editorial`) — bez kiczowatych liści w narożnikach, bez krzykliwego `ALL-CAPS`, bez gradientów i poświat.
- **Kluczowe momenty wizualne (jeden mocny akcent na ekran):**
  1. **Ekran Start (`StartView`):** Namacalny podgląd fizycznego wydruku na bawełnianym papierze (`#F7F5EF`) z linią cięcia w ciemnej scenie atelier.
  2. **Odliczanie (`SessionView 2A`):** Pełnoekranowy podgląd Live View bez otaczającego GUI z otwartym pierścieniem postępu `4 · 3 · 2 · 1` (bez ciężkiego koła zasłaniającego twarze) oraz animacją przesłony migawki zsynchronizowaną z `opóźnienie odliczania (ms)`.
  3. **Podsumowanie (`PrintView`):** Złożony arkusz `1240 × 1844 px` (`2:3`, `300 DPI`) na ciemnym passe-partout.
  4. **Pilot LAN (`MobileRemote`):** Mechaniczny, koncentryczny spust migawki (`184 / 148 / 122 px`) z 4 znacznikami osi w wizjerze.
- **Jeden spójny detal rozpoznawczy (signature detail):** Ultracienkie znaczniki kadru wizjera (`1px` Champagne Gold, krycie `40–70%`) — zastępują wcześniejsze kontury liści botanicznych.

### 1.2. Paleta kolorów (Deep Midnight Navy + Champagne Gold)

| Rola tokenu | Token CSS / Tailwind v4 | Wartość Hex | Zastosowanie |
| :--- | :--- | :--- | :--- |
| Najgłębsza powierzchnia (atelier / wizjer) | `--surface-deep` | `#0B1220` | Scena wydruku, pełnoekranowy Live View, passe-partout, paski statusu |
| Tło bazowe kiosku | `--background` | `#0E1729` | Główne powierzchnie ekranów i lewa kolumna Start |
| Karta / panel boczny | `--card` | `#162033` / `#111B2E` | Panel decyzji, panel druku, `Sheet` operatora, aktywne karty |
| Element podniesiony / kontrolka | `--secondary` / `--muted` | `#1F2B42` / `#1A263D` | Przyciski drugorzędne, nieaktywne kafelki, stepper |
| Papier wydruku (moment wizualny) | — | `#F7F5EF` | Fizyczny podgląd arkusza `10×15` i pasków `5×15` |
| Obramowanie (hairline) | `--border` | `rgba(214, 186, 115, 0.16)` | Cienkie krawędzie `1px` kart i separatorów |
| Tekst główny | `--foreground` | `#F1EFEA` | Ciepła kość słoniowa — etykiety, liczniki, tekst główny |
| Tekst drugorzędny | `--muted-foreground` | `#B6B9C2` / `#A9B0BE` | Opisy, wskazówki |
| Tekst wyciszony (meta) | `--text-meta` | `#8E96A6` / `#7D8698` | Rozdzielczości `px`, ścieżki HFP, porty sieciowe |
| **Akcent główny** | `--primary` | `#D6BA73` | Szampańskie złoto (główne CTA, rdzeń spustu migawki, aktywna ramka) |
| **Nagłówki markowe** | `--display-gold` | `#DFC88A` | Jasne szampańskie złoto dla głównych nagłówków i znaku `Magiczny Moment` |
| Tekst na akcencie | `--primary-foreground` | `#0E1729` | Ciemny granat na złotych przyciskach (kontrast `~8.7:1`) |
| Pozytywny / gotowość | `--status-ok` | `#4CC38A` | Kropki statusu `:5513` / HFP / `:3000`, potwierdzenie wysłania (tło `#102422`) |
| Negatywny / błąd / zajętość | `--destructive` | `#E5484D` | Błąd połączenia, zajętość sesji, anulowanie (tło `#2A1520`) |

### 1.3. Typografia (`Lora`), promienie zagnieżdżone i gramatyka `shadcn-vue`
- **Jedna rodzina czcionek offline (zero CDN):** `Lora, "Lora Fallback: Arial", sans-serif` (wagi `400`, `500`, `600` przez `@fontsource/lora`; bez ciężkiego `700–900` na nagłówkach).
- **Sentence case wszędzie:** bez krzyczącego `ALL-CAPS` (`Rozpocznij sesję`, `Patrz w obiektyw`, `Kolejne zdjęcie`, `Drukuj teraz`, `Zrób zdjęcie`).
- **Tracking i cyfry (`PencilPlaybook`):**
  - Nagłówki display (`36–56 px`): `letter-spacing: -0.02em`, `line-height: 1.12–1.2`.
  - Tekst bazowy (`14–18 px`): `letter-spacing: 0`, `line-height: 1.5`.
  - Metadane (`12–13 px`): `letter-spacing: +0.015em`, `tabular-nums`.
  - Odliczanie (`120–180 px`): `font-medium tabular-nums leading-none`.
- **Dyscyplina promieni (koniec „piętrowych parówek”):**
  - **Przyciski (`Button`):** elegancka pigułka (`rounded-full`), wysokość `44–56 px` w panelu operatora i na mobile, `56–64 px` dla głównych CTA kiosku (`Rozpocznij sesję`, `Kolejne zdjęcie`, `Drukuj teraz`).
  - **Karty i panele:** `rounded-2xl` (`16 px`) na zewnątrz; zagnieżdżone segmenty (np. `ToggleGroup`) spełniają równanie `inner = outer - padding` (`16 - 6 = 10 px`).
  - **Pola tekstowe i formularze (`Input` w `OperatorDrawer`):** czyste `rounded-lg` (`8 px`) zgodne z `shadcn-vue` (nigdy pigułki dla ścieżek plików!).
  - **Siatka `4 px`:** wyłącznie `flex` / `grid` + `gap-*` (zakaz `space-y-*` / `space-x-*`).
- **Ruch i copywriting (`Unslop`):** zero emoji (tylko `@lucide/vue`, stroke `1.5`, `data-icon`), zero `!`, brak `transition-all`, przejścia `160–260 ms` (`cubic-bezier(0.22, 1, 0.36, 1)`) ograniczone do `opacity`, `transform`, `colors`.

---

## 2. Architektura widoków MVP (5 powierzchni)

Przepływ stanów sesji w `src/domain/`:  
`idle (StartView)` → `countdown / shutter_iris / capturing (SessionView 2A: ukryte GUI)` → `review (SessionView 2B: decyzja 64/36)` → `summary (PrintView)` → powrót do `idle`.  
`OperatorDrawer` otwiera się dyskretnie jako `Sheet` z `StartView` (ikona w prawym górnym rogu lub `Ctrl+Shift+O`).

---

### 2.1. Ekran Start (`StartView`)
- **Makieta Plain SVG:** [`01-start.svg`](./wireframes/01-start.svg) (`1920×1080`)
- **Układ (asymetryczny split `42% / 58%`):**
  - **Górny pasek:** kropka gotowości + `Magiczny Moment` po lewej; okrągły przycisk operatora (`44×44`, `rounded-full`) po prawej.
  - **Lewa kolumna (`42%`, `#0E1729`):**
    - Nagłówek `Wybierz format swojej pamiątki` (`Lora 500`, `#DFC88A`, `-0.025em`) i krótki opis (`Czyste kadry bez ramek na papierze fotograficznym`).
    - Lista 2 formatów MVP (bez martwego boksu `2×2`):
      1. **`Portret 10×15`** (`1 pełne ujęcie · bez cięcia · 4x6 Default`)
      2. **`Dwa paski 5×15`** (`3 ujęcia w serii · automatyczne cięcie ×2 · 2x6 DriverCut`)
    - Jedna wyważona złota pigułka CTA **`Rozpocznij sesję`** (`h-16 px-10 rounded-full`) z ikoną przesłony.
  - **Prawa kolumna (`58%`, `#0B1220` — scena atelier):**
    - Znaczniki kadru wizjera `1px` w narożnikach i duży, namacalny podgląd fizycznego wydruku na bawełnianym papierze `#F7F5EF` zmieniający się na żywo po wyborze formatu, z cichym podpisem `1240 × 1844 px · 300 DPI`.
  - **Dolna stopka telemetryczna:** ciche metadane `Canon EOS 1300D · :5513` · `DNP DS-RX1HS · Hot Folder Print` · `Pilot LAN :3000`.

---

### 2.2. Ekran Sesji (`SessionView` — Podstany `2A` i `2B`)
- **Makieta Plain SVG:** [`02-session-liveview.svg`](./wireframes/02-session-liveview.svg) (`1920×1080`)

#### Podstan 2A — Aktywne odliczanie i migawka (GUI ukryte)
- Całe otaczające GUI znika; kadr `/liveview.jpg` wypełnia maksymalnie ekran `#0B1220` z cienkimi narożnikami wizjera `1.5px`.
- **Górny HUD:** dyskretne kropki serii po lewej (`● ● ○ · Ujęcie 2 z 3`) oraz półprzezroczysta pigułka **`↑ Patrz w obiektyw`** centralnie pod kamerą.
- **Centralny licznik (`4 → 3 → 2 → 1`):** otwarty pierścień postępu (`1.5px / 2.5px` Champagne Gold, brak ciężkiego nieprzezroczystego koła zasłaniającego twarze) + czysta duża cyfra w `Lora`, przechodząca w momencie `0` (z uwzględnieniem `opóźnienie odliczania (ms)`) w krótką animację przesłony migawki.

#### Podstan 2B — Po zrobieniu zdjęcia (Recenzja `64% / 36%`)
- **Lewa kolumna (`64%`, `#0B1220`):** Duże pobrane zdjęcie `/preview.jpg`, u góry `Podgląd · Ujęcie 2 z 3` i dyskretna pigułka `Anuluj sesję`.
- **Prawa kolumna (`36%`, `#111B2E` — spokojna szyna decyzji, bez zdublowanej miniatury i bez licznika `ILOŚĆ`):**
  - Nagłówek `Podoba się to ujęcie?` i 3-klatkowy pasek postępu serii (`1 ✓`, aktywne `2`, puste `3`).
  - Jednoznaczny wybór 2 głównych akcji (zero konfliktu `✓` vs `Kolejne zdjęcie`):
    - Złota pigułka **`Kolejne zdjęcie (3/3)`** (lub `Przejdź do wydruku` po ostatnim ujęciu) — automatycznie akceptuje bieżący kadr.
    - Pigułka drugorzędna **`Powtórz to ujęcie`**.
    - Cichy przycisk na dole: `Zacznij całą serię od nowa`.

---

### 2.3. Ekran Podsumowania i Druku (`PrintView`)
- **Makieta Plain SVG:** [`03-summary-print.svg`](./wireframes/03-summary-print.svg) (`1920×1080`)
- **Lewa kolumna (`58%`, `#0B1220`):** Złożony przez `src/domain/` arkusz `1240 × 1844 px` (`2:3`) na bawełnianym papierze z przerywaną linią cięcia gilotyny (`x = 620 px`) dla trybu `2x6`.
- **Prawa kolumna (`42%`, `#111B2E` — język gości, bez technicznego żargonu HFP):**
  - Status `Drukarka gotowa`, nagłówek `Gotowe do wydruku` (`#DFC88A`), opis formatu.
  - Kompaktowy wiersz **`Liczba kopii`** z przeliczeniem (`2 arkusze = 4 paski`) oraz zgrabnym stepperem `−` / `N` / `+` (`44–48 px` okrągłe przyciski wewnątrz pigułkowej szyny, zapamiętywana wartość).
  - Główna pigułka **`Drukuj teraz`** (`h-16 rounded-full`, `#D6BA73` → po kliknięciu płynne potwierdzenie `Wysłano do drukarki`).
  - Dwie drugorzędne pigułki: `Powtórz serię` i `Nowa sesja`, a na samym dole cicha stopka techniczna `DNP DS-RX1HS · 2x6 Default (DriverCut)`.

---

### 2.4. Panel Operatora (`OperatorDrawer`)
- **Makieta Plain SVG:** [`04-operator-calibration.svg`](./wireframes/04-operator-calibration.svg) (`1920×1080`)
- **Układ (`shadcn-vue` `Sheet`, szerokość `560 px`, `#111B2E`):**
  1. **Opóźnienie odliczania:** odczyt `450 ms` + `Slider` (`#D6BA73`) + rząd `−50 ms` (`rounded-full`) / `Input` (`rounded-lg`) / `+50 ms` (`rounded-full`).
  2. **Canon EOS 1300D (`:5513`):** status `Połączono :5513` + 2 pigułki `Minimalizuj okna` i `Test strzału`.
  3. **Foldery DNP Hot Folder Print:** dwa pola `Input` (`rounded-lg`) z etykietą gotowości (`Dostępny` / `Brak folderu`) zwracaną przez `printer_get_folders`.
  4. **Pilot LAN (`axum :3000`):** zagłębiona karta (`#0B1220`, `rounded-xl`) z adresem `http://<LAN-IP>:3000` i statusem `Aktywny`.
  - Stopka `SheetFooter`: `Zamknij` (`secondary`, `rounded-full`) + `Zapisz konfigurację` (`default`, `rounded-full`).

---

### 2.5. Mobilny pilot LAN (`axum :3000` HTML)
- **Makieta Plain SVG:** [`05-mobile-remote.svg`](./wireframes/05-mobile-remote.svg) (`390×844`) — wdrożony bezpośrednio w [`src-tauri/src/remote.rs`](../../src-tauri/src/remote.rs)
- **Układ (obsługa jedną ręką, zero CDN, zero „piętrowych parówek”):**
  - Nagłówek: `Magiczny Moment` + `Pilot LAN · :3000` po lewej, pigułka `Gotowy` / `W trakcie` po prawej.
  - **Segmented switcher (`rounded-2xl` / `rounded-[10px]`):** `Portret 10×15` vs `Dwa paski 5×15` z miniaturkami papierowych arkuszy.
  - **Scena wizjera z mechanicznym spustem migawki:** ciemna ramka z 4 narożnikami `1px` i centralnym koncentrycznym wyzwalaczem (`184 px` pierścień kalibracyjny z 4 znacznikami osi → `148 px` pierścień mosiężny → `122 px` rdzeń `#D6BA73` z ikoną przesłony i podpisem `Zrób zdjęcie`).

---

## 3. Pliki makiet (`Plain SVG` — komplet 9 plansz)

Wszystkie 9 makiet w [`docs/design/wireframes/`](./wireframes/) jest zsynchronizowanych z aktualnym GUI na gałęzi `feature/polished-GUI` (**Editorial Atelier + Fluid RWD + ergonomia dotyku IR**, `ADR-0004` + `ADR-0005`, font wyłącznie `Lora`, bez przestarzałych zewnętrznych okien). Każda nowa/zaktualizowana makieta kiosku zawiera osobną warstwę `<g id="layer-fluid-annotations">` (łatwą do ukrycia w Inkscape):

1. [`01-start.svg`](./wireframes/01-start.svg) — `1920×1080` (`16:9`, `StartView` 46/54, header `102 px`, WYSIWYG `15×10 cm` `1844×1240`)
2. [`01-start-portrait.svg`](./wireframes/01-start-portrait.svg) — `1080×1920` (`9:16`, `StartView` `portrait-stack`: góra podgląd `2× 5×15 cm` `1240×1844` z linią gilotyny, dół strefa sięgania dłoni + trigger operatora w prawym dolnym rogu)
3. [`02-session-liveview.svg`](./wireframes/02-session-liveview.svg) — `1920×1080` (`16:9`, `SessionView` 2A `shrink-0` HUD + WYSIWYG `548×534` + sidecar WPD `:5513` `280 ms` oraz 2B Recenzja `62/38` z separacją `>= 28 px` i paskiem `1 ✓ · 2 · 3`)
4. [`02-session-portrait.svg`](./wireframes/02-session-portrait.svg) — `1080×1920` (`9:16`, `SessionView` `portrait-stack`: Recenzja 2B WYSIWYG `1844×1240` bez ucinania + inset 2A + bezpieczna przerwa `30 px`)
5. [`03-summary-print.svg`](./wireframes/03-summary-print.svg) — `1920×1080` (`16:9`, `PrintView` 56/44: arkusz `2× 5×15` z ramką weselną PNG i linią gilotyny `TFSM+0x78`, stepper „Liczba kopii”, podstan recovery błędu druku bez utraty zdjęć)
6. [`03-summary-print-portrait.svg`](./wireframes/03-summary-print-portrait.svg) — `1080×1920` (`9:16`, `PrintView` `portrait-stack`: pełny arkusz `2× 5×15` góra, stepper i CTA w strefie sięgania dłoni z przerwą `30 px`)
7. [`04-operator-calibration.svg`](./wireframes/04-operator-calibration.svg) — `1920×1080` (`16:9`, `OperatorDrawer` `640 px` na przyciemnionym `StartView`: Canon WPD `:5513`, jawne flagi `DS-RX1`, domyślne `280 ms`, ramki PNG `Wgraj PNG / Mock / Usuń`, QR Pilota PWA `:3000`, Centrum Powiadomień `#FF8C90` / `#2A1520` z `✓ Wykonane` oraz podgląd warunkowego `MockHardwarePanel`)
8. [`05-mobile-remote.svg`](./wireframes/05-mobile-remote.svg) — `390×844` (Mobilny pilot LAN / PWA `:3000` z mechanicznym spustem migawki)
9. [`06-fluid-rwd-matrix.svg`](./wireframes/06-fluid-rwd-matrix.svg) — `2400×1350` (Plansza prezentacyjna Fluid RWD dla interesariusza: wszystkie 5 wspieranych proporcji `16:9`, `16:10`, `4:3`, `9:16`, `3:4` + zasady „RWD zaczyna się od D” i metryki audytu)

---

## 4. Tokeny Fluid RWD i ergonomia dotyku IR (`src/style.css`)

Wzorzec wdrożony na gałęzi `feature/polished-GUI` (zasady „RWD zaczyna się od D” — jeden kod dla ekranów poziomych `16:9`, `16:10`, `4:3` i pionowych `9:16`, `3:4`):

| Token / Klasa | Definicja CSS | Rola ergonomiczna (kiosk IR) |
| :--- | :--- | :--- |
| `@custom-variant portrait-stack` | `@media (max-aspect-ratio: 11/10)` | Przełączenie z 2-kolumnowej siatki na pionowy stos (podgląd góra 0–50%, akcje dół 50–100% w strefie sięgania dłoni 155–195 cm) |
| `--kiosk-edge` | `clamp(1.5rem, 2.5vmin, 2.75rem)` | Bezpieczny margines od krawędzi ramki podczerwieni (`>= 24 px`, `27 px` na 1080p) |
| `--gap-safe` | `clamp(1.75rem, 2.8vmin, 2.25rem)` | Separacja głównego CTA od akcji powtórzenia / cofnięcia (`>= 28 px`, `30 px` na 1080p) |
| `--cta-h` / `--btn-h` | `clamp(3.75rem, 7.2vmin, 5rem)` / `clamp(3.25rem, 6vmin, 4rem)` | Wysokość głównych przycisków dotykowych (`60–80 px` / `52–64 px`) |
| `--safe-op-r` | `clamp(5.5rem, 8.5vmin, 7rem)` | Rezerwa po prawej stronie paska górnego w poziomie pod trigger operatora (`48×48`, hit-area `68×68`, hold `3 s ± 24 px`) |
| `.touch-target::after` | `inset: -8px` (`+16 px` na obu osiach) | Niewidzialne rozszerzenie pola trafienia IR + `touch-action: manipulation` + `scale(0.97)` |
| `.wysiwyg-stage` | `container-type: size` | Kontener dopasowania WYSIWYG bez ucinania: `wysiwyg-4x6` (`1.487`), `wysiwyg-2x6-slot` (`1.026`), `wysiwyg-2x6-sheet` (`0.673`) |
| `--destructive-text` / `--destructive-bg` | `#FF8C90` na `#2A1520` | Kontrast komunikatów błędów i alertów spełniający WCAG AA (`> 6.5:1`) |
