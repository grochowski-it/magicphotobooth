# Backlog naprawczy: Pilot PWA, HTTPS/CA, mDNS, SoftAP i WiX Firewall

> **Status:** Odroczone świadomie `2026-12-30` (priorytet: stabilny rdzeń **jakość zdjęć + jakość wydruków `DS-RX1` + ramki PNG + czysty panel operatora**). Kod `remote.rs`, `tls.rs`, `mdns.rs`, `hotspot.rs` i `installer-hooks.wxs` pozostaje nietknięty do czasu stabilizacji rdzenia.

---

## 1. Pilot PWA (`src-tauri/src/remote.rs`)
- **[CRITICAL] `start_url: "/"` zwraca `HTTP 401 Unauthorized`** (`remote.rs:857-865, 1066, 1217-1248`): łamie instalowalność PWA w Chromium i powoduje mignięcie ekranu błędu przy każdym starcie z ikony. **Naprawa:** zwracać `200 OK` dla pustej powłoki HTML (bez wrażliwych danych) i autoryzować wyłącznie wywołania `/api/*` przez ciasteczko `HttpOnly; SameSite=Strict; Secure` lub nagłówek + czyszczenie `?token=` przez `history.replaceState`.
- **[HIGH] Blokujące `to_socket_addrs()` (DNS/LLMNR/NetBIOS) pod trzymanym `tokio::sync::Mutex<RemoteState>`** (`remote.rs:164, 633-654, 836`, `lib.rs:440-470`): w trybie offline może zawiesić wątek Tokio i wszystkie żądania `/api/*`. **Naprawa:** cache’ować wykryte IP w `RemoteState` wyłącznie z wątku `spawn_blocking` watchera sieci.
- **[HIGH] Brak limitu połączeń i timeoutów na HTTPS `:3443`** (`remote.rs:394-420`): dodać `tokio::sync::Semaphore` oraz `.header_read_timeout(Duration::from_secs(10))`.
- **[HIGH] Watcher mDNS potrafi trwale uśmiercić mDNS po offline boocie** (`remote.rs:446-486, 615-629`): `mdns_initialized = true` ustawiane bezwarunkowo nawet przy `Err`; dodatkowo `|| triggered_explicitly` niepotrzebnie restartuje mDNS przy niezwiązanych zmianach konfigu.
- **[HIGH] Pozorna „biometria WebAuthn”** (`remote.rs:1217-1248, 1699-1741`): klucz publiczny jest wyrzucany, brak weryfikacji po stronie serwera, token leży otwartym tekstem w `localStorage` i URL `?token=`. **Naprawa:** usunąć teatr WebAuthn albo zrobić prawdziwe challenge-response po stronie serwera.
- **[HIGH] Wyścig `handle_trigger` / brak walidacji `handle_action`** (`remote.rs:899-1000`): dodać enum akcji + walidację zakresu (`copies: 1..=6`, `delta_ms: -3000..=3000`) i monotoniczną generację / timeout wygasania `kiosk_ready = false`.
- **[MEDIUM] Detale:** domyślne opóźnienie `120 ms` w `RemoteState::new` i HTML (`remote.rs:139, 1563, 1566`) vs `450 ms`; brak fallbacku QR na iOS Safari (brak `BarcodeDetector`, `remote.rs:1810`); brak `Cache-Control: no-store` / `Referrer-Policy: no-referrer` / `noopener,noreferrer`; wydzielić 1160-liniowy HTML do osobnego pliku (`include_str!`).

## 2. Lokalny HTTPS i CA (`src-tauri/src/tls.rs`)
- **[HIGH] 10-letni Root CA (`ca.key`) bez `NameConstraints` zapisany otwartym tekstem** (`tls.rs:36-38, 312-330`): dodać `NameConstraints` (przetestować zgodność z iOS/Android dla `.local` + RFC1918), skrócić ważność (2–3 lata), chronić `ca.key` przez ograniczone ACL / Windows DPAPI (`CryptProtectData`).
- **[MEDIUM]** Weryfikować `not_after` i zgodność klucza przy ładowaniu CA; odnawiać certyfikat leaf przy skoku zegara CMOS / zbliżającym się wygaśnięciu; rozszerzyć filtr wirtualnych kart sieciowych (WireGuard, OpenVPN/Wintun, WARP, Bluetooth PAN).

## 3. mDNS (`src-tauri/src/mdns.rs`)
- **[HIGH] Wyciek wątku `ServiceDaemon` i gniazda UDP 5353** przy błędzie `disable_interface`/`enable_interface` przed opakowaniem w `MdnsAdvertiser` (`mdns.rs:73-91`).
- **[MEDIUM]** Unikać pełnego teardownu demona (`750 ms` + wyścig UDP 5353 po timeout) gdy IP się nie zmieniły; usunąć martwe `start`/`restart_with_ips`.

## 4. Offline Wi-Fi Direct SoftAP (`src-tauri/src/hotspot.rs`)
- **[CRITICAL/HIGH] Split-brain `HotspotController` vs `RemoteState.preferred_ip`** (`hotspot.rs:905-914, 1012-1040`, `lib.rs:680-690`): przy asynchronicznym `Aborted`/`Stopped` lub innym IP z ICS niż `.1` `preferred_ip` zostaje nieaktualne i nie budzi watchera. **Naprawa:** watcher pyta bezpośrednio `HotspotController::active_ipv4()`.
- **[HIGH] Wyciek tokena zdarzeń WinRT + wywołania COM pod `std::sync::Mutex`** (`hotspot.rs:845-900, 1132-1163`): zapisać token `ConnectionStatusChanged` i wyrejestrować przed `Close()`; nie wołać `DeviceId()`/`ConnectionStatus()` pod OS mutexem.
- **[HIGH] Blokujące `GetAdaptersAddresses` na wątkach Tokio i w `.setup()`** (`hotspot.rs:265, 479, 519`, `lib.rs:684, 907`).
- **[HIGH] Stan `Starting` zawieszony na stałe przy błędzie workera + 2 s timeout zamknięcia przy 10,4 s starcie** (osierocony SoftAP — dodać `AtomicBool` cancel flag w pętli sondowania IP).
- **[MEDIUM]** Walidacja prefiksu `DIRECT-xx-`, fałszywy `tier3_any_ics` dla obcego hotspota, atomowy zapis `hotspot.json`.

## 5. Instalator WiX (`src-tauri/wix/installer-hooks.wxs`)
- **[CRITICAL]** Brak rollback CustomActions dla reguł Zapory Windows + `InvokeStandalone` (`WebView2`) uruchamiane po `AddFwRule*`. **Naprawa:** przejść na transakcyjne `WixFirewallExtension` (`<fire:FirewallException>`) przypięte do `program="[!Path]"`.
- **[HIGH]** `StopCameraSidecar`/`StopMainApp` (`taskkill /F`) uruchamiane jako `Execute="immediate"` **przed UAC** (odmowa UAC i tak zabija aplikację!) + 10 migających okienek konsoli + `Return="ignore"` maskujące błędy. **Naprawa:** `WixUtilExtension` (`<util:CloseApplication>` + `WixQuietExec`).
