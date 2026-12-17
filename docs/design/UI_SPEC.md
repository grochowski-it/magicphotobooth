# Specyfikacja UI / UX — MagicPhotobooth (MVP `Snapshot v8`)

> **Zakres:** Dokumentacja projektowa UI dla wersji MVP (`17–19.12.2026`), łącząca oryginalne szkice ręczne (`1. WEJŚCIE` oraz `2.` układ dwukolumnowy `A / B`) z paletą marki **Magiczny Moment Event** (sekcje poniżej „above the fold”: *Oferta* i *Kontakt*) przy ścisłym zachowaniu zamrożonego zakresu `Snapshot v8` ([`GEMINI.md`](../../GEMINI.md), [`ADR-0001`](../adr/0001-mvp-windows-stack.md), [`ADR-0002`](../adr/0002-workflow-skills-and-roast.md)).  
> **Poza zakresem MVP (oznaczone jako punkty rozszerzeń):** wgrywanie customowych ramek/presetów 2x2, pokaz slajdów (`Slide show`), dashboard materiałów eksploatacyjnych, motywy (`themes`) oraz QR cloud upload.

---

## 1. Kierunek wizualny i ergonomia stanowiska (Brand Palette + Unslop)

### 1.1. Kierunek produktu
- **Produkt:** Dotykowy kiosk fotobudki na imprezy dla marki **Magiczny Moment Event** (Windows 10/11, `1920×1080`) z panelem kalibracji operatora oraz lekkim mobilnym pilotem LAN (`axum :3000`).
- **Charakter:** Wieczorowy, elegancki, dotykowo precyzyjny (`midnight, tactile, celebratory`).
- **Świat produktu:** Nocna sala eventowa i stylistyka sekcji *Oferta* / *Kontakt* strony marki — głęboki granat północy (`Deep Midnight Navy`) zamiast krzykliwych gradientów, z ciepłym szampańskim złotem (`Champagne Gold`) prowadzącym wzrok do kluczowych akcji i nagłówków.
- **Kluczowe momenty wizualne:**
  1. **Pełnoekranowy podgląd Live View podczas odliczania (`4, 3, 2, 1`) z ukrytym GUI** oraz płynna **animacja przesłony migawki (shutter iris)** zsynchronizowana z `opóźnienie odliczania (ms)`.
  2. **Złożony arkusz (`1240 × 1844 px`, proporcje `2:3`)** na ekranie podsumowania i druku.
- **Detal rozpoznawczy (signature detail):** Wyłącznie przyciski w kształcie pigułek (`rounded-full`) w całej aplikacji, szampańsko-złote znaczniki kadru (viewfinder crop marks), ikona przesłony migawki oraz niskokontrastowy kontur liści botanicznych w narożnikach `StartView` i `MobileRemote` (zawsze wyłączony podczas sesji `SessionView`).

### 1.2. Paleta kolorów (Deep Midnight Navy + Champagne Gold)
Paleta przeniesiona z sekcji *Oferta* i *Kontakt* strony **Magiczny Moment Event** (poniżej hero/above-the-fold): zero fioletowych gradientów, zero poświat (`glow`), wysoki kontrast na przytłumionej sali.

| Rola tokenu | Token CSS / Tailwind v4 | Wartość Hex | Zastosowanie |
| :--- | :--- | :--- | :--- |
| Tło bazowe kiosku | `--background` | `#0E1729` | Główne tło widoków kiosku i pilota LAN |
| Najgłębsza powierzchnia | `--surface-deep` | `#0B1220` | Pasek statusu, pełnoekranowy podkład Live View, podkład `2:3` |
| Karta / panel | `--card` | `#162033` | Karty formatów, sekcje `A` i `B`, panel druku, `Sheet` operatora |
| Element podniesiony / kontrolka | `--muted` / `--secondary` | `#1F2B42` | Pigułki drugorzędne, kafelki serii, podniesione pola |
| Obramowanie (hairline) | `--border` | `rgba(214, 186, 115, 0.16)` / `rgba(241, 239, 234, 0.10)` | Cienkie krawędzie `1px` kart i separatorów |
| Tekst główny | `--foreground` | `#F1EFEA` | Ciepła kość słoniowa — tekst, etykiety, liczniki |
| Tekst drugorzędny | `--muted-foreground` | `#B6B9C2` | Opisy formatów, podtytuły, wskazówki |
| Tekst wyciszony (meta) | `--text-meta` | `#8E96A6` | Rozdzielczości `px`, ścieżki HFP, porty sieciowe |
| **Akcent główny (przyciski)** | `--primary` | `#D6BA73` | Szampańskie złoto (pigułki CTA `Start sesji`, `KOLEJNE ZDJĘCIE`, `DRUKUJ`, aktywna ramka) |
| **Nagłówki markowe** | `--display-gold` | `#DFC88A` | Jasne szampańskie złoto dla głównych nagłówków |
| Tekst na akcencie | `--primary-foreground` | `#0E1729` | Ciemny granat na złotych przyciskach (kontrast `~8.7:1`) |
| Pozytywny / Akceptacja (`✓`) | `--status-ok` | `#4CC38A` | Status `:5513`, pigułka `✓`, gotowość/wysyłka HFP (tło `#102422`) |
| Negatywny / Odrzucenie (`X`) | `--destructive` | `#E5484D` | Pigułka `X` (odrzuć/powtórz), błąd połączenia, anulowanie (tło `#2A1520`) |

### 1.3. Jedna rodzina typograficzna (`Lora`), siatka `4px` i przyciski pigułkowe (`rounded-full`)
- **Jedna rodzina czcionek w całej aplikacji (spakowana lokalnie offline — zero CDN):**
  - Globalny stos czcionek CSS: `font-family: Lora, "Lora Fallback: Arial", sans-serif;` (wagi `400`, `500`, `600`, `700` spakowane lokalnie przez `@fontsource/lora` lub `public/fonts/`).
  - Wszystkie odliczania (`4, 3, 2, 1`), liczniki kopii `ILOŚĆ`, pola `opóźnienie odliczania (ms)`, rozdzielczości `px` i porty używają **`Lora` z `font-variant-numeric: tabular-nums`** (`tabular-nums` w Tailwind), dzięki czemu cyfry nie skaczą i zachowują spójny charakter w całym interfejsie.
- **Skala typograficzna (`1920×1080`):**
  - Odliczanie (`4, 3, 2, 1`): `192px–220px` (`font-semibold tabular-nums leading-none`)
  - Wskazówka wzroku (`UWAGA TU PATRZYMY`): `32px–40px` (`font-semibold`)
  - Nagłówek ekranu (`H1`): `38px–46px` (`font-semibold`, `#DFC88A`)
  - Tytuły kart / opcje: `24px–26px` (`font-semibold`)
  - Przyciski CTA (pigułki): `20px–28px` (`font-semibold`)
  - Etykiety formularzy i opisy: `15px–18px`
  - Metadane (`px`, porty, ścieżki HFP): `13px–14px` (`tabular-nums`)
- **Zasada absolutna kształtów przycisków (`rounded-full`):**
  - **Każdy interaktywny przycisk (`Button`) we wszystkich 5 widokach ma kształt pełnej pigułki (`rounded-full`, w SVG `rx = wysokość / 2`):** dotyczy to przycisków głównych (`Start sesji`, `KOLEJNE ZDJĘCIE`, `DRUKUJ`, `Zapisz konfigurację`, `START SESJI`), drugorzędnych (`Anuluj`, `Powtórz całą serię`, `Nowa sesja`, `Minimalizuj okna`, `Test strzału`, `Zamknij`, `Zmień`, `-50 ms` / `+50 ms`), przycisków recenzji (`X` / `✓`), przycisków kroku `ILOŚĆ` (`−` / `+` jako okrągłe pigułki) oraz ikony operatora (`48×48`, `rounded-full`).
  - Minimalna wysokość celu dotykowego dla gości: **`>= 64 px`** (`h-16`), główne CTA **`72–92 px`**.
  - Wszystkie odstępy oparte o siatkę `4 px` (`gap-4`, `gap-6`, `gap-8`, `p-6`, `p-8`; zakaz `space-y-*` / `space-x-*`).

### 1.4. Zasady copywritingu i ruchu (`unslop`)
- Zero emoji w interfejsie (wyłącznie ikony `@lucide/vue` o stałym obrysie `1.5`, przekazywane przez `data-icon="inline-start"`/`inline-end`).
- Zero wykrzykników (`!`), zero kropek na końcu krótkich etykiet/przycisków, brak fioletowych gradientów, brak poświat (`glow`) i brak pętli `animate-pulse` na statycznych elementach.
- Animacje ograniczone do `opacity` i `transform` z krzywą `cubic-bezier(0.22, 1, 0.36, 1)`.

---

## 2. Architektura widoków MVP (5 powierzchni)

Przepływ stanów sesji w `src/domain/`:
`idle (StartView)` -> `countdown / shutter_iris / capturing (SessionView Stan 2A: ukryte GUI)` -> `review (SessionView Stan 2B: układ 2-kolumnowy A/B)` -> `summary (PrintView)` -> powrót do `idle`.  
`OperatorDrawer` działa jako boczny `Sheet` otwierany dyskretnie z `StartView` (lub skrótem `Ctrl+Shift+O`).

---

### 2.1. Ekran Start (`StartView` — szkic `1. WEJŚCIE`)
- **Makieta Plain SVG:** [`01-start.svg`](./wireframes/01-start.svg) (`1920×1080`)
- **Układ:**
  - Tło `#0E1729` z subtelnym ornamentem liści botanicznych (`#D6BA73`, krycie `0.20`) w lewym dolnym i prawym górnym narożniku poza strefą kart.
  - Górny pasek (`SPLASH / START`): znak marki `Magiczny Moment` (`#DFC88A`) + status gotowości (`#4CC38A`) oraz okrągły przycisk operatora (`48×48 px`, `rounded-full`, `variant="ghost"`) w prawym górnym rogu.
  - Dwie karty wyboru układu:
    1. **`Portret 10×15`** — pojedynczy prostokąt (`1 ujęcie`, `1240 × 1844 px`, `4x6 Default`, bez cięcia).
    2. **`Dwa paski 5×15 (x2)`** — dwa pionowe paski obok siebie z linią cięcia (`3 ujęcia` w kolumnie, `1240 × 1844 px`, `2x6 Default (DriverCut)`).
  - Sekcja stylu wydruku ze szkicu `1. WEJŚCIE`: aktywne **`FOTO BEZ RAMKI`** (`SAFE_MARGIN = 36 px`) + wyszarzony slot po-MVP `2×2` (`Presety i ramki — poza MVP Snapshot v8`).
  - Główny przycisk pigułkowy **`Start sesji`** (`h-20 rounded-full`, `#D6BA73`, tekst `#0E1729`) oraz pasek statusu na `#0B1220`.
- **Mapowanie `shadcn-vue` + Tailwind v4:**
  - `ToggleGroup` / `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`), `Badge` (`rounded-full`), `Button` (`rounded-full`), `@lucide/vue`.

---

### 2.2. Ekran Sesji (`SessionView` — dwa podstany `2A` i `2B`)
- **Makieta Plain SVG:** [`02-session-liveview.svg`](./wireframes/02-session-liveview.svg) (`1920×1080` pokazujące oba podstany `2A` i `2B` wraz z detalami sterowania)

#### Podstan 2A — Aktywne odliczanie i migawka (`countdown` / `shutter_iris` — **GUI ukryte**)
- **Zasada kluczowa:** Podczas odliczania **`4, 3, 2, 1`** oraz wyzwolenia migawki **całe otaczające GUI znika** (ukryty prawy panel `A/B`, górny pasek narzędziowy i stopka), aby goście patrzyli wyłącznie w kadr i obiektyw.
- **Widoczne elementy na pełnym ekranie `#0B1220`:**
  1. Powiększony na pełną szerokość/wysokość (`max-bleed 3:2`) podgląd `/liveview.jpg` ze złotymi narożnymi znacznikami kadru (`#D6BA73`).
  2. Pigułka **`UWAGA TU PATRZYMY`** ze **strzałką skierowaną w górę (`↑`)** tuż przy górnej krawędzi ekranu pod obiektywem aparatu.
  3. Duża cyfra odliczania **`4` → `3` → `2` → `1`** (`Lora`, `tabular-nums`, `#F1EFEA`) w centralnym kręgu (`#0E1729`, obwódka `#D6BA73`), przechodząca w momencie `0` (zsynchronizowanym z **`opóźnienie odliczania (ms)`**) w **animację przesłony migawki (Shutter Iris)**.
  4. Dyskretna mała pigułka numeru ujęcia w lewym górnym rogu (`Ujęcie 2/3`).

#### Podstan 2B — Po zrobieniu zdjęcia (`review` — **pojawia się układ dwukolumnowy `Lewa + Prawa A/B`**)
Zaraz po pobraniu `/preview.jpg` z `digiCamControl :5513` płynnie pojawia się interfejs dwukolumnowy ze szkicu `2.`:
- **Lewa kolumna (`PODGLĄD`):**
  - Pigułka `PODGLĄD`, pigułka `Anuluj sesję` (`rounded-full`) oraz duże pobrane zdjęcie (`/preview.jpg`).
  - Poniżej podglądu wskaźnik synchronizacji: `4 → 3 → 2 → 1 → Przesłona (opóźnienie: 450 ms)`.
- **Prawa kolumna — Sekcja `A)` (`PARAMS AND VISUALS` + `ILOŚĆ`):**
  - Aktywny tryb (`Dwa paski 5×15 (x2)` lub `Portret 10×15`), wariant `Foto bez ramki (MVP)` oraz pigułkowy licznik kopii **`ILOŚĆ`** (`−` / **`N`** / `+`, przyciski `rounded-full`) z opisem **`Ilość zapamiętuje się z ostatnich ustawień`**.
- **Prawa kolumna — Sekcja `B)` (`3 · 2 · 1 · Migawka`, `X / ✓`, `KOLEJNE ZDJĘCIE`):**
  - Pasek etapów `[3]` `[2]` `[1]` `[ikona przesłony]`.
  - Podgląd bieżącego ujęcia z dwoma przyciskami pigułkowymi: **`X`** (`Odrzuć / Powtórz`, `#E5484D`) i **`✓`** (`Akceptuj`, `#4CC38A`).
  - Budowany na żywo pionowy pasek 3 kafelków: **kliknięcie dowolnego ukończonego kafelka pozwala powtórzyć tylko to jedno zdjęcie** (`Możliwość ponownego zdjęcia po kliknięciu danego kafelka`).
  - Na dole pigułka **`KOLEJNE ZDJĘCIE`** (`rounded-full`, `#D6BA73`, tekst `#0E1729`) oraz pigułka **`Powtórz całą serię`** (`rounded-full`, `#1F2B42`).
- **Mapowanie `shadcn-vue` + Tailwind v4:**
  - Warunek renderowania w `SessionView.vue`: przełączanie między pełnoekranowym widokiem `2A` (`v-if="isCapturingOrCounting"`) a dwukolumnowym panelem `2B` (`Card`, `Badge`, `Button class="rounded-full"`, `Progress`, `Spinner`).

---

### 2.3. Ekran Podsumowania i Druku (`PrintView`)
- **Makieta Plain SVG:** [`03-summary-print.svg`](./wireframes/03-summary-print.svg) (`1920×1080`)
- **Układ:**
  - **Lewa kolumna:** Podgląd złożonego przez kompozytor TS (`src/domain/`) arkusza `1240 × 1844 px` (`300 DPI`, proporcje `2:3`) na tle `#0B1220`. W trybie `2x6 Default (DriverCut)` dwa identyczne paski obok siebie z linią cięcia gilotyny (`x = 620 px`) i bezpiecznym marginesem `SAFE_MARGIN = 36 px`; kliknięcie dowolnego kadru pozwala jeszcze wrócić i powtórzyć wybrane ujęcie.
  - **Prawa kolumna (`Card` `#162033`):**
    - Nagłówek `Gotowe do druku` (`#DFC88A`), folder docelowy HFP (`2x6 Default (DriverCut)` / `4x6 Default`), licznik **`ILOŚĆ`** z okrągłymi przyciskami pigułkowymi `−` / `+` (`rounded-full`), status kolejki HFP (`Alert`).
    - Wyłącznie pigułkowe przyciski akcji (`rounded-full`): **`DRUKUJ`** (`#D6BA73`, tekst `#0E1729`), **`Powtórz całą serię`** oraz **`Nowa sesja`** (`#1F2B42`).

---

### 2.4. Panel / Drawer Operatora (`OperatorDrawer`)
- **Makieta Plain SVG:** [`04-operator-calibration.svg`](./wireframes/04-operator-calibration.svg) (`1920×1080` z wysuniętym `Sheet`)
- **Układ (`Sheet` wysuwany z prawej, `#162033`, szerokość `640 px`):**
  - Pigułkowy przycisk zamknięcia `X` (`44×44`, `rounded-full`).
  1. **Kalibracja migawki (`opóźnienie odliczania (ms)`):** `Slider` (`#D6BA73`) + `Input` (`Lora`, `tabular-nums`) + pigułki `-50 ms` / `+50 ms` (`rounded-full`).
  2. **Aparat Canon EOS 1300D (`digiCamControl :5513`):** status `Połączono :5513` (`#4CC38A`) + pigułki `Minimalizuj okna` i `Test strzału` (`rounded-full`).
  3. **Drukarka DNP DS-RX1HS (`DNP Hot Folder Print`):** pola ścieżek `4x6 Default` i `2x6 Default (DriverCut)` + pigułki `Zmień` (`rounded-full`).
  4. **Zdalny pilot LAN (`axum :3000`):** aktywny adres URL (`http://192.168.1.42:3000`) + pigułka statusu `Aktywny :3000`.
  - Stopka `SheetFooter`: pigułka `Zamknij` (`#1F2B42`) i pigułka `Zapisz konfigurację` (`#D6BA73`, tekst `#0E1729`).

---

### 2.5. Mobilny pilot LAN (`axum :3000` HTML)
- **Makieta Plain SVG:** [`05-mobile-remote.svg`](./wireframes/05-mobile-remote.svg) (`390×844`)
- **Układ (`390×844`, obsługa jedną ręką, czcionka `Lora`, wszystkie przyciski pigułkowe):**
  - Nagłówek: `Magiczny Moment` (`#DFC88A`) + `Pilot LAN · port 3000` + pigułka statusu `Kiosk gotowy` (`#4CC38A`).
  - Wybór trybu: dwie pigułkowe opcje (`h-22 rounded-full`): `Portret 10×15` vs `Dwa paski 5×15 (x2)` (aktywna ramka `#D6BA73`).
  - Główny wyzwalacz: duża pigułka **`START SESJI`** (`h-40 rounded-full`, `#D6BA73`, tekst `#0E1729`).
  - Subtelny ornament liści botanicznych w prawym dolnym narożniku za kartą informacyjną.

---

## 3. Punkty rozszerzeń po MVP (poza bieżącym zakresem)

1. **Ramki i presety graficzne (`2×2` ze szkicu `1. WEJŚCIE`):** W MVP jedynym aktywnym trybem jest **`FOTO BEZ RAMKI`**.
2. **Pokaz slajdów (`Slide show`):** Stan bezczynności ponad `StartView`.
3. **Dashboard materiałów eksploatacyjnych DNP:** Dodatkowa sekcja odczytu folii/papieru w `OperatorDrawer`.
4. **Konfigurowalne motywy (`themes`) i dedykowany ekran `Splash`:** Parametryzacja zmiennych `@theme inline` w CSS.

---

## 4. Pliki makiet (`Plain SVG`)

Wszystkie makiety w [`docs/design/wireframes/`](./wireframes/) to czysty **Plain SVG** z jedną rodziną czcionki (`Lora, 'Lora Fallback: Arial', sans-serif`) i przyciskami pigułkowymi (`rx = height / 2`):

1. [`01-start.svg`](./wireframes/01-start.svg) — `1920×1080` (`StartView`)
2. [`02-session-liveview.svg`](./wireframes/02-session-liveview.svg) — `1920×1080` (`SessionView`: Stan 2A ukryte GUI + Stan 2B po strzale)
3. [`03-summary-print.svg`](./wireframes/03-summary-print.svg) — `1920×1080` (`PrintView`)
4. [`04-operator-calibration.svg`](./wireframes/04-operator-calibration.svg) — `1920×1080` (`OperatorDrawer`)
5. [`05-mobile-remote.svg`](./wireframes/05-mobile-remote.svg) — `390×844` (Mobilny pilot LAN `axum :3000`)
