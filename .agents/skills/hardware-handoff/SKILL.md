---
name: hardware-handoff
description: >-
  Step-by-step physical operator checklist for Windows hardware setup, camera/printer verification,
  and phone stopwatch delay calibration. Use whenever physical device setup, USB connection,
  digiCamControl, DNP Hot Folder Print, or hardware testing is required.
---

# Hardware Handoff — Physical Operator Guide

Whenever a task requires physical cables, camera switches, printer software, or stopwatch calibration, STOP coding/guessing, output the exact block below prefixed with `[WYMAGANA AKCJA FIZYCZNA]`, and wait until the developer replies `GOTOWE`.

## Standard Physical Checklist

```text
[WYMAGANA AKCJA FIZYCZNA]
```

### 1. Canon EOS 1300D Setup
1. Connect **Canon EOS 1300D** directly via USB to native Windows (no Docker/WSL2 passthrough).
2. On the camera body: turn **Wi-Fi OFF** (required for reliable USB tethering).
3. On the lens: switch focus mode to **MF** (Manual Focus) and pre-focus at the guest standing distance.
4. Set continuous **LED scene lighting** ON (no flash in MVP).

### 2. `digiCamControl` Webserver (`:5513`)
1. Launch **digiCamControl** on Windows and verify the Canon EOS 1300D is detected.
2. Enable HTTP server: `File > Settings > Webserver > Enable "Use web server"` on port **`5513`**.
3. Verify local endpoints respond on `http://localhost:5513`:
   - `/?CMD=LiveViewWnd_Show`
   - `/liveview.jpg`
   - `/?CMD=Capture`
   - `/?slc=get&param1=lastcaptured&param2=`
   - `/preview.jpg`

### 3. DNP DS-RX1HS & `DNP Hot Folder Print` (HFP)
1. Power on **DNP DS-RX1HS** and ensure media (`4x6` / `10x15` roll) is loaded without errors.
2. Launch **DNP Hot Folder Print** (HFP) on Windows.
3. Confirm both monitored hot folders exist and are active:
   - `4x6 Default` — Scenario 1 (`10x15` portrait, no cut, `1240 x 1844 px` @ 300 DPI).
   - `2x6 Default (DriverCut)` — Scenario 2 (two `5x15` strips duplicated left/right on `1240 x 1844 px`, `SAFE_MARGIN = 36 px`, auto-cut by printer guillotine).
4. Record the exact Windows filesystem paths of both hot folders so Tauri/Rust config points to them.

### 4. Phone Stopwatch Delay Calibration
1. Open the stopwatch app on a smartphone and hold the screen visible to the Canon EOS 1300D lens.
2. Trigger a test capture from the app (or `axum` LAN trigger at `http://<host-ip>:3000`).
3. Compare the countdown zero-mark against the timestamp captured in the photo.
4. Adjust **`opóźnienie odliczania (ms)`** in app settings until shutter capture aligns with `0.0 s`.

### 5. Resume Signal
Do not proceed with hardware-dependent steps until the developer explicitly responds:
> **`GOTOWE`**
