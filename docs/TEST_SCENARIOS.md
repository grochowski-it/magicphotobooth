# Scenariusze testowe — MagicPhotobooth (MVP Windows)

Kompletna checklista testów automatycznych i manualnych (sprzęt + UX + Pilot PWA + awarie) przed wyjazdem na imprezę i po zbudowaniu instalatora `.msi` (`offlineInstaller`).

---

## Szybka ścieżka „Przeklikaj po kolei” (5 minut — dla Mateusza)

Wykonaj te kroki dokładnie w tej kolejności przy podłączonym aparacie (obiektyw na **AF**, dummy battery, wyłączone *Auto power off*) i włączonej drukarce `DS-RX1`:

1. **[ ] Uruchom aplikację:** odpal `MagicPhotobooth` (albo `pnpm tauri dev`) — nie uruchamiaj ręcznie żadnych zewnętrznych programów (`digiCamControl` ani `HotFolderPrint` nie są wymagane — działa wbudowany sidecar `magicphotobooth-camera.exe`). Sprawdź, że okno otworzyło się na cały ekran i nic obcego nie wyskoczyło na wierzch.
2. **[ ] Stań ~2 m przed ekranem:** sprawdź, czy napisy, kafelki **`Zdjęcie 15×10`**, **`2 paski 5×15`** i przycisk **`Zrób zdjęcia`** są duże i czytelne.
3. **[ ] Przeklikaj formaty na ekranie głównym:** kliknij **`Zdjęcie 15×10`** (podgląd po prawej ma być poziomy) → kliknij **`2 paski 5×15`** (podgląd pionowy z dwoma paskami).
4. **[ ] Otwórz Panel Operatora:** przytrzymaj **3 sekundy** prawy górny róg ekranu (złote kółko postępu) — panel ma się wysunąć szeroko, bez poziomego scrolla i bez uciętego kodu QR. Zamknij panel (`Zamknij panel`) i otwórz ponownie skrótem **`Ctrl + Shift + O`**.
5. **[ ] Sprawdź kontrolki sprzętu:** w sekcji *Test światła, ostrości i druku* sprawdź zielone znaczki **`Aparat: OK`** i **`DS-RX1: OK`** oraz zaznaczony domyślnie checkbox **Autofokus (AF)**.
6. **[ ] Wgraj ramki Mock i przetestuj własny PNG:**
   - Kliknij **`Mock`** przy `15×10` → sprawdź miniaturę ze złotymi gałązkami w lewym górnym i prawym dolnym rogu.
   - Kliknij **`Mock`** przy `2× 5×15` → sprawdź miniaturę z gałązkami na obu paskach.
   - Kliknij **`Wgraj PNG`** przy `15×10` → wskaż plik `c:\mgrochowski\magicphotobooth\public\frames\mock-wedding-4x6.png` → sprawdź zielony komunikat o wymiarach `1844×1240 px`.
7. **[ ] Nazwij imprezę:** w polu **Zapisy z fotobudki** wpisz `Test Generalny` i sprawdź, że ścieżka poniżej zaktualizowała się na `C:\Zapisy z fotobudki\<data> Test Generalny`.
8. **[ ] Przetestuj ostrość AF i próbne zdjęcie:** kliknij **`Ustaw ostrość (AF)`**, a potem **`Próbne zdjęcie`** → sprawdź, czy pojawia się ostre zdjęcie z aparatu (`5184×3456 px`).
9. **[ ] Zeskanuj QR telefonem (Pilot PWA):**
   - Zeskanuj kod QR aparatem telefonu (Android / Brave / iPhone Safari).
   - Sprawdź, że otworzył się pilot ze statusem **`Gotowy`** (i dolny pasek Brave niczego nie zasłania).
   - Kliknij **`⛶`** (pełny ekran) oraz **`Zainstaluj PWA`** (dodaj ikonę na ekran główny telefonu).
10. **[ ] Przetestuj 1-przyciskową kalibrację na pilocie:**
    - Wejdź w zakładkę **`Kalibracja i test`**.
    - Kliknij **`Start kalibracji (Stoper + Strzał)`** → poczekaj na dźwięk migawki Canona → natychmiast kliknij **`STOP — usłyszałem klik migawki!`**.
    - Sprawdź, czy pokazało się równanie `Zmierzono X ms − 200 ms = Y ms` i nowa liczba wpisała się automatycznie w pole `ms` (i w Panelu Operatora na PC).
11. **[ ] Pełna sesja + wydruk `15×10` z ramką (1 kartka):**
    - Zamknij Panel Operatora → na ekranie głównym wybierz **`Zdjęcie 15×10`** → kliknij **`Zrób zdjęcia`**.
    - Sprawdź: lustrzane Live View (`scale-x-[-1]`) + pozioma ramka kadru + duże odliczanie `3-2-1`.
    - Na ekranie recenzji sprawdź: brak lustra, pełna twarz (nic nie ucięte) → kliknij **`Powtórz to ujęcie`**, a po drugim zdjęciu **`Akceptuj`**.
    - Na ekranie wydruku sprawdź podgląd zdjęcia z botanicznymi gałązkami → kliknij **`Drukuj teraz`** (`1 szt.`).
    - Odbierz kartkę z drukarki: ma wyjść **pełne poziome `15×10 cm`, bez cięcia, bez uciętej twarzy**.
12. **[ ] Pełna sesja + wydruk `2× 5×15` z gilotyną (1 kartka):**
    - Wybierz **`2 paski 5×15`** → odpal sesję **z pilota w telefonie** (duży złoty przycisk `Zrób zdjęcie`).
    - Zrób 3 ujęcia (zatwierdzając z pilota albo z ekranu) → na ekranie podsumowania kliknij **`Drukuj teraz`** (`1 szt.`).
    - Odbierz wydruk z drukarki: **gilotyna musi przeciąć arkusz równo na 2 osobne paski `5×15 cm`** z identycznymi gałązkami.
13. **[ ] Sprawdź archiwum na dysku C:** otwórz folder `C:\Zapisy z fotobudki\<dzisiejsza data> Test Generalny` → sprawdź, czy w `RAW\` są pełnowymiarowe zdjęcia z aparatu, a w `Wydruki\` gotowe arkusze z ramką.
14. **[ ] Przetestuj wygaśnięcie tokena + czytnik QR na pilocie:**
    - W Panelu Operatora kliknij **`Nowy kod QR`**.
    - Na telefonie odśwież pilota → sprawdź, że wyskoczył monit **`Zatwierdzam — otwórz czytnik QR`** → kliknij **`Zatwierdzam`** i przetestuj ponowne zeskanowanie.
15. **[ ] Przetestuj wyjście z aplikacji i ekran offline na pilocie:**
    - W Panelu Operatora kliknij raz **`Wyjdź z aplikacji`** (napis zmieni się na `Potwierdź wyjście z apki`), kliknij drugi raz → aplikacja zamyka się czysto do pulpitu Windows.
    - Odśwież pilota na telefonie przy zamkniętej apce → sprawdź, że zamiast wiecznego ładowania wyskakuje plansza **`Brak połączenia z budką — Spróbuj ponownie`**.

---

## 0. Testy automatyczne (przed każdym buildem `.msi`)

| ID | Komenda | Oczekiwany wynik |
| --- | --- | --- |
| **AT-01** | `pnpm exec vue-tsc --noEmit` | `0` błędów typów TypeScript / Vue |
| **AT-02** | `pnpm test` | `14/14` testów Vitest (`compositor` `1844×1240` + `1240×1844`, `SAFE_MARGIN=36`, `patchJpegDpi` 300 DPI, maszyna stanów sesji, clampowanie kopii i opóźnienia) |
| **AT-03** | `pnpm run build` | Czysty build produkcyjny Vite (`dist/`) bez odwołań CDN |
| **AT-04** | `cargo fmt --manifest-path src-tauri/Cargo.toml --check` | `0` różnic formatowania |
| **AT-05** | `cargo clippy --manifest-path src-tauri/Cargo.toml --offline --all-targets -- -D warnings` | `0` ostrzeżeń i `0` błędów |
| **AT-06** | `cargo test --manifest-path src-tauri/Cargo.toml --offline` | `14/14` testów Rust (`camera`, `printer`, `archive`, `diagnostics`, `orchestrator`, `remote` z testem `401` + PWA `/manifest.webmanifest`, `/sw.js`, `/icon-*.png`, „Zatwierdzam” QR, `HUMAN_REACTION_MS = 200`) |

---

## 1. Start ZERO-GUI i gotowość sprzętu

| ID | Scenariusz | Kroki | Oczekiwany wynik |
| --- | --- | --- | --- |
| **HW-01** | Cichy start ZERO-GUI | Uruchom `MagicPhotobooth` bez ręcznego włączania żadnych zewnętrznych aplikacji aparatu/drukarki. | Aplikacja startuje pełnoekranowo (`alwaysOnTop`). Wbudowany sidecar NativeAOT `magicphotobooth-camera.exe` (`externalBin`, `ADR-0005`) uruchamia się cicho w tle na `127.0.0.1:5513` bez żadnych okien. `digiCamControl` i `HotFolderPrint.exe` nie są wymagane. |
| **HW-02** | Wykrywanie aparatu i drukarki | Otwórz Panel Operatora (`Ctrl+Shift+O` lub przytrzymaj 3 s prawy górny róg). | Statusy: **`Aparat: OK`** (Canon EOS 1300D po `127.0.0.1:5513`) oraz **`DS-RX1: OK`** (`USB001`, gotowa kolejka Windows). |
| **HW-03** | Autofokus aparatu (AF domyślnie ON) | Sprawdź, czy suwak na obiektywie Canona jest na **`AF`**. Kliknij **`Ustaw ostrość (AF)`**, potem **`Próbne zdjęcie`**. | Checkbox **Autofokus (AF)** jest domyślnie zaznaczony. Aparat ostrzy na twarz/obiekt i wyświetla ostre próbne zdjęcie (`5184×3456 px`, ~5–7 MB) w panelu oraz na pilocie. |
| **HW-04** | Przełączenie na MF (opcjonalne) | Przełącz obiektyw na `MF`, odznacz checkbox **Autofokus (AF)** w Panelu Operatora, zrób próbne zdjęcie. | Migawka wyzwala się pojedynczym strzałem `0x9128(3,1)` bez oczekiwania na AF (~`280 ms`, bez podwójnego klapania lustrem). |
| **HW-05** | Blokada usypiania Canona | Pozostaw włączoną budkę przez 15 minut w bezczynności (przy zasilaczu dummy battery i wyłączonym *Auto power off* w menu aparatu). | Aparat nie usypia się, Live View i strzał działają od razu po powrocie. |

---

## 2. Ekran główny 32" i pełna sesja zdjęciowa

| ID | Scenariusz | Kroki | Oczekiwany wynik |
| --- | --- | --- | --- |
| **UI-01** | Czytelność z 2 metrów (ekran 32") | Stań ~2 m przed ekranem `StartView`. | Nagłówki, kafelki wyboru formatu (`Zdjęcie 15×10`, `2 paski 5×15`) i przycisk **`Zrób zdjęcia`** są wyraźnie czytelne bez mrużenia oczu. |
| **UI-02** | Klikalny wybór formatu i start na ekranie głównym | Kliknij kafelek **`Zdjęcie 15×10`**, potem **`2 paski 5×15`**, następnie **`Zrób zdjęcia`**. | Podgląd po prawej przełącza się między poziomym `15×10` a pionowymi paskami `2× 5×15`. Klik **`Zrób zdjęcia`** od razu przechodzi do `SessionView` i uruchamia Live View. |
| **UI-03** | Odbicie lustrzane i kadr WYSIWYG | Podczas Live View podnieś prawą rękę i obserwuj ramkę kadru. | Live View jest lustrzane (`scale-x-[-1]`) dla naturalnego pozowania. Dla `15×10` ramka ma proporcję poziomą `1844:1240`, dla pasków `548:534`. |
| **UI-04** | Recenzja bez odbicia lustrzanego (`Akceptuj` / `Powtórz`) | Po wykonaniu zdjęcia sprawdź ekran recenzji (`2B`). Kliknij **`Powtórz to ujęcie`**, a za drugim razem **`Akceptuj`**. | Zdjęcie w recenzji NIE jest lustrzane (napisy na ubraniach/ramkach są czytelne normalnie). **`Powtórz`** cofa tylko bieżący kadr; **`Akceptuj`** przechodzi do kolejnego ujęcia lub podsumowania wydruku. |
| **UI-05** | Dostęp do Panelu Operatora gestem i skrótem | Na ekranie głównym przytrzymaj lewy przycisk / palec w prawym górnym rogu przez 3 s; potem zamknij i wciśnij `Ctrl+Shift+O`. | Pojawia się złoty pierścień postępu 3 s i otwiera Panel Operatora (`660 px`, zero poziomego scrolla, pełny QR). W trakcie odliczania/Live View przycisk operatora jest ukryty, by goście go nie nacisnęli. |
| **UI-06** | Wyjście z aplikacji (podwójny bezpiecznik) | W Panelu Operatora kliknij raz **`Wyjdź z aplikacji`** w dolnej stopce (nie klikaj drugi raz przez 5 s); potem kliknij dwa razy w ciągu 5 s. | Po 1. kliku napis zmienia się na **`Potwierdź wyjście z apki`** i po 5 s wraca bez zamknięcia. Po 2. kliku aplikacja zamyka się czysto do pulpitu Windows. |

---

## 3. Druk bezpośredni DNP DS-RX1HS (ZERO-GUI) i gilotyna

| ID | Scenariusz | Kroki | Oczekiwany wynik |
| --- | --- | --- | --- |
| **PR-01** | Pełne poziome zdjęcie `15×10 cm` (bez cięcia) | Wybierz **`Zdjęcie 15×10`**, załaduj ramkę **`Mock`** (lub własną `1844×1240`), zrób sesję i kliknij **`Drukuj teraz`** (`1 szt.`). | Drukarka `DS-RX1` drukuje pełny arkusz poziomy `15×10 cm` (`PC`, `TFSM+0x78=0`) **bez cięcia gilotyną**, bez uciętej twarzy, bez białych obwódek, z botanicznymi złotymi gałązkami w lewym górnym i prawym dolnym rogu. |
| **PR-02** | Dwa paski `5×15 cm` z automatycznym cięciem gilotyną | Wybierz **`2 paski 5×15`**, załaduj ramkę **`Mock`** (`1240×1844`), zrób 3 ujęcia i kliknij **`Drukuj teraz`** (`1 szt.`). | Drukarka `DS-RX1` drukuje pionowy arkusz (`PR_4x6`, `TFSM+0x78=1`) i **gilotyna równo przecina arkusz na dwa identyczne paski `5×15 cm`**. Gałązki są symetryczne na obu paskach, żadna twarz ani napis nie wchodzi w linię cięcia (`SAFE_MARGIN=36 px`). |
| **PR-03** | Wielokrotne kopie (`2–6 szt.`) i reset licznika | Na ekranie wydruku ustaw `2` kopie (`+`), wydrukuj, a po zakończeniu uruchom nową sesję. | Drukarka drukuje 2 pełne zestawy (dla pasków: 4 paski `5×15 cm`). Maksymalny limit to `6` arkuszy. Kolejna sesja zaczyna się od `1` kopii. |
| **PR-04** | Automatyczny powrót na ekran startowy | Po zakończeniu drukowania (`printed`) nie dotykaj ekranu przez 20 s. | Widoczne odliczanie powrotu; po 20 s aplikacja sama wraca na `StartView` (na podsumowaniu bez druku — po 90 s). |

---

## 4. Ramki weselne PNG i Archiwum `C:\Zapisy z fotobudki`

| ID | Scenariusz | Kroki | Oczekiwany wynik |
| --- | --- | --- | --- |
| **FR-01** | Ramki testowe `Mock` | W Panelu Operatora kliknij **`Mock`** przy `15×10` oraz przy `2× 5×15`. | Pojawiają się miniatury ramek z botanicznymi gałązkami, status zmienia się na **`Wgrana`**, a na podglądzie `StartView` i na wydruku ramki poprawnie nakładają się na przezroczyste okna zdjęć. |
| **FR-02** | Własny upload PNG (`Wgraj PNG`) i walidacja rozmiaru | Kliknij **`Wgraj PNG`**, wskaż plik z `public\frames\mock-wedding-4x6.png` (`1844×1240`), a potem plik o innych wymiarach (np. `800×600`). Następnie kliknij ikonę kosza. | Dla poprawnego wymiaru pojawia się zielony komunikat sukcesu; dla błędnego wymiaru żółte ostrzeżenie z podaniem zalecanych wymiarów (ramka nadal się ładuje); kosz usuwa ramkę i wraca do trybu bez ramki. |
| **AR-01** | Archiwizacja `RAW` i `Wydruki` z nazwą imprezy | W Panelu Operatora wpisz w polu **Zapisy z fotobudki** np. `Wesele Ani i Tomka`, wykonaj 1 sesję i wydrukuj. | Automatycznie tworzy się `C:\Zapisy z fotobudki\<YYYY-MM-DD> Wesele Ani i Tomka\`: w `RAW\` są pełnowymiarowe JPEG z Canona (`5184×3456 px`), w `Wydruki\` gotowy skomponowany arkusz z ramką (`300 DPI`). |

---

## 5. Pilot operatora na telefonie (QR, PWA, Safari/Android/Brave, Kalibracja)

| ID | Scenariusz | Kroki | Oczekiwany wynik |
| --- | --- | --- | --- |
| **PW-01** | Blokada dostępu dla gości (`401`) | Wejdź z telefonu na `http://<IP-budki>:3000` **bez** tokena z QR. | Serwer zwraca `401 Unauthorized` i ekran parowania z przyciskiem **`Zatwierdzam — otwórz czytnik QR`**; żaden endpoint `/api/*` nie przyjmuje akcji bez tokena. |
| **PW-02** | Parowanie przez QR i sterowanie sesją | Zeskanuj kod QR z Panelu Operatora telefonem (Android Chrome / Brave / Safari iOS). Zmień format, uruchom sesję, zaakceptuj ujęcie i wyślij druk z pilota. | Kod QR skanuje się od razu (zero ucięcia). Pilot na żywo pokazuje status budki, pozwala wybrać format, liczbę kopii (`1–6`), odpalić sesję i drukować. |
| **PW-03** | 1-przyciskowa kalibracja migawki (`−200 ms`) | W zakładce **Kalibracja i test** kliknij **`Start kalibracji (Stoper + Strzał)`**. W momencie usłyszenia fizycznego kliku migawki Canona kliknij **`STOP — usłyszałem klik migawki!`**. | Start jednocześnie włącza stoper i wyzwala aparat. STOP zatrzymuje czas, odejmuje **`200 ms`** (czas reakcji człowieka), wyświetla dokładne obliczenie (`Zmierzono X ms − 200 ms = Y ms`) i automatycznie zapisuje nową wartość w polu `ms` i w aplikacji budki. |
| **PW-04** | Instalacja jako PWA + Fullscreen + `100dvh` (Brave / Android / Safari) | Kliknij **`Zainstaluj PWA`** (lub „Dodaj do ekranu głównego” na Safari iOS / Brave). Uruchom ikonę z pulpitu telefonu; sprawdź przycisk **`⛶`** i dolne przyciski na Brave. | Ikona „Pilot Budki” (PNG) instaluje się na ekranie głównym. Pilot otwiera się pełnoekranowo bez paska URL (`100dvh` + `safe-area-inset` — dolny pasek Brave ani notch iPhone'a niczego nie zasłaniają). |
| **PW-05** | Przypadkowe odświeżenie przy ważnym tokenie | W trakcie otwartego pilota spróbuj pociągnąć ekran w dół (pull-to-refresh) oraz ręcznie przeładuj stronę. | `overscroll-behavior-y: contain` hamuje przypadkowy pull-to-refresh. Ręczne odświeżenie w ~0,3 s przywraca zapisany token z `localStorage` i stan sesji bez przerywania budki. |
| **PW-06** | Wygaśnięcie / rotacja tokena → monit „Zatwierdzam” + czytnik QR | Kliknij **`Nowy kod QR`** w Panelu Operatora (lub zrestartuj aplikację budki) i odśwież pilota na telefonie. | Zamiast błędu lub pustego ekranu wyskakuje monit **`Zatwierdzam — otwórz czytnik QR`**. Po kliknięciu odpala się kamera (lub fallback **`Zrób zdjęcie kodu QR aparatem`** po HTTP), dekoduje nowy QR i automatycznie loguje pilota. |
| **PW-07** | Zamknięta aplikacja budki / utrata Wi-Fi (brak wiecznego ładowania) | Zamknij `MagicPhotobooth` na PC i odśwież pilota na telefonie. | Status przechodzi w **`Offline`** w maks. 3 s (`AbortController`), a przy przeładowaniu Service Worker pokazuje czytelną planszę **„Brak połączenia z budką — Spróbuj ponownie”** zamiast wiecznego spinnera. |
| **PW-08** | Biometria WebAuthn (gdy dostępne HTTPS / Secure Context) | Jeśli pilot jest uruchomiony na `https://` (lub `localhost`), włącz **`Włącz biometrię`**, zamknij i otwórz ponownie PWA. | System telefonu (Face ID / Touch ID / odcisk palca) prosi o potwierdzenie biometrią i automatycznie łączy z budką. Na gołym `http://<IP>:3000` przycisk biometrii jest ukryty (brak błędów), działa auto-wznowienie z `localStorage`. |

---

## 6. Scenariusze awaryjne, Centrum Powiadomień i Plan B

| ID | Scenariusz | Kroki | Oczekiwany wynik |
| --- | --- | --- | --- |
| **ER-01** | Rozłączenie aparatu / drukarki podczas imprezy | Odłącz kabel USB aparatu lub otwórz pokrywę drukarki `DS-RX1` i spróbuj zrobić sesję/wydruk. | Goście na dużym ekranie widzą wyłącznie spokojną planszę **„Chwileczkę… Przygotowujemy stanowisko”** (zero technicznego żargonu, portów ani stacktrace'ów). Dokładny błąd i instrukcja naprawy trafiają na pilota (zakładka **Diagnostyka**) oraz do Panelu Operatora. |
| **ER-02** | Centrum Powiadomień z ptaszkiem „Wykonane” | Po usunięciu usterki kliknij **`✓ Oznacz jako wykonane`** (na pilocie lub w Panelu Operatora). | Alert nie znika bez śladu — zmienia status na **`✓ Wykonane`** i spada na dół listy do sekcji **Wykonane / Archiwum**. |
| **ER-03** | Logi na WhatsApp i miękki restart | W zakładce **Diagnostyka** na pilocie kliknij **`Kopiuj logi`** / **`Wyślij WhatsApp`**, a potem przetestuj dwuklik **`Miękki restart sesji i aparatu`**. | Logi zawierają zwięzłą historię zdarzeń gotową do wysłania zdalnemu wsparciu. Miękki restart wymaga 2 kliknięć w 5 s i czysto restartuje połączenie z sidecarem `magicphotobooth-camera.exe` (WPD). |
| **ER-04** | Awaryjny Plan B (gdyby zawiódł bezpośredni druk) | Sprawdź procedurę w [docs/PLAN_B_EMERGENCY_CARD.md](PLAN_B_EMERGENCY_CARD.md). | Operator ma jednoznaczny plan przełączenia w 60 s bez paniki przed gośćmi. |
