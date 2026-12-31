# SESSION_HANDOFF.md — Pełne przejęcie projektu MagicPhotobooth dla kolejnego agenta

> **Data synchronizacji:** `2026-12-31 17:41 CET` · **Wersja:** `0.1.4` · **Gałąź:** `main` (audyt `PR Reviewer`: `APPROVE`; szablon 1 paska `644×1844` + składanie 1:1 + `destination-over` bleed-heal, pełnoekranowy Panel Operatora `side="fullscreen"` `≥ 18 px`, czysty Live View z liniami kadru + czysty Review + detektor okna `W×H`, overlay „Tu patrzymy!” + konfigurowalne odliczanie, Wariant A, DNP USBPRINT papier/folia z `USBPRINT_IO_LOCK`, Canon `EV`/`Tv`/`ISO`) · **Gałąź backup (`digiCamControl`):** `feature-backup-working-copy` (`45536dc`).

---

## 1. Zasady współpracy z Mateuszem (OBOWIĄZKOWE)
- **Imię agenta:** przedstawiaj się i pracuj jako **Darek** (język polski, konkretnie, partnersko).
- **Zasada ZERO przeprosin:** NIGDY nie przepraszaj. Podaj wprost fakt i konkretne rozwiązanie.
- **Zasada ostrzegania przed ruchem sprzętu (KRYTYCZNA):** ZAWSZE uprzedź Mateusza przed jakimkolwiek fizycznym ruchem na aparacie **Canon EOS 1300D** (wyzwolenie migawki, ruch AF) lub drukarce **DNP DS-RX1HS** (wysłanie zadania druku).
- **Priorytety produktu:** jakość zdjęć z aparatu (nietknięty JPEG bez stratnego post-processingu), jakość wydruków DNP `DS-RX1`, customowe ramki weselne PNG + ich pozycjonowanie (`top`/`center`/`bottom`) oraz czysty, nieprzeładowany Panel Operatora.
- **Pilot PWA / SoftAP / WiX Firewall:** odroczone świadomie na później — pełna lista rzeczy do poprawy leży w [`docs/PILOT_PWA_BACKLOG.md`](./PILOT_PWA_BACKLOG.md).

---

## 2. Aktualna architektura po stabilizacji (Pakiety A–D)

### A. Aparat Canon EOS 1300D — NativeAOT WPD Sidecar (`ADR-0005`, ZERO `digiCamControl`, ZERO `denoise.rs`)
- **Kod i binarium:** `camera-cli/Program.cs` → `pnpm run build:camera` (`scripts/build-camera-sidecar.ps1`, fail-closed bramka Zero-LGPL `0 LibUsb`) → `src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe` (`externalBin` w `.msi`).
- **Twardy cykl życia i PTP (Wariant Y):**
  - Bindowanie `TcpListener(127.0.0.1:5513)` przed otwarciem WPD USB, bounded shutdown z `TaskCompletionSource` (`1.5 s`), per-request async timeouty (`10 s`/`20 s`), `404` przy braku pliku w cache zamiast `_lastCapturedBytes`.
  - Automatyczna konfiguracja w Creative Zone: `ISO Auto (0x00)` (jeśli zostało stare stałe ISO) + warunkowy `PictureStyle = Portrait (0x82)` + szybki 9-pkt `Quick AF` + `DEFAULT_COUNTDOWN_DELAY_MS = 450`.
  - Oryginalny, nietknięty JPEG `5184×3456` sRGB prosto z aparatu jest zapisywany w `RAW/` i zwracany bezpośrednio do UI/kompozytora (`src-tauri/src/denoise.rs` usunięty w Pakiecie A).
  - `src-tauri/src/orchestrator.rs`: single-flight `SidecarSupervisor`, logi sidecara w `camera-sidecar.log`, łagodny `/shutdown` w `RunEvent::Exit`; rotacyjne logi aplikacji `tauri-plugin-log` włączone również w release (`2 MB`, 5 plików).

### B. Drukarka DNP DS-RX1HS — 100% natywny Win32 FFI w Ruście (`ADR-0004`, ZERO `powershell.exe`/`csc.exe`)
- **`src-tauri/src/printer.rs`:** natywne Win32 (`OpenPrinterW`/`GetPrinterW`, `PTOpenProvider`/`PTGetPrintCapabilities`, `PTConvertPrintTicketToDevMode` z `kPrinterDefaultDevmode`, twarda walidacja `TFSM+0x78` od `DEVMODEW.dmSize`, WIC dekodowanie JPEG w pamięci z limitem 256 MiB / `u32`, GDI `CreateDCW`/`StartDocW`/`StretchDIBits`/`EndPage`/`EndDoc`/`AbortDoc` z RAII `Drop` i timeoutami `5 s`/`30 s`) + natywny odczyt `USBPRINT ESC P` stanu papieru i folii `DS-RX1` (`DNP_RX1_MEDIA_OFFSET = 50`, budżet sesji `2.5 s`, serializowany względem druku GDI przez `USBPRINT_IO_LOCK` bez TOCTOU).
- **`src-tauri/src/lib.rs`:** równoległy zapis archiwum `Wydruki/` i druk `DS-RX1` przez `tokio::join!`.
- **`src-tauri/src/archive.rs`:** prawdziwy lokalny czas Win32 `GetLocalTime()` + przypięta data sesji `ArchiveSession` (zero rozbijania folderu wesela o północy), atomowe pliki ramek PNG w `<app_local_data_dir>/frames/` (`archive_{save,load,delete}_custom_frame`).

### C. Skalowanie wydruku, Ramki PNG, Jedna Geometria i Pełnoekranowy Panel Operatora (`≥ 18 px`)
- **`src/services/sheetRenderer.ts`:** wielostopniowy downscaling 50% (`drawImageStepped`), `createImageBitmap({ imageOrientation: 'from-image' })`, bezstratne składanie 1:1 1-paskowych ramek `644×1844` na arkusz `1240×1844` oraz `healTransparentOuterBleed()` (`destination-over`, próg `0.3`, zakres `+16 px`, dopełnia wyłącznie przezroczyste dziury na spadzie bez zamazywania ozdobników).
- **Jedno źródło geometrii (`src/domain/compositor.ts`):** `buildSheetPlan()` z dynamicznym `aspectRatio` (`auto`/`16:9`/`3:2`/`4:3`/`5:4`/`1:1`), suwakami marginesów/odstępu/Polaroid i stałym spadem DNP `24 px`; generator szablonów 300 DPI (`src/services/frameTemplateGenerator.ts`) eksportuje dla pasków 1 symetryczny pasek `644×1844 px` (`alpha = 0`, jasnozielona ramka `#BBF7D0`, wyraźna instrukcja malowania tła do krawędzi).
- **Przechowywanie ramek (`src/stores/settings.ts`):** ramki PNG leżą jako atomowe pliki na dysku zapisywane wyłącznie przez serializowaną kolejkę `enqueueFrameDiskOp` (w tym auto-naprawa spadu w `hydrateCustomFrames()`), `localStorage` (`v7`) trzyma lekkie metadane; bezpieczna migracja `v6/v5/v4 → v7`, debounced `eventName` (`700 ms` + blur/Enter), koalescencja `refreshHardwareStatus`.
- **Kiosk i Panel Operatora:** pełnoekranowy `OperatorDrawer.vue` (`side="fullscreen"` w `SheetContent.vue`, czcionka `≥ 18 px` w tym `CanonAutoPowerOffGuide.vue`, 2 kolumny na desktopie) z paskiem jasności Canon `EV` (`0xD104`), licznikiem papieru/folii `DS-RX1`, konfiguracją planszy „Tu patrzymy!” (`0–6 s`) i odliczania (`2–10 s`), detektorem proporcji okna `W×H` oraz opcjonalnymi `Tv`/`ISO` w zwiniętej sekcji `Zaawansowane`. Czysty Live View z geometrycznymi liniami kadru `computeCoverCrop()` (bez nakładek ramki PNG) i czysty Review (`Podstan 2B`); testy `Vitest 52/52` i `cargo test 43/43` PASS.

### D. Zmienne środowiskowe MSVC (wymagane przed `cargo` / `pnpm run build:camera` / `pnpm tauri build`)
```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"
```

---

## 3. Następny konkretny krok
1. Po werdykcie `APPROVE` z bramki `PR Reviewer` i jawnym potwierdzeniu Mateusza — `git push origin main` (oraz ewentualny rebuild `.msi` z poprawkami `printer.rs` i `settings.ts` przed instalacją na stanowisku).
2. Po weryfikacji na imprezie — opcjonalny powrót do [`docs/PILOT_PWA_BACKLOG.md`](./PILOT_PWA_BACKLOG.md).
