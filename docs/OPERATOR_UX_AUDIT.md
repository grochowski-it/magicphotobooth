# Audyt użyteczności MagicPhotobooth — perspektywa nietechnicznego operatora weselnego

> Wygenerowany przez subagenta `non-technical-operator` (`Non-Technical Booth Operator QA`) dla **Darka (Implementer)** oraz **Designera** — 2026-12-19.

---

## 1. Raport dla Darka (Implementer / Automatyzacja i Logika)

1. **Uwięzienie w pełnym ekranie bez klawiatury + brak auto-startu aparatu i drukarki** (`src-tauri/tauri.conf.json:22-23`, `src-tauri/src/lib.rs:174-237`, `src/components/OperatorDrawer.vue:198-205`)
   - **Scenariusz porażki:** 15 minut przed gośćmi włączam komputer, odpala się aplikacja na pełnym ekranie bez paska okien (`fullscreen: true, decorations: false`). Nie mam klawiatury. Program od aparatu ani od drukarki sam się nie uruchomił, a jeśli wyskoczyło ich okno – zasłania budkę. W aplikacji nie ma przycisku „Zminimalizuj / Wyjdź do Windowsa”, więc jestem uwięziony i muszę robić twardy reset przyciskiem zasilania.
   - **Poprawka:** Przy starcie `lib.rs` automatycznie wykryć/uruchomić procesy aparatu (`CameraControl.exe`) i drukarki (`HotFolderPrint.exe`), automatycznie wysłać `All_Minimize` po połączeniu z aparatem (i przed każdą sesją), a w `OperatorDrawer` dodać bezpieczny przycisk „Wyjdź do pulpitu” (z potwierdzeniem).

2. **Brak blokady startu przy awarii sprzętu i fałszywa „zielona” gotowość drukarki** (`src/views/StartView.vue:164-170`, `src/stores/session.ts:406-424`, `src/views/PrintView.vue:187-191`, `src-tauri/src/printer.rs:113-119`)
   - **Scenariusz porażki:** Kabel od aparatu jest luźny albo program drukarki nie działa. Goście bez przeszkód klikają wielki złoty przycisk `Rozpocznij sesję`, stoją przed czarnym ekranem i dostają czerwony błąd. Jeszcze gorzej z drukarką: `inspect_hfp_folders` sprawdza tylko `is_dir()`, a nie czy `HotFolderPrint.exe` działa i ma `STATUS_OK` w `printer_status.txt`!
   - **Poprawka:** Blokować `Rozpocznij sesję` (oraz wyzwalanie z pilota) gdy aparat jest offline; w `printer.rs` sprawdzać działający proces HFP + `printer_status.txt` (`STATUS_OK`, `MediaRemaining > 0`) i blokować `Drukuj teraz`, gdy drukarka nie jest gotowa.

3. **Martwy przycisk „Drukuj teraz” po błędzie i wieczne zawieszenie ekranu błędu** (`src/stores/session.ts:111-121, 468-470`, `src/views/PrintView.vue:170-191`, `src/views/SessionView.vue:334`)
   - **Scenariusz porażki:** Po błędzie druku (`error`, `returnTo: 'summary'`) przycisk `Drukuj teraz` wygląda na aktywny, ale klikanie nic nie robi (`return`), a ekran błędu nie ma timera bezczynności (wisi do końca wesela). `Wróć na start` w `SessionView` woła `dismissError()` zamiast `cancelSession()`.
   - **Poprawka:** Pozwolić na ponowienie druku ze stanu `error (returnTo: 'summary')`; dodać 30 s auto-powrót dla `error`; na `SessionView` podpiąć `cancelSession`.

4. **Surowe angielskie komunikaty błędów programistycznych prosto w twarz gości** (`src-tauri/src/camera.rs`, `src-tauri/src/printer.rs`, `src/views/SessionView.vue`, `src/views/PrintView.vue`)
   - **Poprawka:** Zmapować `CommandError.kind` w `src/services/` na ludzkie komunikaty po polsku dla gości; surowe komunikaty techniczne zachować wyłącznie dla panelu operatora.

5. **Niemożliwa konfiguracja folderów bez klawiatury i bezużyteczny „Test strzału”** (`src/components/OperatorDrawer.vue`)
   - **Poprawka:** Auto-wykrywanie folderów HFP v3.4.60 (`s4x6`, `s6x2_2`) bez ręcznego wpisywania; „Test strzału” pokazujący realną miniaturę w panelu; spójne komunikaty zapisu.

6. **Brak dostępu do panelu operatora z ekranów błędu/druku oraz brak lustrzanego odbicia Live View** (`src/App.vue`, `src/views/PrintView.vue`, `src/views/SessionView.vue`)
   - **Poprawka:** Przenieść dyskretny gest 3 s otwierania panelu operatora do wspólnego poziomu (`App.vue` lub widoczny także na `PrintView`/ekranie błędu) oraz dodać `scale-x-[-1]` **wyłącznie** na podglądzie na żywo Live View (nigdy na finalnym wydruku).

7. **Pułapki pilota na telefon: nadpisuje format, udaje „Aktywny” pod `127.0.0.1` i URL jest widoczny dla gości** (`src-tauri/src/remote.rs`, `src/views/StartView.vue`)
   - **Poprawka:** Usunąć URL pilota z ekranu gości (`StartView.vue`) — zostawić tylko w `OperatorDrawer`; w `remote.rs` synchronizować format ze statusu budki przy starcie oraz oznaczać brak Wi-Fi gdy wykryte IP to `127.0.0.1`.

---

## 2. Raport dla Designera (UI / Copy / Ergonomia dotyku)

1. **Ściana technicznego żargonu na ekranach GOŚCI** (`StartView.vue`, `SessionView.vue`, `PrintView.vue`, `domain/types.ts`) — wyrzucić `300 DPI`, `1240×1844 px`, `x=620 px`, `:5513`, `DriverCut`, `Hot Folder Print`, `opóźnienie 450 ms`, `pliki JPEG` z ekranów gości; zostawić elegancki język weselny.
2. **Niewidzialny gest 3-sekundowego przytrzymania na dotyku** (`StartView.vue`) — dodać widoczny kołowy pasek postępu przez 3 s + krótką podpowiedź przy zwykłym stuknięciu („Przytrzymaj 3 sekundy…”).
3. **Podwójny druk przez gości i błędy odmiany po polsku** (`PrintView.vue`) — po kliknięciu `Drukuj teraz` przełączyć główny przycisk na spokojny stan sukcesu z 4 s blokadą double-click, a „Dodrukuj więcej” zdegradować do secondary; poprawić polską odmianę (`kopia / kopie / kopii`, `pasek / paski / pasków`, `plik / pliki / plików`).
4. **Panel operatora pełen żargonu, bez instrukcji „co robić, gdy nie działa”** (`OperatorDrawer.vue`) — przepisać na prosty język zadań (aparat, moment zdjęcia `0,45 s`, foldery z jasną nazwą `s4x6` / `s6x2_2`, 2-linijkowa instrukcja naprawcza).
5. **Niewidoczna awaria sprzętu na ekranie startowym na ciemnej sali** (`StartView.vue`) — wyraźny czerwony baner/wskaźnik widoczny z 2 metrów, nie cicha złota kropka.
6. **Za małe cele dotykowe i brak ochrony przed przypadkowym skasowaniem serii** (`SessionView.vue`, `OperatorDrawer.vue`) — powiększyć przyciski do min. `h-12`–`h-14` (`48–56 px`), dodać 2-etapowe potwierdzenie dla `Anuluj sesję` / `Zacznij serię od nowa` po 1. zdjęciu.
7. **Pilot na telefon: brak kodu QR offline i mieszanie cali z centymetrami** (`OperatorDrawer.vue`, `remote.rs`) — generowany lokalnie offline kod QR (SVG) w `OperatorDrawer` + spójne centymetry (`10×15 cm`, `5×15 cm`) w pilocie.
