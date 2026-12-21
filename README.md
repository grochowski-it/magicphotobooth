# MagicPhotobooth (Tauri 2.0 MVP)

Aplikacja kioskowo-eventowa dla fotobudki pracującej w trybie **ZERO-GUI** na natywnym Windows (dev/build: **Windows 11**, docelowa budka: **Windows 10 64-bit**). Obsługuje aparat **Canon EOS 1300D** przez własny, bezokienkowy sidecar NativeAOT (`magicphotobooth-camera.exe`, `ADR-0005` — zero `digiCamControl`), bezpośredni druk na drukarce termosublimacyjnej **DNP DS-RX1HS** (z automatycznym cięciem gilotyną na dwa paski `5×15 cm` bez `HotFolderPrint.exe`), własne ramki weselne PNG oraz zdalnego pilota operatora **PWA** na telefon przez Wi-Fi LAN.

---

## 1. Jak uruchomić projekt (Windows 11 / PowerShell)

### Wymagania wstępne
- **Node.js** + **pnpm**
- **Rust / Cargo** (`C:\Users\<user>\.cargo\bin`)
- **.NET SDK** (do kompilacji sidecara NativeAOT `camera-cli/` poleceniem `pnpm run build:camera`)
- **Visual Studio 2022 Build Tools** (MSVC `x64` + Windows 10/11 SDK)
- **WebView2 Runtime** (wbudowany w Windows 11; w instalatorze `.msi` dołączany w trybie `offlineInstaller` dla Windows 10)
- **Sterownik DNP DS-RX1** (`v1.1.3.0`, kolejka Windows `DS-RX1`, port `USB001`) — jedyna zewnętrzna instalacja na docelowym komputerze budki (bez `HotFolderPrint.exe` i bez `digiCamControl`)

> **Ważne:** Projekt budujemy wyłącznie na natywnym Windows (bez Dockera i bez WSL2 — wymagany bezpośredni dostęp do USB/WPD, GDI Spooler i kompilacja `.msi`).

### Instalacja zależności i budowa sidecara aparatu
```powershell
pnpm install
pnpm run build:camera
```
*(Skrypt `scripts/build-camera-sidecar.ps1` buduje samodzielne binarium NativeAOT `src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe` i uruchamia bramkę **Zero-LGPL** `dumpbin /symbols`.)*

### Uruchomienie aplikacji desktopowej (tryb dev z podłączonym sprzętem)
Jeśli w terminalu PowerShell nie ma ustawionych zmiennych MSVC/Cargo, ustaw je przed uruchomieniem:

```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"

pnpm tauri dev -- -- --offline
```

*(Podgląd samego frontendu w przeglądarce bez backendu Rust: `pnpm dev` -> `http://localhost:5173`.)*

### Budowa produkcyjnego instalatora `.msi` (`offlineInstaller`)
```powershell
pnpm tauri build
```
`beforeBuildCommand` automatycznie uruchamia `pnpm run build:camera && pnpm run build`, a instalator WiX (`pl-PL`, `src-tauri/wix/installer-hooks.wxs` dodający regułę Windows Firewall TCP `3000` oraz bezpieczne zamykanie sidecara) trafia do:
`src-tauri/target/release/bundle/msi/`

### Weryfikacja i testy
```powershell
pnpm exec vue-tsc --noEmit
pnpm test
pnpm run build

# Backend Rust (w powłoce z ustawionym PATH/LIB/INCLUDE dla MSVC):
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --offline --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --offline
```

---

## 2. Obsługa kiosku i skróty operatora

Aplikacja startuje w trybie pełnoekranowego kiosku (`fullscreen: true`, `decorations: false`, `alwaysOnTop: true`) z dużymi napisami pod ekran 32" oglądany z 2 metrów. Ekran główny obsługuje klikalny wybór formatu i start sesji, a równolegle pełne sterowanie działa z Panelu Operatora oraz Pilota PWA na telefonie.

- **Otwórz Panel Operatora:**
  - Skrót klawiszowy: **`Ctrl + Shift + O`**
  - Lub przytrzymaj przez **3 sekundy** prawy górny róg ekranu (pojawi się złoty pierścień postępu).
- **Wyjście z aplikacji do pulpitu Windows:**
  - Czerwony przycisk **`Wyjdź z aplikacji`** w dolnej stopce Panelu Operatora (2-krotne kliknięcie w ciągu 5 s jako bezpiecznik).
- **Wybór formatu wydruku (`Zdjęcie 15×10 cm` poziom / `Dwa paski 5×15 cm` pion):**
  - Na ekranie startowym, na górze Panelu Operatora oraz w zakładce **Sesja** na Pilocie w telefonie.
- **Wgrywanie ramek weselnych PNG (300 DPI):**
  - Sekcja **Ramki weselne PNG** w Panelu Operatora (`Wgraj PNG` + przyciski **`Mock`** ładujące botaniczne ramki z `public/frames/`):
    - `Zdjęcie 15×10 cm`: **`1844 × 1240 px`**
    - `Dwa paski 5×15 cm`: **`1240 × 1844 px`**
  - Wytyczne DTP dla grafika: [docs/design/FRAME_GUIDELINE.md](docs/design/FRAME_GUIDELINE.md).
- **Pilot operatora PWA (`http://<IP-LAN>:3000`):**
  - Zeskanuj kod **QR** z Panelu Operatora (goście bez tokena dostają `401 Unauthorized` + monit **`Zatwierdzam`** z czytnikiem QR).
  - Pełne PWA dla Androida, Brave i Safari iOS (`display: "fullscreen"`, `100dvh`, ikony PNG, przycisk `⛶`, bezładunkowy ping `HEAD /api/ping` co 4 s przy włączonym ekranie, 1-przyciskowa kalibracja migawki `−200 ms`, próbne zdjęcie/wydruk, Centrum Powiadomień z ptaszkiem `✓ Oznacz jako wykonane` i kopiowanie logów na WhatsApp).

---

## 3. Najważniejsze kwestie techniczne i architektura

### Stos technologiczny (`Snapshot v8` + `ADR-0001`–`ADR-0005`)
| Warstwa | Technologia / Rozwiązanie |
| --- | --- |
| Desktop & Backend | **Tauri 2.0** (Rust, `capabilities` ACL, komendy `async` + `spawn_blocking`, zero `.unwrap()` w produkcji, `tokio::sync::Mutex`, CSP `connect-src 'self'`) |
| Frontend | **Vue 3.5** (`<script setup>`, **Pinia Setup Stores** + `storeToRefs`), **TypeScript** (`strict: true`, zero `any`), **Tailwind CSS v4** + **shadcn-vue** (`Reka UI v2`) |
| Czysta domena | `src/domain/` (`types.ts`, `result.ts`, `compositor.ts`, `session.ts`) — zero importów `vue`, `pinia` ani `@tauri-apps/api`, w 100% testowalna w **Vitest** |
| Aparat (sidecar) | **NativeAOT `magicphotobooth-camera.exe`** (`camera-cli/`, `SharpAstro.Canon.SDK` MIT, `WPD raw ioctl`, Zero-LGPL, bez `digiCamControl`) |
| Kompozytor wydruku | HTML5 Canvas @ 300 DPI: `1844 × 1240 px` (`15×10` poziom) oraz `1240 × 1844 px` (`2× 5×15`, `SAFE_MARGIN = 36 px`, `STRIP_FOOTER_HEIGHT_PX = 120`, sloty `548×534`) |
| Pilot LAN PWA | Wbudowany serwer HTTP **axum** na porcie **`:3000`** z offline'owym kodem QR (`qrcode`), tokenem, PWA i `HEAD /api/ping` |

### Aparat Canon EOS 1300D (`camera-cli/`, `src-tauri/src/{camera,orchestrator}.rs`)
- Bezpośrednia komunikacja przez fabryczny sterownik Windows `WPD (raw ioctl)` — sidecar `magicphotobooth-camera.exe` (`2,95 MB`) nasłuchuje lokalnie na **`http://127.0.0.1:5513`** (zero okienek, zero `HTTP.sys`).
- Live View (`0x9153`, `~16 FPS`, `1056×704 px`) jest lustrzane (`scale-x-[-1]`) wyłącznie podczas pozowania; podgląd po zdjęciu i wydruk są nielustrzane.
- Pojedyncze wyzwolenie migawki **`0x9128(3, 1)` + `0x9129(3)`** w trakcie aktywnego Live View (`~280 ms`, domyślne `DEFAULT_COUNTDOWN_DELAY_MS = 280`, bez podwójnego klapania lustrem), nieblokujący AF (`AfBusy` + `CancelAutoFocus`) z domyślnym autofokusem (`useAutofocus = true`) i możliwością przełączenia na MF.
- Pełna rozdzielczość **17.9 MP (`5184×3456 px`, sRGB)** prosto z RAM aparatu (`SaveTo=Host`) oraz natywne `AutoPowerOff = 0` (`0xD114`).
- *(Poprzednia wersja oparta o `digiCamControl` pozostaje zamrożona jako backup na gałęzi `feature-backup-working-copy`.)*

### Drukarka DNP DS-RX1HS — ZERO-GUI + gilotyna `CUT_2INCH` (`src-tauri/src/printer.rs`)
- Bezpośredni druk przez natywną kolejkę Windows **`DS-RX1`** (`USB001`, sterownik `DSRX1.GPD` v1.1.3.0) z użyciem Win32 **`CreateDCW("WINSPOOL", "DS-RX1", ...)`** oraz `PTConvertPrintTicketToDevMode`.
- **Sterowanie gilotyną bez `HotFolderPrint.exe`:** sterownik `DSRX1RN.DLL` czyta flagę cięcia 2-calowego z prywatnego bloku `OEMDEV` o sygnaturze `TFSM` (rozmiar `0x7C`) na offsecie **`+0x78`** (bit 4 `0x10` → `CSJCYLM.DLL` wysyła `ESC P CNTRL CUTTER 00000120`):
  - `portrait_4x6` (`15×10 cm` poziom, `1844×1240`) → `PC`, `TFSM+0x78 = 0` (bez cięcia)
  - `strips_2x6` (`2× 5×15 cm` pion, `1240×1844`) → `PR_4x6`, `TFSM+0x78 = 1` (automatyczne rozcięcie na 2 równe paski)
- Zachowano również awaryjny fallback HFP (`C:\DNP\HotFolderPrint\Prints\s4x6` i `s6x2_2`) na potrzeby Planu B.

### Archiwizacja imprezy (`src-tauri/src/archive.rs`)
Każda sesja automatycznie zapisuje pliki na dysku C w strukturze:
```text
C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa imprezy]>\
  ├── RAW\      # pełnowymiarowe zdjęcia 17.9 MP prosto z Canon EOS 1300D
  └── Wydruki\  # gotowe skomponowane arkusze 300 DPI (z ramką weselną)
```

---

## 4. Dokumentacja w repozytorium
- [docs/SESSION_HANDOFF.md](docs/SESSION_HANDOFF.md) — pełny handoff dla kolejnego agenta, zasady współpracy i lista subagentów
- [docs/STATUS.md](docs/STATUS.md) i [history.md](history.md) — bieżący status prac i mikro-raporty
- [docs/adr/](docs/adr/) — decyzje architektoniczne (`0001`–`0005`)
- [docs/TEST_SCENARIOS.md](docs/TEST_SCENARIOS.md) — 32 scenariusze testowe + 15-krokowa ścieżka „Przeklikaj po kolei”
- [docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md](docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md) — szczegółowy przewodnik techniczny i plany cross-platform
- [docs/design/FRAME_GUIDELINE.md](docs/design/FRAME_GUIDELINE.md) — specyfikacja DTP ramek weselnych PNG dla grafika
- [docs/PLAN_B_EMERGENCY_CARD.md](docs/PLAN_B_EMERGENCY_CARD.md) — procedura awaryjna na imprezę
- [docs/COMMERCIAL_EVALUATION.md](docs/COMMERCIAL_EVALUATION.md) — wytyczne do dalszej ewaluacji komercyjnej i post-MVP
