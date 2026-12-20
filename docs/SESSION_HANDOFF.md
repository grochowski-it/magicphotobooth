# SESSION_HANDOFF.md — Pełne przejęcie projektu MagicPhotobooth dla kolejnego agenta

> **Data przekazania:** `2026-12-20 12:28 CET` · **Stan kodu:** `100%` zweryfikowany i wypchnięty na `origin/main` · **Cel następnej sesji:** ewentualne ostatnie poprawki z testów na żywo + budowa finalnego instalatora **`.msi` (`offlineInstaller`)** na Windows 10 64-bit.

---

## 1. Zasady współpracy z Mateuszem (OBOWIĄZKOWE)
- **Imię agenta:** przedstawiaj się i rozmawiaj jako **Darek** (język polski, konkretnie, partnersko).
- **Zasada ZERO przeprosin:** NIGDY nie przepraszaj. Jeśli czegoś brakuje albo pojawił się błąd, podaj wprost fakt i rozwiązanie.
- **Zasada ostrzegania przed ruchem sprzętu (KRYTYCZNA):** ZAWSZE uprzedź Mateusza przed jakimkolwiek fizycznym ruchem na aparacie **Canon EOS 1300D** (wyzwolenie migawki, ruch AF) lub drukarce **DNP DS-RX1HS** (wysłanie zadania druku). Nigdy nie strzelaj ani nie drukuj „po cichu”.
- **Prawo subagentów do sporu:** jesteśmy zespołem, nie „Pan → Narzędzie” — agenci i subagenci mają prawo otwarcie kwestionować założenia i wskazywać ryzyka.

---

## 2. Lista wszystkich 10 subagentów wygenerowanych w tej sesji

| # | Rola (`Role`) | Typ (`TypeName`) | ID konwersacji (`conversationId`) | Kluczowy wynik / artefakt |
| --- | --- | --- | --- | --- |
| 1 | **DNP Downloads Finder** | `browser` | `e6d6b98c-19f6-4c5d-8bf5-88b50a52c858` | Wyszukanie oficjalnych pakietów DNP (sterownik DS-RX1 + Hot Folder Print v3.4.60) |
| 2 | **License & OSS Compliance Researcher** | `research` | `13819a33-a54d-4b1e-9ed9-a1b33b40af0b` | Audyt licencji komercyjnych i OSS → [docs/COMMERCIAL_EVALUATION.md](COMMERCIAL_EVALUATION.md) |
| 3 | **Roast-Me Architecture Auditor** | `research` | `0302567c-2472-4d19-a1d0-9cbf098e9230` | Audyt 5 krytycznych Kill Shotów (`roast-me`), wszystkie załatane w P0 |
| 4 | **DNP Printer Test Engineer** | `self` | `5d34b068-038b-4aaf-ab2b-bd49a7b0e1de` | Weryfikacja kolejki `DS-RX1` (`USB001`, firmware `02.21`, 655 odbitek na rolce, `DSRX1.GPD`) |
| 5 | **Camera Diagnostics Engineer** | `self` | `a664052e-f2de-4a8f-ad5e-e89ebf969728` | Wstępna diagnostyka `digiCamControl :5513` i konfiguracja webserwera |
| 6 | **Non-Technical Booth Operator QA** | `non-technical-operator` | `b34282f6-7db4-4d06-aae9-1a587c09584b` | Audyt UX nietechnicznego operatora → [docs/OPERATOR_UX_AUDIT.md](OPERATOR_UX_AUDIT.md) |
| 7 | **Zero-GUI CLI & Driver Automation Researcher** | `self` | `7e0fb272-43e3-48bb-88f4-d38c19c91782` | Badanie ZERO-GUI (`DSRX1.GPD`, cichy tray `digiCamControl`, `_shutdownTimer` bug) → [docs/adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md](adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md) |
| 8 | **Hardware & Cross-Platform Guide Author** | `self` | `543b08c7-7db8-4c00-bc7f-2efc8e1fafb3` | Przewodnik techniczny i plany cross-platform → [docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md](HARDWARE_AND_ARCHITECTURE_GUIDE.md) |
| 9 | **DTP Frame Guideline & Canon Menu SVG Author** | `self` | `42851191-7a9a-410d-9193-f04dab486bf3` | Specyfikacja ramek DTP → [docs/design/FRAME_GUIDELINE.md](design/FRAME_GUIDELINE.md), instrukcja SVG → `src/components/CanonAutoPowerOffGuide.vue` |
| 10 | **Live Canon 1300D Calibration & Diagnostics** | `self` | `3ba5865f-c3a6-4151-bcbb-6b7ac9313818` | Pomiary żywego Canona 1300D (pułapka IPv6 `localhost` 2031 ms → `127.0.0.1` 2 ms, `5184×3456` sRGB, `CaptureNoAf` 550 ms) |

---

## 3. Najważniejsze odkrycia techniczne (NIE ZGUBIĆ!)

### A. Drukarka DNP DS-RX1HS (`src-tauri/src/printer.rs`) — ZERO-GUI + gilotyna `TFSM+0x78`
- **Bezpośredni druk przez Win32 `CreateDCW("WINSPOOL", "DS-RX1", ...)`** + `PTConvertPrintTicketToDevMode` (zero okienek `HotFolderPrint.exe`!).
- **Kluczowe odkrycie z dezasemblacji `DSRX1RN.DLL` + `CSJCYLM.DLL`:** sam `PrintTicket` (`CUT_2INCH`) nie włączał gilotyny, bo `DSRX1RN.DLL` czyta flagę cięcia 2-calowego z prywatnego bloku `OEMDEV` o sygnaturze `TFSM` (`7C 00 00 00 54 46 53 4D`) na offsecie **`+0x78`** (ustawia bit 4 `0x10` w 12-bajtowym nagłówku zadania → `CSJCYLM.DLL` wysyła `ESC P CNTRL CUTTER 00000120`):
  - `Portrait4x6` (poziome pełne zdjęcie `15×10 cm`, **`1844×1240 px`**) → `media_size = "PC"`, `TFSM+0x78 = 0` (bez cięcia, 1:1 bez ucinania twarzy).
  - `Strips2x6` (dwa paski `5×15 cm`, **`1240×1844 px`**) → `media_size = "PR_4x6"`, `TFSM+0x78 = 1` (gilotyna tnie na 2 równe paski).

### B. Aparat Canon EOS 1300D (`src-tauri/src/camera.rs`, `src/stores/session.ts`, `settings.ts`)
- Zawsze używaj jawnego IPv4 **`http://127.0.0.1:5513`** (unika 2 s opóźnienia IPv6 `::1` pod Windows).
- **Live View:** `startLiveViewLoop` czeka na **pierwszą prawdziwą klatkę JPEG** zanim ruszy odliczanie `3-2-1`; `start_live_view` czeka `250 ms` przed `All_Minimize`.
- **Autofokus + niezawodny zapis:** `useAutofocus = true` domyślnie (można odznaczyć w Panelu Operatora dla MF). Po `stopCameraLiveView()` czekamy **`350 ms`** na opadnięcie lustra Canona; jeśli `/?CMD=Capture` nie zapisze pliku w `3,6 s`, uruchamiany jest **automatyczny fallback `/?CMD=CaptureNoAf`**.

### C. Ramki weselne PNG (`5 mm` / `2,5 cm` @ 300 DPI) + Cache `v3`
- Wygenerowane botaniczne ramki Mock ze złotymi gałązkami nachodzącymi w lewym górnym i prawym dolnym rogu na przezroczyste okna zdjęć:
  - `public/frames/mock-wedding-4x6.png` (`1844×1240 px`, `60 px` boki/góra + `296 px` stopki)
  - `public/frames/mock-wedding-2x6.png` (`1240×1844 px`, `60 px` boki/góra + `296 px` stopki, `STRIP_FOOTER_HEIGHT_PX = 260`)
- Klucz `localStorage` podbity do `magicphotobooth.settings.v3`, a przycisk **`Mock`** używa cache-bustera `?v=<timestamp>`.

### D. Pilot operatora PWA (`src-tauri/src/remote.rs`, port `:3000`)
- Pełne wsparcie **PWA** pod Androida, Brave i Safari iOS (`/manifest.webmanifest` z `display: "fullscreen"`, `/sw.js`, `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png`, `100dvh`, `safe-area-inset-top/bottom`, `overscroll-behavior-y: contain`, przycisk `⛶`).
- **Bezładunkowy ping `HEAD` / `OPTIONS /api/ping` (`204 No Content`, 0 B):** w trybie offline pilot i plansza SW odpytują serwer co `4 s` i pauzują całkowicie przy wygaszonym ekranie (`visibilityState !== "visible"`).
- **1-przyciskowa kalibracja:** `Start kalibracji (Stoper + Strzał)` → `STOP` automatycznie odejmuje `200 ms` czasu reakcji człowieka i zapisuje `set_delay`.
- **Re-parowanie i biometria:** przy wygaśnięciu tokena (`401`) pojawia się monit **`Zatwierdzam — otwórz czytnik QR`** (`getUserMedia` + `BarcodeDetector` + fallback `capture="environment"`). WebAuthn (`PublicKeyCredential`) włącza się automatycznie, gdy pilot działa po HTTPS; na gołym HTTP działa płynne auto-wznowienie z `localStorage`.

### E. Zmienne środowiskowe do kompilacji Rust/Tauri na tym Windows 11
Przed każdym `cargo` / `pnpm tauri`:
```powershell
$env:PATH = "C:\Users\mateu\.cargo\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64;C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64;" + $env:PATH
$env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
$env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"
```

---

## 4. Następny konkretny krok dla nowej sesji
1. Przeczytaj `GEMINI.md`, `history.md`, `docs/STATUS.md` i ten plik (`docs/SESSION_HANDOFF.md`).
2. Zapytaj Mateusza o wynik ostatniego testu (nowe ramki `5 mm / 2,5 cm` + gilotyna `DS-RX1` + lekki ping PWA).
3. Jeśli wszystko potwierdzone → zbuduj finalny produkcyjny instalator **`.msi` (`offlineInstaller`)** poleceniem `pnpm tauri build` (z powyższymi zmiennymi MSVC) i zweryfikuj wynik w `src-tauri/target/release/bundle/msi/`.
