# history.md — Pamięć robocza projektu MagicPhotobooth

> Plik utrzymywany po każdym kamieniu milowym (4–6 linijek po polsku) dla szybkiego wznowienia pracy przez Antigravity lub lokalny model LLM offline (Ollama / LM Studio) po przeczytaniu `GEMINI.md`.

## Aktualny punkt stopu
- **Naprawiono zamykanie aplikacji Tauri w trybie mock (`2026-12-23 00:08`, gałąź `feature/polished-GUI`):** `mockAdapters.ts:exitToDesktop()` przejmował przycisk `Wyjdź z aplikacji` w `OperatorDrawer` bez wywołania natywnego IPC Tauri (`orchestrator_exit_to_desktop`), przez co w trybie `pnpm tauri dev` z `VITE_MOCK_HARDWARE=true` okno kiosku (`fullscreen: true`, `decorations: false`) się nie zamykało. Wstrzyknięto `onExitDesktop` w fabryce `createHardwarePorts` (`factories.ts`), delegujące do prawdziwego `createTauriOrchestratorPort().exitToDesktop()` gdy `isTauriRuntime()` jest `true` (po zwolnieniu webcama), a w czystej przeglądarce (`pnpm dev`) wyświetlające jasny komunikat `Ctrl+W` i raportujące ewentualny błąd w `settings.ts`.
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm test` (`23/23` PASS — nowy test regresyjny `exitToDesktop` w `factories.test.ts`), `vite build --mode production` (`VITE_MOCK_HARDWARE=false`, 0 ostrzeżeń).
- **Następny konkretny krok:** Potwierdzenie przez Mateusza zamknięcia aplikacji z `OperatorDrawer` (`Wyjdź z aplikacji` → `Potwierdź wyjście z apki`) w `pnpm tauri dev`; po jego zgodzie `git push` poprawki na `origin/feature/polished-GUI`.

---

## Mikro-raporty

### Wpis #29 — 2026-12-23 00:08 — Naprawa zamykania okna Tauri (`Wyjdź z aplikacji`) w trybie `VITE_MOCK_HARDWARE=true`
- **Co zrobiono:** Zidentyfikowano przyczynę niezamykania się aplikacji w `pnpm tauri dev` z włączonymi mockami (`mockAdapters.ts:exitToDesktop` tylko logował wpis bez wywołania `orchestrator_exit_to_desktop`). Rozszerzono `MockHardwareOptions` o opcjonalny callback `onExitDesktop`, wpięty w `factories.ts` na podstawie `isTauri()` (`@tauri-apps/api/core`) do prawdziwego `createTauriOrchestratorPort().exitToDesktop()`, dodano obsługę błędu i komunikat dla trybu przeglądarki w `settings.ts` oraz test regresyjny w `factories.test.ts`.
- **Zmienione pliki:** `src/services/adapters/mockAdapters.ts`, `src/services/factories.ts`, `src/stores/settings.ts`, `src/services/factories.test.ts`, `history.md`.
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm test` (`23/23` PASS), `vite build --mode production` (`VITE_MOCK_HARDWARE=false` OK).
- **Następny krok:** Test zamknięcia w `pnpm tauri dev` przez Mateusza, potem za jego zgodą `git push`.

### Wpis #28 — 2026-12-22 00:12 — Komplet makiet Plain SVG (poziom, pion `9:16` i plansza 5 proporcji Fluid RWD) + push gałęzi
- **Co zrobiono:** Zaktualizowano 4 makiety poziome (`01-start.svg`, `02-session-liveview.svg`, `03-summary-print.svg`, `04-operator-calibration.svg`) do stanu `ADR-0004`/`0005` i Fluid RWD, utworzono 3 nowe makiety pionowe `9:16` (`01-start-portrait.svg`, `02-session-portrait.svg`, `03-summary-print-portrait.svg`) oraz planszę porównawczą 5 proporcji dla interesariusza (`06-fluid-rwd-matrix.svg`), a także zsynchronizowano indeks i tabelę tokenów w `docs/design/UI_SPEC.md`.
- **Zmienione/utworzone pliki:** `docs/design/wireframes/{01-start,01-start-portrait,02-session-liveview,02-session-portrait,03-summary-print,03-summary-print-portrait,04-operator-calibration,06-fluid-rwd-matrix}.svg`, `docs/design/UI_SPEC.md`, `history.md`.
- **Weryfikacja:** PowerShell `[xml]` na wszystkich 9 plikach SVG (0 błędów), 0 obcych czcionek, 0 przestarzałych nazw, `vite build` z `VITE_MOCK_HARDWARE=false` (0 ostrzeżeń), `PR Reviewer` `APPROVE`, wypchnięto `test/devices-mock-and-solid-GUI-polishing` i `feature/polished-GUI` na `origin` (bez ruszania `main`).
- **Następny krok:** Przegląd makiet i żywego `pnpm dev` przez Mateusza/interesariusza → selektywny merge do `main` → `pnpm tauri build`.

### Wpis #27 — 2026-12-21 22:45 — Porty SOLID + mocki `.env` (`test/...`) oraz Fluid RWD + ergonomia IR (`feature/polished-GUI`) zweryfikowane w Playwright 7/7
- **Co zrobiono:** Na `test/devices-mock-and-solid-GUI-polishing` wydzielono 5 portów SOLID (`ports.ts`) i fabryki curried (`factories.ts`) z adapterami Tauri i Mock (webcam + fallback Canvas, wirtualny `DS-RX1`, pełny katalog błędów BE/CLI w `mockFaults.ts`, straż `vite.config.ts` przed buildem z mockami) przy 0 zmian w `src-tauri/`; na `feature/polished-GUI` wdrożono Fluid RWD (`@custom-variant portrait-stack`, `wysiwyg-stage`, jawne `font-size` z tokenów fluid CSS, `.touch-target::after`, `setPointerCapture` ±24 px pod IR, kontrast WCAG AA, recovery błędu druku, `MockHardwarePanel.vue`) i naprawiono wszystkie 5 defektów złapanych w pierwszym przelocie Playwright (w tym `.env` UTF-8 bez BOM).
- **Zmienione/utworzone pliki:** `.env`, `.env.example`, `vite.config.ts`, `src/vite-env.d.ts`, `src/style.css`, `src/App.vue`, `src/services/{ports,factories,factories.test,camera,printer,orchestrator,remote,health}.ts`, `src/services/adapters/{tauriAdapters,mockAdapters,mockFaults}.ts`, `src/stores/settings.ts`, `src/views/{StartView,SessionView,PrintView}.vue`, `src/components/{OperatorDrawer,MockHardwarePanel,ViewfinderCorners}.vue`, `src/components/ui/{button/index.ts,sheet/SheetContent.vue}`, `history.md`, `docs/STATUS.md`.
- **Weryfikacja:** Playwright E2E **7/7 viewportów PASS** (AC-1..AC-6, typografia/kontrast, 4/4 przepływy E2E + fault injection, 24 zrzuty PNG), `pnpm exec vue-tsc --noEmit` (0), `pnpm test` (`22/22`), prod build guard (`VITE_MOCK_HARDWARE=false` PASS / `true` BLOCKED), `PR Reviewer` `APPROVE`.
- **Następny krok:** Poranna weryfikacja Mateusza (`pnpm dev` na `feature/polished-GUI`), potem za jego zgodą scalenie SOLID + Fluid GUI (bez `.env`) do `main` i finalny `pnpm tauri build`.

### Wpis #26 — 2026-12-21 18:10 — Pełna synchronizacja plików handoffu (`GEMINI.md`, `AGENTS.md`, `SESSION_HANDOFF.md`, `README.md`) pod `08ae2ac` i tag snapshotu
- **Co zrobiono:** Wykryto rozjazd dokumentów kotwiczących i auto-ładowanych reguł po wdrożeniu `ADR-0005` (`96498c1` + `08ae2ac`) i zsynchronizowano `GEMINI.md` (wpisano zasady persony **Darek** + aktualny stack `ADR-0001`–`ADR-0005` + link do `SESSION_HANDOFF.md`), `AGENTS.md`, `.agents/rules/{rust-tauri2,typescript-functional-vue}.md`, `docs/SESSION_HANDOFF.md`, `README.md`, `docs/STATUS.md` i `docs/TEST_SCENARIOS.md`.
- **Zmienione pliki:** `GEMINI.md`, `AGENTS.md`, `.agents/rules/rust-tauri2.md`, `.agents/rules/typescript-functional-vue.md`, `docs/SESSION_HANDOFF.md`, `README.md`, `docs/STATUS.md`, `docs/TEST_SCENARIOS.md`, `history.md` (wyłącznie dokumentacja i reguły — zero zmian w kodzie).
- **Weryfikacja:** Pełny audyt spójności treści i linków + audyt `PR Reviewer` `APPROVE`; kod niezmieniony od zielonego `08ae2ac`.
- **Następny krok:** Nowa sesja -> ewentualny test manualny Mateusza -> `pnpm tauri build` (`.msi` `offlineInstaller`).

### Wpis #25 — 2026-12-20 14:20 — Naprawa ramek `5×15` (`0 px`), 1-klakowego strzału Canona `0x9128(3,1)` (`280 ms`), Playwright E2E i krytycznych uwag MSI Critic
- **Co zrobiono:** Przywrócono marginesy `5×15` (`STRIP_FOOTER_HEIGHT_PX = 120`, `548×534`) i ramki z `960b1b9` (`localStorage v4`, weryfikacja pikselowa `0 px`); naprawiono podwójne klapanie lustrem i rozjazd odliczania przez bezpośrednie `0x9128(3, 1)` + `0x9129(3)` w trakcie aktywnego Live View (~280 ms) i nieblokujący AF ze śledzeniem `AfBusy` (`DEFAULT_COUNTDOWN_DELAY_MS = 280`); wdrożono wszystkie krytyczne poprawki z audytu **MSI Packaging Critic** (CSP `connect-src 'self'`, WiX `installer-hooks.wxs` dla Firewalla `:3000` i zamykania sidecara, `publisher`/`upgradeCode`/`pl-PL`, bramka Zero-LGPL `dumpbin /symbols`, logowanie błędów `save_archive_jpeg`, UTF-8 w `printer.rs`, natychmiastowe zamykanie w `RunEvent::Exit`).
- **Zmienione/utworzone pliki:** `camera-cli/Program.cs`, `src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe`, `scripts/build-camera-sidecar.ps1`, `src-tauri/wix/installer-hooks.wxs`, `src-tauri/tauri.conf.json`, `src-tauri/src/{camera,lib,orchestrator,printer}.rs`, `src/domain/{types,compositor,compositor.test}.ts`, `src/stores/{session,settings}.ts`, `src/views/SessionView.vue`, `public/frames/mock-wedding-{2x6,4x6}.png`, `vite.config.ts`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `pnpm run build:camera` (Zero-LGPL `0` trafień), live 2-strzałowy test na EOS 1300D, Playwright E2E (kiosk WebView2 + Pilot PWA `390×844`), `cargo fmt`, `cargo clippy -D warnings`, `cargo test` (`14/14`), `vue-tsc` (0), `pnpm test` (`14/14`), `pnpm run build`.
- **Następny krok:** `PR Reviewer` → commit + `git push --all origin` → testy manualne Mateusza i finalny build `.msi`.

### Wpis #24 — 2026-12-20 13:37 — Bezokienkowy sidecar/CLI aparatu Canon (`ADR-0005`, NativeAOT WPD `raw ioctl`) zamiast `digiCamControl`
- **Co zrobiono:** Utworzono backup gałęzi `feature-backup-working-copy` (`45536dc`), zapisano `docs/adr/0005-headless-wpd-camera-sidecar.md`, wdrożono `camera-cli/` (`magicphotobooth-camera.exe`, NativeAOT `2,81 MB`, `SharpAstro.Canon.SDK 6.0.1751` MIT, tryb PowerShell CLI `status/af/capture/liveview/report` + headless HTTP daemon `serve --port 5513` bez `HTTP.sys`), dodano `scripts/build-camera-sidecar.ps1` i wpięto sidecar jako `externalBin` w `tauri.conf.json`, `orchestrator.rs`, `camera.rs` i `lib.rs` (z czystym zamykaniem sesji przy `RunEvent::Exit`).
- **Zmienione/utworzone pliki:** `docs/adr/0005-headless-wpd-camera-sidecar.md`, `camera-cli/{MagicPhotoboothCamera.csproj,Program.cs}`, `scripts/build-camera-sidecar.ps1`, `src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe`, `src-tauri/tauri.conf.json`, `src-tauri/src/{orchestrator,camera,lib}.rs`, `package.json`, `.gitignore`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** Live Canon EOS 1300D (`WPD raw ioctl`, Live View `16,1 FPS`, AF+`CancelAutoFocus`, 7–9 MB `5184×3456` JPEG), `dumpbin /dependents` (0 `.NET`/`vcruntime`), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`), `vue-tsc` (0), `pnpm test` (`14/14`), `pnpm run build` (OK).
- **Następny krok:** `PR Reviewer` -> commit + `git push --all origin` -> pełny przelot **Playwright E2E** (kiosk + Pilot PWA) -> audyt **MSI Packaging Critic**.

### Wpis #23 — 2026-12-20 12:28 — Pełny zapis przekazania sesji (`SESSION_HANDOFF.md` + lista 10 subagentów) i push na GitHub
- **Co zrobiono:** Utworzono kompletny dokument przejęcia `docs/SESSION_HANDOFF.md` (zasady współpracy z Mateuszem, tabela wszystkich 10 subagentów z tej sesji i ich artefaktów, odkrycia `DS-RX1 TFSM+0x78` / Canon AF / PWA `HEAD /api/ping`, zmienne MSVC do kompilacji), podpięto go w `AGENTS.md`, zaktualizowano `docs/STATUS.md` i `history.md`, wykonano audyt `PR Reviewer` i wypchnięto całość na `origin/main`.
- **Zmienione/utworzone pliki:** `docs/SESSION_HANDOFF.md`, `AGENTS.md`, `docs/STATUS.md`, `history.md` (+ zmiany kodu z Wpisu #22).
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit` (0), `pnpm test` (`14/14`), `pnpm run build` (`2.58 s`), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`), `PR Reviewer` `APPROVE`.
- **Następny krok:** Nowa sesja -> finalny build `.msi` (`offlineInstaller`).

### Wpis #22 — 2026-12-20 12:25 — Live View + AF fallback, ramki `5 mm / 2,5 cm` (cache v3) i zero-payload `HEAD/OPTIONS /api/ping`
- **Co zrobiono:** Dodano czekanie na pierwszą klatkę Live View przed odliczaniem (`session.ts`) i `250 ms` rozruchu przed minimalizacją (`camera.rs`), dodano `350 ms` na opadnięcie lustra Canona i automatyczny fallback `CaptureNoAf` po 3,6 s (`session.ts`, `settings.ts`), przebudowano ramki Mock PNG (`5 mm` / `2,5 cm`, `STRIP_FOOTER_HEIGHT_PX = 260`, `STORAGE_KEY v3` z cache-busterem, `SessionView` `548:488`) oraz wdrożono lekki `HEAD`/`OPTIONS /api/ping` (`204`, 0 B) z odpytywaniem co 4 s i pauzą przy wygaszonym ekranie (`remote.rs`).
- **Zmienione pliki:** `src-tauri/src/{camera,remote}.rs`, `src/domain/compositor.ts`, `src/stores/{session,settings}.ts`, `src/views/SessionView.vue`, `public/frames/mock-wedding-{4x6,2x6}.png`, `history.md`.
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit`, `pnpm test` (`14/14`), `pnpm run build` (`2.58 s`), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`).
- **Następny krok:** Przetestować na żywo w `pnpm tauri dev`, potem commit/push i build `.msi`.

### Wpis #21 — 2026-12-19 21:08 — Pilot jako PWA + monit „Zatwierdzam” z czytnikiem QR z kamery
- **Co zrobiono:** Dodano publiczne endpointy PWA (`/manifest.webmanifest`, `/sw.js`, `/icon.svg`) oraz przycisk `Zainstaluj PWA` w pilocie operatora (`src-tauri/src/remote.rs`); zapisano token w `localStorage` dla płynnego odświeżania i startu z ikony PWA; przy wygaśnięciu/odświeżeniu nieważnego tokena (`401`) wyświetlany jest monit z przyciskiem **„Zatwierdzam — otwórz czytnik QR”**, który uruchamia kamerę telefonu (`getUserMedia` + `BarcodeDetector` + fallback aparat `capture="environment"`) i automatycznie ponownie paruje pilota.
- **Zmienione pliki:** `src-tauri/src/remote.rs`, `history.md`.
- **Weryfikacja:** `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`).
- **Następny krok:** Test na żywo lub audyt `PR Reviewer` → commit + push → finalny `.msi`.

### Wpis #20 — 2026-12-19 21:06 — Gałązki w ramkach Mock, domyślny AF ON i 1-przyciskowa kalibracja z korektą reakcji 200 ms
- **Co zrobiono:** Zaktualizowano obie ramki Mock PNG (`1844×1240` i `1240×1844` @ 300 DPI) o złote botaniczne gałązki najeżdżające na zdjęcie w lewym górnym i prawym dolnym rogu (symetrycznie na obu paskach `2× 5×15`); ustawiono domyślny autofokus `useAutofocus = true` w `settings.ts` i `lib.rs` (z opcją wyłączenia w `OperatorDrawer.vue`); scalono stoper i wyzwolenie strzału kalibracyjnego w `remote.rs` pod jednym przyciskiem z automatycznym odjęciem `200 ms` czasu reakcji człowieka i natychmiastowym zapisem opóźnienia.
- **Zmienione pliki:** `public/frames/mock-wedding-{4x6,2x6}.png`, `src/stores/settings.ts`, `src/components/OperatorDrawer.vue`, `src-tauri/src/{lib,remote}.rs`, `history.md`.
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit`, `pnpm test` (`14/14`), `pnpm run build`, `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`).
- **Następny krok:** Akceptacja Mateusza -> `PR Reviewer` -> commit/push i budowa finalnego instalatora `.msi`.

### Wpis #19 — 2026-12-19 20:56 — Poziome `15×10` (`1844×1240`), czysty QR, klikalny ekran 32", ramki Mock PNG i sterowanie AF
- **Co zrobiono:** Zmieniono `portrait_4x6` w `compositor.ts` na poziom `1844×1240 px` (i `PC` w `printer.rs` `CUT=0`) usuwając pionowe przycinanie twarzy z poziomej matrycy Canona; naprawiono kod QR (`QRCode.toDataURL` + `<img>` z marginesem); przywrócono pełną klikalność i powiększono napisy pod ekran 32" (2 m) w `StartView`, `SessionView` i `PrintView`; wygenerowano dwie 300-DPI ramki weselne PNG z przezroczystymi oknami (`public/frames/mock-wedding-{4x6,2x6}.png`) z przyciskami `Mock` w `OperatorDrawer.vue`; dodano `camera_autofocus` (`LiveView_Focus`) i opcję `useAutofocus` (`Capture` vs `CaptureNoAf`).
- **Zmienione/utworzone pliki:** `src-tauri/src/{camera,lib,printer}.rs`, `src/domain/{compositor,compositor.test}.ts`, `src/services/camera.ts`, `src/stores/{settings,session}.ts`, `src/views/{StartView,SessionView,PrintView}.vue`, `src/components/OperatorDrawer.vue`, `public/frames/mock-wedding-{4x6,2x6}.png`, `history.md`.
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm test` (`14/14`), `pnpm run build` (`894 ms`), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`).
- **Następny krok:** Live test na `pnpm tauri dev` (wszystkie punkty), następnie commit/push i finalny `.msi`.

### Wpis #18 — 2026-12-19 20:44 — Naprawa gilotyny DS-RX1 (`TFSM+0x78`), poprawki UI `OperatorDrawer` i `README.md`
- **Co zrobiono:** Wykryto w `DSRX1RN.DLL` i `CSJCYLM.DLL`, dlaczego `XpsDocumentWriter` nie uruchamiał gilotyny (Unidrv nie aktualizował `TFSM+0x78` w prywatnym `OEMDEV`), przepisano `print_direct_to_queue` w `src-tauri/src/printer.rs` na natywne Win32 `CreateDCW` + `PTConvertPrintTicketToDevMode` + `TFSM+0x78 = 1/0` (potwierdzono w `.prn` bit `0x10` i dokładny raster `1240×1844`), naprawiono panic Tauri przez newtype `PrinterQueueState`/`ArchiveEventState` w `lib.rs`, przeprojektowano `OperatorDrawer.vue` (szerokość `640px`, brak poziomego scrolla, format `Pełne zdjęcie 10×15` / `Dwa paski 5×15` i start sesji na górze, stabilne przyciski `Wgraj PNG` pod WebView2, stały przycisk `Wyjdź z aplikacji` w stopce) oraz spisano `README.md`.
- **Zmienione pliki:** `src-tauri/src/{printer,lib}.rs`, `src/components/OperatorDrawer.vue`, `README.md`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm test` (`14/14`), `pnpm run build` (`1.26 s`), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`).
- **Następny krok:** Za zgodą Mateusza uruchomić `pnpm tauri dev`, potwierdzić fizyczne cięcie gilotyną na 1 kartce i wyklikać nowy `OperatorDrawer`, potem commit i finalny `.msi`.

### Wpis #17 — 2026-12-19 20:24 — Dokończenie frontendu ADR-0004: tryb bez dotyku gości, lustrzane Live View, QR, ramki PNG i Centrum Powiadomień
- **Co zrobiono:** Podpięto pełne sterowanie pilota operatora i nakładanie ramek PNG w `src/stores/session.ts`; zaktualizowano HTML pilota w `src-tauri/src/remote.rs` (pole liczbowe ms bez suwaka + lista aktywnych powiadomień z przyciskiem `✓ Wykonane` i archiwum na dole); przepisano `App.vue`, `StartView.vue`, `SessionView.vue`, `PrintView.vue` (tryb wyłącznie operatorski bez przycisków gości i żargonu, lustrzane `scale-x-[-1]` tylko w Live View, spokojna plansza przerwy, globalny gest 3 s z pierścieniem postępu) oraz `OperatorDrawer.vue` (QR SVG offline, pole liczbowe ms bez suwaka i bez przycisku Zapisz, toast auto-zapisu, próbne zdjęcie+wydruk, archiwum `C:\Zapisy z fotobudki`, ramki PNG `1240×1844`, `CanonAutoPowerOffGuide`, centrum powiadomień, autostart i wyjście do pulpitu).
- **Zmienione pliki:** `src-tauri/src/remote.rs`, `src/stores/session.ts`, `src/App.vue`, `src/views/{StartView,SessionView,PrintView}.vue`, `src/components/OperatorDrawer.vue`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `pnpm test` (`14/14`), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build` (`1.22 s`), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`).
- **Następny krok:** Po zgodzie operatora fizyczny test druku `DS-RX1` (`CUT_2INCH`) i pełny przelot na żywo (`pnpm tauri dev`), potem `.msi`.

### Wpis #16 — 2026-12-19 18:42 — Snapshot Cloud VM Handoff: backend ZERO-GUI (`DS-RX1`, `archive`, `diagnostics`, `orchestrator`, QR pilot) + testy Canona 1300D
- **Co zrobiono:** Wdrożono backend Rust `ADR-0004` (`printer.rs` bezpośredni druk `DS-RX1` `CUT_2INCH` bez HFP, `archive.rs` `C:\Zapisy z fotobudki\<YYYY-MM-DD Nazwa>\RAW` i `\Wydruki`, `diagnostics.rs` z instrukcjami i ptaszkiem „Wykonane” spadającym do archiwum, `orchestrator.rs` tray+autostart, `remote.rs` QR+token 3-zakładkowy pilot, `camera.rs` `127.0.0.1:5513` + `CaptureNoAf`), zmierzono żywego Canona 1300D (`550 ms` migawka, `2 ms` Live View, `5184×3456`), dodano serwisy TS, `settings.ts`, `sheetRenderer.ts` (ramki PNG), `CanonAutoPowerOffGuide.vue`, `FRAME_GUIDELINE.md`, `PLAN_B_EMERGENCY_CARD.md`, `HARDWARE_AND_ARCHITECTURE_GUIDE.md` oraz pełną instrukcję `docs/CLOUD_VM_HANDOFF.md`.
- **Zmienione/utworzone pliki:** `src-tauri/src/{archive,camera,diagnostics,lib,orchestrator,printer,remote}.rs`, `src-tauri/tauri.conf.json`, `src/domain/{types,compositor.test}.ts`, `src/services/{orchestrator,printer,remote,sheetRenderer}.ts`, `src/stores/settings.ts`, `src/components/CanonAutoPowerOffGuide.vue`, `package.json`, `pnpm-lock.yaml`, `docs/{CLOUD_VM_HANDOFF,HARDWARE_AND_ARCHITECTURE_GUIDE,PLAN_B_EMERGENCY_CARD,STATUS}.md`, `docs/design/FRAME_GUIDELINE.md`, `history.md`.
- **Weryfikacja:** `pnpm test` (`14/14`), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build` (OK), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`14/14`), `PR Reviewer` `APPROVE`.
- **Następny krok:** Przejęcie w Cloud VM według `docs/CLOUD_VM_HANDOFF.md` (widoki Vue + `session.ts` + endpoint `resolve`), potem powrót lokalnie na Windows 11 pod próbny wydruk `DS-RX1`.

### Wpis #15 — 2026-12-19 17:43 — Punkt stopu `ZAPIS`: audyt operatora, badanie ZERO-GUI, `ADR-0003`/`ADR-0004` i push na GitHub
- **Co zrobiono:** Uruchomiono audyt nietechnicznego operatora (`docs/OPERATOR_UX_AUDIT.md`), przeprowadzono badanie ZERO-GUI (`DSRX1.GPD` natywnie wspiera `PR_4x6 + MarginOff + CUT_2INCH`, `digiCamControl` działa w trayu przez `settings.json`, ale ma nieuruchomiony `_shutdownTimer`), zapisano `ADR-0003` (ścieżki HFP v3.4.60) oraz `ADR-0004` (zatwierdzony docelowy pakiet przed `.msi`: bezpośredni druk `DS-RX1` ZERO-GUI, ramki PNG `1240×1844`, pilot QR+token wyłącznie dla operatora, lustrzane Live View, brak dotyku gości, grafika SVG Canon Auto Power Off) oraz dopisano backlog (tryb samoobsługowy, glow z kolorów ramki, skill `visual-callout-explainer`) w `docs/COMMERCIAL_EVALUATION.md`.
- **Zmienione/utworzone pliki:** `docs/adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md`, `docs/COMMERCIAL_EVALUATION.md`, `docs/STATUS.md`, `history.md` (zero zmian w kodzie w ramach `ZAPIS`).
- **Weryfikacja:** Brak zmian w kodzie od zielonej weryfikacji `7b4ac46` (`14/14` Vitest, `10/10` Rust, `0` błędów `vue-tsc`/`clippy`); przeprowadzono obowiązkowy audyt `PR Reviewer` przed `git push`.
- **Następny krok:** Wdrożyć `ADR-0004` (bezpośredni druk `DS-RX1` + orkiestrator ZERO-GUI + pilot QR/token + ramki PNG `1240×1844` + `FRAME_GUIDELINE.md` + `CanonAutoPowerOffGuide.vue`) -> fizyczny test druku i aparatu -> build `.msi`.

### Wpis #14 — 2026-12-19 16:26 — Poprawki P0 po audycie `roast-me` i raportach diagnostycznych (Canon + DNP)
- **Co zrobiono:** Wdrożono wszystkie 5 poprawek P0: pełno-rozdzielcze pobieranie `/image/<basename>` (z fallbackiem `/preview.jpg`), filtr `?`/`-` i twardy błąd po timeout 8 s + guard duplikatu bajtów, hydrację ścieżek HFP do Rusta przy starcie, tryb kiosku `fullscreen: true`/`decorations: false`, 3-sekundowe przytrzymanie przycisku operatora, auto-reset sesji (`20 s` po druku / `90 s` bezczynności), reset kopii do `1` i cap `MAX_COPIES = 6`, freeze-frame w pre-triggerze, atomowy lock `kiosk_ready` w `remote.rs`, offline wykrywanie LAN IPv4, obsługę `print_failed` w stanie `summary` oraz ramkę kadru proporcji arkusza w `SessionView`.
- **Zmienione pliki:** `src-tauri/src/{camera,printer,remote,lib}.rs`, `src-tauri/tauri.conf.json`, `src/domain/{types,session,session.test,compositor.test}.ts`, `src/services/camera.ts`, `src/stores/{settings,session}.ts`, `src/App.vue`, `src/views/{StartView,SessionView,PrintView}.vue`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `pnpm test` (`14/14`), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build` (1.27 s), `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`10/10`).
- **Następny krok:** Akcja fizyczna (uruchomienie HFP v3.4.60 + EULA, włączenie Canon EOS 1300D), zgoda na domyślne ścieżki HFP `s4x6`/`s6x2_2`, 1 próbny wydruk kalibracyjny i Krok 7 (build `.msi`).

### Wpis #13 — 2026-12-19 16:21 — Widoki Editorial Atelier (Vue 3 + shadcn-vue) i raport komercjalizacji (Krok 6)
- **Co zrobiono:** Dodano komponenty `shadcn-vue` (`Sheet`, `Slider`, `Input`, `Separator`, `Alert`) bez CDN, wdrożono 4 widoki *Editorial Atelier* (`StartView.vue`, `SessionView.vue` 2A/2B z pełnoekranowym Live View i ukrytym GUI w odliczaniu, `PrintView.vue` z podglądem arkusza i stepperem kopii, `OperatorDrawer.vue` pod `Ctrl+Shift+O`, `ViewfinderCorners.vue`, `App.vue`) oraz utrwalono audyt licencji OSS/komercyjnych w `docs/COMMERCIAL_EVALUATION.md`.
- **Zmienione/utworzone pliki:** `src/App.vue`, `src/style.css`, `src/components/{ViewfinderCorners,OperatorDrawer}.vue`, `src/components/ui/{sheet,slider,input,separator,alert}/*`, `src/views/{StartView,SessionView,PrintView}.vue`, `docs/COMMERCIAL_EVALUATION.md`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `pnpm test` (`13 passed`), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build` (OK w 5.18s), czystość `src/domain/`, zero `any` w `src/`, zero URL CDN w `src/style.css`.
- **Następny krok:** Odebrać raporty subagentów (`Camera Diagnostics`, `DNP Printer Test`, `Roast-Me Auditor`), załatać ewentualne P0 i zbudować `.msi` w Kroku 7.

### Wpis #12 — 2026-12-19 14:46 — Czysty kompozytor TS (1240×1844, 300 DPI), maszyna stanów sesji i Pinia Setup Stores (Krok 5)
- **Co zrobiono:** Zaimplementowano czystą warstwę domenową `src/domain/{types,compositor,session}.ts` (geometria `1240×1844 px`, `SAFE_MARGIN = 36 px`, symetryczne duplikowanie pasków wokół `x = 620 px`, `computeCoverCrop`, `patchJpegDpi` 300 DPI JFIF, niemutowalna maszyna stanów `transitionSession` i `computeCaptureTiming` z pre-triggerem pod `opóźnienie odliczania (ms)`), adapter Canvas `src/services/sheetRenderer.ts`, Pinia Setup Stores `src/stores/{settings,session}.ts` oraz 13 testów Vitest.
- **Zmienione/utworzone pliki:** `package.json`, `pnpm-lock.yaml`, `src/domain/{types,compositor,session}.ts`, `src/domain/{compositor,session}.test.ts`, `src/services/{printer,sheetRenderer}.ts`, `src/stores/{settings,session}.ts`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `pnpm test` (`13 passed`, 2 pliki), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build` (OK), skan czystości `src/domain/` i zero `any`.
- **Następny krok:** Krok 6 — widoki Vue 3 + `shadcn-vue` (`StartView`, `SessionView 2A/2B`, `PrintView`, `OperatorDrawer`) i integracja Live View po potwierdzeniu `TAK`.

### Wpis #11 — 2026-12-18 02:35 — Nocny audyt `roast` i zamknięcie czwartkowego checkpointu snu
- **Co zrobiono:** Wykonano audyt `roast` po Krokach 3, 4 i rewizji *Editorial Atelier* (`093322f`), dopisano wpis do `docs/roast-log.md` oraz zamknięto czwartkowy bezpiecznik snu w `docs/STATUS.md`.
- **Zmienione pliki:** `docs/roast-log.md`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** Statyczny skan potwierdził 0 wystąpień `.unwrap()` / `std::sync::Mutex` w `src-tauri/src/*.rs` i czystą granicę `src/domain/`; brak zmian w kodzie od zielonej weryfikacji `093322f`.
- **Następny krok:** Sen, a w piątek rano fizyczny handoff sprzętu (Krok 1) + start **Kroku 5** (kompozytor TS `1240 x 1844 px` + maszyna stanów sesji + Vitest).

### Wpis #10 — 2026-12-18 01:40 — Rewizja designu Editorial Atelier (UI_SPEC, 5 makiet SVG i pilot LAN w remote.rs)
- **Co zrobiono:** Zrewidowano cały pakiet UI według `pencilplaybook`, `unslop` i `shadcn-vue`: w `src-tauri/src/remote.rs` i `05-mobile-remote.svg` zastąpiono pigułkowy wyzwalacz koncentrycznym spustem migawki (`184 / 148 / 122 px`) i segmented switcherem z miniaturami papieru; zaktualizowano `01-start.svg` (asymetryczny split `42/58`, bez martwego slotu `2×2`), `02-session-liveview.svg` (otwarty pierścień odliczania + recenzja `64/36`), `03-summary-print.svg` (język gości, kompaktowy stepper kopii), `04-operator-calibration.svg` (`Input` `rounded-lg`) oraz `docs/design/UI_SPEC.md` (Sentence case, znaczniki wizjera `1px` zamiast liści).
- **Zmienione pliki:** `docs/design/UI_SPEC.md`, `docs/design/wireframes/01-start.svg`..`05-mobile-remote.svg`, `src-tauri/src/remote.rs`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** PowerShell `[xml]` na 5 plikach SVG (OK), brak obcych czcionek (tylko `Lora`), `cargo fmt --check`, `cargo check --offline`, `cargo clippy --offline -- -D warnings`, `cargo test --offline` (10/10 ok).
- **Następny krok:** Krok 5 — funkcyjny kompozytor TS (`1240 x 1844 px`), maszyna stanów sesji i konfiguracja `opóźnienie odliczania (ms)`.

### Wpis #9 — 2026-12-18 01:13 — Snapshot po Kroku 4 i dodaniu skilla `pencilplaybook`
- **Co zrobiono:** Zapisano czysty snapshot stanu repozytorium po ukończeniu Kroku 4 (`0630486`) i instalacji skilla `pencilplaybook` (`6861cbd` w `.agents/skills/pencilplaybook/`), zaktualizowano `docs/STATUS.md` i `history.md` oraz oznaczono stan lokalnym tagiem Git `snapshot-krok4-2026-12-18`.
- **Zmienione pliki:** `.agents/skills/pencilplaybook/*`, `skills-lock.json` (`6861cbd`), `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** Brak zmian w kodzie aplikacji od ostatniej zielonej weryfikacji Kroku 4 (`10/10` testów Rust, `0` błędów `vue-tsc`/`clippy`), czyste `git status --short`.
- **Następny krok:** `roast` (jeśli zamykamy dzień) albo start **Kroku 5** (kompozytor TS `1240 x 1844 px` + maszyna stanów sesji).

### Wpis #8 — 2026-12-17 21:38 — Backend Rust: camera.rs, printer.rs, serwer LAN axum :3000 i ACL (Krok 4)
- **Co zrobiono:** Zaimplementowano moduły Rust: `error.rs` (`CommandError` przez `thiserror`), `camera.rs` (wszystkie 7 endpointów `digiCamControl :5513`, walidacja JPEG, zero `.unwrap()`), `printer.rs` (`PrintLayout` `portrait_4x6`/`strips_2x6`, atomowy zapis `N` kopii `.part -> .jpg` w `spawn_blocking` do `4x6 Default` i `2x6 Default (DriverCut)`) oraz `remote.rs` (serwer LAN `axum :3000` z mobilnym HTML w palecie marki, `/api/status`, `/api/trigger` emitującym `remote-trigger`). Zarejestrowano 14 komend async w `lib.rs`, zaktualizowano `capabilities/default.json` i dodano adaptery `src/services/{ipc,camera,printer,remote}.ts`.
- **Zmienione/utworzone pliki:** `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/capabilities/default.json`, `src-tauri/src/{error,camera,printer,remote,lib}.rs`, `src/services/{ipc,health,camera,printer,remote}.ts`, `src/stores/booth.ts`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `cargo fmt --check`, `cargo check --offline`, `cargo clippy --offline -- -D warnings`, `cargo test --offline` (10/10 ok — mock HTTP dla `camera.rs`, testy plikowe HFP i testy routera `axum`), `pnpm exec vue-tsc --noEmit` i `pnpm run build`.
- **Następny krok:** Krok 5 — funkcyjny kompozytor TS (`1240 x 1844 px`), maszyna stanów sesji i konfiguracja `opóźnienie odliczania (ms)` po potwierdzeniu `TAK`.

### Wpis #7 — 2026-12-17 20:54 — Inicjalizacja szkieletu Tauri 2.0 + Vue 3 + Tailwind CSS v4 + shadcn-vue (Krok 3)
- **Co zrobiono:** Zainicjalizowano frontend Vite 8 + Vue 3 + TypeScript 6 (`strict: true`) + Pinia 4 (`useBoothStore`) + Tailwind CSS v4 + `shadcn-vue` (`reka-nova`, przyciski `rounded-full`, `@fontsource/lora` offline, paleta Midnight Navy + Champagne Gold z `UI_SPEC.md`) oraz backend Tauri 2.0 (`magicphotobooth`, `targets: ["msi"]`, `webviewInstallMode.type = "offlineInstaller"`, `capabilities/default.json`, CSP bez CDN, async `health_check` bez `.unwrap()`).
- **Zmienione/utworzone pliki:** `package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `tsconfig*.json`, `components.json`, `index.html`, `src/*`, `src-tauri/*`, `docs/STATUS.md`, `history.md`.
- **Weryfikacja:** `vue-tsc --noEmit` (0 błędów), `pnpm run build` (zbundle'owane lokalnie `@fontsource/lora`), `cargo fmt --check`, `cargo check --offline`, `cargo clippy --offline -- -D warnings`, `cargo test --offline` (1 passed).
- **Następny krok:** Krok 4 — implementacja modułów Rust (`camera.rs`, `printer.rs`, `axum :3000`) po potwierdzeniu `TAK`.

### Wpis #6 — 2026-12-17 20:40 — Commity bazowe, pierwszy roast oraz instalacja `roast-prompts` i `roast-me`
- **Co zrobiono:** Wykonano pierwszy audyt `roast` w `docs/roast-log.md`, zacommitowano kotwice i design (`9baa83e`), a następnie doinstalowano bez kolizji nazw `roast-prompts` (`ericrisco/rsc-harness --skill roast-me`) i `roast-me` (`mfranzon/roast-me`) w commicie `49ee4c2`.
- **Zmienione pliki:** `docs/roast-log.md`, `.agents/skills/roast-prompts/*`, `.agents/skills/roast-me/*`, `skills-lock.json`, `history.md`.
- **Weryfikacja:** `git log -n 2 --oneline` (`49ee4c2`, `9baa83e`), brak kolizji `name:` w frontmatterach skilli.
- **Następny krok:** Start czystego wątku pod **Krok 3** (inicjalizacja Tauri 2.0 + Vue 3 + Tailwind v4 + `shadcn-vue`).

### Wpis #5 — 2026-12-17 19:45 — Poprawki UI: wyłącznie przyciski pill, ukryte GUI w odliczaniu, czcionka Lora
- **Co zrobiono:** W `docs/design/UI_SPEC.md` oraz wszystkich 5 plikach `Plain SVG` (`01-start.svg`..`05-mobile-remote.svg`) ujednolicono przyciski do pełnego kształtu pill (`rounded-full` / `rx = h/2`), rozpisano tryb pełnego podglądu bez GUI w trakcie odliczania `4..1` (stan `2A` vs recenzja `2B`) oraz ujednolicono typografię do jednej czcionki `Lora, "Lora Fallback: Arial", sans-serif` (`tabular-nums`).
- **Zmienione pliki:** `docs/design/UI_SPEC.md`, `docs/design/wireframes/01-start.svg`..`05-mobile-remote.svg`, `history.md`.
- **Weryfikacja:** PowerShell `[xml]` przeszedł na wszystkich 5 plikach SVG; `Select-String` potwierdził zero wystąpień starych czcionek (`Inter`, `JetBrains`, `Cormorant`, `Playfair`).
- **Następny krok:** Lokalny commit + start Kroku 3 (inicjalizacja Tauri 2.0 + Vue 3 + Tailwind v4 + `shadcn-vue`).

### Wpis #4 — 2026-12-17 19:43 — Instalacja toolchaina Windows zakończona (Krok 1 dev ready)
- **Co zrobiono:** Zainstalowano przez `winget` brakujące narzędzia deweloperskie na Windows 11 (`Rustlang.Rustup`, `Microsoft.VisualStudio.2022.BuildTools` z `VCTools`, `Inkscape.Inkscape`, `dukus.digiCamControl`); `DNP Hot Folder Print` nie występuje w `winget` (wymaga ręcznego pobrania ze strony DNP).
- **Zmienione pliki:** `docs/STATUS.md`, `history.md` (brak zmian w kodzie).
- **Weryfikacja:** `rustc 1.100.1`, `cargo 1.100.1`, `link.exe` (`MSVC 14.44.35207`), Windows SDK `10.0.26100.0`, `Inkscape 1.4.4`, `CameraControl.exe 2.1.6.0` obecne na dysku (nowe sesje powłoki wczytają `C:\Users\mateu\.cargo\bin` z `PATH`).
- **Następny krok:** Handoff sprzętowy (`digiCamControl :5513`, `DNP HFP`, Canon EOS 1300D) oraz start Kroku 3 (szkielet Tauri 2.0 + Vue 3).

### Wpis #3 — 2026-12-17 19:40 — Paleta marki „Magiczny Moment Event” (Midnight Navy + Champagne Gold) w UI_SPEC i SVG
- **Co zrobiono:** Przestawiono `docs/design/UI_SPEC.md` oraz wszystkie 5 makiet `Plain SVG` na kolorystykę poniżej *above the fold* z przesłanego zrzutu strony marki (`#0E1729` / `#0B1220` / `#162033`, akcent `#D6BA73`, nagłówki szeryfowe `#DFC88A`, tekst `#F1EFEA`, delikatne złote motywy roślinne w narożnikach Start i pilota LAN).
- **Zmienione pliki:** `docs/design/UI_SPEC.md`, `docs/design/wireframes/01-start.svg`..`05-mobile-remote.svg`, `history.md`.
- **Weryfikacja:** Wszystkie 5 plików SVG przeszły ponowną walidację parserem `[xml]` w PowerShell.
- **Następny krok:** Odebranie raportu `DevOps Installer` (Krok 1) i start Kroku 3.

### Wpis #2 — 2026-12-17 19:31 — Specyfikacja UI oraz 5 makiet Plain SVG ze szkiców ręcznych (pre-Krok 6)
- **Co zrobiono:** Dodano `.gitignore` (`AI-USER-COMMUNICATION/` wykluczone) oraz pełny pakiet designu UI pod `Snapshot v8` i 4 odręczne szkice użytkownika: `docs/design/UI_SPEC.md` (paleta „Warm Dark Graphite”, mapowanie `shadcn-vue` + Tailwind v4) i 5 edytowalnych makiet `Plain SVG` (`01-start.svg`, `02-session-liveview.svg`, `03-summary-print.svg`, `04-operator-calibration.svg`, `05-mobile-remote.svg`).
- **Zmienione/utworzone pliki:** `.gitignore`, `docs/STATUS.md`, `docs/design/UI_SPEC.md`, `docs/design/wireframes/01-start.svg`..`05-mobile-remote.svg`.
- **Weryfikacja:** Wszystkie 5 plików SVG zwalidowane parserem `[xml]` w PowerShell (`viewBox` `1920x1080` i `390x844`); `git status -s` potwierdza wykluczenie `AI-USER-COMMUNICATION/`.
- **Następny krok:** Odebranie raportu `DevOps Installer` (Krok 1), ewentualny handoff `digiCamControl`/`DNP HFP` i start Kroku 3.

### Wpis #1 — 2026-12-17 19:23 — Inicjalizacja kotwic repozytorium, reguł, ADR i skilli (Krok 2)
- **Co zrobiono:** Utworzono `GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001-mvp-windows-stack.md`, `docs/adr/0002-workflow-skills-and-roast.md`, `docs/roast-log.md`, `.agents/mcp_config.json` (Playwright MCP), 4 reguły w `.agents/rules/*` oraz 3 skille projektowe (`roast`, `hardware-handoff`, `pr-reviewer`); zainstalowano 5 skilli zewnętrznych (`tauri`, `rust-skills`, `vue-best-practices`, `vue-pinia-best-practices`, `shadcn-vue`).
- **Zmienione/utworzone pliki:** `GEMINI.md`, `AGENTS.md`, `history.md`, `skills-lock.json`, `docs/*`, `.agents/*`.
- **Weryfikacja:** Sprawdzono obecność wszystkich plików i katalogów w `.agents/skills/`, `.agents/rules/`, `docs/` oraz `git status --short` (`AI-USER-COMMUNICATION/` bez zmian, `.gitignore` nieutworzony).
- **Następny krok:** Krok 1 — weryfikacja toolchainu na natywnym Windows 11 (`rustc`, `cargo`, `node`, `pnpm`, WebView2) i sprawdzenie gotowości sprzętu (`digiCamControl :5513`, `DNP HFP`).
