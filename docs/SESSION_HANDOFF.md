# SESSION_HANDOFF.md — Pełne przejęcie projektu MagicPhotobooth dla kolejnego agenta

> **Data synchronizacji (`ZAPIS`):** `2026-12-30 16:27 CET` · **Gałąź:** `main` (`f822f2e`, 18 lokalnych commitów przed `origin/main`, drzewo robocze 100% czyste, brak `.env`) · **Tagi rollbacku:** `snapshot-adr0008-templates-2026-12-30` (`f822f2e`, bieżący), `snapshot-pre-af-guard-2026-12-28` (`7e6f02f`) · **Gałąź backup (`digiCamControl`):** `feature-backup-working-copy` (`45536dc`) · **Zbudowany instalator:** `src-tauri/target/release/bundle/msi/MagicPhotobooth_0.1.0_x64_pl-PL.msi` (`289,49 MiB`, `offlineInstaller`).

---

## 1. Zasady współpracy z Mateuszem (OBOWIĄZKOWE)
- **Imię agenta:** przedstawiaj się i pracuj jako **Darek** (język polski, konkretnie, partnersko).
- **Zasada ZERO przeprosin:** NIGDY nie przepraszaj. Podaj wprost fakt i konkretne rozwiązanie.
- **Zasada ostrzegania przed ruchem sprzętu (KRYTYCZNA):** ZAWSZE uprzedź Mateusza przed jakimkolwiek fizycznym ruchem na aparacie **Canon EOS 1300D** (wyzwolenie migawki, ruch AF) lub drukarce **DNP DS-RX1HS** (wysłanie zadania druku).
- **Prawo subagentów do sporu i podwójna weryfikacja:** subagenci otwarcie kwestionują założenia; przy istotnych zmianach każda ścieżka ma wykonawcę + niezależnego weryfikatora (`APPROVE` / `REQUEST CHANGES`).
- **Zakaz kombinacji z ekranem:** Mateusz jednoznacznie odrzucił ekranowe „softboxy” / białe tło — jakość obrazu ogarniamy wyłącznie po stronie aparatu (ekspozycja/optyka/PTP) i czystego przetwarzania zdjęć (ciemny styl *Editorial Atelier* pozostaje nienaruszony).

---

## 2. Aktualna architektura (`ADR-0001`–`ADR-0008`, commit `f822f2e`)

### A. Aparat Canon EOS 1300D — NativeAOT WPD Sidecar (`ADR-0005` + `ADR-0008`, ZERO `digiCamControl`)
- **Kod i binarium:** `camera-cli/Program.cs` → `pnpm run build:camera` (`scripts/build-camera-sidecar.ps1`, bramka Zero-LGPL `0 LibUsb`) → `src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe` (`3 123 712 B`, `externalBin` w `.msi`).
- **Deterministyczna maszyna stanów PTP (Wariant Y + zimny start Bug #1):**
  - `StartLiveViewAsync`: `DrainEventsAsync` po połączeniu, do 3 prób przy `DeviceBusy (0x2019)` (`200 ms`), `LiveViewStartTimeoutMs = 4000` (`LIVEVIEW_START_TIMEOUT = 10 s` w `src-tauri/src/camera.rs`), obowiązkowe `CancelAfAndStopLiveViewLockedAsync` przy `!gotFrame`.
  - Zakaz `Auto-StartLiveView` na `/liveview.jpg` (`503` gdy LV nieaktywne), `0 ms` fast-path no-op w `StopLiveViewAsync`, natywny OVF AF `0x9128(1,0) → 0x9129(1)` bez otwierania LV dla `Test zdjęcia`, **Wariant Y** w `CaptureAsync` (zamknięcie LV przed `0x9128(3,1)`, migawka 100% zamknięta od 1. ms po ekspozycji, `DEFAULT_COUNTDOWN_DELAY_MS = 450`, `localStorage v6`).
  - Frontend (`src/stores/session.ts`, `src/views/SessionView.vue`): 3× retry `startCameraLiveView()` (`250 ms`, guard anulowania, pomijanie pętli `503` przy porażce) + `isCountdownTicking` (pierścień `4-3-2-1` zawsze widoczny niezależnie od `liveViewUrl`).
- **Sterowanie USB (`0xD102`/`0xD103`/`0xD110`/`0xD1BA`) + odkrycie EXIF z `30.12`:**
  - `/?CMD=SetTv` (`1/40`–`1/125 s`) i `/?CMD=SetIso` (`Auto`, `400`–`6400`) sterowane z Sekcji 5 `OperatorDrawer.vue` (zablokowane z jasnym komunikatem w `Flash Off`).
  - Warunkowe `PictureStyle (0xD110) = Portrait (0x82)` wyłącznie gdy `!_isBasicZone`, `0x82` dozwolone i obecne `0xD110 == 0x87 (Auto)`.
  - **Kluczowe odkrycie EXIF (`19–30.12`):** `digiCamControl` i WPD pobierają identyczny JPEG z aparatu; 30.12 aparat w `Tv` pamiętał w NVRAM stare **`1/125 s`** (`2,5×` mniej światła niż `1/50 s` z `Flash Off` 20.12 i `1/60 s ISO 800` z trybu **`P`** 28.12). W ciemnym pokoju ustawić `Tv 1/60 s` (lub `1/50 s`) + `ISO Auto` albo pokrętło na **`P`** (plus jednorazowo w menu aparatu: `ALO → Wyłącz`, `C.Fn-5 High ISO NR → Standard`).
  - 3-trybowy AF (`quick` 2200 ms / `live_face` / `manual`), Preflight Guard pod stałe światło LED (`Flash Off` → `Warn`, `<= 1/60 s` OK, `1/50–1/40 s` `Warn`, `<= 1/30 s` `Error`) oraz auto-zwijanie `OperatorDrawer` na starcie sesji i zdalnym wyzwalaczu.

### B. Pure-Rust ISO-adaptive YCbCr Denoise (`src-tauri/src/denoise.rs`, `ADR-0008`)
- Zależności pure-Rust MIT/Apache-2.0 (`zune-jpeg = "0.5"`, `jpeg-encoder = "0.6"`, `[profile.dev.package.*]` zawężone tylko do tych 2 crate'ów).
- W `camera_captured_image` (`src-tauri/src/lib.rs`): `tokio::join!` zapisuje równolegle **nietknięty oryginał `5184×3456` do `RAW/`** i uruchamia `spawn_blocking(denoise_jpeg_bytes)` (`~287 ms` w `--release`, EXIF ISO + fizyczna normalizacja Orientation `1..=8`, 2×2 oversampling `2592×1728`, `f64` chroma blur, Fast Guided Filter Anti-Wax `eps <= 0.0032`, shadow lift + coring USM, Q94 300 DPI, fallback na oryginał). Przełącznik A/B `Odszumianie zdjęć Auto ISO` w Sekcji 5 `OperatorDrawer.vue` (domyślnie `ON`).

### C. Drukarka DNP DS-RX1HS (`ADR-0004`), Ramki DTP 3+1 i Pobierane Wzorce PNG 300 DPI
- Bezpośredni druk Win32 `DS-RX1` (`CreateDCW` + `PTConvertPrintTicketToDevMode` + flaga gilotyny `TFSM+0x78`).
- **`portrait_4x6`:** poziome `1844×1240 px` @ 300 DPI (`PC`, `TFSM+0x78 = 0`).
- **`strips_2x6`:** `1240×1844 px` @ 300 DPI (`PR_4x6`, `OUTER_BLEED = 24 px`, `VISIBLE_MARGIN = 32 px`, `SAFE_MARGIN = 56 px`, gilotyna `x = 620 px`, przesunięcie prawego paska `+596 px`, środki `322`/`918`, sloty `532×418 px`, `gap = 20 px`, `footers: []`, 3 justowania `top`/`center`/`bottom`, `TFSM+0x78 = 1`).
- **WYSIWYG Live View:** lustrzana progowana matówka (`alpha >= 128`) w czasie odliczania + nieodbita kolorowa ramka na Review.
- **Pobierane szablony PNG 300 DPI (`src/services/frameTemplateGenerator.ts`, `archive_save_frame_template` w `archive.rs`/`lib.rs`):** przyciski **`Szablon PNG`** na obu kartach ramek w `OperatorDrawer.vue` (zapis atomowy do `C:\Zapisy z fotobudki\Szablony ramek\`, chunk `pHYs = 11811 px/m`, zielone granice cięcia `#22C55E` + gilotyna `x = 620 px`); gotowe 4 wzorce również w `docs/design/templates/`.

### D. Fullscreen Slideshow `RAW`, Pilot PWA HTTPS/mDNS (`ADR-0006`), SoftAP (`ADR-0007`) i WiX Firewall
- **Fullscreen Slideshow (`FullscreenSlideshow.vue`, `archive.rs`):** wygaszacz z folderu `RAW` (`z-[45]`, zero GUI, `60 s` default, `Wyłączony / 30 s / 60 s / 120 s`, tarcza anty-ghost-click od `pointerup`, wakeup przez Pilot PWA).
- **Pilot PWA:** dual HTTP `:3000` + HTTPS `:3443` (wbudowany ECDSA P-256 Root CA `ring`-only + 366-dniowy leaf TLS), `mdns-sd` `fotobudka.local.` (IPv4-only, bez `vEthernet`/WSL), offline WinRT Wi-Fi Direct SoftAP (`DIRECT-MM-Fotobudka` + `Arc<Notify>` przy 1. telefonie), poprawnie zlinkowany WiX `InstallerHooksGroup` (`componentGroupRefs` w `tauri.conf.json`) zakładający 4 reguły Zapory Windows (`TCP 3000`, `TCP 3443`, `UDP 5353`, `MagicPhotobooth App`, `profile=any`).

### E. Zmienne środowiskowe MSVC (wymagane przed `cargo` / `pnpm run build:camera` / `pnpm tauri build`)
```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"
```
- **Playwright na tej maszynie:** `C:/mgrochowski/upominki-shop-sklep/node_modules/playwright-core`.

---

## 3. Następny konkretny krok dla nowej sesji
1. Zainstalować zbudowany instalator **`src-tauri/target/release/bundle/msi/MagicPhotobooth_0.1.0_x64_pl-PL.msi`** (czysty build `f822f2e` bez Screen Softboxa, z naprawą Bug #1, `denoise.rs` i przyciskami `Szablon PNG`).
2. Wykonać próbny strzał w ciemnym pokoju z **`Tv = 1/60 s`** (lub `1/50 s`) przy `ISO Auto` albo na pokrętle **`P`** (zamiast starego `1/125 s` w NVRAM) oraz sprawdzić przyciski `Szablon PNG`.
3. Za wyraźną zgodą Mateusza uruchomić bramkę **`PR Reviewer`** (`.agents/skills/pr-reviewer/SKILL.md`) i wypchnąć `main` + tag `snapshot-adr0008-templates-2026-12-30` na `origin`.
