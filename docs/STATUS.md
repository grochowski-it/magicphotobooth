# STATUS — MagicPhotobooth MVP (17–19.12.2026)

- **Cel główny:** Działająca aplikacja fotobudki Tauri 2.0 (`.msi` `offlineInstaller`) na stanowisku Windows 10 (dev: natywny Windows 11).
- **Twardy deadline MVP:** Sobota `19.12.2026`, godz. `12:00` (bufor `12:00–18:00`).

## Checklista 7 kroków MVP (`Snapshot v8`)

- [ ] **Krok 1:** *(Toolchain gotowy; pozostał fizyczny handoff sprzętu)* — `rustc 1.100.1`, `cargo 1.100.1`, `VS 2022 Build Tools` (`MSVC 14.44`, `WinSDK 10.0.26100.0`), `node v24.14.0`, `pnpm 10.32.1`, `WebView2 v159.0.4402.55`, `Inkscape 1.4.4`, `digiCamControl 2.1.6.0` zainstalowane. Oczekuje na: włączenie webservera `:5513` w `digiCamControl`, pobranie/konfigurację `DNP Hot Folder Print` (`4x6 Default`, `2x6 Default (DriverCut)`) i podpięcie Canon EOS 1300D.
- [x] **Krok 2:** Utworzenie plików kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `docs/STATUS.md`, `docs/adr/0001-*.md`, `docs/adr/0002-*.md`, `docs/roast-log.md`), reguł `.agents/rules/*`, MCP `.agents/mcp_config.json` oraz skilli projektowych (`roast`, `hardware-handoff`, `pr-reviewer`) i zewnętrznych (`tauri`, `rust-skills`, `vue-best-practices`, `vue-pinia-best-practices`, `shadcn-vue`).
- [x] **Krok 3:** Inicjalizacja Tauri 2.0 + Vue 3 + TypeScript + Tailwind v4 + `shadcn-vue` (`reka-nova`, `Lora` offline, paleta Midnight Navy + Champagne Gold, `targets: ["msi"]`, `webviewInstallMode.type = "offlineInstaller"`).
- [x] **Krok 4:** Backend Rust (`camera.rs` dla `digiCamControl :5513`, `printer.rs` z atomowym zapisem `N` kopii do `4x6 Default` / `2x6 Default (DriverCut)`, `remote.rs` z serwerem LAN `axum :3000`, `capabilities/default.json` least-privilege ACL oraz typowane adaptery `src/services/*`).
- [ ] **Krok 5:** Funkcyjny kompozytor TS (`1240 x 1844 px`) + maszyna stanów sesji + pole `opóźnienie odliczania (ms)`.
- [ ] **Krok 6:** Makieta Inkscape (`Plain SVG`) -> komponenty `shadcn-vue` + Tailwind + Live View.
- [ ] **Krok 7:** Budowa `.msi` na Windows 11 -> instalacja i testy na Windows 10 (kalibracja stoperem, portret `10x15`, dwa paski `5x15`).

## Twarde bezpieczniki snu i harmonogram

- [x] **Czwartek 17.12, `23:30`:** *(domknięto o `02:35` 18.12)* STOP kodowania -> lokalny commit -> `roast` (`docs/roast-log.md`) -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [ ] **Piątek 18.12, `23:30`:** STOP kodowania -> lokalny commit -> `roast` -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [ ] **Sobota 19.12, `07:00–12:00`:** Kalibracja stoperem (`opóźnienie odliczania (ms)`), pełne testy wydruku obu scenariuszy (`4x6 Default` i `2x6 Default (DriverCut)`), budowa finalnego `.msi`.

## Bieżący status techniczny
- **Działa:** Szkielet Tauri 2.0 + Vue 3 + Tailwind CSS v4 + `shadcn-vue` (`548a0ec`), kompletny backend Tauri 2.0 (`0630486`: `error.rs`, `camera.rs`, `printer.rs`, `remote.rs`, 14 komend async, binarny zwrot `tauri::ipc::Response` dla `/liveview.jpg` i `/preview.jpg`, atomowy zapis kopii JPEG do DNP HFP, zrewidowany mobilny pilot LAN **Editorial Atelier** na `axum :3000` z mechanicznym spustem migawki), spójna specyfikacja `docs/design/UI_SPEC.md` + 5 makiet `Plain SVG`, typowane serwisy `src/services/{ipc,health,camera,printer,remote}.ts` oraz skill `pencilplaybook` (`6861cbd`).
- **Zweryfikowano:** `cargo fmt --check`, `cargo check --offline`, `cargo clippy --offline -- -D warnings`, `cargo test --offline` (`10 passed, 0 failed`), walidacja `[xml]` 5 makiet SVG (tylko `Lora`), `pnpm exec vue-tsc --noEmit`, `pnpm run build`, brak `.unwrap()` w Rust, czystość `src/domain/`.
- **Snapshot / punkt wznowienia:** Czysty stan po Kroku 4 (`tag: snapshot-krok4-2026-12-18`); następny konkretny krok to **Krok 5** — funkcyjny kompozytor `1240 x 1844 px` (`SAFE_MARGIN = 36 px`) w `src/domain/`, maszyna stanów sesji, pole `opóźnienie odliczania (ms)` + testy Vitest.
