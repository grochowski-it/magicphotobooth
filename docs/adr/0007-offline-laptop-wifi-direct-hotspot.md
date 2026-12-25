# ADR-0007: Wbudowany Hotspot Wi-Fi z laptopa (offline SoftAP, `WiFiDirectAdvertisementPublisher`)

- **Data:** `2026-12-25`
- **Status:** Zatwierdzony przez właściciela produktu (Mateusz)
- **Kontekst:** Sale weselne często nie mają Wi-Fi, mają słaby zasięg albo włączoną izolację klientów (AP Isolation), która blokuje ruch między telefonem operatora a komputerem fotobudki (`:3000` / `:3443` / mDNS). Zwykły Windows Mobile Hotspot (`NetworkOperatorTetheringManager`) wymaga aktywnego połączenia z internetem (`GetInternetConnectionProfile()`), więc zawodzi na sali offline.

## Decyzja

1. **Natywny WinRT SoftAP offline (`Windows.Devices.WiFiDirect.WiFiDirectAdvertisementPublisher`):**
   - Aplikacja uruchamia w tle lekki kontroler SoftAP (wyłącznie na żądanie operatora z `OperatorDrawer.vue` lub automatycznie gdy włączono przełącznik „Hotspot Wi-Fi z laptopa”) wykorzystujący tryb **Wi-Fi Direct Legacy AP** (`LegacySettings.IsEnabled = true`).
   - Działa na każdym laptopie z Windows 10/11 i kartą Wi-Fi **w 100% offline (bez internetu)** oraz **bez uprawnień administratora (zero UAC)**, wystawiając standardową sieć Wi-Fi WPA2-PSK (widoczną dla każdego Androida i iPhone'a jak zwykły router!).
2. **SSID, hasło WPA2 i kod QR Wi-Fi:**
   - Domyślny prefiks Windows Wi-Fi Direct: `DIRECT-MM-Fotobudka` + trwałe 12-znakowe hasło WPA2 (zapisywane lokalnie lub regenerowalne 1 kliknięciem).
   - `OperatorDrawer.vue` wyświetla dedykowany **kod QR Wi-Fi** w standardzie `WIFI:T:WPA;S:<ssid>;P:<pass>;;` — operator skanuje go aparatem telefonu i łączy się bezpośrednio z laptopem w 3 sekundy.
3. **Integracja z HTTPS (`ADR-0006`) i mDNS:**
   - Po uruchomieniu SoftAP backend wykrywa nowo przydzielony adres IPv4 interfejsu `Microsoft Wi-Fi Direct Virtual Adapter` (typowo `192.168.137.1`), automatycznie dodaje go do **SAN certyfikatu TLS** (`ADR-0006`) i ogłasza `fotobudka.local` na tym interfejsie.
   - Przy wyjściu z aplikacji (`RunEvent::Exit` / `orchestrator_exit_to_desktop`) publisher SoftAP jest czysto zatrzymywany.

## Konsekwencje
- **Plusy:** Pełna niezależność od Wi-Fi na sali weselnej, brak AP Isolation, zero zewnętrznych routerów, działa w 100% offline i bez UAC.
- **Ograniczenia sprzętowe:** Wymaga aktywnej karty Wi-Fi w komputerze budki wspierającej Wi-Fi Direct / SoftAP (standard na 99% kart Intel/Realtek/Qualcomm z ostatnich 10 lat). Jeśli karta nie wspiera SoftAP lub Wi-Fi jest wyłączone, aplikacja zwraca czytelny komunikat w `OperatorDrawer` i pozostawia standardowy tryb LAN/Hotspot z telefonu.
