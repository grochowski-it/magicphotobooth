---
trigger: always_on
description: Tauri 2.0 backend safety, async Rust rules, and frozen hardware/LAN integration endpoints.
---

# Rust & Tauri 2.0 Rules

1. **Tauri 2.0 API & Security Only**:
   - Use exclusively **Tauri 2.0** APIs (no Tauri v1 patterns or allowlists).
   - Define explicit permissions via **`capabilities` ACL** (`src-tauri/capabilities/*.json`).
   - Bundle config in `src-tauri/tauri.conf.json` must target `"msi"` with `"webviewInstallMode": { "type": "offlineInstaller" }` (native Windows 11 build -> Windows 10 target, no Docker/WSL2).

2. **Async & Error-Handling Discipline**:
   - All Tauri commands must be `async` and return **`Result<T, E>` where `E: serde::Serialize`** (e.g. structured domain error enum).
   - **Zero `.unwrap()`** in production Rust code paths (and avoid `.expect()` unless statically guaranteed; prefer `?` and `map_err`).
   - Never block the async runtime: offload blocking filesystem/image work via **`tokio::task::spawn_blocking`** or `tauri::async_runtime::spawn_blocking`, or use `tokio::fs` / async `reqwest`.
   - Use **`tokio::sync::Mutex`** (never `std::sync::Mutex`) whenever a lock must be held across `.await`.

3. **Frozen Hardware & LAN Integration Specs (`ADR-0004`–`ADR-0007`, ZERO-GUI)**:
   - **Camera (Canon EOS 1300D — NativeAOT WPD Sidecar `magicphotobooth-camera.exe` on `http://127.0.0.1:5513`, ZERO `digiCamControl`)**:
     - Bundled via Tauri `externalBin` (`src-tauri/binaries/magicphotobooth-camera-x86_64-pc-windows-msvc.exe`), built by `pnpm run build:camera` (`scripts/build-camera-sidecar.ps1`, `SharpAstro.Canon.SDK 6.0.1751` MIT, Zero-LGPL `dumpbin /symbols` gate).
     - Starts silently as headless daemon (`serve --port 5513`) over Windows `WPD (raw ioctl)`; shuts down cleanly in `RunEvent::Exit`.
     - Deterministic event-driven PTP capture (Wariant Y: closes LV before `0x9128(3,1)`, `DEFAULT_COUNTDOWN_DELAY_MS = 450`), automatic Creative-Zone `ISO Auto` + `PictureStyle = Portrait` + 9-pt phase `Quick AF`, untouched `5184×3456` sRGB JPEG (zero lossy denoise).
     - *(Legacy `digiCamControl` integration is archived on backup branch `feature-backup-working-copy`.)*
   - **Printer (100% Native Win32 FFI in Rust for `DS-RX1`, ZERO `powershell.exe`/`csc.exe`/`HotFolderPrint.exe`)**:
     - Native `OpenPrinterW`/`GetPrinterW`, `PTOpenProvider`/`PTGetPrintCapabilities`, `PTConvertPrintTicketToDevMode` (`kPrinterDefaultDevmode`), `TFSM+0x78` validation from `DEVMODEW.dmSize`, in-memory WIC JPEG decode, GDI `CreateDCW`/`StretchDIBits` with RAII `Drop` and 5 s / 30 s timeouts.
     - Scenario 1 (`photo_4x6`): full landscape `15×10 cm` (`1844 × 1240 px` @ 300 DPI, `PC`, `TFSM+0x78 = 0`, no cut).
     - Scenario 2 (`strips_2x6`): dual identical strips `5×15 cm` (`1240 × 1844 px` @ 300 DPI, `PR_4x6`, `OUTER_BLEED = 24 px`, `VISIBLE_MARGIN = 32 px`, `SAFE_MARGIN = 56 px`, `STRIP_GAP = 20 px`, slots `532×418`, 3 vertical alignments `top`/`center`/`bottom`, `+596 px` right shift, `TFSM+0x78 = 1`, automatic guillotine cut).
     - Emergency Plan B fallback: HFP folders (`C:\DNP\HotFolderPrint\Prints\s4x6` and `s6x2_2`).
   - **LAN Remote Trigger (`axum :3000` + HTTPS `:3443` + mDNS + SoftAP — `ADR-0006` & `ADR-0007`)**:
     - Pure-Rust `ring`-only local Root CA (`rcgen` ECDSA P-256, zero OpenSSL/CMake/NASM) + dynamic 366-day leaf TLS on `:3443` + `mdns-sd` `fotobudka.local.` (IPv4-only) + public `/ca.crt` & `/setup` + WinRT `WiFiDirectAdvertisementPublisher` SoftAP with `WiFiDirectConnectionListener` + idempotent WiX Firewall rules for TCP `3000`, TCP `3443`, UDP `5353` (`profile=any`).
