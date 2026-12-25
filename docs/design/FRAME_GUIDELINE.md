# Specyfikacja DTP — Ramki i nakładki weselne PNG (MagicPhotobooth)

> **Przeznaczenie:** Instrukcja produkcyjna dla grafika / designera przygotowującego weselne nakładki graficzne (**PNG-24 z przezroczystością**) pod drukarkę termosublimacyjną **DNP DS-RX1HS** (bezpośredni druk `DS-RX1` / `ADR-0004`) oraz kompozytor **MagicPhotobooth** (`src/domain/compositor.ts`).
>
> Wszystkie współrzędne poniżej pochodzą **co do piksela** z kodu produkcyjnego kompozytora z **asymetryczną kompensacją fizycznego spadu (overbleed) DNP DS-RX1HS**:
> - `OUTER_BLEED_X_PX = 24 px`, `OUTER_BLEED_Y_PX = 24 px` (`~2,0 mm` @ 300 DPI — dokładnie tyle DNP obcina z 4 zewnętrznych krawędzi arkusza `1240×1844` / `1844×1240`),
> - `VISIBLE_MARGIN_PX = 32 px` (`~2,7 mm` @ 300 DPI — identyczny widoczny margines ze wszystkich 4 stron gotowego wydruku po cięciu),
> - `SAFE_MARGIN_PX = 56 px` (`24 px` spad zewnętrzny + `32 px` widoczna ramka),
> - `STRIP_CUT_X_PX = 620 px` (**0 px spadu na nożu gilotyny!**), `STRIP_GAP_PX = 24 px`, `STRIP_FOOTER_HEIGHT_PX = 124 px`.

---

## 1. Dlaczego spad zewnętrzny (`24 px`) i środek (`0 px`) są asymetryczne?

Drukarka **DNP DS-RX1HS** drukuje bez białych ramek metodą *borderless overbleed*: wysłany obraz ma wymiar `1240 × 1844 px` (lub poziomo `1844 × 1240 px`), natomiast fizyczny papier `4 × 6"` mieści `1200 × 1800 px` @ 300 DPI:
- **4 krawędzie zewnętrzne arkusza** (lewa, prawa, góra, dół) tracą fizycznie **`~24 px` (`~2,0 mm`)** podczas druku bezmarginesowego.
- **Środkowy nóż gilotyny (`x = 620 px`)** w trybie `2× 5×15` nie ma spadu (**`0 px` obcięcia**).

Gdyby marginesy na zewnątrz i przy nożu były równe (`36 px` vs `36 px`), gotowy rozcięty pasek miałby cienką ~1 mm ramkę na zewnątrz i grubą ~3 mm ramkę przy nożu. Kompensacja w kompozytorze daje **`56 px`** od krawędzi zewnętrznych i **`32 px`** od linii noża `x = 620 px`, dzięki czemu po wydruku i cięciu oba paski mają **identyczne `32 px` (`~2,7 mm`) marginesy z każdej strony** i idealnie wyśrodkowaną stopkę!

| Parametr | Wymagana wartość | Uwagi DTP / drukarka DNP DS-RX1HS |
| :--- | :--- | :--- |
| **Rozdzielczość** | **`300 DPI`** (`11811 px/m`) | Metadane `pHYs` w PNG = `300 DPI`. |
| **Przestrzeń barwna** | **`sRGB`** (8 bit/kanał) | **Nie wysyłać w CMYK ani Adobe RGB.** DNP oczekuje `sRGB IEC61966-2.1`. |
| **Format pliku** | **`PNG-24` + kanał alfa** | Okna na zdjęcia muszą mieć **0% krycia (`alpha = 0`)**. |
| **Spad zewnętrzny (`OUTER_BLEED`)** | **`24 px`** (`~2,0 mm`) | Z każdej z 4 zewnętrznych krawędzi płótna — tylko tło/kolor, zero tekstów i cienkich ramek. |
| **Strefa bezpieczna od krawędzi zewnętrznej** | **`56 px`** (`24 + 32 px`) | Granica dla tekstów, dat, monogramów i złotych obrysów. |
| **Paleta marki (opcjonalnie)** | Midnight Navy `#0E1729`, Champagne Gold `#D6BA73` / `#DFC88A`, Kość słoniowa `#F1EFEA`, font `Lora` | Spójna ze stylem **Editorial Atelier** fotobudki Magiczny Moment. |

---

## 2. Scenariusz 1: Poziome zdjęcie `15 × 10 cm` (`portrait_4x6`)

- **Płótno:** **`1844 × 1240 px`** @ 300 DPI (poziom — zgodne z matrycą 3:2 Canon EOS 1300D, zero obcinania głów!).
- **Cięcie gilotyną:** **BRAK** (`cutLineX = null`, `TFSM+0x78 = 0`).
- **Liczba ujęć:** 1 pełne zdjęcie wypełniające `0..1844 × 0..1240` pod nakładką PNG.

### 2.1. Dokładne współrzędne `15 × 10 cm` (`1844 × 1240 px`)

| Obszar | `x` (od–do) | `y` (od–do) | Szerokość × Wysokość | Rola |
| :--- | :--- | :--- | :--- | :--- |
| **Całe płótno / kadr zdjęcia** | `0 .. 1844` | `0 .. 1240` | `1844 × 1240 px` | Zdjęcie wypełnia 100% arkusza pod nakładką PNG. |
| **Spad zewnętrzny (obcinany przez DNP)** | `0..24` i `1820..1844` | `0..24` i `1216..1240` | `24 px` z każdej strony | Tylko pełne tło (full-bleed). Zero napisów! |
| **Widoczny margines ramki (`32 px`)** | `24..56` i `1788..1820` | `24..56` i `1184..1216` | `32 px` (`~2,7 mm`) | Jednolita symetryczna ramka na gotowym wydruku. |
| **Okno na zdjęcie (`alpha = 0`)** | **`56 .. 1788`** | **`56 .. 1084`** | **`1732 × 1028 px`** | Przezroczysty prześwit pod fotografię + opcjonalny obrys na zewnątrz okna. |
| **Dolna stopka (imiona i data)** | **`56 .. 1788`** (środek `x = 922`) | **`1084 .. 1184`** | **`1732 × 100 px`** | Bezpieczna przestrzeń na typografię (`56 px` zapasu od dolnej krawędzi pliku = `32 px` po spadzie!). |

---

## 3. Scenariusz 2: Dwa paski `5 × 15 cm` (`strips_2x6` · `CUT_2INCH`)

- **Płótno:** **`1240 × 1844 px`** @ 300 DPI (pion).
- **Cięcie gilotyną:** automatyczne cięcie w linii **`x = 620 px`** (`TFSM+0x78 = 1`) na dwa identyczne fizyczne paski **`596 × 1796 px`** widocznego obszaru (`~50,5 × 152,1 mm`).
- **WAŻNA ZASADA DUPLIKACJI Z KOMPENSACJĄ SPADU:**
  - Prawy pasek jest **identyczną kopią lewego przesuniętą o `+596 px` w osi X** (NIE `+620 px` i NIE odbicie lustrzane!).
  - Dlaczego `+596 px`? Ponieważ lewy pasek ma `24 px` spadu po LEWEJ i `0 px` przy nożu (`56..588`), a prawy ma `0 px` przy nożu i `24 px` spadu po PRAWEJ (`652..1184`). Po obcięciu `24 px` spadu zewnętrznego i rozcięciu w `x = 620 px` oba paski są **co do piksela identyczne** (`32 px` marginesu z lewej i prawej, środek tekstu `298 px` = połowa z `596 px`).

### 3.1. Dokładne współrzędne 6 slotów i stopek (`532 × 520 px`, reszta pionowa = `0 px`)

| Element | Pasek | `x` (od–do) | `y` (od–do) | Szerokość × Wysokość | Środek X (po spadzie) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Zdjęcie 1 (`shotIndex: 0`)** | **Lewy** | `56 .. 588` | `56 .. 576` | **`532 × 520 px`** | `322 px` |
| *Przerwa 1–2 (`STRIP_GAP_PX`)* | *Lewy* | `56 .. 588` | `576 .. 600` | `532 × 24 px` | `322 px` |
| **Zdjęcie 2 (`shotIndex: 1`)** | **Lewy** | `56 .. 588` | `600 .. 1120` | **`532 × 520 px`** | `322 px` |
| *Przerwa 2–3 (`STRIP_GAP_PX`)* | *Lewy* | `56 .. 588` | `1120 .. 1144` | `532 × 24 px` | `322 px` |
| **Zdjęcie 3 (`shotIndex: 2`)** | **Lewy** | `56 .. 588` | `1144 .. 1664` | **`532 × 520 px`** | `322 px` |
| **Dolna stopka (strefa bezpieczna)** | **Lewy** | `56 .. 588` | **`1664 .. 1788`** | **`532 × 124 px`** | **`322 px`** |
| **Strefa noża gilotyny (`±32 px`)** | **Środek** | **`588 .. 652`** *(cięcie: `x = 620`)* | `0 .. 1844` | **`64 × 1844 px`** | `620 px` |
| **Zdjęcie 1 (`shotIndex: 0`)** | **Prawy** | `652 .. 1184` | `56 .. 576` | **`532 × 520 px`** | `918 px` |
| *Przerwa 1–2 (`STRIP_GAP_PX`)* | *Prawy* | `652 .. 1184` | `576 .. 600` | `532 × 24 px` | `918 px` |
| **Zdjęcie 2 (`shotIndex: 1`)** | **Prawy** | `652 .. 1184` | `600 .. 1120` | **`532 × 520 px`** | `918 px` |
| *Przerwa 2–3 (`STRIP_GAP_PX`)* | *Prawy* | `652 .. 1184` | `1120 .. 1144` | `532 × 24 px` | `918 px` |
| **Zdjęcie 3 (`shotIndex: 2`)** | **Prawy** | `652 .. 1184` | `1144 .. 1664` | **`532 × 520 px`** | `918 px` |
| **Dolna stopka (strefa bezpieczna)** | **Prawy** | `652 .. 1184` | **`1664 .. 1788`** | **`532 × 124 px`** | **`918 px`** |

> **Weryfikacja symetrii po wydruku i rozcięciu:**
> - **Lewy pasek** (`24..620 × 24..1820`): lewy margines `56 - 24 = 32 px`, prawy `620 - 588 = 32 px`, górny `56 - 24 = 32 px`, dolny pod stopką `1820 - 1788 = 32 px`, środek napisu `322 - 24 = 298 px` (`596 / 2`).
> - **Prawy pasek** (`620..1216 × 24..1820`): lewy margines `652 - 620 = 32 px`, prawy `1216 - 1184 = 32 px`, górny `56 - 24 = 32 px`, dolny pod stopką `1820 - 1788 = 32 px`, środek napisu `918 - 620 = 298 px` (`596 / 2`).

### 3.2. Schemat wymiarowy `strips_2x6` (`1240 × 1844 px`)

```text
  x=0 24  56         588 620 652        1184 1216 1240
y=0 +--+---+-----------+--|--+-----------+---+--+
    |  |   | SPAD 24   |  |  | SPAD 24   |   |  |  <- obcinane przez DNP
 24 +..+---+-----------+--|--+-----------+---+..+  <- fizyczna krawędź papieru
 56 +..+---+===========+  |  +===========+---+..+  <- 32 px widocznej ramki
    |  |32 || SLOT 1  ||32|32|| SLOT 1  || 32|  |  y = 56..576
    |  |px || 532×520 ||px|px|| 532×520 || px|  |
576 +..+---+===========+  N  +===========+---+..+
600 +..+---+===========+  Ó  +===========+---+..+  gap = 24 px
    |  |   || SLOT 2  ||  Ż  || SLOT 2  ||   |  |  y = 600..1120
    |  |   || 532×520 ||620px|| 532×520 ||   |  |
1120+..+---+===========+  |  +===========+---+..+
1144+..+---+===========+  |  +===========+---+..+  gap = 24 px
    |  |   || SLOT 3  ||  |  || SLOT 3  ||   |  |  y = 1144..1664
    |  |   || 532×520 ||  |  || 532×520 ||   |  |
1664+..+---+===========+  |  +===========+---+..+
    |  |   |  STOPKA   |  |  |  STOPKA   |   |  |  y = 1664..1788 (h = 124 px)
    |  |   | śr. x=322 |  |  | śr. x=918 |   |  |
1788+..+---+-----------+--|--+-----------+---+..+  <- 32 px widocznej ramki dolnej
1820+..+---+-----------+--|--+-----------+---+..+  <- fizyczna krawędź papieru
1844+--+---+-----------+--|--+-----------+---+--+  <- dolny spad 24 px
```

---

## 4. Checklist eksportu DTP

- [ ] **Rozmiar pikseli:** `1844 × 1240 px` (15×10 poziom) albo `1240 × 1844 px` (2× 5×15 pion), dokładnie **`300 DPI`**, **PNG-24 sRGB**.
- [ ] **Puste okna (`alpha = 0%`):** brak półprzezroczystych mgiełek w oknach; złote ramki rysowane na zewnątrz krawędzi okna (`stroke-width >= 3 px`).
- [ ] **Spad `24 px` dociągnięty do krawędzi:** tło sięga `0..1240 / 0..1844` bez białych pasków 1–2 px.
- [ ] **Strefa bezpieczna (`56 px` od zewnątrz, `32 px` od noża `x = 620`):** zero tekstów i ornamentów w pasie spadu i w pasie cięcia `588..652 px`.
- [ ] **Przesunięcie prawego paska = `+596 px`:** lewy `x = 56..588` (środek `322`), prawy `x = 652..1184` (środek `918`).
- [ ] **Minimalny prześwit okienka paska:** `>= 480 × 460 px` (optymalnie pełne `532 × 520 px`).
