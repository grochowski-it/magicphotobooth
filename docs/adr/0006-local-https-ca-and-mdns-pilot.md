# ADR-0006: Lokalny HTTPS (Root CA + `rustls`), mDNS `fotobudka.local` i odblokowanie natywnego PWA offline

- **Data:** `2026-12-25`
- **Status:** Zatwierdzony przez właściciela produktu (Mateusz)
- **Kontekst:** Pilot operatora (`src-tauri/src/remote.rs`, `ADR-0004`) działał wyłącznie po nieszyfrowanym `http://<LAN-IP>:3000`. W przeglądarkach Chromium / Brave / Safari na Androidzie i iOS niezabezpieczony adres `http://10.x.x.x:3000` nie jest *Secure Contextem* — przeglądarka blokuje `ServiceWorker`, `beforeinstallprompt` (natywne okno instalacji PWA) oraz WebAuthn biometrię, a dodatkowo adres IP zmienia się między routerami/hotspotami. Publiczne urzędy certyfikacji (Let's Encrypt) mają zakaz wystawiania certyfikatów na domeny `.local` i prywatne adresy IP RFC1918, a aplikacja musi działać w 100% offline i bez edycji pliku `hosts`.

## Decyzja

1. **Wbudowany lokalny Root CA (`rcgen`, 0 zł, 100% offline, wewnątrz aplikacji):**
   - Przy pierwszym uruchomieniu aplikacja generuje trwałą parę kluczy Root CA (`Magiczny Moment Local CA`, ECDSA P-256 przez `ring` — **zero OpenSSL, zero CMake/NASM**, ważność 10 lat z `not_before = now - 24h`) w `%LOCALAPPDATA%\com.magicznymomentevent.magicphotobooth\tls\` (`ca.crt` + `ca.key`).
   - Przy starcie (oraz po zmianie interfejsu sieciowego / włączeniu hotspota z `ADR-0007`) backend generuje dynamicznie w pamięci certyfikat serwera (leaf TLS, ważność **`now - 24h .. now + 365 dni`**, tj. 366 dni ≤ limitu **398 dni** Apple HT211025 / Chrome, `IsCa::ExplicitNoCa`, `KeyUsage::DigitalSignature`, `EKU::ServerAuth`) podpisany przez ten Root CA z listą **SAN**: `DNS:fotobudka.local`, `DNS:localhost`, `IP:127.0.0.1`, wszystkie wykryte lokalne IPv4 LAN oraz `IP:192.168.137.1` (interfejs SoftAP Windows).
2. **Podwójny serwer `axum` (HTTP `:3000` + HTTPS `:3443` przez `tokio-rustls` / `rustls`):**
   - **HTTPS `0.0.0.0:3443`** — główny, zaufany serwer Pilota PWA (`https://fotobudka.local:3443/?token=...` oraz fallback `https://<IP>:3443/?token=...`).
   - **HTTP `0.0.0.0:3000`** — zachowany wstecznie jako punkt startowy do pobrania certyfikatu CA (`GET /ca.crt` jako `application/x-x509-ca-cert`, `GET /setup` z instrukcją instalacji CA na Android/iOS, `HEAD/OPTIONS /api/ping`) oraz pełna obsługa kompatybilności dla starych skrótów.
   - Fragment WiX (`src-tauri/wix/installer-hooks.wxs`) otwiera regułę Windows Firewall dla **TCP `3000` oraz TCP `3443` + UDP `5353` (mDNS)**.
3. **Lokalna domena bez `hosts` (`mdns-sd`):**
   - Wbudowany responder mDNS ogłasza host **`fotobudka.local`** (`_https._tcp.local.` na porcie `3443`) dla wszystkich aktywnych lokalnych IPv4. Zero zmian w `C:\Windows\System32\drivers\etc\hosts`, działa natywnie na Android 12+ i iOS (Bonjour).
4. **Onboarding w `OperatorDrawer.vue`:**
   - Główny QR wskazuje na `https://fotobudka.local:3443/?token=...` (z możliwością przełączenia QR na adres IP `https://<IP>:3443/?token=...` gdyby router blokował mDNS).
   - Obok sekcja jednorazowej konfiguracji telefonu operatora (30 s, raz na zawsze): QR/link do `http://<IP>:3000/ca.crt` + 2-krokowa instrukcja instalacji certyfikatu CA (Android / iOS). Po dodaniu `ca.crt` telefon zyskuje zieloną kłódkę, `ServiceWorker`, natywne okno instalacji PWA i biometrię na każdym weselu offline.

## Konsekwencje
- **Plusy:** 100% offline, 0 zł, zero edycji `hosts`, stała nazwa `fotobudka.local`, prawdziwe natywne okno instalacji PWA i biometria w Brave/Chrome/Safari po jednorazowym zainstalowaniu `ca.crt`.
- **Ryzyka i mitygacja:**
  - *Błąd `rustls` lub zajęty port `3443`:* aplikacja nie wywraca kiosku — raportuje błąd w `RemoteServerInfo` i Centrum Powiadomień, a HTTP `:3000` pozostaje dostępne jako Plan B.
  - *Router z izolacją mDNS (UDP 5353):* leaf certyfikat zawiera również `IP:<LAN-IP>` w SAN, więc `https://<IP>:3443/?token=...` działa z pełną kłódką nawet bez mDNS (a `ADR-0007` eliminuje router sali całkowicie).
