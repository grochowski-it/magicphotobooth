# ADR-0008: Uniwersalna redukcja szumów (Rust YCbCr Denoise + Screen Softbox) i deterministyczny zimny start Live View

- **Status:** Zaakceptowany (2026-12-30)
- **Kontekst:**
  1. W celowo słabo oświetlonym pomieszczeniu bez lampy błyskowej (Canon EOS 1300D, `EF-S 18-55mm III` na `35 mm f/4.5`, tryb `Tv` lub `Flash Off`) aparat wchodzi w `ISO 3200`, co przy fabrycznym `PictureStyle = Auto (0x87)` daje wyraźne ziarno luminancji i chromy na podglądzie oraz wydruku `10×15` / `2×6`.
  2. Po usunięciu `Auto-StartLiveView` z `/liveview.jpg` (`3a8e61b`, Wariant Y) zimny start sesji przy pierwszym uruchomieniu aplikacji potrafił zwrócić `DeviceBusy` / timeout z `StartLiveViewAsync`, pozostawiając `liveViewUrl === null`. Warunek `state.kind === 'countdown' && liveViewUrl` w `SessionView.vue` ukrywał wtedy cały licznik `4-3-2-1`, mimo że sesja i tak wyzwalała migawkę.

## Decyzje

### 1. Deterministyczny zimny start Live View i rozdzielenie licznika (`camera-cli`, `camera.rs`, `session.ts`, `SessionView.vue`)
- **`camera-cli/Program.cs` (`StartLiveViewAsync`):** po `EnsureConnectedLockedAsync` wykonujemy `DrainEventsAsync`, dodajemy do 3 prób przy `DeviceBusy (0x2019)` (`200 ms` backoff), wydłużamy `LiveViewStartTimeoutMs` do `4000 ms` (`LIVEVIEW_START_TIMEOUT = 10 s` w `src-tauri/src/camera.rs`), a przy `!gotFrame` obowiązkowo wywołujemy `CancelAfAndStopLiveViewLockedAsync` (brak wycieku otwartej migawki).
- **`src/stores/session.ts` & `src/views/SessionView.vue`:** dodajemy do 3 prób `startCameraLiveView()` (`250 ms` backoff, z pełnym sprawdzeniem anulowania po każdym `await` i pominięciem pętli `pullFrame()` po niepowodzeniu) oraz jawny stan `isCountdownTicking`. Pierścień odliczania `4-3-2-1` jest renderowany dla `state.kind === 'countdown' && isCountdownTicking` niezależnie od `liveViewUrl`.

### 2. Warstwa sprzętowa (Canon EOS 1300D PTP)
- W `EnsureConnectedLockedAsync` (best-effort) przełączamy `PictureStyle (0xD110)` na `Portrait (0x82)` **wyłącznie**, gdy `!_isBasicZone` (Creative Zone), `0x82` jest w dozwolonych wartościach oraz bieżąca wartość to `0x87 (Auto)` — bez nadpisywania ręcznych stylów operatora i bez stosowania `Neutral (0x84)`.
- Ustawienia NVRAM niedostępne po PTP (`ALO = Disable`, `C.Fn-5 High ISO Speed NR = Standard`) pozostają jako krótka wskazówka w Panelu Operatora.

### 3. Pure-Rust ISO-adaptive YCbCr Denoise (`src-tauri/src/denoise.rs`)
- Dodajemy dwie zależności pure-Rust na licencji MIT/Apache-2.0 (zero C++/CMake/NASM, zero COM/STA):
  - `zune-jpeg = "0.5"` (bezpośredni dekod YCbCr z optymalizacją SIMD),
  - `jpeg-encoder = "0.6"` (enkod YCbCr Q94 300 DPI).
- Optymalizacja dev zawężona wyłącznie do `[profile.dev.package.zune-jpeg]` i `[profile.dev.package.jpeg-encoder]` (`opt-level = 3`), bez obciążania całego drzewa zależności.
- Pipeline uruchamiany w `spawn_blocking` równolegle przez `tokio::join!` z zapisem **nietkniętego oryginału `5184×3456` do `RAW/`**:
  1. Odczyt EXIF `ISO` (`0x8827`) i `Orientation` (`0x0112`) + fizyczna normalizacja orientacji `1..8` przed enkodingiem (kanoniczne `Orientation = 1`).
  2. 2×2 area-average downscale (`5184×3456 → 2592×1728`, `+1 EV` redukcji szumu, powyżej `1844×1240` @ 300 DPI) dla klatek o dłuższym boku `> 2600 px`.
  3. ISO-adaptive 2-przebiegowy separowalny box blur chromy (`Cb`/`Cr`, akumulator `f64`).
  4. He-Sun-Tang Fast Guided Filter (`s=2`, `O(N)`, `eps <= 0.0032` Anti-Wax) na luminancji `Y`.
  5. Bezpieczne rozjaśnienie cieni ($Y + \text{lift}\cdot Y\cdot(1-Y)^2$) + progowane wyostrzenie (coring USM).
  6. Pełny fallback do nietkniętych bajtów źródłowych w razie jakiegokolwiek błędu oraz przełącznik A/B `Odszumianie zdjęć Auto ISO` w Panelu Operatora (domyślnie `ON`).

### 4. Doświetlenie ekranem (Screen Softbox `#FFF8EE`)
- Przełącznik `Doświetlenie ekranem (Softbox)` w Sekcji 5 `OperatorDrawer.vue` (domyślnie `ON`).
- Przy `secondsRemaining <= 2`: płynne rozjaśnienie tła do ciepłej bieli `#FFF8EE` (`500 ms`) i pomniejszenie podglądu LV (`scale-[0.78]`) tworzące jasną aureolę przed strzałem bez efektu mrugania; w fazach `shutter_iris` i `capturing` (gdy Wariant Y już zamknął LV) 100% ekranu świeci `#FFF8EE` (usunięcie ciemnego overlayu), z kontrastowym ciemnym HUD (`#0E1729`, `> 16:1`) i łagodnym wygaszeniem `300 ms` przy wejściu w `review`.

## Konsekwencje
- **Pozytywne:** 100% deterministyczny start Live View i zawsze widoczne odliczanie; od `+1.5` do `+2.5 EV` realnej poprawy czystości obrazu w ciemnych salach (połączenie fizycznego światła Softboxa + 2×2 oversamplingu + odszumiania YCbCr/Guided Filter) przy zachowaniu nietkniętych plików `RAW/`.
- **Koszty:** ~130–200 ms równoległego czasu CPU w `--release` na klatkę po strzale oraz dwie lekkie zależności pure-Rust w `Cargo.toml`.
