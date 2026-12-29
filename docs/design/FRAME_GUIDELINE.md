# Przewodnik DTP — Ramki i nakładki weselne PNG (MagicPhotobooth)

> **Dla kogo:** Operator fotobudki oraz grafik/designer przygotowujący nakładki weselne (**PNG-24 z kanałem alfa**) pod drukarkę termosublimacyjną **DNP DS-RX1HS** (bezpośredni druk `DS-RX1` / `ADR-0004`) oraz kompozytor **MagicPhotobooth**.
>
> Wszystkie współrzędne w tym dokumencie odpowiadają **co do piksela** geometrii kompozytora przy **`300 DPI`** (`1 px = 0,08467 mm`, metadane `pHYs = 11811 px/m`).

---

## Parametry bazowe druku DNP DS-RX1HS (300 DPI)

| Parametr | Wartość (`px`) | Wartość (`mm` @ 300 DPI) | Znaczenie produkcyjne |
| :--- | :--- | :--- | :--- |
| **Rozdzielczość** | `300 DPI` (`11811 px/m`) | — | Wymagane metadane `pHYs = 300 DPI`. |
| **Przestrzeń barwna** | **`sRGB` (8 bit/kanał)** | — | **Nie eksportować w CMYK ani Adobe RGB.** |
| **Format pliku** | **`PNG-24` + alfa** | — | Okna na zdjęcia muszą mieć **`alpha = 0` (0% krycia)**. |
| **Spad zewnętrzny (`OUTER_BLEED`)** | `24 px` z każdej strony | `2,03 mm` | Fizycznie obcinane przez DNP przy druku bezmarginesowym — ciągnij tło do samej krawędzi, zero napisów. |
| **Margines widoczny (`VISIBLE_MARGIN`)** | `32 px` | `2,71 mm` | Ident. widoczna ramka ze wszystkich 4 stron gotowego wydruku po cięciu. |
| **Strefa bezpieczna od krawędzi zewnętrznej (`SAFE_MARGIN`)** | `56 px` (`24 + 32 px`) | `4,74 mm` | Bezpieczna granica dla wszystkich okien zdjęć, tekstów, dat i ornamentów. |
| **Paleta marki (opcjonalnie)** | `#0E1729`, `#D6BA73`, `#DFC88A`, `#F1EFEA` | — | Midnight Navy + Champagne Gold + font `Lora` (styl *Editorial Atelier*). |

---

## 1. Paski 2×6 (`1240 × 1844 px` @ 300 DPI · `104,99 × 156,13 mm`)

- **Cięcie gilotyną:** nóż tnie arkusz pionowo w linii **`x = 620 px`** (`52,49 mm`), bez żadnego spadu na ostrzu (**`0 px` obcięcia na nożu**).
- **Gotowy fizyczny pasek po spadzie i cięciu:** **`596 × 1796 px`** (`50,46 × 152,06 mm`).
- **Asymetryczna kompensacja spadu (`+596 px`):**
  - Lewy pasek traci `24 px` po stronie LEWEJ i `0 px` przy nożu (`x = 620`). Okna i grafika lewego paska mieszczą się w **`x = 56 .. 588 px`** (szer. **`532 px` / `45,04 mm`**, wizualny środek po spadzie: **`x = 322 px`**).
  - Prawy pasek traci `0 px` przy nożu (`x = 620`) i `24 px` po stronie PRAWEJ. Prawy pasek to **identyczna kopia lewego przesunięta o `+596 px` w osi X** (NIE `+620 px` i NIE odbicie lustrzane!) — okna i grafika mieszczą się w **`x = 652 .. 1184 px`** (szer. **`532 px` / `45,04 mm`**, wizualny środek po spadzie: **`x = 918 px`**).
  - Pas wokół noża gilotyny (`x = 588 .. 652 px`, szer. `64 px` / `5,42 mm`) zapewnia równe `32 px` (`2,71 mm`) marginesu przy krawędzi cięcia dla obu pasków.
- **Jednolity moduł zdjęcia i odstępów:**
  - Każde z 3 okien zdjęcia ma wymiar **`532 × 418 px`** (`45,04 × 35,39 mm`, proporcja `1,273:1`).
  - Przerwa pionowa między sąsiednimi polami (`STRIP_GAP_PX`): **`20 px`** (`1,69 mm`).
  - Łączna wysokość bezpieczna w pionie (`y = 56 .. 1788 px`): `1732 px` (`146,64 mm`) = `4 × 418 px + 3 × 20 px` — **3 zdjęcia + 1 pełny kafelek graficzny** (lub 2 połówki góra + dół w wariancie `Środek`).

---

### 1.1. Justowanie `Zdjęcia góra` (`top`) — grafika i napisy na dole

> Wzorzec referencyjny w aplikacji: `public/frames/mock-wedding-2x6-top.png` (oraz alias `public/frames/mock-wedding-2x6.png`).

| Obszar / Element | Pasek | `x` (`px`) | `y` (`px`) | Wymiar (`px`) | Wymiar (`mm`) | Środek X (`px`) | Rola w PNG |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Okno 1 (zdjęcie 1)** | Lewy | `56 .. 588` | `56 .. 474` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa 1–2* | Lewy | `56 .. 588` | `474 .. 494` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / ramka |
| **Okno 2 (zdjęcie 2)** | Lewy | `56 .. 588` | `494 .. 912` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa 2–3* | Lewy | `56 .. 588` | `912 .. 932` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / ramka |
| **Okno 3 (zdjęcie 3)** | Lewy | `56 .. 588` | `932 .. 1350` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa przed stopką* | Lewy | `56 .. 588` | `1350 .. 1370` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / margines |
| **Kafelek graficzny (dół)** | Lewy | `56 .. 588` | **`1370 .. 1788`** | **`532 × 418`** | **`45,04 × 35,39`** | **`322`** | Imiona, data, monogram, logo |
| **Pas noża gilotyny (`x = 620`)** | Środek | `588 .. 652` | `0 .. 1844` | `64 × 1844` | `5,42 × 156,13` | `620` | Tylko tło, zero napisów |
| **Okno 1 (zdjęcie 1)** | Prawy | `652 .. 1184` | `56 .. 474` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Okno 2 (zdjęcie 2)** | Prawy | `652 .. 1184` | `494 .. 912` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Okno 3 (zdjęcie 3)** | Prawy | `652 .. 1184` | `932 .. 1350` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Kafelek graficzny (dół)** | Prawy | `652 .. 1184` | **`1370 .. 1788`** | **`532 × 418`** | **`45,04 × 35,39`** | **`918`** | Kopia lewego `+596 px` |

---

### 1.2. Justowanie `Środek` (`center`) — grafika u góry i na dole

> Wzorzec referencyjny w aplikacji: `public/frames/mock-wedding-2x6-center.png`.

| Obszar / Element | Pasek | `x` (`px`) | `y` (`px`) | Wymiar (`px`) | Wymiar (`mm`) | Środek X (`px`) | Rola w PNG |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Nagłówek graficzny (góra)** | Lewy | `56 .. 588` | **`56 .. 255`** | **`532 × 199`** | **`45,04 × 16,85`** | **`322`** | Tytuł / imiona pary młodej |
| *Przerwa górna* | Lewy | `56 .. 588` | `255 .. 275` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / margines |
| **Okno 1 (zdjęcie 1)** | Lewy | `56 .. 588` | `275 .. 693` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa 1–2* | Lewy | `56 .. 588` | `693 .. 713` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / ramka |
| **Okno 2 (zdjęcie 2)** | Lewy | `56 .. 588` | `713 .. 1131` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa 2–3* | Lewy | `56 .. 588` | `1131 .. 1151` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / ramka |
| **Okno 3 (zdjęcie 3)** | Lewy | `56 .. 588` | `1151 .. 1569` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa dolna* | Lewy | `56 .. 588` | `1569 .. 1589` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / margines |
| **Stopka graficzna (dół)** | Lewy | `56 .. 588` | **`1589 .. 1788`** | **`532 × 199`** | **`45,04 × 16,85`** | **`322`** | Data, monogram, podziękowanie |
| **Pas noża gilotyny (`x = 620`)** | Środek | `588 .. 652` | `0 .. 1844` | `64 × 1844` | `5,42 × 156,13` | `620` | Tylko tło, zero napisów |
| **Nagłówek graficzny (góra)** | Prawy | `652 .. 1184` | **`56 .. 255`** | **`532 × 199`** | **`45,04 × 16,85`** | **`918`** | Kopia lewego `+596 px` |
| **Okno 1 (zdjęcie 1)** | Prawy | `652 .. 1184` | `275 .. 693` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Okno 2 (zdjęcie 2)** | Prawy | `652 .. 1184` | `713 .. 1131` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Okno 3 (zdjęcie 3)** | Prawy | `652 .. 1184` | `1151 .. 1569` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Stopka graficzna (dół)** | Prawy | `652 .. 1184` | **`1589 .. 1788`** | **`532 × 199`** | **`45,04 × 16,85`** | **`918`** | Kopia lewego `+596 px` |

---

### 1.3. Justowanie `Zdjęcia dół` (`bottom`) — grafika i napisy u góry

> Wzorzec referencyjny w aplikacji: `public/frames/mock-wedding-2x6-bottom.png`.

| Obszar / Element | Pasek | `x` (`px`) | `y` (`px`) | Wymiar (`px`) | Wymiar (`mm`) | Środek X (`px`) | Rola w PNG |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Kafelek graficzny (góra)** | Lewy | `56 .. 588` | **`56 .. 474`** | **`532 × 418`** | **`45,04 × 35,39`** | **`322`** | Winieta otwierająca, imiona, monogram |
| *Przerwa po nagłówku* | Lewy | `56 .. 588` | `474 .. 494` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / margines |
| **Okno 1 (zdjęcie 1)** | Lewy | `56 .. 588` | `494 .. 912` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa 1–2* | Lewy | `56 .. 588` | `912 .. 932` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / ramka |
| **Okno 2 (zdjęcie 2)** | Lewy | `56 .. 588` | `932 .. 1350` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| *Przerwa 2–3* | Lewy | `56 .. 588` | `1350 .. 1370` | `532 × 20` | `45,04 × 1,69` | `322` | Tło / ramka |
| **Okno 3 (zdjęcie 3)** | Lewy | `56 .. 588` | `1370 .. 1788` | `532 × 418` | `45,04 × 35,39` | `322` | **Wyciąć `alpha = 0`** |
| **Pas noża gilotyny (`x = 620`)** | Środek | `588 .. 652` | `0 .. 1844` | `64 × 1844` | `5,42 × 156,13` | `620` | Tylko tło, zero napisów |
| **Kafelek graficzny (góra)** | Prawy | `652 .. 1184` | **`56 .. 474`** | **`532 × 418`** | **`45,04 × 35,39`** | **`918`** | Kopia lewego `+596 px` |
| **Okno 1 (zdjęcie 1)** | Prawy | `652 .. 1184` | `494 .. 912` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Okno 2 (zdjęcie 2)** | Prawy | `652 .. 1184` | `932 .. 1350` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |
| **Okno 3 (zdjęcie 3)** | Prawy | `652 .. 1184` | `1370 .. 1788` | `532 × 418` | `45,04 × 35,39` | `918` | **Wyciąć `alpha = 0`** |

---

## 2. Panorama 10×15 (`1844 × 1240 px` @ 300 DPI · `156,13 × 104,99 mm`)

> Wzorzec referencyjny w aplikacji: `public/frames/mock-wedding-4x6.png`.

- **Orientacja:** pozioma (`portrait_4x6` — zgodna z matrycą 3:2 aparatu Canon EOS 1300D).
- **Cięcie gilotyną:** **BRAK** (`TFSM+0x78 = 0`).
- **Liczba zdjęć:** 1 pełne zdjęcie wypełniające całe płótno `0..1844 × 0..1240` pod nakładką PNG.

| Obszar / Element | `x` (`px`) | `y` (`px`) | Wymiar (`px`) | Wymiar (`mm` @ 300 DPI) | Rola w PNG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Całe płótno (full-bleed)** | `0 .. 1844` | `0 .. 1240` | `1844 × 1240` | `156,13 × 104,99` | Pełny rozmiar pliku PNG wysyłanego do kompozytora. |
| **Spad zewnętrzny (4 krawędzie)** | `0..24` i `1820..1844` | `0..24` i `1216..1240` | `24 px` po obwodzie | `2,03 mm` | Obcinany przez DNP — wyłącznie pełne tło, zero napisów. |
| **Widoczny margines ramki** | `24..56` i `1788..1820` | `24..56` i `1184..1216` | `32 px` po obwodzie | `2,71 mm` | Symetryczna widoczna ramka na gotowej odbitce. |
| **Cała strefa bezpieczna** | **`56 .. 1788`** | **`56 .. 1184`** | **`1732 × 1128`** | **`146,64 × 95,50`** | Obszar gwarantowany na gotowym wydruku (zero ryzyka obcięcia). |
| **Rekomendowane okno na zdjęcie** | **`56 .. 1788`** | **`56 .. 1084`** | **`1732 × 1028`** | **`146,64 × 87,04`** | **Wyciąć `alpha = 0`**; cienki złoty obrys rysować ściśle na zewnątrz okna. |
| **Dolna stopka (imiona i data)** | **`56 .. 1788`** *(śr. `x = 922`)* | **`1084 .. 1184`** | **`1732 × 100`** | **`146,64 × 8,47`** | Bezpieczna przestrzeń na typografię i akcenty botaniczne. |

---

## 3. Zasady eksportu PNG i podgląd na żywo (Live View WYSIWYG)

### 3.1. Wymóg `alpha = 0` w oknach zdjęć (bez półprzezroczystych winiet)
- Każdy piksel wewnątrz okna przeznaczonego na fotografię musi mieć **dokładnie `alpha = 0`** (0% krycia).
- **Nie dodawaj** półprzezroczystych mgiełek, cieni wewnętrznych (*inner glow / drop shadow*) ani półprzezroczystych winiet zachodzących na wnętrze okna — psują kontrast skóry i tworzą ciemną poświatę na twarzach gości.
- Złote ramki obrysowujące okna rysuj **ściśle na zewnątrz** prostokąta okna (np. stroke `4 px` odsunięty o `2 px` na zewnątrz krawędzi), a gałązki botaniczne i napisy zamykaj wyłącznie w strefach graficznych poza oknami.

### 3.2. Jak działa Live View WYSIWYG z aktywną ramką PNG?
Podczas odliczania przed zdjęciem ekran **Live View** automatycznie analizuje kanał alfa wgranej ramki PNG dla aktualnie wybranego okna (lub pełnej panoramy `10×15`):
- Wszystkie piksele ramki o kryciu **`alpha >= 50%`** (`>= 128 / 255`) są wyświetlane na żywo nad obrazem z aparatu wraz z **ciemną półprzezroczystą matówką kadru**, precyzyjnie pokazując gościom, gdzie zaczyna się tło, napis lub dolna stopka ramki.
- Dzięki temu goście widzą dokładną granicę okna w czasie rzeczywistym, naturalnie ustawiają głowy w czystej strefie `alpha = 0` i **nigdy nie mają uciętych twarzy ani głów zasłoniętych przez napisy**.
- Jeśli w ramce użyjesz miękkich rozmytych przejść (`alpha 10–49%`), granica matówki na Live View będzie mniej wyraźna — dlatego ostre, czyste krawędzie okien (`alpha = 0` wewnątrz, `alpha = 255` na zewnątrz) gwarantują najlepszy efekt WYSIWYG zarówno na ekranie, jak i na papierze DNP.

### 3.3. Checklist przed wgraniem ramki w Panelu Operatora
- [ ] **Dokładny rozmiar pikseli:** `1240 × 1844 px` (`2×6`) albo `1844 × 1240 px` (`10×15`), **`300 DPI` (`11811 px/m`)**, **PNG-24 sRGB**.
- [ ] **100% przezroczyste okna (`alpha = 0`):** zero pikseli `alpha > 0` wewnątrz okien zdjęć (brak mgiełek, cieni i liści wchodzących na twarze).
- [ ] **Wariant justowania dobrany do ramki `2×6`:** wybrany w Panelu Operatora tryb (`Zdjęcia góra` / `Środek` / `Zdjęcia dół`) zgadza się ze współrzędnymi okien wyciętych w pliku PNG.
- [ ] **Pełny spad `24 px` (`2,03 mm`):** tło dociągnięte do `0..1240 / 0..1844` bez 1-pikselowych białych krawędzi.
- [ ] **Symetria pasków (`+596 px`):** prawy pasek jest kopią lewego przesuniętą dokładnie o `+596 px` (środki `x = 322` i `x = 918`), a pas noża `588..652 px` nie zawiera tekstu.
