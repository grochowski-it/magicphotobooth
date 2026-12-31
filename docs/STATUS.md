# STATUS — MagicPhotobooth MVP (Stabilizacja 30.12.2026)

- **Cel główny:** Stabilna, gotowa na wesele aplikacja fotobudki Tauri 2.0 (`.msi` `offlineInstaller`) na stanowisku Windows 10 (dev/build: natywny Windows 11) z priorytetem na jakość zdjęć Canon EOS 1300D, jakość wydruków DNP DS-RX1HS, customowe ramki PNG i bezproblemową obsługę operatora.

## Checklista 7 kroków MVP (`Snapshot v8`)

- [x] **Krok 1:** Weryfikacja sprzętowa na żywo i toolchain dev gotowe (Canon EOS 1300D po fabrycznym `WPD raw ioctl` + `magicphotobooth-camera.exe` z `ADR-0005`, drukarka DNP `DS-RX1` na `USB001` z bezpośrednim drukiem natywnym Win32 `CreateDCW` + `TFSM+0x78` z `ADR-0004`).
- [x] **Krok 2:** Utworzenie plików kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001–0007`, `docs/roast-log.md`), reguł `.agents/rules/*` oraz skilli projektowych (`roast`, `hardware-handoff`, `pr-reviewer`).
- [x] **Krok 3:** Inicjalizacja Tauri 2.0 + Vue 3 + TypeScript (`strict: true`) + Tailwind v4 + `shadcn-vue` (`reka-nova`, `Lora` offline, Midnight Navy + Champagne Gold, `targets: ["msi"]`, `webviewInstallMode.type = "offlineInstaller"`).
- [x] **Krok 4:** Backend Rust (`camera.rs`, natywny Win32 `printer.rs` bez `powershell.exe`/`csc.exe`, lokalna data sesji i atomowe pliki ramek w `archive.rs`, single-flight `orchestrator.rs`, rotacyjne logi produkcyjne `tauri-plugin-log`, `capabilities/default.json` least-privilege ACL).
- [x] **Krok 5:** Funkcyjny kompozytor TS (`1844 × 1240 px` dla `15×10`, `1240 × 1844 px` dla `2× 5×15` z `532×418 px`, `gap = 20 px`, `center freeZones = 199 px`, `patchJpegDpi` 300 DPI), wielostopniowy downscaling 50% (`sheetRenderer.ts`), szablony DTP PNG 300 DPI (`frameTemplateGenerator.ts`), maszyna stanów sesji (`session.ts`) oraz testy Vitest (`43/43`) i `cargo test` (`42/42`).
- [x] **Krok 6:** Interfejs kiosku *Editorial Atelier* (`StartView`, `SessionView 2A/2B`, `PrintView`, `FullscreenSlideshow`, odchudzony 4-sekcyjny `OperatorDrawer`, `CanonAutoPowerOffGuide` z `Obiektyw: AF`, tree-shaken mocki poza produkcyjnym bundle'em).
- [x] **Krok 7 (kod i build `.msi`):** Cały kod stabilizacyjny (Pakiety A + B + C + D) ukończony, zweryfikowany pełnymi bramkami i audytem `PR Reviewer`, zbudowany produkcyjny `.msi` (`offlineInstaller`). Pozostał opcjonalny fizyczny test 1 wydruku `2×6` na `DS-RX1` i 1 strzału Canon (przed uruchomieniem sprzętu zawsze uprzedzamy Mateusza) oraz `git push` po jego wyraźnym potwierdzeniu.

## Bieżący status techniczny (2026-12-30 — gałąź `main`)
- **Aparat Canon EOS 1300D (`ADR-0005` — ZERO `digiCamControl`, ZERO stratnego `denoise.rs`):**
  - Sidecar NativeAOT `magicphotobooth-camera.exe` (`Zero-LGPL 0 LibUsb`), bindowanie `:5513` przed WPD, `404` przy braku pliku, automatyczne `ISO Auto` i `PictureStyle = Portrait` w Creative Zone, automatyczny szybki `Quick AF` (9-pkt), Wariant Y (`DEFAULT_COUNTDOWN_DELAY_MS = 450`), watchdog `KeepDeviceOnAsync`, `StopLiveViewAsync` retry, single-flight `SidecarSupervisor` + log `camera-sidecar.log` + `/shutdown` w `RunEvent::Exit`.
  - Oryginalny, nietknięty JPEG `5184×3456` sRGB prosto z aparatu trafia do `RAW/` oraz do podglądu/kompozytora (brak stratnej rekompresji i brak Screen Softboxa).
- **Drukarka DNP DS-RX1HS (`ADR-0004` — 100% natywny Win32 w Ruście, ZERO `powershell.exe`/`csc.exe`):**
  - `src-tauri/src/printer.rs`: natywne FFI (`OpenPrinterW`/`GetPrinterW`, `PTOpenProvider`/`PTGetPrintCapabilities` z dynamicznym parserem OEM XML, `PTConvertPrintTicketToDevMode` z `kPrinterDefaultDevmode`, twarda walidacja `TFSM+0x78` od `DEVMODEW.dmSize`, dekodowanie JPEG w pamięci przez WIC bez plików tymczasowych, GDI `CreateDCW`/`StartDocW`/`StretchDIBits`/`EndPage`/`EndDoc`/`AbortDoc` z RAII `Drop` i timeoutami `5 s`/`30 s`) równolegle z zapisem do `Wydruki/` (`tokio::join!`).
- **Jakość skalowania, ramki weselne PNG i Archiwum:**
  - `src/services/sheetRenderer.ts`: wielostopniowy downscaling 50% (`drawImageStepped`) + `createImageBitmap({ imageOrientation: 'from-image' })` + pełne sprzątanie `Canvas`/`ImageBitmap`.
  - Jedno źródło geometrii w `buildSheetPlan()` (`15×10`: `1844×1240 px`; `2× 5×15`: `1240×1844 px`, okna `532×418 px`, `gap = 20 px`, `top`/`bottom` freeZone `418 px`, `center` freeZones `199 px` + `20 px` odstępu).
  - Customowe ramki PNG przechowywane jako atomowe pliki w `<app_local_data_dir>/frames/` (`archive_{save,load,delete}_custom_frame`), `localStorage` (`v7`) trzyma wyłącznie lekkie metadane z bezpieczną migracją `v6/v5/v4 → v7`.
  - Prawdziwa data lokalna Win32 `GetLocalTime()` + przypięta data sesji `ArchiveSession` (zero dzielenia wesela po północy) + debounced `eventName` (`700 ms` + blur/Enter).
- **Panel Operatora i niezawodność kiosku:**
  - Odchudzony 4-sekcyjny `OperatorDrawer.vue` bez ręcznych suwaków `Tv`/`ISO`/`AF`/`Denoise`, z przyciskiem `Spróbuj ponownie` na ekranie błędu ujęcia, resetem 90 s timera bezczynności, monotonicznym `activePrintId` + `45 s` failsafe/anulowaniem w `PrintView`, bezpiecznym `cancelSession` i blokadą startu bez podłączonego aparatu.
- **Pilot PWA / HTTPS CA / mDNS / SoftAP / WiX Firewall (odroczony):**
  - Zgodnie z decyzją Mateusza celowo nieruszany w tej fazie stabilizacji; pełna lista znalezionych problemów zapisana w [`docs/PILOT_PWA_BACKLOG.md`](./PILOT_PWA_BACKLOG.md).
- **Następny konkretny krok (2026-12-31 11:27):** Podbito wersję do **`0.1.1`** (`package.json`, `tauri.conf.json`, `Cargo.toml`, `Cargo.lock`) pod automatyczny upgrade WiX `MajorUpgrade` nad starą instalacją `0.1.0` (`30.12.2026 22:01`), wdrożono natywny wariant `side="fullscreen"` w `SheetContent.vue` (100% ekranu bez `w-3/4`/`sm:max-w-sm` i bez `max-w-[1680px]`) oraz podniesiono czcionki w `CanonAutoPowerOffGuide.vue` do `≥ 18 px`. Wszystkie bramki frontendu zielone (`vue-tsc` 0, Vitest `51/51`, `vite build` PASS). Gotowe do lokalnego `pnpm tauri build` i instalacji `MagicPhotobooth_0.1.1_x64_pl-PL.msi`.
