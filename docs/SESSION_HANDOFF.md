# SESSION_HANDOFF.md — Pełne przejęcie projektu MagicPhotobooth dla kolejnego agenta

> **Data synchronizacji:** `2026-12-21 18:10 CET` · **Bazowy stan kodu:** commit `08ae2ac` (`ADR-0005` + Playwright E2E + audyt MSI Packaging Critic) na `origin/main` · **Gałąź backup (ostatnia wersja z `digiCamControl`):** `feature-backup-working-copy` (`45536dc`) · **Cel następnej sesji:** ostatnie testy manualne Mateusza (jeśli potrzebne) + finalny build instalatora **`.msi` (`offlineInstaller`)** na Windows 10 64-bit.

---

## 1. Zasady współpracy z Mateuszem (OBOWIĄZKOWE)
- **Imię agenta:** przedstawiaj się i rozmawiaj jako **Darek** (język polski, konkretnie, partnersko).
- **Zasada ZERO przeprosin:** NIGDY nie przepraszaj. Jeśli czegoś brakuje albo pojawił się błąd, podaj wprost fakt i rozwiązanie.
- **Zasada ostrzegania przed ruchem sprzętu (KRYTYCZNA):** ZAWSZE uprzedź Mateusza przed jakimkolwiek fizycznym ruchem na aparacie **Canon EOS 1300D** (wyzwolenie migawki, ruch AF) lub drukarce **DNP DS-RX1HS** (wysłanie zadania druku). Nigdy nie strzelaj ani nie drukuj „po cichu”.
- **Prawo subagentów do sporu:** jesteśmy zespołem, nie „Pan → Narzędzie” — agenci i subagenci mają prawo otwarcie kwestionować założenia i wskazywać ryzyka.

---

## 2. Lista subagentów i ról z dotychczasowych sesji

### Sesja 1 (fundamenty, audyty sprzętu, UX, ZERO-GUI i `ADR-0004`)
| # | Rola (`Role`) | Typ (`TypeName`) | ID konwersacji (`conversationId`) | Kluczowy wynik / artefakt |
| --- | --- | --- | --- | --- |
| 1 | **DNP Downloads Finder** | `browser` | `e6d6b98c-19f6-4c5d-8bf5-88b50a52c858` | Wyszukanie oficjalnych pakietów DNP (sterownik DS-RX1 + Hot Folder Print v3.4.60) |
| 2 | **License & OSS Compliance Researcher** | `research` | `13819a33-a54d-4b1e-9ed9-a1b33b40af0b` | Audyt licencji komercyjnych i OSS → [docs/COMMERCIAL_EVALUATION.md](COMMERCIAL_EVALUATION.md) |
| 3 | **Roast-Me Architecture Auditor** | `research` | `0302567c-2472-4d19-a1d0-9cbf098e9230` | Audyt 5 krytycznych Kill Shotów (`roast-me`), wszystkie załatane w P0 |
| 4 | **DNP Printer Test Engineer** | `self` | `5d34b068-038b-4aaf-ab2b-bd49a7b0e1de` | Weryfikacja kolejki `DS-RX1` (`USB001`, firmware `02.21`, 655 odbitek na rolce, `DSRX1.GPD`) |
| 5 | **Camera Diagnostics Engineer** | `self` | `a664052e-f2de-4a8f-ad5e-e89ebf969728` | Wstępna diagnostyka HTTP `:5513` |
| 6 | **Non-Technical Booth Operator QA** | `non-technical-operator` | `b34282f6-7db4-4d06-aae9-1a587c09584b` | Audyt UX nietechnicznego operatora → [docs/OPERATOR_UX_AUDIT.md](OPERATOR_UX_AUDIT.md) |
| 7 | **Zero-GUI CLI & Driver Automation Researcher** | `self` | `7e0fb272-43e3-48bb-88f4-d38c19c91782` | Badanie ZERO-GUI → [docs/adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md](adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md) |
| 8 | **Hardware & Cross-Platform Guide Author** | `self` | `543b08c7-7db8-4c00-bc7f-2efc8e1fafb3` | Przewodnik techniczny i plany cross-platform → [docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md](HARDWARE_AND_ARCHITECTURE_GUIDE.md) |
| 9 | **DTP Frame Guideline & Canon Menu SVG Author** | `self` | `42851191-7a9a-410d-9193-f04dab486bf3` | Specyfikacja ramek DTP → [docs/design/FRAME_GUIDELINE.md](design/FRAME_GUIDELINE.md), instrukcja SVG → `src/components/CanonAutoPowerOffGuide.vue` |
| 10 | **Live Canon 1300D Calibration & Diagnostics** | `self` | `3ba5865f-c3a6-4151-bcbb-6b7ac9313818` | Pomiary żywego Canona 1300D (pułapka IPv6 `localhost` 2031 ms → `127.0.0.1` 2 ms, `5184×3456` sRGB) |

### Sesja 2 (`ADR-0005` sidecar WPD, Playwright E2E i audyt MSI Packaging Critic — commity `96498c1`, `08ae2ac`)
- Zastąpiono całkowicie `digiCamControl` bezokienkowym sidecarem NativeAOT `magicphotobooth-camera.exe` (`ADR-0005`).
- Przeprowadzono pełny przelot **Playwright E2E** (kiosk WebView2 + Pilot PWA `390×844`) oraz audyt **MSI Packaging Critic** (wdrożono wszystkie poprawki krytyczne do `tauri.conf.json`, `installer-hooks.wxs`, `build-camera-sidecar.ps1`, `lib.rs`, `printer.rs`).

---

## 3. Aktualna architektura i krytyczne odkrycia techniczne (`08ae2ac`, NIE ZGUBIĆ!)

### A. Aparat Canon EOS 1300D — bezokienkowy sidecar NativeAOT (`ADR-0005`, ZERO `digiCamControl`)
- **Kod i binarium:** `camera-cli/{MagicPhotoboothCamera.csproj,Program.cs}` → kompilowane przez `pnpm run build:camera` (`scripts/build-camera-sidecar.ps1`) do `src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe` (`2,95 MB`, pakowane w `.msi` jako Tauri `externalBin`).
- **Technologia i licencje:** `SharpAstro.Canon.SDK 6.0.1751` (**MIT**) na fabrycznym sterowniku Windows `WPD (raw ioctl)` (`wpdmtp.sys`) — zero Zadiga, zero `.NET Runtime`, zero `vcruntime140.dll`, zero `EDSDK.dll`. Skrypt `build-camera-sidecar.ps1` zawiera bramkę **Zero-LGPL** (`dumpbin /symbols` → `0` symboli `LibUsb`).
- **Kontrakt i czasy na żywym EOS 1300D:**
  - Daemon `serve --port 5513` (`TcpListener` na `127.0.0.1:5513`, zero `HTTP.sys` / URLACL) + tryb PowerShell CLI (`status`, `af`, `capture`, `liveview`, `report`).
  - Live View (`0x9153`): `16,1 FPS`, `1056×704 px`.
  - **1 czysty strzał bez zamykania Live View:** wyzwolenie `0x9128(3, 1)` + `0x9129(3)` podczas aktywnego Live View eliminuje podwójne klapanie lustrem (`~280 ms`, domyślne **`DEFAULT_COUNTDOWN_DELAY_MS = 280`** w `src/domain/types.ts`).
  - Nieblokujący AF na początku odliczania (`4 → 2`) ze śledzeniem `AfBusy` i obowiązkowym `CancelAutoFocus` (`0x9160`), pełny JPEG `5184×3456 px` (17,9 MP, `7–9 MB` sRGB), natywne `AutoPowerOff = 0` (`0xD114`) i `CanonKeepDeviceOn` (`0x911D`).
  - Natychmiastowy, synchroniczny cleanup sidecara na `RunEvent::Exit` w `src-tauri/src/lib.rs` (oraz `taskkill` w WiX przed aktualizacją `.msi`).

### B. Drukarka DNP DS-RX1HS (`src-tauri/src/printer.rs`) — ZERO-GUI + gilotyna `TFSM+0x78`
- **Bezpośredni druk przez Win32 `CreateDCW("WINSPOOL", "DS-RX1", ...)`** + `PTConvertPrintTicketToDevMode` (zero okienek `HotFolderPrint.exe`, skrypty PowerShell w UTF-8 + `-EncodedCommand`).
- **Odkrycie z dezasemblacji `DSRX1RN.DLL` + `CSJCYLM.DLL`:** sterownik DNP czyta flagę cięcia 2-calowego z prywatnego bloku `OEMDEV` o sygnaturze `TFSM` (`7C 00 00 00 54 46 53 4D`) na offsecie **`+0x78`** (bit 4 `0x10` w 12-bajtowym nagłówku zadania → `CSJCYLM.DLL` wysyła `ESC P CNTRL CUTTER 00000120`):
  - `Portrait4x6` (poziome pełne zdjęcie `15×10 cm`, **`1844×1240 px`**) → `media_size = "PC"`, `TFSM+0x78 = 0` (bez cięcia).
  - `Strips2x6` (dwa paski `5×15 cm`, **`1240×1844 px`**) → `media_size = "PR_4x6"`, `TFSM+0x78 = 1` (gilotyna tnie równo na 2 paski).

### C. Geometria ramek PNG (`0 px` dopasowania) + Archiwum + Cache `v4`
- **`strips_2x6` (`src/domain/compositor.ts`):** `1240×1844 px`, `SAFE_MARGIN_PX = 36`, **`STRIP_FOOTER_HEIGHT_PX = 120`**, sloty **`548×534`** (`SessionView.vue` `aspect-[548/534]`), zweryfikowane piksel po pikselu (`0 px` przesunięcia) z `public/frames/mock-wedding-2x6.png`.
- **`portrait_4x6`:** poziome **`1844×1240 px`** z `public/frames/mock-wedding-4x6.png`.
- Klucz pamięci ustawień: **`magicphotobooth.settings.v4`** (`src/stores/settings.ts`).
- Archiwum `C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa imprezy]>\RAW` i `\Wydruki` — błędy zapisu są raportowane w Centrum Powiadomień (`lib.rs`).

### D. Pilot operatora PWA (`src-tauri/src/remote.rs`, port `:3000`)
- Pełne PWA pod Androida, Brave i Safari iOS (`/manifest.webmanifest` z `display: "fullscreen"`, `/sw.js`, `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png`, `100dvh`, `safe-area-inset`, `overscroll-behavior-y: contain`, przycisk `⛶`), zweryfikowane w Playwright `390×844`.
- **Bezładunkowy ping `HEAD` / `OPTIONS /api/ping` (`204 No Content`, 0 B):** w trybie offline odpytuje co `4 s` i pauzuje przy wygaszonym ekranie (`visibilityState !== "visible"`).
- **1-przyciskowa kalibracja (`−200 ms`)**, monit **`Zatwierdzam`** z czytnikiem QR przy `401`, WebAuthn biometria na HTTPS.

### E. Gotowość pakietowania `.msi` (`src-tauri/tauri.conf.json`, `src-tauri/wix/installer-hooks.wxs`)
- `targets: ["msi"]`, `webviewInstallMode: { type: "offlineInstaller", silent: false }`, `publisher: "Magiczny Moment Event"`, `upgradeCode: "5b18c10b-df0e-5bba-a7da-ef82b1c75119"`, `language: "pl-PL"`.
- Fragment WiX `src-tauri/wix/installer-hooks.wxs` automatycznie dodaje regułę **Windows Firewall TCP `3000`** (dla pilota LAN) i zamyka działający sidecar przed `InstallValidate`.
- CSP w `tauri.conf.json`: `connect-src 'self' ipc: http://ipc.localhost`.
- `beforeBuildCommand`: `"pnpm run build:camera && pnpm run build"`.

### F. Zmienne środowiskowe do kompilacji Rust/Tauri na tym Windows 11
Przed każdym `cargo` / `pnpm tauri`:
```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"
```

---

## 4. Następny konkretny krok dla nowej sesji
1. Przeczytaj `GEMINI.md`, `history.md`, `docs/STATUS.md` i ten plik (`docs/SESSION_HANDOFF.md`).
2. Zapytaj Mateusza, czy chce najpierw przeklikać ścieżkę z [docs/TEST_SCENARIOS.md](TEST_SCENARIOS.md) w `pnpm tauri dev`, czy od razu budujemy produkcyjny instalator **`.msi` (`offlineInstaller`)** poleceniem `pnpm tauri build` (z powyższymi zmiennymi MSVC).
3. Po `pnpm tauri build` zweryfikuj wygenerowany plik `.msi` w `src-tauri/target/release/bundle/msi/` i opisz instalację na docelowym Windows 10 (jedyna zewnętrzna rzecz na budce: sterownik drukarki DNP `DS-RX1`).
