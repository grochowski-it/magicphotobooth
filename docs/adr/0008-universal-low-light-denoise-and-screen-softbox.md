# ADR-0008: Deterministyczny zimny start Live View, Pure-Rust ISO Denoise i wzorcowe szablony PNG 300 DPI

- **Status:** Zaakceptowany i zaktualizowany (2026-12-30 — wycofano Screen Softbox `#FFF8EE` na prośbę Mateusza)
- **Kontekst:**
  1. Po usunięciu `Auto-StartLiveView` z `/liveview.jpg` (`3a8e61b`, Wariant Y) pierwszy zimny start `StartLiveViewAsync` po otwarciu sesji WPD potrafił zwrócić `DeviceBusy` / timeout, a warunek `state.kind === 'countdown' && liveViewUrl` w `SessionView.vue` ukrywał wtedy pierścień `4-3-2-1`.
  2. W słabym świetle bez błysku aparat Canon EOS 1300D wchodzi w wysokie ISO (`1600–3200`), a fabryczny `PictureStyle = Auto (0x87)` agresywnie wyostrza szum w JPEG. Porównanie EXIF z `2026-12-19..30` potwierdziło dodatkowo, że tryb `Tv` zapamiętał stare `1/125 s` (`2,5×` ciemniej niż `1/50 s` z `Flash Off` lub `1/60 s` z trybu `P`).
  3. Operator i grafik potrzebują pobieranych 1:1 wzorców PNG 300 DPI z wyraźnymi zielonymi granicami cięcia, strefą spadu, oknami `alpha = 0` oraz strefami podpisów zgodnymi z justowaniem pionowym pasków `2×6` (`top`/`center`/`bottom`) i panoramą `15×10`.

## Decyzje

### 1. Deterministyczny zimny start Live View i zawsze widoczne odliczanie (`camera-cli`, `camera.rs`, `session.ts`, `SessionView.vue`)
- **`camera-cli/Program.cs` (`StartLiveViewAsync`):** `DrainEventsAsync` po połączeniu, do 3 prób przy `DeviceBusy (0x2019)` (`200 ms` backoff), `LiveViewStartTimeoutMs = 4000` (`LIVEVIEW_START_TIMEOUT = 10 s` w `src-tauri/src/camera.rs`), obowiązkowe `CancelAfAndStopLiveViewLockedAsync` przy `!gotFrame`.
- **`src/stores/session.ts` & `src/views/SessionView.vue`:** do 3 prób `startCameraLiveView()` (`250 ms`, z pełnym sprawdzaniem anulowania i pominięciem martwej pętli `503` po porażce) + jawny stan `isCountdownTicking` (pierścień `4-3-2-1` widoczny zawsze dla `state.kind === 'countdown' && isCountdownTicking` na czystym ciemnym tle Editorial Atelier — bez żadnego rozjaśniania ekranu).

### 2. Aparat Canon EOS 1300D (`PictureStyle`) + Pure-Rust ISO-adaptive YCbCr Denoise (`src-tauri/src/denoise.rs`)
- W `EnsureConnectedLockedAsync` (best-effort): przełączamy `PictureStyle (0xD110)` na `Portrait (0x82)` **wyłącznie**, gdy `!_isBasicZone`, `0x82` jest w dozwolonych wartościach oraz bieżąca wartość to `0x87 (Auto)`.
- Pure-Rust zależności MIT/Apache-2.0 (`zune-jpeg = "0.5"`, `jpeg-encoder = "0.6"`, zawężony `[profile.dev.package.*]` tylko dla tych 2 crate'ów).
- Pipeline uruchamiany przez `tokio::join!` równolegle z zapisem **nietkniętego oryginału `5184×3456` do `RAW/`**: EXIF ISO + fizyczna normalizacja Orientation `1..=8`, 2×2 oversampling (`2592×1728`, `+1 EV`), 2-przebiegowy `f64` box blur chromy, Fast Guided Filter Anti-Wax (`eps <= 0.0032`), bezpieczny shadow lift + coring USM, pełny fallback na oryginał i przełącznik A/B `Odszumianie zdjęć Auto ISO` w Panelu Operatora.

### 3. Pobierane wzorce DTP PNG 300 DPI (`frameTemplateGenerator.ts`, `archive.rs`, `OperatorDrawer.vue`)
- Generator Canvas 2D (`src/services/frameTemplateGenerator.ts`) generuje 1:1 grafiki bezpośrednio z `buildSheetPlan` (`src/domain/compositor.ts`) z wstrzykniętym chunkiem `pHYs = 11811 px/m` (`300 DPI`): zielone granice cięcia `#22C55E` (`24 px` + gilotyna `x = 620 px`), czerwony szraf spadu `24 px`, niebieska strefa bezpieczna `56 px`, szachownicowe okna `alpha = 0`, złote strefy grafiki operatora i osie symetrii `X = 322 / 918` (`+596 px`).
- Bezpieczny atomowy zapis przez Tauri IPC `archive_save_frame_template` do `C:\Zapisy z fotobudki\Szablony ramek\` (path-traversal guard + walidacja sygnatury PNG w `archive.rs`), w trybie przeglądarki `<a download>`, a gotowe wzorce statyczne przechowywane w `docs/design/templates/`.
