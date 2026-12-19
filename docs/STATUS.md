# STATUS — MagicPhotobooth MVP (17–19.12.2026)

- **Cel główny:** Działająca aplikacja fotobudki Tauri 2.0 (`.msi` `offlineInstaller`) na stanowisku Windows 10 (dev: natywny Windows 11).
- **Twardy deadline MVP:** Sobota `19.12.2026`, godz. `12:00` (bufor `12:00–18:00`).

## Checklista 7 kroków MVP (`Snapshot v8`)

- [ ] **Krok 1:** *(Diagnostyka zakończona: `digiCamControl :5513` działa bez uprawnień admina po ~6 s startu — log `Unable to start webserver` to tylko wewnętrzny `ngrok.exe`; `DS-RX1` na `USB001` online i gotowy; obraz kalibracyjny `1240×1844 @ 300 DPI` gotowy w scratch. Wymagana akcja operatora: uruchomienie HFP v3.4.60 + EULA oraz włączenie/podłączenie Canon EOS 1300D)* — toolchain dev gotowy.
- [x] **Krok 2:** Utworzenie plików kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001-*.md`, `docs/adr/0002-*.md`, `docs/roast-log.md`), reguł `.agents/rules/*`, MCP `.agents/mcp_config.json` oraz skilli projektowych (`roast`, `hardware-handoff`, `pr-reviewer`) i zewnętrznych (`tauri`, `rust-skills`, `vue-best-practices`, `vue-pinia-best-practices`, `shadcn-vue`, `pencilplaybook`).
- [x] **Krok 3:** Inicjalizacja Tauri 2.0 + Vue 3 + TypeScript + Tailwind v4 + `shadcn-vue` (`reka-nova`, `Lora` offline, paleta Midnight Navy + Champagne Gold, `targets: ["msi"]`, `webviewInstallMode.type = "offlineInstaller"`).
- [x] **Krok 4:** Backend Rust (`camera.rs` dla `digiCamControl :5513`, `printer.rs` z atomowym zapisem `N` kopii do `4x6 Default` / `2x6 Default (DriverCut)`, `remote.rs` z serwerem LAN `axum :3000`, `capabilities/default.json` least-privilege ACL oraz typowane adaptery `src/services/*`).
- [x] **Krok 5:** Funkcyjny kompozytor TS (`1240 × 1844 px`, `SAFE_MARGIN = 36 px`, `patchJpegDpi` 300 DPI) + czysta maszyna stanów sesji (`src/domain/session.ts`, `computeCaptureTiming` dla `opóźnienie odliczania (ms)`) + adapter Canvas (`src/services/sheetRenderer.ts`) + Pinia Setup Stores (`useSettingsStore`, `useSessionStore`) + 13 testów Vitest.
- [x] **Krok 6:** Makieta Inkscape (`Plain SVG` Editorial Atelier) -> komponenty `shadcn-vue` + Tailwind + Live View (`StartView`, `SessionView 2A/2B`, `PrintView`, `OperatorDrawer`, `ViewfinderCorners`) + spisane wytyczne komercjalizacji `docs/COMMERCIAL_EVALUATION.md`.
- [ ] **Krok 7:** Wdrożenie `ADR-0004` (ZERO-GUI bezpośredni druk `DS-RX1` przez `PrintTicket` `CUT_2INCH` bez HFP + orkiestrator `digiCamControl` w trayu + autostart + pilot QR/token ze stoperem/logami/test-shotem + ramki PNG `1240×1844` + `FRAME_GUIDELINE.md` + `CanonAutoPowerOffGuide.vue` + UX operator-only) -> fizyczny test druku (2–3 arkusze) i aparatu -> budowa finalnego `.msi` (`offlineInstaller`).

## Twarde bezpieczniki snu i harmonogram

- [x] **Czwartek 17.12, `23:30`:** *(domknięto o `02:35` 18.12)* STOP kodowania -> lokalny commit -> `roast` (`docs/roast-log.md`) -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [x] **Piątek 18.12:** Push repo + taga `snapshot-krok4-2026-12-18` na GitHub (`3e55133`), pierwszy fizyczny strzał Canon EOS 1300D (EXIF `1920×1280` sRGB), diagnoza `HTTP.sys URLACL` dla `:5513`.
- [ ] **Sobota 19.12 (punkt `ZAPIS` 17:43):** Zakończono Krok 6 (`07c40ad`), poprawki P0 z audytu `roast-me` (`30f74df`), audyt nietechnicznego operatora (`docs/OPERATOR_UX_AUDIT.md`), badanie ZERO-GUI (`DSRX1.GPD` `CUT_2INCH` potwierdzony!) oraz `ADR-0004`. Po wznowieniu realizacja `ADR-0004` -> testy fizyczne -> budowa `.msi`.

## Bieżący status techniczny
- **Działa:** Kompletny backend Tauri 2.0 (`10/10` testów Rust), czysta domena TS (`14/14` testów Vitest), Pinia Setup Stores, pełny interfejs *Editorial Atelier* (`StartView`, `SessionView`, `PrintView`, `OperatorDrawer`), zweryfikowane w systemie `DS-RX1` (`PrintTicket` `PR_4x6` + `MarginOff` + `CUT_2INCH` `NoConflict`) i `digiCamControl :5513` (tray bez admina).
- **Zweryfikowano (ostatni kod `7b4ac46`):** `pnpm test` (`14/14`), `pnpm exec vue-tsc --noEmit` (0 błędów), `pnpm run build`, `cargo fmt --check`, `cargo clippy --offline --all-targets -- -D warnings`, `cargo test --offline` (`10/10`).
- **Następny konkretny krok (po wznowieniu sesji):** Wdrożyć `ADR-0004` krok po kroku: (1) bezpośredni druk Windows `DS-RX1` (`PR_4x6` + `CUT_STANDARD`/`CUT_2INCH`) + orkiestrator `digiCamControl` w trayu i autostart `HKCU\...\Run`, (2) pilot operatora z QR+tokenem, stoperem, logami i próbnym zdjęciem, (3) ramki PNG `1240×1844` + `docs/design/FRAME_GUIDELINE.md` + `CanonAutoPowerOffGuide.vue` + UX bez dotyku gości, (4) test fizyczny i build `.msi`.
