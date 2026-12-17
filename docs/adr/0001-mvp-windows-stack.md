# ADR-0001: Zamrożony stos sprzętowy, sieciowy i pakietowania MVP (Windows)

- **Status:** Accepted
- **Data:** 2026-12-17
- **Kontekst:** Budowa aplikacji fotobudki w oknie czasowym 42 h brutto (17–19.12.2026, twardy deadline sobota 12:00) z gwarancją niezawodnego działania offline na docelowym stanowisku Windows 10.

## Decyzje

1. **Natywny Windows 11 (dev/build) -> Windows 10 64-bit (produkcja), bez Dockera i WSL2:**
   - Tauri 2.0 nie cross-kompiluje instalatora `.msi` z Linuksa/WSL2, a Docker na Windows komplikuje bezpośredni dostęp USB do aparatu i drukarki.
   - Budowa instalatora `.msi` w `src-tauri/tauri.conf.json` używa `targets: ["msi"]` oraz `windows.webviewInstallMode.type: "offlineInstaller"`, aby instalacja na stanowisku w budce nie wymagała dostępu do internetu.

2. **Tauri 2.0 (Rust) + Vue 3 (TypeScript, Tailwind CSS v4, `shadcn-vue`):**
   - Wyłącznie API Tauri 2.0 z jawną konfiguracją uprawnień (`capabilities` ACL).
   - Komendy backendowe są asynchroniczne (`async` / `spawn_blocking` dla operacji I/O), zwracają `Result<T, E: Serialize>`, nie używają `.unwrap()` w ścieżkach produkcyjnych i korzystają z `tokio::sync::Mutex` przez `.await`.

3. **Aparat Canon EOS 1300D przez `digiCamControl` (`http://localhost:5513`):**
   - Uruchomiony lokalnie serwer HTTP `digiCamControl` na porcie `5513` (`LiveViewWnd_Show`, `/liveview.jpg`, `LiveViewWnd_Hide`, `Capture`, `/?slc=get&param1=lastcaptured&param2=`, `/preview.jpg`, `All_Minimize`).
   - Konfiguracja fizyczna aparatu: USB bezpośrednio do Windows, **Wi-Fi OFF**, obiektyw na **MF**, stałe oświetlenie LED (bez lampy błyskowej w MVP).

4. **Drukarka DNP DS-RX1HS przez `DNP Hot Folder Print` (HFP):**
   - Kompozycja arkusza JPEG `1240 x 1844 px` (300 DPI) po stronie aplikacji i zapis do monitorowanych folderów HFP:
     - **Scenariusz 1 (`10x15` portret):** folder `4x6 Default` (bez cięcia).
     - **Scenariusz 2 (dwa paski `5x15`):** lewa połówka `0..620 px` (`SAFE_MARGIN = 36 px`, 3 ujęcia w kolumnie) zduplikowana na prawą `620..1240 px` -> folder `2x6 Default (DriverCut)` (automatyczne cięcie gilotyną).
   - Wielokrotne kopie realizowane przez zapis pliku `N` razy z unikalnym prefiksem nazwy.

5. **Zdalne wyzwalanie i kalibracja opóźnienia:**
   - Zamiast WebRTC: lekki serwer LAN HTTP w Rust (`axum`, port `3000`) serwujący prostą stronę HTML na telefon do wyzwalania sesji z przedniej pozycji przed obiektywem.
   - Zamiast autokalibracji: ręczne pole/suwak **`opóźnienie odliczania (ms)`** w ustawieniach, dostrajane stoperem w telefonie pokazanym do obiektywu.

## Konsekwencje
- Brak narzutu na natywne sterowniki Canon EDSDK w Rust na etapie MVP oraz bezpieczna, deterministyczna integracja z gilotyną DNP poprzez HFP.
- Wszystko poza powyższym zakresem (ramki/presety, pokaz slajdów, dashboard materiałów, motywy/splash screen) trafia do backlogu po MVP.
