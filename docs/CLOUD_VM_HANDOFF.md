# CLOUD_VM_HANDOFF.md — Instrukcja przejęcia prac w chmurze (bez fizycznego sprzętu)

> **Przeczytaj na start (kolejność obowiązkowa dla agenta w chmurze / VM i jego subagentów):**
> 1. `GEMINI.md` i `AGENTS.md` (zamrożone zasady projektu, `PR Reviewer` gate, zero `.unwrap()` w Rust, czystość `src/domain/`, `vue-tsc --noEmit`).
> 2. `docs/adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md` (zatwierdzony zakres bieżącej fazy).
> 3. `docs/OPERATOR_UX_AUDIT.md` (raport nietechnicznego operatora dla Implementera i Designera).
> 4. `history.md` i `docs/STATUS.md`.
> 5. **Ten plik** — dokładne wytyczne użytkownika (Mateusza) i lista zadań do dokończenia w chmurze bez dostępu do fizycznego Canona i DNP!

---

## 1. Zasady współpracy z użytkownikiem (Mateusz) i styl pracy
- **Imię głównego agenta:** **Darek** (przedstawiaj się tak w rozmowie z Mateuszem, język polski).
- **NIGDY nie przepraszaj:** jeśli czegoś brakuje albo coś poszło nie tak, podaj suchy fakt i rozwiązanie — zero przeprosin.
- **Zasada ostrzegania przed sprzętem:** na lokalnym komputerze ZAWSZE uprzedzaj przed ruchem fizycznego aparatu lub drukarki (w chmurze VM nie ma sprzętu — pisz i testuj wyłącznie logikę, UI i mocki!).
- **Zespół, nie Pan → Narzędzie:** subagenci (audytor, operator QA, designer) mają pełne prawo **spierać się** z pomysłami, jeśli coś grozi awarią na imprezie albo inflacją zakresu.
- **Zero kłamstwa / zero halucynacji:** nigdy nie twierdź, że sprzęt albo test przeszedł, jeśli nie zobaczyłeś realnego wyniku komendy.

---

## 2. Co JUŻ JEST GOTOWE I ZWERYFIKOWANE (na `main`, tag `snapshot-cloud-handoff-2026-12-19`)
- **Backend Rust (`src-tauri/src/` — 100% gotowy pod `ADR-0004`):**
  - `camera.rs` — IPv4 **`http://127.0.0.1:5513`** (wycina 2-sekundowy lag IPv6 na Windows!), **`/?CMD=CaptureNoAf`** (zmierzony cykl migawki Canona 1300D: **550 ms**, Live View `1056×704` w **2 ms/klatkę**, pełne `5184×3456` 17,9 MP przez `/image/<basename>`), automatyczne `All_Minimize` po `LiveViewWnd_Show`, `set_large_fine_jpeg()`.
  - `printer.rs` — **ZERO-GUI bezpośredni druk na Windows `DS-RX1`** przez wbudowany .NET 4.8 `System.Printing` / `XpsDocumentWriter` (`CREATE_NO_WINDOW`, dynamiczny `xmlns:ns0000` działający na Win 10 i Win 11, `PR_4x6` + `MarginOff` + `CUT_STANDARD` / `CUT_2INCH` zweryfikowane jako `Conflict=NoConflict`, `1240×1844 px @ 300 DPI`).
  - `archive.rs` — automatyczne archiwum bezpośrednio na dysku **`C:\Zapisy z fotobudki\<YYYY-MM-DD[ Nazwa imprezy]>\RAW\`** (pełna jakość z aparatu) oraz **`\Wydruki\`** (gotowe wydruki z ramką PNG).
  - `diagnostics.rs` — **Centrum Powiadomień i Historii Błędów** (`id`, `level`, `source`, `message`, kontekstowa `instruction`, `resolved: bool` — odhaczone ptaszkiem spadają na dół do archiwum zamiast znikać!).
  - `orchestrator.rs` — automatyczne łatanie `settings.json` `digiCamControl` do trybu tray, auto-start `CameraControl.exe` w tle, zarządzanie autostartem Windows `HKCU\...\Run`, miękki restart aparatu i wyjście do pulpitu.
  - `remote.rs` — uwierzytelniany **QR + losowy token** pilot wyłącznie dla operatora (`axum :3000`, `401` dla gości), 3 zakładki (Sesja / Stoper + Kalibracja + Test / Diagnostyka + Logi WhatsApp + Miękki restart).
  - `tauri.conf.json` — `fullscreen: true`, `decorations: false`, `alwaysOnTop: true`, `targets: ["msi"]`, `offlineInstaller`.
- **Frontend podstawy i dokumenty:**
  - `src/domain/` (`14/14` Vitest, `DEFAULT_COUNTDOWN_DELAY_MS = 550`, `MAX_COPIES = 6`, zero importów Vue/Pinia/Tauri).
  - `src/services/{orchestrator,printer,remote,sheetRenderer}.ts` (`sheetRenderer.ts` już obsługuje nakładkę PNG `frameOverlayUrl`!).
  - `src/stores/settings.ts` (próbne zdjęcie `runStudioTestShot` + `runStudioTestPrint`, archiwum, ramki PNG, autostart, auto-zapis z toastem).
  - `src/components/CanonAutoPowerOffGuide.vue` (wektorowy ekran menu Canon EOS 1300D).
  - `docs/design/FRAME_GUIDELINE.md`, `docs/PLAN_B_EMERGENCY_CARD.md`, `docs/HARDWARE_AND_ARCHITECTURE_GUIDE.md`, `docs/COMMERCIAL_EVALUATION.md`, `docs/OPERATOR_UX_AUDIT.md`.
  - Zainstalowana offline-owa biblioteka `qrcode` + `@types/qrcode` (MIT).

---

## 3. Co DOKOŃCZYĆ W CHMURZE (bez sprzętu — 100% kodu, testów i UI!)

1. **Dokończyć HTML pilota (`src-tauri/src/remote.rs`) dla Centrum Powiadomień i pola liczbowego:**
   - Backend `diagnostics_resolve_entry(id)` (Tauri), `POST /api/diagnostics/resolve` (`axum :3000`) oraz `resolveDiagnosticEntry(id)` (`src/services/orchestrator.ts`) **już są gotowe**!
   - W HTML pilota (`remote.rs`, zakładka `Diagnostyka`) wyświetlać listę aktywnych powiadomień (z instrukcją + przyciskiem `✓ Wykonane` wołającym `POST /api/diagnostics/resolve`) na górze, a wykonane na dole jako sekcja „Wykonane / Archiwum”.
   - W zakładce `Kalibracja i test` zamienić readout opóźnienia na **czytelne pole liczbowe (ms) + przyciski `−50 ms` / `+50 ms`** (ZERO suwaka — jawna decyzja Mateusza!).

2. **Dokończyć `src/stores/session.ts`:**
   - Przekazywać aktywną ramkę PNG (`settings.getFrameForLayout(state.value.layout)`) do `renderPrintSheet(...)`.
   - Podpiąć `listenRemoteOperatorAction(...)` ze wszystkimi akcjami pilota (`start_session`, `accept_shot`, `retake_shot`, `restart_series`, `set_layout`, `set_copies`, `print_sheet`, `cancel_session`, `adjust_delay`, `test_shot`, `test_print`, `soft_restart_camera`).
   - Synchronizować stan budki (`syncRemoteKioskState`) przy zmianie stanu, layoutu, kopii, opóźnienia, aparatu i drukarki.
   - Zapisywać błędy sesji/druku przez `pushDiagnosticLog('error', ...)` (zamiast pokazywać techniczne komunikaty gościom!), dodać 30 s auto-powrót dla stanu `error` i pozwolić na ponowienie druku ze stanu `error (returnTo: 'summary')`.

3. **Zaktualizować cienkie widoki Vue (według decyzji Mateusza z `ADR-0004` + rozmowy o `5-1`, `5-2`, `5-3`, `6-*`):**
   - **`src/App.vue`:**
     - Przenieść dyskretny przycisk panelu operatora (prawy górny róg, **3-sekundowe przytrzymanie z widocznym kołowym złotym paskiem postępu** + podpowiedź przy zwykłym stuknięciu) tutaj, żeby działał na **KAŻDYM** ekranie (zamyka `6-A1` / `6-A2`!).
     - Dodać małą, dyskretną ikonkę / badge liczby aktywnych powiadomień dla operatora (otwiera `OperatorDrawer` na sekcji powiadomień).
     - Wywoływać `hydrateBackendConfig()` + `refreshHardwareStatus()` przy starcie.
   - **`src/views/StartView.vue`, `SessionView.vue`, `PrintView.vue` (tryb WYŁĄCZNIE OPERATORSKI — goście NIC nie dotykają!):**
     - **ZERO** przycisków dotykowych dla gości, **ZERO** żargonu technicznego (`300 DPI`, `px`, `:5513`, `DriverCut`, `HFP`, `x=620`), **ZERO** URL pilota na ekranie gości, **ZERO** czerwonych błędów technicznych (zamiast błędu spokojna plansza marki: *„Chwileczkę — przygotowujemy kolejne ujęcie…”* / *„Krótka przerwa techniczna — za moment wracamy”*).
     - **`SessionView.vue`:** dodać **`scale-x-[-1]` WYŁĄCZNIE na Live View** (zamyka `6-B1`/`6-B2`/`6-B3` — efekt lustra przy pozowaniu, wydruk i recenzja bez odbicia!).
     - **`PrintView.vue`:** poprawna polska odmiana (`kopia/kopie/kopii`, `pasek/paski/pasków`, `arkusz/arkusze/arkuszy`), czysty podgląd gotowego arkusza z nałożoną ramką PNG!
   - **`src/components/OperatorDrawer.vue` (kompletny panel operatora):**
     - **BEZ SUWAKA** — zamiast `Slider` samo czytelne **pole liczbowe `opóźnienie (ms)` + przyciski `−50 ms` / `+50 ms`** (wyraźne polecenie Mateusza!).
     - **BEZ przycisku „Zapisz konfigurację”** — natychmiastowy auto-zapis każdej zmiany z zielonym toastem **`Zapisano`** (zamyka `5-3`!).
     - **Próbne zdjęcie i próbny wydruk (`5-1`)**: przycisk `Zrób próbne zdjęcie` pokazujący realną miniaturę + `W×H px` + przycisk `Wydruk próbny (1 szt.)` (działa zarówno tutaj, jak i na pilocie!).
     - **Archiwum imprezy (`5-2`)**: pole `Nazwa imprezy (opcjonalnie)` tworzące `C:\Zapisy z fotobudki\<YYYY-MM-DD Nazwa>\RAW` i `\Wydruki` — bez żadnych pól ścieżek HFP!
     - **Pilot operatora (QR offline SVG z pakietu `qrcode`):** czytelny kod QR z tokenem + przycisk `Nowy kod QR` + status Wi-Fi (`Brak sieci Wi-Fi`, gdy `lanAvailable === false`).
     - **Ramki weselne PNG (`1240×1844`)**: wgranie/podgląd/usunięcie przezroczystej ramki osobno dla `Portret 10×15` i `Dwa paski 5×15` (z ostrzeżeniem, jeśli wymiary pliku ≠ `1240×1844`).
     - **Canon EOS 1300D**: osadzony komponent `CanonAutoPowerOffGuide.vue` + checkbox „Wyłączyłem Auto Power Off w aparacie” + miękki restart aparatu.
     - **Centrum Powiadomień i Błędów (`5-3`)**: aktywne alerty z instrukcją i przyciskiem **ptaszka `✓ Wykonane`** na górze; odhaczone spadają na dół do sekcji **„Wykonane / Archiwum”** (nie znikają!).
     - **Autostart Windows** (przełącznik) + podwójnie potwierdzony przycisk **„Wyjdź do pulpitu Windowsa”**.

4. **Weryfikacja w chmurze VM (Linux lub Windows):**
   - `pnpm test` (wszystkie testy Vitest zielone + dodać testy dla nowej logiki jeśli dotykasz `src/domain/`),
   - `pnpm exec vue-tsc --noEmit` (0 błędów),
   - `pnpm run build` (0 błędów, zero CDN),
   - Jeśli VM to Linux: uwaga na `#[cfg(windows)]` w `printer.rs`/`orchestrator.rs` — upewnij się, że kod Rust nadal kompiluje się poprawnie (w razie potrzeby `cargo check` na docelowym Windows lub `--target x86_64-pc-windows-msvc` jeśli dostępne).
   - **NIE budować `.msi` w chmurze** (`.msi` + fizyczny test 2–3 kartek `DS-RX1` `CUT_2INCH` i test z Canonem Mateusz zrobi po powrocie na lokalnym Windows 11 po `git pull`!).
   - Na koniec zaktualizuj `history.md` i `docs/STATUS.md`, wykonaj lokalny commit (i `PR Reviewer` przed push).
