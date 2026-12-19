# ADR-0004: Tryb ZERO-GUI (`DS-RX1` bezpośredni druk `CUT_2INCH`), ramki PNG `1240×1844`, pilot operatora QR+token i wyłączenie dotyku gości

- **Status:** Accepted (zatwierdzone przez użytkownika po Rundzie 2 `roast-me` i raporcie `Zero-GUI CLI & Driver Automation Researcher`)
- **Data:** 2026-12-19
- **Zastępuje / rozszerza:** `ADR-0001`, `ADR-0003`

## Zatwierdzone decyzje

1. **ZERO-GUI dla drukarki DNP DS-RX1HS (bez `HotFolderPrint.exe`):**
   - Zamiast ciężkiego GUI `HotFolderPrint.exe` (.NET 8 WinUI, EULA, Azure Shield) aplikacja drukuje bezpośrednio na zainstalowaną kolejkę Windows `DS-RX1` (`DSRX1.GPD`, port `USB001`) z użyciem natywnego `PrintTicket`:
     - `10×15` portret: `ns0000:PR_4x6` + `ns0000:MarginOff` + `ns0000:CUT_STANDARD` (`1240 × 1844 px @ 300 DPI`).
     - `2 × 5×15` paski: `ns0000:PR_4x6` + `ns0000:MarginOff` + `ns0000:CUT_2INCH` (zweryfikowane `NoConflict` przez `MergeAndValidatePrintTicket`; wymaga 2–3 kartek fizycznego testu osi obrotu i kolorów ICM).
   - Ze względu na `*MaxCopies: 1` w `DSRX1.GPD`, `N` kopii wysyłanych jest jako `N` osobnych zadań druku.

2. **ZERO wyskakujących okienek dla aparatu (`digiCamControl`) i autostart Windows:**
   - W autostarcie Windows (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`) rejestrowany jest wyłącznie `MagicPhotobooth.exe`.
   - Backend Rust przy starcie konfiguruje `C:\ProgramData\digiCamControl\settings.json` (`StartMinimized: true`, `MinimizeToTrayIcon: true`, `HideTrayNotifications: true`, `UseWebserver: true`), budzi `CameraControl.exe` w tle, wywołuje `/?CMD=All_Minimize` (również po `LiveViewWnd_Show`), ustawia `compressionsetting = Large Fine JPEG` i trzyma okno kiosku jako `fullscreen: true`, `decorations: false`, `alwaysOnTop: true`.
   - Ponieważ `digiCamControl 2.1.6.0` ma w IL nieuruchomiony `_shutdownTimer`, w aplikacji pojawi się checklistowy przypominacz + **wektorowa grafika SVG menu Canon EOS 1300D** wskazująca dokładnie `MENU -> 🔧1 -> Auto power off -> Disable`.

3. **Tryb wyłącznie operatorski w MVP (goście nic nie dotykają):**
   - Na głównym ekranie budki goście nie klikają żadnych przycisków (zero żargonu technicznego, zero czerwonych stacków błędów — wyłącznie spokojna plansza marki przy chwilowej przerwie, lustrzane Live View `scale-x-[-1]`).
   - Dostęp do `OperatorDrawer` z **każdego ekranu** (przeniesiony do `App.vue`, 3-sekundowy gest z kołowym paskiem postępu + `Ctrl+Shift+O`, w środku podwójnie potwierdzony przycisk „Wyjdź do pulpitu Windowsa”).

4. **Pilot wyłącznie dla operatora na smartfonie (`axum :3000`) z QR + tokenem:**
   - Losowy token sesyjny w backendzie, zaszyty w offline-owym kodzie **QR (SVG)** w `OperatorDrawer` (zero haseł do wpisywania, zero rotacji blokującej offline, zero dostępu gości).
   - Pełne sterowanie sesją z telefonu (format, Start, Akceptuj/Powtórz/Od nowa, Liczba kopii, Drukuj), wbudowany **stoper do kalibracji** + `±50 ms` (bez OCR), **próbne zdjęcie** z podglądem + 1 wydruk testowy, dyskretne alerty błędów + **bufor logów (`Kopiuj / WhatsApp`)** + podwójnie potwierdzony **miękki restart sesji/aparatu**.

5. **Customowe ramki weselne PNG `1240×1844` + guideline DTP dla ludzkiego designera:**
   - Operator wgrywa przed imprezą przezroczyste ramki PNG-24 `1240 × 1844 px @ 300 DPI` (osobno dla `10×15` i `5×15 ×2`), nakładane w `sheetRenderer.ts`.
   - Powstanie dokument `docs/design/FRAME_GUIDELINE.md` z dokładnymi współrzędnymi slotów z `compositor.ts`, linią cięcia `x = 620 px`, marginesem `SAFE_MARGIN = 36 px` oraz minimalnym rozmiarem okienek na twarze.

## Poza MVP (zapisane na backlog po testach)
- Tryb samoobsługowy dla gości (przełącznik dotykowy).
- Dynamiczny efekt *glow / glass* w GUI wyciągający dominujące kolory z wgranej ramki weselnej PNG.
- Skill `visual-callout-explainer` do ewaluacji UX/UI na zrzutach ze strzałkami.
