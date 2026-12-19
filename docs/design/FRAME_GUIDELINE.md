# Specyfikacja DTP — Ramki i nakładki weselne PNG (MagicPhotobooth)

> **Przeznaczenie:** Instrukcja produkcyjna dla grafika / designera przygotowującego weselne nakładki graficzne (**PNG-24 z przezroczystością**) pod drukarkę termosublimacyjną **DNP DS-RX1HS** (DNP Hot Folder Print) oraz kompozytor **MagicPhotobooth** (`src/domain/compositor.ts`).
>
> Wszystkie współrzędne poniżej pochodzą **co do piksela** z kodu produkcyjnego kompozytora (`SHEET_WIDTH_PX = 1240`, `SHEET_HEIGHT_PX = 1844`, `SAFE_MARGIN_PX = 36`, `STRIP_CUT_X_PX = 620`, `STRIP_GAP_PX = 24`, `STRIP_FOOTER_HEIGHT_PX = 120`).

---

## 1. Parametry techniczne płótna (wspólne dla obu formatów)

| Parametr | Wymagana wartość | Uwagi DTP / drukarka DNP DS-RX1HS |
| :--- | :--- | :--- |
| **Wymiary płótna** | **`1240 × 1844 px`** | Co do piksela. Nie skalować, nie dodawać ramek zewnętrznych. |
| **Rozdzielczość** | **`300 DPI`** | Fizycznie `105,0 × 156,1 mm` — nominalny format `10 × 15 cm` (`4 × 6"`) zawiera fabryczny spad (**overbleed ~20 px** z lewej/prawej i **~22 px** z góry/dołu) wymagany do druku bez białych marginesów. |
| **Przestrzeń barwna** | **`sRGB`** (8 bit/kanał) | **Nie wysyłać w CMYK ani Adobe RGB.** Termosublimacja DNP oczekuje profilu `sRGB IEC61966-2.1`. |
| **Format pliku** | **`PNG-24` + kanał alfa** | Pełna 8-bitowa przezroczystość. Okna na zdjęcia muszą mieć **0% krycia (`alpha = 0`)**. |
| **Strefa bezpieczna** | **`SAFE_MARGIN = 36 px`** (`~3,05 mm`) | Od każdej zewnętrznej krawędzi arkusza oraz `±36 px` od linii cięcia gilotyny w trybie pasków. Chroni przed spadem i tolerancją prowadzenia papieru. |
| **Kolor bazowy papieru w aplikacji** | `#F7F5EF` (ciepły papier bawełniany) | Domyślne tło płótna pod zdjęciami. |
| **Paleta marki (opcjonalnie)** | Midnight Navy `#0E1729` / `#0B1220`, Champagne Gold `#D6BA73` / `#DFC88A`, Kość słoniowa `#F1EFEA`, czcionka `Lora` | Spójna ze stylem **Editorial Atelier** fotobudki Magiczny Moment. |

> **Zasada spadu (full-bleed):** Kolor tła ramki oraz elementy wychodzące poza format MUSZĄ dochodzić do samych krawędzi płótna (`0..1240 × 0..1844 px`). Natomiast **wszelkie teksty, daty, monogramy, cienkie ramki wewnętrzne i detale graficzne** muszą mieścić się wewnątrz strefy bezpiecznej (`36 px` od krawędzi i od linii cięcia).

---

## 2. Scenariusz 1: Portret `10 × 15 cm` (`portrait_4x6`)

- **Folder DNP Hot Folder Print:** `s4x6` (`4x6 Default`) — **brak cięcia gilotyną** (`cutLineX = null`).
- **Liczba ujęć:** 1 pełne zdjęcie wypełniające całe płótno (full-bleed, kadrowane centralnie metodą `object-fit: cover`).

### 2.1. Dokładne współrzędne (piksele @ 300 DPI)

| Obszar | `x` (od–do) | `y` (od–do) | Szerokość × Wysokość | Rola |
| :--- | :--- | :--- | :--- | :--- |
| **Całe płótno / kadr zdjęcia** | `0 .. 1240` | `0 .. 1844` | `1240 × 1844 px` | Zdjęcie wypełnia 100% arkusza pod nakładką PNG. |
| **Strefa bezpieczna (`SAFE_MARGIN = 36 px`)** | **`36 .. 1204`** | **`36 .. 1808`** | **`1168 × 1772 px`** | Granica dla tekstów, podpisów i ważnych ornamentów. |
| **Pas spadu / overbleed (ryzyko obcięcia)** | `0..36` oraz `1204..1240` | `0..36` oraz `1808..1844` | `36 px` z każdej strony | Tylko tło / kontynuacja koloru ramki. Zero napisów! |
| **Zalecane okno bez zasłaniania głów** | **`36 .. 1204`** (lub `56 .. 1184`) | **`36 .. 1584`** (lub `56 .. 1600`) | **`1168 × 1548 px`** | Górna część kadru pozostaje czysta dla twarzy i głów stojących gości. |
| **Zalecana dolna stopka (imiona i data)** | **`36 .. 1204`** (środek `x = 620`) | **`1600 .. 1808`** | **`1168 × 208 px`** | Bezpieczna przestrzeń na napisy weselne bez wchodzenia na twarze. |

### 2.2. Zasada ochrony głów i twarzy w formacie 10×15

- W pionowym portrecie z fotobudki **głowy wysokich gości znajdują się zwykle w strefie `y = 140..520 px`**.
- **Unikaj** ciężkich wianków, napisów nagłówkowych i ornamentów schodzących poniżej `y = 120 px` w górnej części arkusza.
- Jeśli projektujesz ramkę pełnoekranową (prześwit `0..1240 × 0..1844` z nakładką tylko na dole), umieść typografię lub delikatny pasek w strefie **`y = 1600..1808`**, z marginesem bocznym minimum `36–60 px`.

```text
  x=0   x=36                                                 x=1204 x=1240
y=0 +----+----------------------------------------------------+----+
    |    |  SPAD (overbleed ~22 px) — bez tekstów             |    |
y=36+----+====================================================+----+
    |    ||                                                  ||    |
    |    ||  OKNO NA ZDJĘCIE (ALFA = 0% — PEŁNA PRZEZROCZ.)  ||    |
    |    ||  Strefa bezpieczna: x = 36..1204, y = 36..1808   ||    |
    |    ||  (UWAGA: y = 140..520 to strefa głów gości!)     ||    |
    |    ||                                                  ||    |
    |    ||            1240 × 1844 px @ 300 DPI              ||    |
    |    ||                                                  ||    |
y=1600   ||- - - - - - - - - - - - - - - - - - - - - - - - - ||    |
    |    ||  ZALECANA STOPKA: Imiona Pary Młodej · Data      ||    |
    |    ||  x = 36..1204 (środek x = 620), y = 1600..1808   ||    |
y=1808---+====================================================+----+
    |    |  SPAD (overbleed ~22 px) — bez tekstów             |    |
y=1844---+----------------------------------------------------+----+
```

---

## 3. Scenariusz 2: Dwa paski `5 × 15 cm` (`strips_2x6` · `CUT_2INCH`)

- **Folder DNP Hot Folder Print:** `s6x2_2` (`2x6 Default (DriverCut)`) — **automatyczne rozcięcie gilotyną** na dwa identyczne paski `5 × 15 cm` (`2 × 6"`).
- **Liczba ujęć:** 3 zdjęcia w serii, umieszczone jedno pod drugim na lewym pasku i zduplikowane **identycznie** na prawym pasku.

### 3.1. Linia cięcia gilotyny i strefa zakazana (`CUT_2INCH`)

- **Linia noża gilotyny:** dokładnie **`x = 620 px`** (`STRIP_CUT_X_PX = 620`).
- **Strefa zakazana dla tekstów, ramek i ornamentów (`±36 px` od noża):** **`x = 584 .. 656 px`** (szerokość **`72 px`**).
  - W tym pasie może znajdować się wyłącznie jednolite tło/spad (np. `#F7F5EF`, `#0E1729` lub ciągły deseń tła), nigdy krawędź okna na zdjęcie ani litera.
- **Zasada duplikacji (NIE odbicie lustrzane!):**
  - Prawa połowa płótna (`x = 620..1240`) musi być **dokładną kopią lewej połowy (`x = 0..620`) przesuniętą o `+620 px` w osi X**.
  - **Nigdy nie używaj odbicia lustrzanego (Flip Horizontal)** — odwróciłoby napisy na prawym pasku!

### 3.2. Dokładne współrzędne 6 slotów i stopek (prosto z `src/domain/compositor.ts`)

Parametry stałe z kodu:
- `SAFE_MARGIN_PX = 36 px`
- `STRIP_CUT_X_PX = 620 px`
- `STRIP_GAP_PX = 24 px` (odstęp pionowy między zdjęciami)
- `STRIP_FOOTER_HEIGHT_PX = 120 px` (plus `2 px` reszty z dzielenia całkowitego `Math.floor(1604 / 3) = 534 px`)
- Wymiar każdego slotu: **`548 × 534 px`** (`46,4 × 45,2 mm` @ 300 DPI, proporcje ~`1,026:1`)

| Element | Pasek | `x` (od–do) | `y` (od–do) | Szerokość × Wysokość | Środek X |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Zdjęcie 1 (`shotIndex: 0`)** | **Lewy** | `36 .. 584` | `36 .. 570` | **`548 × 534 px`** | `310 px` |
| *Przerwa 1–2 (`STRIP_GAP_PX`)* | *Lewy* | `36 .. 584` | `570 .. 594` | `548 × 24 px` | `310 px` |
| **Zdjęcie 2 (`shotIndex: 1`)** | **Lewy** | `36 .. 584` | `594 .. 1128` | **`548 × 534 px`** | `310 px` |
| *Przerwa 2–3 (`STRIP_GAP_PX`)* | *Lewy* | `36 .. 584` | `1128 .. 1152` | `548 × 24 px` | `310 px` |
| **Zdjęcie 3 (`shotIndex: 2`)** | **Lewy** | `36 .. 584` | `1152 .. 1686` | **`548 × 534 px`** | `310 px` |
| **Dolna stopka (strefa bezpieczna)** | **Lewy** | `36 .. 584` | **`1686 .. 1808`** *(zalecane teksty `1696 .. 1808`)* | **`548 × 122 px`** *(boks tekstu `548 × 112 px`)* | **`310 px`** |
| **Strefa zakazana noża gilotyny** | **Środek** | **`584 .. 656`** *(cięcie: `x = 620`)* | `0 .. 1844` | **`72 × 1844 px`** | `620 px` |
| **Zdjęcie 1 (`shotIndex: 0`)** | **Prawy** | `656 .. 1204` | `36 .. 570` | **`548 × 534 px`** | `930 px` |
| *Przerwa 1–2 (`STRIP_GAP_PX`)* | *Prawy* | `656 .. 1204` | `570 .. 594` | `548 × 24 px` | `930 px` |
| **Zdjęcie 2 (`shotIndex: 1`)** | **Prawy** | `656 .. 1204` | `594 .. 1128` | **`548 × 534 px`** | `930 px` |
| *Przerwa 2–3 (`STRIP_GAP_PX`)* | *Prawy* | `656 .. 1204` | `1128 .. 1152` | `548 × 24 px` | `930 px` |
| **Zdjęcie 3 (`shotIndex: 2`)** | **Prawy** | `656 .. 1204` | `1152 .. 1686` | **`548 × 534 px`** | `930 px` |
| **Dolna stopka (strefa bezpieczna)** | **Prawy** | `656 .. 1204` | **`1686 .. 1808`** *(zalecane teksty `1696 .. 1808`)* | **`548 × 122 px`** *(boks tekstu `548 × 112 px`)* | **`930 px`** |

> **Wskazówka o domyślnej stopce z kodu:** Bez nakładki aplikacja renderuje napis `Magiczny Moment` (`32 px Lora`, `#0E1729`) wyśrodkowany w punktach `(x = 310, y = 1762)` oraz `(x = 930, y = 1762)`. Jeśli projektujesz własną stopkę z imionami Pary Młodej i datą ślubu, wypełnij dolny pas (`y = 1686..1844`) pełnym kryjącym tłem ramki (100% krycia) i zachowaj **`36 px` marginesu od dolnej krawędzi (`y ≤ 1808`)** oraz min. `10 px` oddechu od dołu 3. zdjęcia (`y ≥ 1696`).

### 3.3. KRYTYCZNE OSTRZEŻENIE DTP: Minimalny rozmiar okienek na zdjęcia

> **NIE ZMNIEJSZAJ prześwitu okienek poniżej `480 × 460 px`!**

Fizyczna szerokość gotowego paska po rozcięciu to zaledwie **5 cm (`50 mm`)**, a pojedynczy slot zdjęcia `548 × 534 px` ma po wydruku wymiar **`46,4 × 45,2 mm`**.
- Jeśli ozdobna ramka lub kwiaty wejdą głęboko do wnętrza slotu i zmniejszą przezroczyste okno poniżej **`480 × 460 px`** (`~40,6 × 38,9 mm`), **twarze 3–4 gości na zdjęciu grupowym staną się za małe i nieczytelne**.
- **Bezpieczny margines dekoracji wchodzącej w kadr:** optymalnie `0–16 px` (cienka złota linia `3–4 px` na obrysie slotu), absolutne maksimum to `34 px` z lewej/prawej i `37 px` z góry/dołu (`548 - 68 = 480 px`, `534 - 74 = 460 px`).
- Zaokrąglenia narożników okien (jeśli stosowane): promień max `16–24 px`.

### 3.4. Schemat wymiarowy `strips_2x6` (`1240 × 1844 px`)

```text
  x=0  36         584 620 656        1204 1240
y=0 +---+-----------+--|--+-----------+---+
    |   |  SPAD 36  |  |  |  SPAD 36  |   |
 36 +---+===========+  |  +===========+---+
    |   || SLOT 1  ||  |  || SLOT 1  ||   |  y = 36..570
    |   || 548×534 ||  N  || 548×534 ||   |  (min. prześwit 480×460)
570 +---+===========+  Ó  +===========+---+
594 +---+===========+  Ż  +===========+---+  gap = 24 px (570..594)
    |   || SLOT 2  ||  |  || SLOT 2  ||   |  y = 594..1128
    |   || 548×534 || 620 || 548×534 ||   |
1128+---+===========+  p  +===========+---+
1152+---+===========+  x  +===========+---+  gap = 24 px (1128..1152)
    |   || SLOT 3  ||  |  || SLOT 3  ||   |  y = 1152..1686
    |   || 548×534 ||  |  || 548×534 ||   |
1686+---+===========+  |  +===========+---+
    |   |  STOPKA   |  |  |  STOPKA   |   |  y = 1696..1808 (h = 112 px)
    |   | Imię & Im |  |  | Imię & Im |   |  środki: x = 310 i x = 930
1808+---+-----------+  |  +-----------+---+  <- granica SAFE_MARGIN (36 px)
    |   |  SPAD 36  |  |  |  SPAD 36  |   |
1844+---+-----------+--|--+-----------+---+
                  584..656
            STREFA ZAKAZANA (±36 px)
```

---

## 4. Checklist eksportu DTP (sprawdź przed przekazaniem pliku)

- [ ] **Rozmiar pikseli:** dokładnie **`1240 × 1844 px`** (sprawdź w `Obraz → Rozmiar obrazu`, bez ułamków pikseli).
- [ ] **Rozdzielczość metadanych:** ustawiona na **`300 DPI`** (`300 px/cal`).
- [ ] **Format i profil:** **PNG-24** (RGB 8-bit + pełny kanał alfa), przestrzeń **`sRGB`** (nie CMYK, nie PNG-8, nie JPEG).
- [ ] **Puste okna na zdjęcia (`alpha = 0%`):** podłożona tymczasowa warstwa testowa w kolorze jaskrawej magenty lub `#0E1729` potwierdza **zero białego/kremowego wypełnienia** oraz brak półprzezroczystych mgiełek wewnątrz okienek (po sprawdzeniu usuń warstwę testową!).
- [ ] **Spad dociągnięty do krawędzi:** tło nakładki sięga `x = 0..1240` i `y = 0..1844` bez białych pasków 1–2 px na obrzeżach.
- [ ] **Strefa bezpieczna (`36 px`):** wszystkie napisy, inicjały i cienkie ramki mieszczą się w `x = 36..1204`, `y = 36..1808`.
- [ ] **Dla pasków `5 × 15` (`CUT_2INCH`):**
  - [ ] Strefa noża **`x = 584..656 px`** jest całkowicie wolna od napisów i krawędzi okien.
  - [ ] Prawy pasek jest identyczną kopią lewego przesuniętą o **`+620 px`** (nie odbiciem lustrzanym).
  - [ ] Prześwit każdego z 6 okienek ma co najmniej **`480 × 460 px`**.
  - [ ] Tekst w stopce mieści się w `y = 1696..1808` (min. `36 px` nad dolną krawędzią).
- [ ] **Minimalna grubość linii:** wszystkie kreski, obrysy i detale mają **`≥ 3 px`** (`≥ 0,25 mm` @ 300 DPI) — cieńsze linie 1 px mogą zanikać w druku termosublimacyjnym.
- [ ] **Minimalny rozmiar fontu:** **`≥ 24 px`** @ 300 DPI dla drobnych napisów (data, miasto), zalecane **`32–48 px`** dla imion na paskach `5 × 15` oraz **`48–72 px`** dla portretu `10 × 15`. Unikaj fontów typu *Hairline / UltraLight* w jasnym kolorze na ciemnym tle.
- [ ] **Czytelne nazewnictwo pliku:** np. `kasia-tomek_10x15_1240x1844.png` oraz `kasia-tomek_2x6_1240x1844.png`.
