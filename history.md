# history.md — Pamięć robocza projektu MagicPhotobooth

> Plik utrzymywany po każdym kamieniu milowym (4–6 linijek po polsku) dla szybkiego wznowienia pracy przez Antigravity lub lokalny model LLM offline (Ollama / LM Studio) po przeczytaniu `GEMINI.md`.

## Aktualny punkt stopu
- **Etap MVP:** Krok 2 i **Krok 3** ukończone; Krok 1 ma gotowy toolchain dev i czeka na fizyczny handoff sprzętu (`digiCamControl :5513`, `DNP HFP`, Canon EOS 1300D).
- **Weryfikacja:** `pnpm exec vue-tsc --noEmit`, `pnpm run build`, `cargo fmt --check`, `cargo check --offline`, `cargo clippy --offline -- -D warnings`, `cargo test --offline` (1/1 ok); brak importów Vue/Tauri w `src/domain/`.
- **Następny konkretny krok:** Po akceptacji `TAK` przejście do **Kroku 4** — backend Rust (`camera.rs` dla `digiCamControl :5513`, `printer.rs` dla `DNP Hot Folder Print`, serwer LAN `axum :3000`, `capabilities` ACL).

---

## Mikro-raporty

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
