# SESSION_HANDOFF.md — Pełne przejęcie projektu MagicPhotobooth dla kolejnego agenta

> **Data synchronizacji:** `2026-12-31 05:38 CET` · **Gałąź:** `main` (czysty Live View z liniami kadru + czysty Review + detektor okna `W×H`, pełnoekranowy Panel Operatora `≥ 18 px`, overlay „Tu patrzymy!” + konfigurowalne odliczanie, Wariant A, DNP USBPRINT papier/folia, Canon `EV`/`Tv`/`ISO`) · **Gałąź backup (`digiCamControl`):** `feature-backup-working-copy` (`45536dc`).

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
- **`src-tauri/src/printer.rs`:** natywne Win32 (`OpenPrinterW`/`GetPrinterW`, `PTOpenProvider`/`PTGetPrintCapabilities` z dynamicznym parserem OEM XML, `PTConvertPrintTicketToDevMode` z `kPrinterDefaultDevmode`, twarda walidacja `TFSM+0x78` od `DEVMODEW.dmSize`, WIC dekodowanie JPEG w pamięci z limitem 256 MiB / `u32`, GDI `CreateDCW`/`StartDocW`/`StretchDIBits`/`EndPage`/`EndDoc`/`AbortDoc` z RAII `Drop` i timeoutami `5 s`/`30 s`).
- **`src-tauri/src/lib.rs`:** równoległy zapis archiwum `Wydruki/` i druk `DS-RX1` przez `tokio::join!`.
- **`src-tauri/src/archive.rs`:** prawdziwy lokalny czas Win32 `GetLocalTime()` + przypięta data sesji `ArchiveSession` (zero rozbijania folderu wesela o północy), atomowe pliki ramek PNG w `<app_local_data_dir>/frames/` (`archive_{save,load,delete}_custom_frame`).

### C. Skalowanie wydruku, Ramki PNG, Jedna Geometria i Czysty Panel Operatora
- **`src/services/sheetRenderer.ts`:** wielostopniowy downscaling 50% (`drawImageStepped`) eliminujący aliasing/moiré + `createImageBitmap({ imageOrientation: 'from-image' })` + `Promise.allSettled` i pełne zerowanie `Canvas`/`ImageBitmap` w `finally`.
- **Jedno źródło geometrii (`src/domain/compositor.ts`):** `buildSheetPlan()` definiuje wszystkie okna i `freeZones` (dla `strips_2x6`: `532×418 px`, `gap = 20 px`, `top`/`bottom` `418 px`, `center` `199 px` z 20 px odstępu) — `frameTemplateGenerator.ts`, `StartView.vue` i `OperatorDrawer.vue` wyliczają współrzędne wyłącznie z niego.
- **Przechowywanie ramek (`src/stores/settings.ts`):** ramki PNG leżą jako pliki na dysku (serializowana kolejka zapisu per slot), a `localStorage` (`v7`) trzyma tylko lekkie metadane; bezpieczna migracja `v6/v5/v4 → v7`, debounced `eventName` (`700 ms` + blur/Enter), koalescencja `refreshHardwareStatus`.
- **Kiosk i Panel Operatora:** odchudzony 4-sekcyjny `OperatorDrawer.vue` bez ręcznych suwaków `Tv`/`ISO`/`AF`/`Denoise`, `CanonAutoPowerOffGuide.vue` z `Obiektyw: AF`, `touch-target` `inset: -4px`, przycisk `Spróbuj ponownie` na ekranie błędu ujęcia, reset timera bezczynności, `activePrintId` + `45 s` failsafe/anulowanie w `PrintView`, bezpieczne `cancelSession` oraz tree-shaken mocki wycięte z produkcyjnego bundle'a (`factories.ts`, `main.ts`, `OperatorDrawer.vue`).

### D. Zmienne środowiskowe MSVC (wymagane przed `cargo` / `pnpm run build:camera` / `pnpm tauri build`)
```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"
```

---

## 3. Następny konkretny krok
1. Mateusz wykonuje lokalnie `pnpm tauri build` (oszczędzając tokeny) i weryfikuje w zainstalowanym `.msi`: (a) czysty Live View z geometrycznymi liniami kadru (bez zasłon ramki PNG), czysty podgląd akceptacji oraz detektor proporcji okna `W×H`, (b) pełnoekranowy Panel Operatora z czcionką `≥ 18 px`, (c) pełnoekranowy overlay „Tu patrzymy!” z zakrzywioną strzałką przed konfigurowalnym odliczaniem, (d) dynamiczne proporcje/marginesy + szablon PNG `alpha = 0` + auto-powieloną ramkę `2027 STARY MŁYN`, (e) licznik papieru/folii DNP `DS-RX1` (`646 / 700 szt.`) oraz korekcję jasności Canon `EV` / `Tv`/`ISO`.
2. Po weryfikacji — opcjonalna bramka `PR Reviewer` + `git push origin main` (za zgodą Mateusza) i ewentualny powrót do [`docs/PILOT_PWA_BACKLOG.md`](./PILOT_PWA_BACKLOG.md).
