# STATUS — MagicPhotobooth MVP (17–19.12.2026)

- **Cel główny:** Działająca aplikacja fotobudki Tauri 2.0 (`.msi` `offlineInstaller`) na stanowisku Windows 10 (dev: natywny Windows 11).
- **Twardy deadline MVP:** Sobota `19.12.2026`, godz. `12:00` (bufor `12:00–18:00`).

## Checklista 7 kroków MVP (`Snapshot v8`)

- [ ] **Krok 1:** *(Toolchain gotowy; pozostał fizyczny handoff sprzętu)* — `rustc 1.100.1`, `cargo 1.100.1`, `VS 2022 Build Tools` (`MSVC 14.44`, `WinSDK 10.0.26100.0`), `node v24.14.0`, `pnpm 10.32.1`, `WebView2 v159.0.4402.55`, `Inkscape 1.4.4`, `digiCamControl 2.1.6.0` zainstalowane. Oczekuje na: włączenie webservera `:5513` w `digiCamControl`, pobranie/konfigurację `DNP Hot Folder Print` (`4x6 Default`, `2x6 Default (DriverCut)`) i podpięcie Canon EOS 1300D.
- [x] **Krok 2:** Utworzenie plików kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001-*.md`, `docs/adr/0002-*.md`, `docs/roast-log.md`), reguł `.agents/rules/*`, MCP `.agents/mcp_config.json` oraz skilli projektowych (`roast`, `hardware-handoff`, `pr-reviewer`) i zewnętrznych (`tauri`, `rust-skills`, `vue-best-practices`, `vue-pinia-best-practices`, `shadcn-vue`).
- [ ] **Krok 3:** Inicjalizacja Tauri 2.0 + Vue 3 + TypeScript + Tailwind v4 + `shadcn-vue` (`offlineInstaller` dla `.msi`).
- [ ] **Krok 4:** Backend Rust (`camera.rs`, `printer.rs`, `capabilities` ACL, serwer LAN `axum :3000`).
- [ ] **Krok 5:** Funkcyjny kompozytor TS (`1240 x 1844 px`) + maszyna stanów sesji + pole `opóźnienie odliczania (ms)`.
- [ ] **Krok 6:** Makieta Inkscape (`Plain SVG`) -> komponenty `shadcn-vue` + Tailwind + Live View.
- [ ] **Krok 7:** Budowa `.msi` na Windows 11 -> instalacja i testy na Windows 10 (kalibracja stoperem, portret `10x15`, dwa paski `5x15`).

## Twarde bezpieczniki snu i harmonogram

- [ ] **Czwartek 17.12, `23:30`:** STOP kodowania -> lokalny commit -> `roast` -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [ ] **Piątek 18.12, `23:30`:** STOP kodowania -> lokalny commit -> `roast` -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [ ] **Sobota 19.12, `07:00–12:00`:** Kalibracja stoperem (`opóźnienie odliczania (ms)`), pełne testy wydruku obu scenariuszy (`4x6 Default` i `2x6 Default (DriverCut)`), budowa finalnego `.msi`.

## Bieżący status techniczny
- **Działa:** Struktura kotwicząca repozytorium, reguły `.agents/rules/*`, ADR-y (`0001`, `0002`), Playwright MCP, `.gitignore`, skille własne/zewnętrzne, komplet designu UI (`docs/design/UI_SPEC.md` + 5 makiet `Plain SVG`), oraz cały lokalny toolchain Windows (`rustc 1.100.1`, `cargo 1.100.1`, `VS 2022 Build Tools`, `Inkscape 1.4.4`, `digiCamControl 2.1.6.0`).
- **W trakcie:** Poprawki designu (`UI Design Architect`: pill buttons, ukryte GUI przy odliczaniu, czcionka `Lora`) oraz oczekiwanie na ręczny handoff `digiCamControl :5513` / `DNP Hot Folder Print`. Gotowość do Kroku 3.
