# STATUS — MagicPhotobooth MVP (17–19.12.2026)

- **Cel główny:** Działająca aplikacja fotobudki Tauri 2.0 (`.msi` `offlineInstaller`) na stanowisku Windows 10 (dev: natywny Windows 11).
- **Twardy deadline MVP:** Sobota `19.12.2026`, godz. `12:00` (bufor `12:00–18:00`).

## Checklista 7 kroków MVP (`Snapshot v8`)

- [x] **Krok 1:** Weryfikacja sprzętowa na żywo i toolchain dev gotowe (Canon EOS 1300D po fabrycznym `WPD raw ioctl` + `magicphotobooth-camera.exe` z `ADR-0005`, drukarka DNP `DS-RX1` na `USB001` z bezpośrednim drukiem `CreateDCW` + `TFSM+0x78` z `ADR-0004`; wcześniejsze testy `digiCamControl`/HFP zastąpione rozwiązaniem ZERO-GUI).
- [x] **Krok 2:** Utworzenie plików kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001-*.md`, `docs/adr/0002-*.md`, `docs/roast-log.md`), reguł `.agents/rules/*`, MCP `.agents/mcp_config.json` oraz skilli projektowych (`roast`, `hardware-handoff`, `pr-reviewer`) i zewnętrznych (`tauri`, `rust-skills`, `vue-best-practices`, `vue-pinia-best-practices`, `shadcn-vue`, `pencilplaybook`).
- [x] **Krok 3:** Inicjalizacja Tauri 2.0 + Vue 3 + TypeScript + Tailwind v4 + `shadcn-vue` (`reka-nova`, `Lora` offline, paleta Midnight Navy + Champagne Gold, `targets: ["msi"]`, `webviewInstallMode.type = "offlineInstaller"`).
- [x] **Krok 4:** Backend Rust (`camera.rs` dla `digiCamControl :5513`, `printer.rs` z atomowym zapisem `N` kopii do `4x6 Default` / `2x6 Default (DriverCut)`, `remote.rs` z serwerem LAN `axum :3000`, `capabilities/default.json` least-privilege ACL oraz typowane adaptery `src/services/*`).
- [x] **Krok 5:** Funkcyjny kompozytor TS (`1240 × 1844 px`, `SAFE_MARGIN = 36 px`, `patchJpegDpi` 300 DPI) + czysta maszyna stanów sesji (`src/domain/session.ts`, `computeCaptureTiming` dla `opóźnienie odliczania (ms)`) + adapter Canvas (`src/services/sheetRenderer.ts`) + Pinia Setup Stores (`useSettingsStore`, `useSessionStore`) + 13 testów Vitest.
- [x] **Krok 6:** Makieta Inkscape (`Plain SVG` Editorial Atelier) -> komponenty `shadcn-vue` + Tailwind + Live View (`StartView`, `SessionView 2A/2B`, `PrintView`, `OperatorDrawer`, `ViewfinderCorners`) + spisane wytyczne komercjalizacji `docs/COMMERCIAL_EVALUATION.md`.
- [ ] **Krok 7:** *(Cały kod `ADR-0004` + `ADR-0005` + Playwright E2E + audyt MSI Packaging Critic ukończony na `08ae2ac`: bezokienkowy sidecar NativeAOT `magicphotobooth-camera.exe` `0x9128(3,1)` ~`280 ms`, bezpośredni druk ZERO-GUI `DS-RX1` `TFSM+0x78`, ramki `1844×1240` i `1240×1844` `0 px` `v4`, `C:\Zapisy z fotobudki\<data>\RAW` & `Wydruki`, Pilot PWA `HEAD /api/ping`, WiX `installer-hooks.wxs` Firewall `:3000`)* -> pozostał ewentualny ostatni test manualny Mateusza z [docs/TEST_SCENARIOS.md](./TEST_SCENARIOS.md) oraz finalny build `.msi` (`pnpm tauri build`).

## Twarde bezpieczniki snu i harmonogram

- [x] **Czwartek 17.12, `23:30`:** *(domknięto o `02:35` 18.12)* STOP kodowania -> lokalny commit -> `roast` (`docs/roast-log.md`) -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [x] **Piątek 18.12:** Push repo + taga `snapshot-krok4-2026-12-18` na GitHub (`3e55133`), pierwszy fizyczny strzał Canon EOS 1300D (EXIF `1920×1280` sRGB), diagnoza `HTTP.sys URLACL` dla `:5513`.
- [x] **Sobota 19.12 (20:24):** Cały kod `ADR-0004` (backend Rust + frontend Vue + pilot QR+token + archiwum `C:\Zapisy z fotobudki` + ramki PNG + centrum powiadomień) ukończony i zweryfikowany.

## Bieżący status techniczny
- **Działa (stan na 20.12.2026 14:20 — `ADR-0005` + poprawki E2E, ramek `5×15`, 1-klakowego strzału i MSI Critic na `main`; backup na `feature-backup-working-copy`):**
  - **Aparat Canon EOS 1300D (`ADR-0005`, ZERO `digiCamControl`):** samodzielny sidecar/CLI NativeAOT **`magicphotobooth-camera.exe`** (`2,95 MB`, `SharpAstro.Canon.SDK 6.0.1751` MIT, bramka Zero-LGPL `0` symboli `LibUsb`, zero `.NET Runtime`, zero `vcruntime140.dll`, zero Zadiga) na `WPD (raw ioctl)`, pojedyncze wyzwolenie `0x9128(3,1)` bez zamykania Live View (`~280 ms`, 1 klik migawki), nieblokujący AF ze śledzeniem `AfBusy` na początku odliczania (`4 → 2`), domyślne `DEFAULT_COUNTDOWN_DELAY_MS = 280`, szybki cleanup przy wyjściu.
  - **Ramki i druk bezpośredni ZERO-GUI `DS-RX1` (`TFSM+0x78`):** przywrócone marginesy i ramki Mock z `960b1b9` (`STRIP_FOOTER_HEIGHT_PX = 120`, sloty `548×534`, `0 px` przesunięcia, `localStorage v4`), pełne poziome `15×10 cm` (`1844×1240`) i `2× 5×15 cm` (`1240×1844`, gilotyna), skrypty `printer.rs` w UTF-8, błędy archiwum `C:\Zapisy z fotobudki` raportowane w Centrum Powiadomień.
  - **Gotowość pakietowania `.msi` (`offlineInstaller`, Windows 10 64-bit):** naprawione CSP `connect-src 'self'`, fragment WiX `src-tauri/wix/installer-hooks.wxs` (reguła Windows Firewall TCP `3000` + zamykanie sidecara przed `InstallValidate`), `publisher: "Magiczny Moment Event"`, stały `upgradeCode`, `pl-PL`, `beforeBuildCommand` z automatycznym `build:camera`.
  - **Pilot PWA (`axum :3000`):** zweryfikowany w Playwright `390×844` (401 + `Zatwierdzam` QR, `display: fullscreen`, ikony PNG, `HEAD /api/ping` `204` 0 B, sterowanie formatami/kopiami/sesją, kalibracja `−200 ms`, diagnostyka).
- **Następny konkretny krok:** Na `main` scalono SOLID + Fluid RWD GUI + 9 makiet SVG + deterministyczną maszynę stanów PTP Canon EOS 1300D (`120 ms` sync, live test 3+1 100% PASS, bez stopera ręcznego, z timestampami powiadomień i bez ciemnych pasów podglądu) oraz zbudowano produkcyjne `.msi` (`offlineInstaller`). Pozostała instalacja nowego `.msi` przez Mateusza i za jego zgodą `git push origin main`.
