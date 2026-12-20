# ADR-0005: Bezokienkowy sidecar/CLI aparatu Canon EOS (`SharpAstro.Canon.SDK`, WPD raw ioctl) zamiast `digiCamControl`

- **Status:** Accepted (zatwierdzone przez Mateusza po pomyślnym spiku na żywym Canon EOS 1300D)
- **Data:** 2026-12-20
- **Zastępuje / rozszerza:** `ADR-0001`, `ADR-0004` (część dot. aparatu `digiCamControl`)
- **Gałąź backup poprzedniej działającej wersji:** `feature-backup-working-copy` (`45536dc`)

## Kontekst
Okienkowa aplikacja `digiCamControl` (`CameraControl.exe`) wymagała zewnętrznej instalacji przez użytkownika, uruchamiała się 6–14 s, otwierała okna nad kioskiem (wymagając obejść `settings.json` i `All_Minimize`), miała martwy timer `_shutdownTimer` (ryzyko uśpienia body) oraz nie pozwalała na legalne pakowanie do `.msi` (zawiera własnościowe `Canon EDSDK.dll` i `ngrok.exe`).

Spike na fizycznym **Canon EOS 1300D** (`EF-S18-55mm f/3.5-5.6 III`) zweryfikował bibliotekę **`SharpAstro.Canon.SDK` (`FC.SDK`, licencja MIT)** na natywnym transporcie **`WPD (raw ioctl)`** (fabryczny sterownik Windows `wpdmtp.sys`, zero Zadiga, zero `EDSDK.dll`):
- `OpenSession`: **104–107 ms**
- Live View (`0x9153`): **16,1 FPS**, `50/50` poprawnych klatek JPEG (`1056×704 px`, `0` błędów)
- Autofokus Live View (`0x9154`) + obowiązkowe `CancelAutoFocus` (`0x9160`) przed `StopLiveView` (`187 ms`, eliminuje `DeviceBusy`)
- Pełne zdjęcie `5184×3456 px` (17,9 MP, `8–9 MB` JPEG) pobierane prosto z RAM aparatu (`SaveTo=Host`) w **1,5–1,6 s** (zarówno z AF, jak i bez AF)
- Natywne wsparcie `CanonKeepDeviceOn` (`0x911D`) oraz `AutoPowerOffSetting = 0` (`0xD114`).

## Zatwierdzone decyzje

1. **Własny bezokienkowy sidecar + CLI `magicphotobooth-camera.exe` (`camera-cli/`):**
   - Zbudowany na `SharpAstro.Canon.SDK` (**MIT**) i kompilowany do samodzielnego binarium Windows x64 (`NativeAOT` / zero wymogu instalacji `.NET Runtime` na docelowym Windows 10) pakowanego w `.msi` jako Tauri `externalBin`.
   - **Tryb PowerShell CLI:** `status`, `af`, `capture [--no-af] [--out <plik>]`, `liveview`, `report` — pełne sterowanie i diagnostyka z PowerShella bez żadnego GUI.
   - **Tryb daemon (`serve --port 5513`):** uruchamiany przez `src-tauri/src/orchestrator.rs` z flagą `CREATE_NO_WINDOW`, wystawia lokalny serwer `TcpListener` na `127.0.0.1:5513` (zero `HTTP.sys` / URLACL) zgodny 1:1 z kontraktem `src-tauri/src/camera.rs`, dzięki czemu frontend Vue i kompozytor nie wymagają łamiących zmian.

2. **Niezawodność sesji na 8+ h imprezy:**
   - Zawsze wysyła `CancelAutoFocus` (`0x9160`) przed `StopLiveView` i przed każdym strzałem.
   - Utrzymuje jedną sesję `WPD (raw ioctl)` z automatycznym ponownym łączeniem po wypięciu kabla USB (`ConnectionLost` → status `503` → auto-reconnect) oraz okresowym keep-alive (`AutoPowerOff = 0`).
   - Zamyka czysto sesję aparatu przy wyjściu z `MagicPhotobooth` (`GET /shutdown` + `taskkill` fallback).

3. **Wycofanie `digiCamControl` z głównej ścieżki:**
   - `MagicPhotobooth` nie wymaga już instalowania ani uruchamiania `CameraControl.exe` na komputerze budki.
   - Poprzednia wersja z `digiCamControl` pozostaje zamrożona na gałęzi `feature-backup-working-copy`.

## Konsekwencje
- Instalator `.msi` staje się w 100% samowystarczalny pod kątem aparatu Canon (jedyna zewnętrzna instalacja na Windows 10 to sterownik drukarki DNP `DS-RX1`).
- Cały stos aplikacji (Vue + Rust + `SharpAstro.Canon.SDK`) pozostaje wolny od licencji GPL/LGPL oraz własnościowych DLL Canona.
