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

3. **Frozen Hardware & LAN Integration Specs (`Snapshot v8`)**:
   - **Camera (`digiCamControl` on `http://localhost:5513`)**:
     - Start Live View: `/?CMD=LiveViewWnd_Show`
     - Live View frame: `/liveview.jpg` (or MJPEG stream)
     - Stop Live View: `/?CMD=LiveViewWnd_Hide`
     - Trigger shutter: `/?CMD=Capture`
     - Last captured file: `/?slc=get&param1=lastcaptured&param2=`
     - Last photo preview: `/preview.jpg`
     - Minimize windows: `/?CMD=All_Minimize`
   - **Printer (`DNP Hot Folder Print` — DNP DS-RX1HS)**:
     - Write composed `1240 x 1844 px` (300 DPI) JPEG sheets to the configured monitored folders:
       - Scenario 1 (`10x15` portrait, no cut): **`4x6 Default`**
       - Scenario 2 (`5x15` dual strips, auto-cut): **`2x6 Default (DriverCut)`**
     - Copies: write `N` files with unique filename prefixes so HFP prints and archives each copy.
   - **LAN Remote Trigger (`axum :3000`)**:
     - Lightweight `axum` HTTP server on port **`3000`** serving a simple mobile HTML trigger page for starting a session in front of the mounted camera (no WebRTC in MVP).
