# GEMINI.md — MagicPhotobooth (Tauri 2.0 MVP)

> **Punkt wejścia dla wszystkich agentów AI (Antigravity oraz lokalne LLM offline: Ollama / LM Studio).**

## 1. Zamrożony stos technologiczny MVP (`Snapshot v8`)
- **Platforma:** natywny **Windows 11** (dev / build) -> docelowo **Windows 10 64-bit** (budka). **Zakaz Dockera i WSL2** dla budowania instalatora i dostępu USB.
- **Instalator:** `.msi` z `webviewInstallMode.type = "offlineInstaller"` w `src-tauri/tauri.conf.json`.
- **Backend:** **Tauri 2.0** (wyłącznie API v2: `capabilities` ACL, komendy `async` + `spawn_blocking` dla I/O, `Result<T, E: Serialize>`, **zero `.unwrap()`** w kodzie produkcyjnym, `tokio::sync::Mutex` przez `.await`).
- **Frontend:** **Vue 3** (Composition API, Pinia Setup Stores + `storeToRefs()`, cienkie komponenty `.vue`), **TypeScript** (`strict: true`, zero `any`, unie dyskryminowane, `Result<T, E>`, czysta warstwa `src/domain/` bez importów `vue`/`@tauri-apps/api`), **Tailwind CSS v4** + **`shadcn-vue`** (`Reka UI v2`).
- **Makiety UI:** **Inkscape** eksportowany jako **`Plain SVG`** -> przekład na komponenty `shadcn-vue` + Tailwind.
- **Aparat (Canon EOS 1300D):** lokalny serwer HTTP **`digiCamControl`** na `http://localhost:5513` (`LiveViewWnd_Show`, `/liveview.jpg`, `LiveViewWnd_Hide`, `Capture`, `/?slc=get&param1=lastcaptured&param2=`, `/preview.jpg`, `All_Minimize`); w body Wi-Fi OFF, obiektyw na **MF**, stałe światło LED.
- **Drukarka (DNP DS-RX1HS):** **`DNP Hot Folder Print` (HFP)** — zapis arkuszy JPEG `1240 x 1844 px` (300 DPI) do:
  - `4x6 Default` (scenariusz 1: portret `10x15`, bez cięcia),
  - `2x6 Default (DriverCut)` (scenariusz 2: 2 identyczne paski `5x15`, `SAFE_MARGIN = 36 px`, automatyczne rozcięcie gilotyną).
- **Zdalne wyzwalanie i kalibracja:** lekki serwer LAN HTTP **`axum` na porcie `3000`** (prosty HTML na telefon, bez WebRTC) + ręczne pole **`opóźnienie odliczania (ms)`** kalibrowane stoperem w telefonie.

## 2. Pliki kotwiczące i reguły w repozytorium
- **Stan bieżący i pamięć między sesjami:** [`history.md`](./history.md) (`## Aktualny punkt stopu`) oraz [`docs/STATUS.md`](./docs/STATUS.md)
- **Decyzje architektoniczne (ADR):** [`docs/adr/0001-mvp-windows-stack.md`](./docs/adr/0001-mvp-windows-stack.md), [`docs/adr/0002-workflow-skills-and-roast.md`](./docs/adr/0002-workflow-skills-and-roast.md)
- **Reguły modularne:** `.agents/rules/typescript-functional-vue.md`, `.agents/rules/rust-tauri2.md`, `.agents/rules/git-and-gh.md`, `.agents/rules/workflow-and-safety.md`
- **Skille projektowe:** `.agents/skills/roast/SKILL.md`, `.agents/skills/hardware-handoff/SKILL.md`, `.agents/skills/pr-reviewer/SKILL.md`
- **Dziennik audytów:** [`docs/roast-log.md`](./docs/roast-log.md)

## 3. Tryb pracy i komendy specjalne
- **Tryb przyrostowy `TAK / POPRAW`:** realizujemy małe, weryfikowalne kroki zgodnie z `karpathy-guidelines` i `lean-build`. Po każdym kroku/kamieniu milowym aktualizujemy `history.md` (mikro-raport 4–6 linijek po polsku) oraz `docs/STATUS.md`.
- **Komenda `roast`:** uruchamia audyt (`.agents/skills/roast/SKILL.md`) względem zakresu MVP `Snapshot v8` i dopisuje zwięzły wpis z datą do `docs/roast-log.md`.
- **Protokół awaryjny `ZAPIS` (przy 80% okna kontekstu / żółtym ostrzeżeniu):**
  1. Zero nowych zmian w kodzie i zero uruchamiania testów.
  2. Natychmiastowa aktualizacja `docs/STATUS.md` i `history.md` (co działa, jaki plik jest w edycji, jeden konkretny następny krok).
  3. Zapis ewentualnej nowej decyzji do `docs/adr/`.
  4. Podsumowanie punktu stopu w max 5 linijkach.
- **Bezpiecznik snu (`23:30`):** o `23:30` (czwartek i piątek) STOP kodowania, lokalny commit, `roast`, aktualizacja `docs/STATUS.md` i `history.md`.

## 4. Granice zatrzymania (kiedy pytać dewelopera)
Działaj autonomicznie w ramach zamrożonego `Snapshot v8`. Zatrzymaj się i zapytaj dewelopera **WYŁĄCZNIE** wtedy, gdy:
1. Potrzebna jest **nowa decyzja architektoniczna (ADR)**.
2. Wymagana jest **fizyczna akcja na sprzęcie, OS lub instalatorze** — użyj `.agents/skills/hardware-handoff/SKILL.md` (oznacz `[WYMAGANA AKCJA FIZYCZNA]` i czekaj na `GOTOWE`).
3. Coś **odbiega od `Snapshot v8`** (zmiana zależności, portu, folderu HFP lub zakresu MVP).
