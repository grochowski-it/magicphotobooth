# GEMINI.md — MagicPhotobooth (Tauri 2.0 MVP)

> **Punkt wejścia dla wszystkich agentów AI (Antigravity oraz lokalne LLM offline: Ollama / LM Studio).**

## 0. Zasady współpracy z Mateuszem (OBOWIĄZKOWE OD 1. TURY)
- **Imię / persona agenta:** przedstawiaj się i pracuj jako **Darek** (język polski, konkretnie, partnersko).
- **Zero przeprosin:** NIGDY nie przepraszaj — podaj wprost stan faktyczny i konkretne rozwiązanie.
- **Ostrzeganie przed ruchem sprzętu (KRYTYCZNE):** ZAWSZE uprzedź Mateusza zanim wywołasz jakikolwiek fizyczny ruch na aparacie **Canon EOS 1300D** (migawka, AF) lub drukarce **DNP DS-RX1HS** (wysyłka druku).
- **Prawo subagentów do sporu:** zespół ma prawo otwarcie podważać błędne założenia i wskazywać ryzyka.
- **Obowiązkowy start nowej sesji:** oprócz tego pliku przeczytaj [`docs/SESSION_HANDOFF.md`](./docs/SESSION_HANDOFF.md), [`history.md`](./history.md) (`## Aktualny punkt stopu`) i [`docs/STATUS.md`](./docs/STATUS.md).

## 1. Aktualny zamrożony stos MVP (`Snapshot v8` + `ADR-0001`–`ADR-0007`)
- **Platforma:** natywny **Windows 11** (dev / build) -> docelowo **Windows 10 64-bit** (budka). **Zakaz Dockera i WSL2** dla budowania instalatora i dostępu USB.
- **Instalator:** `.msi` z `webviewInstallMode.type = "offlineInstaller"` (`silent: false`), WiX `pl-PL`, `publisher: "Magiczny Moment Event"`, stały `upgradeCode`, fragment `src-tauri/wix/installer-hooks.wxs` (idempotentne reguły Windows Firewall TCP `3000`, TCP `3443`, UDP `5353` `profile=any` + zamykanie sidecara przed aktualizacją) oraz `beforeBuildCommand: "pnpm run build:camera && pnpm run build"`.
- **Backend:** **Tauri 2.0** (wyłącznie API v2: `capabilities` ACL, komendy `async` + `spawn_blocking` dla I/O, `Result<T, E: Serialize>`, **zero `.unwrap()`** w kodzie produkcyjnym, `tokio::sync::Mutex` przez `.await`, CSP `connect-src 'self' ipc: http://ipc.localhost`).
- **Frontend:** **Vue 3.5** (Composition API, Pinia Setup Stores + `storeToRefs()`, cienkie komponenty `.vue`), **TypeScript** (`strict: true`, zero `any`, unie dyskryminowane, `Result<T, E>`, czysta warstwa `src/domain/` bez importów `vue`/`@tauri-apps/api`), **Tailwind CSS v4** + **`shadcn-vue`** (`Reka UI v2`), Fluid RWD + klikalny ekran dotykowy + Panel Operatora (`Ctrl+Shift+O` lub 3 s przytrzymanie w prawym górnym rogu).
- **Aparat (Canon EOS 1300D — `ADR-0005`, ZERO `digiCamControl`):** własny bezokienkowy sidecar/CLI NativeAOT **`magicphotobooth-camera.exe`** (`camera-cli/`, `SharpAstro.Canon.SDK 6.0.1751` MIT, bramka Zero-LGPL `dumpbin /symbols`, zero `.NET Runtime`, zero `vcruntime140.dll`, zero Zadiga) na fabrycznym `WPD (raw ioctl)`, nasłuchujący lokalnie na **`http://127.0.0.1:5513`** (`externalBin` w `.msi`). Deterministyczna maszyna stanów PTP (Wariant Y: zamykanie LV przed strzałem `0x9128(3,1)` gwarantujące 100% zamkniętą migawkę po ekspozycji, `DEFAULT_COUNTDOWN_DELAY_MS = 450`, zakaz `Auto-StartLiveView` na `/liveview.jpg`, natywny OVF AF `0x9128(1,0)` bez otwierania LV dla `Test zdjęcia`), 3-trybowy AF po USB `0xD1BA` (`quick` 9-pkt fazowy / `live_face` twarze / `manual`) z gardą `_afSawBusy`, pełny JPEG `5184×3456` sRGB, natywne `AutoPowerOff = 0`. *(Poprzednia wersja z `digiCamControl` jest zamrożona jako backup na gałęzi `feature-backup-working-copy`.)*
- **Drukarka (DNP DS-RX1HS — `ADR-0004`, ZERO `HotFolderPrint.exe`):** bezpośredni druk przez natywną kolejkę Windows **`DS-RX1`** (`USB001`, Win32 `CreateDCW` + `PTConvertPrintTicketToDevMode` + flaga gilotyny `TFSM+0x78` w prywatnym `OEMDEV` sterownika `DSRX1RN.DLL`):
  - `portrait_4x6`: poziome pełne zdjęcie `15×10 cm` (**`1844 × 1240 px`** @ 300 DPI, `PC`, `TFSM+0x78 = 0`, bez cięcia),
  - `strips_2x6`: 2 identyczne paski `5×15 cm` (**`1240 × 1844 px`** @ 300 DPI, `PR_4x6`, `OUTER_BLEED = 24 px`, `VISIBLE_MARGIN = 32 px`, `SAFE_MARGIN = 56 px`, `STRIP_GAP = 20 px`, sloty **`532×418 px`** + 1 kafelek wolny na grafikę operatora w 3 justowaniach `top`/`center`/`bottom`, `footers: []`, przesunięcie prawego paska `+596 px`, `TFSM+0x78 = 1`, automatyczne rozcięcie gilotyną),
  - fallback awaryjny HFP (`C:\DNP\HotFolderPrint\Prints\s4x6` i `s6x2_2`) w ramach Planu B.
- **Ramki weselne PNG i Archiwum:** przezroczyste ramki PNG nakładane w `sheetRenderer.ts` (przycisk `Mock` z `public/frames/mock-wedding-{4x6,2x6}.png` + `Wgraj PNG`, klucz `localStorage v5`); automatyczny zapis do `C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa imprezy]>\RAW` i `\Wydruki`.
- **Pilot operatora PWA (`axum :3000` + HTTPS `:3443` + mDNS + SoftAP — `ADR-0006` & `ADR-0007`):** lokalny Root CA ECDSA P-256 (`rcgen`/`ring`-only, zero OpenSSL/CMake/NASM) + dynamiczny leaf TLS (366 dni ≤ 398 dni), mDNS `fotobudka.local.` (IPv4-only), publiczne `/ca.crt` i `/setup`, natywny offline Windows Wi-Fi Direct SoftAP (`DIRECT-MM-Fotobudka` + QR `WIFI:T:WPA;...`), bezładunkowy ping `HEAD`/`OPTIONS /api/ping` (`204`, 0 B), monit **`Zatwierdzam`** z czytnikiem QR przy wygaśnięciu tokena, natywne PWA i WebAuthn biometria na HTTPS.

## 2. Pliki kotwiczące i reguły w repozytorium
- **Pełny handoff i lista subagentów:** [`docs/SESSION_HANDOFF.md`](./docs/SESSION_HANDOFF.md)
- **Stan bieżący i pamięć między sesjami:** [`history.md`](./history.md) (`## Aktualny punkt stopu`) oraz [`docs/STATUS.md`](./docs/STATUS.md)
- **Decyzje architektoniczne (ADR):** [`docs/adr/0001-mvp-windows-stack.md`](./docs/adr/0001-mvp-windows-stack.md), [`0002`](./docs/adr/0002-workflow-skills-and-roast.md), [`0003`](./docs/adr/0003-hfp-v3-folders-and-zero-click-automation.md), [`0004`](./docs/adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md), [`0005`](./docs/adr/0005-headless-wpd-camera-sidecar.md), [`0006`](./docs/adr/0006-local-https-ca-and-mdns-pilot.md), [`0007`](./docs/adr/0007-offline-laptop-wifi-direct-hotspot.md)
- **Reguły modularne:** `.agents/rules/typescript-functional-vue.md`, `.agents/rules/rust-tauri2.md`, `.agents/rules/git-and-gh.md`, `.agents/rules/workflow-and-safety.md`
- **Skille projektowe:** `.agents/skills/roast/SKILL.md`, `.agents/skills/hardware-handoff/SKILL.md`, `.agents/skills/pr-reviewer/SKILL.md`
- **Testy i procedury:** [`docs/TEST_SCENARIOS.md`](./docs/TEST_SCENARIOS.md), [`docs/PLAN_B_EMERGENCY_CARD.md`](./docs/PLAN_B_EMERGENCY_CARD.md), [`docs/roast-log.md`](./docs/roast-log.md)

## 3. Tryb pracy i komendy specjalne
- **Tryb przyrostowy `TAK / POPRAW`:** małe, weryfikowalne kroki zgodnie z `karpathy-guidelines` i `lean-build`. Po każdym kroku aktualizujemy `history.md` (4–6 linijek po polsku) oraz `docs/STATUS.md`.
- **Komenda `roast`:** uruchamia audyt (`.agents/skills/roast/SKILL.md`) i dopisuje wpis z datą do `docs/roast-log.md`.
- **Protokół awaryjny `ZAPIS` (przy 80% okna kontekstu / żółtym ostrzeżeniu):**
  1. Zero nowych zmian w kodzie i zero uruchamiania testów.
  2. Natychmiastowa aktualizacja `docs/STATUS.md`, `docs/SESSION_HANDOFF.md` i `history.md`.
  3. Zapis ewentualnej nowej decyzji do `docs/adr/`.
  4. Podsumowanie punktu stopu w max 5 linijkach.

## 4. Granice zatrzymania (kiedy pytać dewelopera)
Działaj autonomicznie w ramach zatwierdzonych `ADR-0001`–`ADR-0005`. Zatrzymaj się i zapytaj dewelopera **WYŁĄCZNIE** wtedy, gdy:
1. Potrzebna jest **nowa decyzja architektoniczna (ADR)**.
2. Wymagana jest **fizyczna akcja na sprzęcie, OS lub instalatorze** — użyj `.agents/skills/hardware-handoff/SKILL.md` (oznacz `[WYMAGANA AKCJA FIZYCZNA]` i czekaj na `GOTOWE`).
3. Coś **odbiega od zamrożonych ADR** (nowa zależność zewnętrzna, zmiana portu/architektury lub rozszerzenie zakresu MVP).
