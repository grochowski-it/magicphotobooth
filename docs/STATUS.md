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
- [ ] **Krok 7:** *(Kod `ADR-0004` w 100% ukończony i zweryfikowany: bezpośredni druk ZERO-GUI `DS-RX1`, `C:\Zapisy z fotobudki\<data>\RAW` & `Wydruki`, pilot QR+token z polem liczbowym bez suwaka i centrum powiadomień, ramki PNG `1240×1844`, lustrzane Live View, tryb bez dotyku gości, `CanonAutoPowerOffGuide.vue`, globalny przycisk operatora 3 s z paskiem postępu)* -> pozostał fizyczny test 1–2 kartek druku `DS-RX1` (`CUT_2INCH`) + uruchomienie na żywo i finalny build `.msi` (`offlineInstaller`).

## Twarde bezpieczniki snu i harmonogram

- [x] **Czwartek 17.12, `23:30`:** *(domknięto o `02:35` 18.12)* STOP kodowania -> lokalny commit -> `roast` (`docs/roast-log.md`) -> aktualizacja `docs/STATUS.md` i `history.md` -> sen (min. 6–7 h).
- [x] **Piątek 18.12:** Push repo + taga `snapshot-krok4-2026-12-18` na GitHub (`3e55133`), pierwszy fizyczny strzał Canon EOS 1300D (EXIF `1920×1280` sRGB), diagnoza `HTTP.sys URLACL` dla `:5513`.
- [x] **Sobota 19.12 (20:24):** Cały kod `ADR-0004` (backend Rust + frontend Vue + pilot QR+token + archiwum `C:\Zapisy z fotobudki` + ramki PNG + centrum powiadomień) ukończony i zweryfikowany.

## Bieżący status techniczny
- **Działa (stan na 20.12.2026 13:37 — `ADR-0005` headless WPD sidecar na `main`, backup na `feature-backup-working-copy`):**
  - **Aparat Canon EOS 1300D (`ADR-0005`, ZERO `digiCamControl`):** samodzielny sidecar/CLI NativeAOT **`magicphotobooth-camera.exe`** (`2,81 MB`, `SharpAstro.Canon.SDK 6.0.1751` MIT, zero `.NET Runtime`, zero `vcruntime140.dll`, zero Zadiga) na `WPD (raw ioctl)` (`OpenSession 104 ms`, Live View `16,1 FPS`, AF + `CancelAutoFocus`, pełne `5184×3456` z RAM, `KeepDeviceOn`, USB auto-reconnect), spakowany jako Tauri `externalBin` i zamykany czysto na `RunEvent::Exit`.
  - Druk bezpośredni ZERO-GUI `DS-RX1` (`CreateDCW` + `PTConvertPrintTicketToDevMode` + `TFSM+0x78`): pełne poziome `15×10 cm` (`PC`, `1844×1240`, bez cięcia) oraz `2× 5×15 cm` (`PR_4x6`, `1240×1844`, gilotyna `TFSM+0x78=1`).
  - Klikalny ekran 32" (duże napisy pod 2 m), Panel Operatora (`660 px`, ostry QR `toDataURL`, stałe `Wyjdź z aplikacji`), botaniczne ramki Mock `5 mm` / `2,5 cm` @ 300 DPI (`public/frames/mock-wedding-{4x6,2x6}.png`, `STRIP_FOOTER_HEIGHT_PX = 260`, cache `v3`) + `Wgraj PNG`, archiwum `C:\Zapisy z fotobudki\<YYYY-MM-DD Nazwa>\RAW` & `Wydruki`.
  - Pilot PWA (`axum :3000`): Safari iOS + Android + Brave (`100dvh`, `display: "fullscreen"`, ikony PNG `/icon-192.png` i `/icon-512.png`, przycisk `⛶`), 1-przyciskowa kalibracja (`−200 ms`), bezładunkowy ping `HEAD`/`OPTIONS /api/ping` (`204`, 0 B, co 4 s przy włączonym ekranie) + auto-wznowienie z offline, monit `Zatwierdzam` z czytnikiem QR, WebAuthn biometria na HTTPS.
- **Następny konkretny krok:** Commit + `git push --all origin` -> pełny zestaw testów **Playwright E2E** (okno kiosku + Pilot PWA) -> audyt **MSI Packaging Critic** -> finalny commit/push i testy manualne Mateusza.
