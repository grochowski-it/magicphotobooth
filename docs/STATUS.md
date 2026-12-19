# STATUS — MagicPhotobooth MVP (17–19.12.2026)

- **Cel główny:** Działająca aplikacja fotobudki Tauri 2.0 (`.msi` `offlineInstaller`) na stanowisku Windows 10 (dev: natywny Windows 11).
- **Twardy deadline MVP:** Sobota `19.12.2026`, godz. `12:00` (bufor `12:00–18:00`).

## Checklista 7 kroków MVP (`Snapshot v8`)

- [ ] **Krok 1:** *(Aparat Canon EOS 1300D strzela po USB przez `CameraControlCmd.exe`: `1920×1280`, sRGB, lampa OFF; do odblokowania HTTP `:5513` potrzebne `netsh http add urlacl url=http://+:5513/ sddl=D:(A;;GX;;;WD)` oraz instalacja/uruchomienie `DNP Hot Folder Print`)* — toolchain dev gotowy.
- [x] **Krok 2:** Utworzenie plików kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001-*.md`, `docs/adr/0002-*.md`, `docs/roast-log.md`), reguł `.agents/rules/*`, MCP `.agents/mcp_config.json` oraz skilli projektowych (`roast`, `hardware-handoff`, `pr-reviewer`) i zewnętrznych (`tauri`, `rust-skills`, `vue-best-practices`, `vue-pinia-best-practices`, `shadcn-vue`, `pencilplaybook`).
- [x] **Krok 3:** Inicjalizacja Tauri 2.0 + Vue 3 + TypeScript + Tailwind v4 + `shadcn-vue` (`reka-nova`, `Lora` offline, paleta Midnight Navy + Champagne Gold, `targets: ["msi"]`, `webviewInstallMode.type = "offlineInstaller"`).
- [x] **Krok 4:** Backend Rust (`camera.rs` dla `digiCamControl :5513`, `printer.rs` z atomowym zapisem `N` kopii do `4x6 Default` / `2x6 Default (DriverCut)`, `remote.rs` z serwerem LAN `axum :3000`, `capabilities/default.json` least-privilege ACL oraz typowane adaptery `src/services/*`).
- [x] **Krok 5:** Funkcyjny kompozytor TS (`1240 × 1844 px`, `SAFE_MARGIN = 36 px`, `patchJpegDpi` 300 DPI) + czysta maszyna stanów sesji (`src/domain/session.ts`, `computeCaptureTiming` dla `opóźnienie odliczania (ms)`) + adapter Canvas (`src/services/sheetRenderer.ts`) + Pinia Setup Stores (`useSettingsStore`, `useSessionStore`) + 13 testów Vitest.
- [ ] **Krok 6:** Makieta Inkscape (`Plain SVG` Editorial Atelier) -> komponenty `shadcn-vue` + Tailwind + Live View (`StartView`, `SessionView 2A/2B`, `PrintView`, `OperatorDrawer`).
- [ ] **Krok 7:** Budowa `.msi` na Windows 11 -> instalacja i testy na Windows 10 (kalibracja stoperem, portret `10x15`, dwa paski `5x15`).

## Twarde bezpieczniki snu i harmonogram

- [x] **Czwartek 17.12, `23:30`:** *(domknięto o `02:35` 18.12)* STOP kodowania -> lokalny commit -> `roast` (`docs/roast-log.md`) -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [x] **Piątek 18.12:** Push repo + taga `snapshot-krok4-2026-12-18` na GitHub (`3e55133`), pierwszy fizyczny strzał Canon EOS 1300D (EXIF `1920×1280` sRGB), diagnoza `HTTP.sys URLACL` dla `:5513`.
- [ ] **Sobota 19.12 (bufor `12:00–18:00`):** Krok 6 (widoki Vue + `shadcn-vue`) -> Krok 7 (kalibracja stoperem `opóźnienie odliczania (ms)`, testy wydruku `4x6 Default` i `2x6 Default (DriverCut)`, budowa finalnego `.msi`).

## Bieżący status techniczny
- **Działa:** Kompletny backend Tauri 2.0 (`10/10` testów Rust), czysta domena TS (`src/domain/{result,types,compositor,session}.ts`, `13/13` testów Vitest, 0 importów Vue/Pinia/Tauri), renderer Canvas z metadanymi JFIF `300 DPI` (`src/services/sheetRenderer.ts`) oraz Pinia Setup Stores (`useSettingsStore` z persystencją kopii i `countdownDelayMs`, `useSessionStore` z pre-triggerem migawki, pętlą Live View i nasłuchem `remote-trigger`).
- **Zweryfikowano:** `pnpm test` (`13 passed`), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build` (OK), brak `any` w `src/`, czystość `src/domain/`.
- **Następny konkretny krok:** Po akceptacji `TAK` natychmiastowy start **Kroku 6** — wdrożenie 4 cienkich widoków Vue + `shadcn-vue` (`StartView`, `SessionView` 2A/2B z Live View, `PrintView`, `OperatorDrawer` w `Sheet`) dokładnie według *Editorial Atelier* `UI_SPEC.md`.
