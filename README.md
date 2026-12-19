# MagicPhotobooth (Tauri 2.0 MVP)

Aplikacja kioskowo-eventowa dla fotobudki pracującej w trybie **ZERO-GUI** na natywnym Windows (dev/build: **Windows 11**, docelowa budka: **Windows 10 64-bit**). Obsługuje aparat **Canon EOS 1300D** przez lokalny serwer `digiCamControl`, bezpośredni druk na drukarce termosublimacyjnej **DNP DS-RX1HS** (z automatycznym cięciem gilotyną na dwa paski `5×15 cm` bez uruchamiania `HotFolderPrint.exe`), własne ramki weselne PNG oraz zdalnego pilota operatora na telefon przez Wi-Fi LAN.

---

## 1. Jak uruchomić projekt (Windows 11 / PowerShell)

### Wymagania wstępne
- **Node.js** + **pnpm**
- **Rust / Cargo** (`C:\Users\<user>\.cargo\bin`)
- **Visual Studio 2022 Build Tools** (MSVC `x64` + Windows 10/11 SDK)
- **WebView2 Runtime** (wbudowany w Windows 11; w instalatorze `.msi` dołączany w trybie `offlineInstaller` dla Windows 10)
- **digiCamControl 2.1.x** (`C:\Program Files (x86)\digiCamControl\CameraControl.exe`) — do obsługi Canon EOS 1300D
- **Sterownik DNP DS-RX1** (`v1.1.3.0`, kolejka Windows `DS-RX1`, port `USB001`) — bez wymogu uruchamiania `HotFolderPrint.exe`

> **Ważne:** Projekt budujemy wyłącznie na natywnym Windows (bez Dockera i bez WSL2 — wymagany bezpośredni dostęp do USB, GDI Spooler i kompilacja `.msi`).

### Instalacja zależności
```powershell
pnpm install
```

### Uruchomienie aplikacji desktopowej (tryb dev z podłączonym sprzętem)
Jeśli w terminalu PowerShell nie ma ustawionych zmiennych MSVC/Cargo, ustaw je przed uruchomieniem:

```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"

pnpm tauri dev -- -- --offline
```

*(Jeśli chcesz tylko podgląd samego frontendu w przeglądarce bez backendu Rust: `pnpm dev` -> `http://localhost:5173`.)*

### Budowa produkcyjnego instalatora `.msi` (offlineInstaller)
```powershell
pnpm tauri build
```
Wygenerowany plik `.msi` (z osadzonym WebView2 `offlineInstaller`) powstaje w:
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

Aplikacja startuje w trybie pełnoekranowego kiosku (`fullscreen: true`, `decorations: false`, `alwaysOnTop: true`). Goście **nie klikają żadnych przycisków** na ekranie głównym — całość obsługuje operator z Panelu Operatora lub z Pilota na telefonie.

- **Otwórz Panel Operatora:**
  - Skrót klawiszowy: **`Ctrl + Shift + O`**
  - Lub przytrzymaj przez **3 sekundy** prawy górny róg ekranu (pojawi się złoty pierścień postępu).
- **Wyjście z aplikacji do pulpitu Windows:**
  - W Panelu Operatora kliknij czerwony przycisk **`Wyjdź z aplikacji`** w dolnej stopce (wymaga 2-krotnego kliknięcia w ciągu 5 s jako zabezpieczenie przed przypadkowym zamknięciem).
- **Wybór formatu wydruku (`Portret 10×15 cm` / `Dwa paski 5×15 cm`):**
  - Sekcja **Format wydruku i sesja** na samej górze Panelu Operatora oraz w zakładce **Sesja** na Pilocie w telefonie.
- **Wgrywanie ramek weselnych PNG (`1240×1844 px` @ 300 DPI):**
  - Sekcja **Ramki weselne PNG** w Panelu Operatora (osobny slot dla `Portret 10×15 cm` i `Dwa paski 5×15 cm`). Wytyczne DTP dla grafika: [docs/design/FRAME_GUIDELINE.md](docs/design/FRAME_GUIDELINE.md).
- **Pilot operatora na telefon (`http://<IP-LAN>:3000`):**
  - Zeskanuj kod **QR** z Panelu Operatora (zawiera losowy token sesyjny — goście bez tokena dostają `401 Unauthorized`).
  - Funkcje pilota: wybór formatu i liczby kopii (`1–6`), start/akceptacja/powtórka/druk, stoper kalibracyjny i pole liczbowe opóźnienia (`ms`), próbne zdjęcie + 1 próbny wydruk, Centrum Powiadomień (`✓ Oznacz jako wykonane` przenosi alert do archiwum na dole) oraz kopiowanie logów na WhatsApp.

---

## 3. Najważniejsze kwestie techniczne i architektura

### Stos technologiczny (`Snapshot v8` + `ADR-0001..0004`)
| Warstwa | Technologia / Rozwiązanie |
| --- | --- |
| Desktop & Backend | **Tauri 2.0** (Rust, `capabilities` ACL, komendy `async` + `spawn_blocking`, zero `.unwrap()` w ścieżkach produkcyjnych, `tokio::sync::Mutex`) |
| Frontend | **Vue 3.5** (`<script setup>`, **Pinia Setup Stores** + `storeToRefs`), **TypeScript** (`strict: true`, zero `any`), **Tailwind CSS v4** + **shadcn-vue** (`Reka UI v2`) |
| Czysta domena | `src/domain/` (`types.ts`, `result.ts`, `compositor.ts`, `session.ts`) — zero importów `vue`, `pinia` ani `@tauri-apps/api`, w 100% testowalna w **Vitest** |
| Kompozytor wydruku | HTML5 Canvas `1240 × 1844 px` (300 DPI), margines bezpieczeństwa `SAFE_MARGIN = 36 px` (uwzględnia fizyczny overprint drukarki DNP), nakładanie ramki PNG z kanałem alfa |
| Pilot LAN | Wbudowany serwer HTTP **axum** na porcie **`:3000`** z offline'owym kodem QR (`qrcode`) i tokenem sesyjnym |

### Aparat Canon EOS 1300D (`src-tauri/src/camera.rs`, `src-tauri/src/orchestrator.rs`)
- Komunikacja po jawnym IPv4 **`http://127.0.0.1:5513`** (unika 2-sekundowego timeoutu Windows IPv6 `::1` przy `localhost`).
- Cichy start w zasobniku: backend patchuje `C:\ProgramData\digiCamControl\settings.json` (`StartMinimized`, `MinimizeToTrayIcon`, `HideTrayNotifications: true`) i po `LiveViewWnd_Show` natychmiast wywołuje `All_Minimize`.
- Wyzwolenie migawki przez **`/?CMD=CaptureNoAf`** (eliminuje blokady AF w ciemnych salach; zmierzony cykl ~**550 ms**).
- Pobieranie pełnej rozdzielczości **17.9 MP (`5184×3456 px`, sRGB)** przez **`/image/<basename>`** (zamiast miniatury `/preview.jpg`), wymuszane ustawienie `Large Fine JPEG`.
- Podgląd na żywo (`Live View`) jest lustrzany (`scale-x-[-1]`) wyłącznie podczas pozowania; podgląd po zdjęciu i wydruk są nielustrzane.
- **Zasilanie i usypianie:** wymagany zasilacz sieciowy (dummy battery) oraz wyłączone **Auto power off** w menu aparatu (wbudowana instrukcja SVG w Panelu Operatora).

### Drukarka DNP DS-RX1HS — ZERO-GUI + gilotyna `CUT_2INCH` (`src-tauri/src/printer.rs`)
- Bezpośredni druk przez natywną kolejkę Windows **`DS-RX1`** (`USB001`, sterownik `DSRX1.GPD` v1.1.3.0) z użyciem Win32 **`CreateDCW("WINSPOOL", "DS-RX1", ...)`** oraz `PTConvertPrintTicketToDevMode` (`PR_4x6` + `Portrait` + `MarginOff` → dokładna siatka `1240 × 1844 px` 1:1 przy 300 DPI).
- **Sterowanie gilotyną bez `HotFolderPrint.exe`:** sterownik `DSRX1RN.DLL` czyta flagę cięcia 2-calowego z prywatnego bloku `OEMDEV` o sygnaturze `TFSM` (rozmiar `0x7C`) na offsecie **`+0x78`** (ustawia bit 4 `0x10` w 12-bajtowym nagłówku zadania, co każe monitorowi `CSJCYLM.DLL` wysłać komendę `ESC P CNTRL CUTTER 00000120`):
  - `portrait_4x6` (`10×15 cm`) → `TFSM+0x78 = 0` (bez cięcia)
  - `strips_2x6` (`2× 5×15 cm`) → `TFSM+0x78 = 1` (automatyczne przecięcie na dwa równe paski)
- Zapewniono również fallback HFP (`C:\DNP\HotFolderPrint\Prints\s4x6` i `s6x2_2`) z atomowym zapisem `.part -> .jpg` na potrzeby Planu B.

### Archiwizacja imprezy (`src-tauri/src/archive.rs`)
Każda sesja automatycznie zapisuje pliki na dysku C w strukturze:
```text
C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa imprezy]>\
  ├── RAW\      # pełnowymiarowe zdjęcia 17.9 MP prosto z Canon EOS 1300D
  └── Wydruki\  # gotowe skomponowane arkusze 1240×1844 px (z ramką weselną)
```

---

## 4. Dokumentacja w repozytorium
- [docs/STATUS.md](docs/STATUS.md) i [history.md](history.md) — bieżący status prac i punkty stopu
- [docs/adr/](docs/adr/) — decyzje architektoniczne (`0001`–`0004`)
- [docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md](docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md) — szczegółowy przewodnik techniczny i sprzętowy (również plany rozwoju cross-platform)
- [docs/design/FRAME_GUIDELINE.md](docs/design/FRAME_GUIDELINE.md) — specyfikacja DTP ramek weselnych PNG dla grafika
- [docs/PLAN_B_EMERGENCY_CARD.md](docs/PLAN_B_EMERGENCY_CARD.md) — procedura awaryjna na imprezę
- [docs/COMMERCIAL_EVALUATION.md](docs/COMMERCIAL_EVALUATION.md) — wytyczne do dalszej ewaluacji komercyjnej i post-MVP
