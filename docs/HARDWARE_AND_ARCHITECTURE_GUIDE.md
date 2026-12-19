# Przewodnik sprzętowy i architektoniczny — MagicPhotobooth (dla Web Developera)

> **Dla kogo jest ten dokument:** Dla programisty, który świetnie czuje TypeScript, HTTP, DOM, Canvas i architekturę webową, ale nigdy wcześniej nie dotykał elektroniki, protokołów USB, lustrzanek ani sterowników drukarek.  
> **Po co powstał:** Łączy 100% twardych faktów z naszego repozytorium (`Snapshot v8` → `ADR-0004`) z najlepszą wiedzą społeczności open-source (GitHub, Reddit, Hackaday, Hacker News, ekosystem Rust), żebyś rozumiał **dlaczego** nasz kod wygląda tak, jak wygląda dzisiaj, i **jak** rozwinąć go w komercyjny, wieloplatformowy produkt (Windows + Linux + macOS).  
> **Stan bazowy projektu:** `2026-12-19` (po Kroku 6 i zatwierdzeniu `ADR-0004`).

---

## Spis treści

1. [Słowniczek sprzętowy dla web-deva (Hardware → Web Rosetta Stone)](#1-słowniczek-sprzętowy-dla-web-deva-hardware--web-rosetta-stone)
2. [Gdzie jesteśmy dzisiaj: Rentgen architektury MagicPhotobooth](#2-gdzie-jesteśmy-dzisiaj-rentgen-architektury-magicphotobooth)
   - [2.1. Mapa przepływu danych (Diagram)](#21-mapa-przepływu-danych-diagram)
   - [2.2. Warstwa czystej domeny (`src/domain/`) — dlaczego nie zna Vue ani Windowsa](#22-warstwa-czystej-domeny-srcdomain--dlaczego-nie-zna-vue-ani-windowsa)
   - [2.3. Renderer Canvas i orkiestracja sesji (`sheetRenderer.ts`, `stores/`)](#23-renderer-canvas-i-orkiestracja-sesji-sheetrendererts-stores)
   - [2.4. Backend Rust i pancerz Tauri 2.0 (`src-tauri/`)](#24-backend-rust-i-pancerz-tauri-20-src-tauri)
   - [2.5. Ewolucja sprzętu w naszych ADR-ach (`ADR-0001` → `0003` → `0004`)](#25-ewolucja-sprzętu-w-naszych-adr-ach-adr-0001--0003--0004)
3. [Aparaty Cross-Platform (Windows / Linux / macOS): jak robi to świat](#3-aparaty-cross-platform-windows--linux--macos-jak-robi-to-świat)
   - [3.1. `libgphoto2` — król open-source i dlaczego gryzie się z Windowsem](#31-libgphoto2--król-open-source-i-dlaczego-gryzie-się-z-windowsem)
   - [3.2. Natywne SDK producentów: Canon EDSDK vs Nikon vs Sony](#32-natywne-sdk-producentów-canon-edsdk-vs-nikon-vs-sony)
   - [3.3. Czysty Rust po USB (`nusb` vs `rusb` + PTP)](#33-czysty-rust-po-usb-nusb-vs-rusb--ptp)
   - [3.4. HDMI → USB (UVC) — sekret płynnego Live View 60 fps](#34-hdmi--usb-uvc--sekret-płynnego-live-view-60-fps)
   - [3.5. Czego uczą nas realne fotobudki open-source (GitHub / Reddit / Hackaday)](#35-czego-uczą-nas-realne-fotobudki-open-source-github--reddit--hackaday)
4. [Drukarki termosublimacyjne Cross-Platform (DNP, HiTi, Mitsubishi, Sinfonia, Citizen)](#4-drukarki-termosublimacyjne-cross-platform-dnp-hiti-mitsubishi-sinfonia-citizen)
   - [4.1. Linux i macOS: CUPS + IPP + `gutenprint` + `selphy_print` Solomona Peachy'ego](#41-linux-i-macos-cups--ipp--gutenprint--selphy_print-solomona-peachyego)
   - [4.2. Windows: Win32 Print Spooler, `PrintTicket` i `DEVMODE` (`windows-rs`)](#42-windows-win32-print-spooler-printticket-i-devmode-windows-rs)
   - [4.3. Przegląd crate'ów Rust do druku — dojrzałość i miny](#43-przegląd-crateów-rust-do-druku--dojrzałość-i-miny)
5. [Dokąd zmierzamy: Cross-Platform + HAL w Rust + ekosystem sprzętu](#5-dokąd-zmierzamy-cross-platform--hal-w-rust--ekosystem-sprzętu)
   - [5.1. Wzorzec HAL (`Hardware Abstraction Layer`) w Rust](#51-wzorzec-hal-hardware-abstraction-layer-w-rust)
   - [5.2. Bitwa platform pod przyszłą budkę: Windows vs Linux Kiosk vs macOS](#52-bitwa-platform-pod-przyszłą-budkę-windows-vs-linux-kiosk-vs-macos)
   - [5.3. Ekosystem sprzętu v2+: światła, przyciski, płatności i chmura](#53-ekosystem-sprzętu-v2-światła-przyciski-płatności-i-chmura)
6. [Mapa drogowa: od działającego MVP do produktu komercyjnego](#6-mapa-drogowa-od-działającego-mvp-do-produktu-komercyjnego)
7. [Źródła, repozytoria GitHub i lektury pogłębiające](#7-źródła-repozytoria-github-i-lektury-pogłębiające)

---

## 1. Słowniczek sprzętowy dla web-deva (Hardware → Web Rosetta Stone)

Jeśli rozumiesz HTTP, przeglądarkę, Canvas i procesy serwerowe, to **już znasz większość koncepcji ze świata sprzętu** — tylko nazywają się inaczej i mają fizyczne opóźnienia liczone w milisekundach, a nie mikrosekundach.

| Pojęcie sprzętowe / systemowe | Analogia web-devowa | Co to naprawdę znaczy w MagicPhotobooth |
| :--- | :--- | :--- |
| **USB PTP / MTP** (*Picture Transfer Protocol*) | **Synchroniczny REST po kablu**, ale tylko **1 klient naraz** (monopol na sesję). | Protokół, którym komputer rozmawia z lustrzanką Canon EOS 1300D. Wysyłasz komendy (jak `POST /capture`) i odbierasz binarne pliki JPEG. Nie da się jednocześnie ciągnąć podglądu Live View i strzelać pełnego zdjęcia bez przełączenia trybu. |
| **Lustro DSLR + Live View** | **Fizyczna klapka** przed matrycą vs sprzętowy `<video>` i snapshot. | Canon EOS 1300D ma w środku prawdziwe ruchome lustro (kierujące światło do wizjera optycznego). W trybie Live View lustro jest podniesione, a matryca streamuje podgląd. Żeby zrobić ostre zdjęcie przez `digiCamControl`, trzeba najpierw zamknąć Live View (`LiveViewWnd_Hide`), a potem wyzwolić migawkę (`Capture`) — ruch mechaniki + transfer USB zajmuje ułamek sekundy, co kompensujemy parametrem `countdownDelayMs` (`450 ms`). |
| **UVC (USB Video Class) + karta HDMI → USB** | **`navigator.mediaDevices.getUserMedia()`** plug-and-play. | Standard kamer internetowych. Jeśli podepniesz wyjście „czystego HDMI” z aparatu przez mały dongle HDMI→USB, system (Windows/Linux/macOS) widzi lustrzankę jak zwykłą kamerkę 1080p 60 fps — bez żadnego sterownika. |
| **Druk termosublimacyjny (*Dye-Sub*, np. DNP DS-RX1HS)** | **4 warstwy kalkomanii termicznej** nakładane jedna na drugą zamiast rozpylania atramentu. | W środku nie ma dysz z tuszem (nic nie zasycha po miesiącu w magazynie!). Głowica termiczna podgrzewa kolorową folię (taśmę **Y**ellow → **M**agenta → **C**yan → przezroczysty laminat **O**vercoat) i wtapia barwnik w papier z rolki. Papier wyjeżdża od razu suchy, wodoodporny i w ~10–15 s. Dodatkowo drukarka ma wbudowaną **gilotynę**, która potrafi przeciąć arkusz `10×15 cm` na dwa paski `5×15 cm`. |
| **JFIF 300 DPI (`patchJpegDpi`)** | **`window.devicePixelRatio`** (ekran Retina), ale zapisany w nagłówku binarnym pliku. | HTML `<canvas>` generuje JPEG-i domyślnie bez poprawnego DPI (albo 72/96 DPI). Drukarka przelicza piksele na cale: `1240 px / 300 DPI ≈ 4.13"` i `1844 px / 300 DPI ≈ 6.15"`. Nasza funkcja `patchJpegDpi()` w `src/domain/compositor.ts` wpisuje jawnie `300 DPI` do bajtów 13–17 nagłówka `APP0 JFIF`, żeby sterownik nie rozciągnął ani nie zmniejszył wydruku. |
| **Overbleed i `SAFE_MARGIN = 36 px`** | **CSS `overflow: hidden` z fizyczną tolerancją noża**. | Drukarka bezmarginesowa celowo drukuje obraz minimalnie większy niż papier (~20 px „spadu”, czyli *overbleed*), żeby nigdzie nie wyszły białe paski na brzegach. Gilotyna w środku arkusza (`x = 620 px`) też ma lekką tolerancję mechaniczną. Dlatego wszystkie istotne treści i zdjęcia w paskach odsuwamy o `SAFE_MARGIN = 36 px` (~3 mm) od krawędzi i od linii cięcia. |
| **Hot Folder Print (HFP) vs Spooler (`PrintTicket` / `DEVMODE`)** | **`fs.watch` / cron-watcher na folderze** vs bezpośrednie API druku z arkuszem **CSS `@page`**. | W MVP v1 (`ADR-0001`/`0003`) rzucaliśmy pliki `.jpg` do katalogów `s4x6` lub `s6x2_2`, a osobny program DNP (`HotFolderPrint.exe`) je zjadał i drukował. W `ADR-0004` przechodzimy na **ZERO-GUI**: gadamy wprost z kolejką Windows `DS-RX1`, przekazując XML-owy **`PrintTicket`** (jak `@page { size: 4in 6in; cut: 2inch; }` dla sterownika `DSRX1.GPD`). |
| **WinUSB vs WPD (Windows) i `gvfsd-gphoto2` (Linux)** | **`EADDRINUSE` — dwa serwery próbują zająć ten sam port `:3000`**. | Gdy podpinasz aparat po USB, system operacyjny domyślnie „porywa” go swoim sterownikiem (na Windowsie **WPD** – *Windows Portable Devices*, żebyś widział zdjęcia w Eksploratorze; na Linuxie proces **`gvfsd-gphoto2`**). Niskopoziomowe biblioteki USB (`libusb`, `nusb`, `libgphoto2`) dostają wtedy `Access Denied`, dopóki nie odłączysz albo nie podmienisz sterownika (np. narzędziem **Zadig** na **WinUSB**). |
| **Dummy Battery (AC Coupler)** | **Stałe zasilanie serwera (UPS)** zamiast baterii laptopa. | Plastikowa atrapa baterii wkładana do aparatu z kablem do gniazdka 230V. Absolutny wymóg na wesela — zwykły akumulator padnie po 1–2 h Live View, a ładowanie lustrzanki z portu USB komputera potrafi przeciążyć kontroler USB i zawiesić całą budkę. |
| **Tauri 2.0 + WebView2 `offlineInstaller` + `capabilities` ACL** | **Cienka przeglądarka OS + binarny backend Rust + twardy firewall na IPC**. | Zamiast pakować 150 MB Chromium (jak Electron), Tauri używa systemowego Microsoft Edge WebView2. Flaga `offlineInstaller` zaszywa jego instalator w `.msi`, dzięki czemu budkę zainstalujesz na gołym Windows 10 bez internetu. Plik `capabilities/default.json` to lista uprawnień (ACL) mówiąca, co JavaScript ma prawo wywołać w Rust. |

---

## 2. Gdzie jesteśmy dzisiaj: Rentgen architektury MagicPhotobooth

Zanim zaplanujemy przyszłość cross-platform, zobaczmy dokładnie, jak zbudowany jest **nasz dzisiejszy system** — bo pod maską już teraz jest znacznie czystszy architektonicznie niż większość komercyjnych fotobudek.

### 2.1. Mapa przepływu danych (Diagram)

```mermaid
flowchart TD
    subgraph UI["Frontend — Vue 3 + TypeScript + Tailwind v4 + shadcn-vue (WebView2)"]
        Views["Cienkie widoki (.vue): StartView, SessionView, PrintView, OperatorDrawer"]
        Stores["Pinia Setup Stores: useSessionStore, useSettingsStore"]
        Domain["Czysta domena (src/domain/): types.ts, compositor.ts, session.ts (ZERO Vue/Tauri!)"]
        Canvas["src/services/sheetRenderer.ts (Offscreen Canvas 1240x1844 + patchJpegDpi 300 DPI)"]
        Services["Adaptery IPC: src/services/{camera,printer,remote}.ts"]
    end

    subgraph Bridge["Tauri 2.0 IPC + capabilities/default.json (core:default)"]
        IPC["invoke() + emit('remote-trigger') + binarne Response"]
    end

    subgraph Backend["Backend — Rust 2024 (src-tauri/src/)"]
        Lib["lib.rs (komendy async, State, zero .unwrap())"]
        CamRs["camera.rs (reqwest -> localhost:5513)"]
        PrnRs["printer.rs (atomowy zapis HFP -> w ADR-0004: Win32 PrintTicket)"]
        RemRs["remote.rs (serwer LAN axum :3000 + HTML pilota)"]
    end

    subgraph Hardware["Świat fizyczny (Windows 10/11)"]
        DCC["digiCamControl :5513 -> USB -> Canon EOS 1300D (MF, Wi-Fi OFF)"]
        DNP["DNP DS-RX1HS (USB001) — HFP s4x6/s6x2_2 -> ADR-0004: kolejka DS-RX1 CUT_2INCH"]
        Phone["Smartfon operatora w lokalnym Wi-Fi (bez internetu)"]
    end

    Views --> Stores
    Stores --> Domain
    Stores --> Canvas
    Canvas --> Domain
    Stores --> Services
    Services <--> IPC
    IPC <--> Lib
    Lib --> CamRs
    Lib --> PrnRs
    Lib <--> RemRs
    CamRs <--> DCC
    PrnRs --> DNP
    RemRs <--> Phone
```

### 2.2. Warstwa czystej domeny (`src/domain/`) — dlaczego nie zna Vue ani Windowsa

To jeden z najlepszych fundamentów w naszym repozytorium (`ADR-0002`). Katalog `src/domain/` ma **absolutny zakaz importowania `vue`, `pinia` i `@tauri-apps/api`**:

- **`src/domain/types.ts`** — zamrożone kontrakty formatów (`portrait_4x6` → 1 ujęcie, 1 wydruk `10×15`; `strips_2x6` → 3 ujęcia, 2 fizyczne paski `5×15` po cięciu), limity (`MAX_COPIES = 6`, `countdownDelayMs` w `[0, 3000]` ms, domyślnie `450 ms`, odliczanie `4 s`).
- **`src/domain/compositor.ts`** — czysta matematyka druku:
  - Stały rozmiar płótna `1240 × 1844 px @ 300 DPI` (`SHEET_WIDTH_PX`, `SHEET_HEIGHT_PX`, `SHEET_DPI`), tło papieru bawełnianego `#F7F5EF`, linia cięcia `STRIP_CUT_X_PX = 620`, bezpieczny margines `SAFE_MARGIN_PX = 36`, odstęp między kadrami `STRIP_GAP_PX = 24`, stopka `STRIP_FOOTER_HEIGHT_PX = 120`.
  - `computeCoverCrop()` — dokładnie jak CSS `object-fit: cover`, ale w czystej matematyce zwracającej `Result<Rect, CompositorError>`, więc żadne zdjęcie nie zostanie rozciągnięte ani nie dostanie czarnych pasów.
  - `buildSheetPlan()` — wylicza współrzędne slotów (dla `strips_2x6` układa 3 kadry w lewej kolumnie `[36..584]` i klonuje je symetrycznie na prawą `[656..1204]`, zostawiając łącznie `72 px` bufora bezpieczeństwa wokół noża na `x = 620 px`).
  - `patchJpegDpi()` — operuje bezpośrednio na bajtach `Uint8Array`: znajduje (lub wstawia) 18-bajtowy nagłówek `APP0 JFIF` i wpisuje `300 DPI`.
- **`src/domain/session.ts`** — niemutowalna maszyna stanów skończonych (FSM) oparta o unie dyskryminowane:
  `idle → countdown → shutter_iris → capturing → review → summary → printing → printed` (oraz kontrolowany stan `error` z polem `returnTo: 'idle' | 'summary'`).
  - Zawiera kluczową funkcję **`computeCaptureTiming(countdownSeconds, countdownDelayMs)`**: oblicza `shutterFireAtMs = visualDurationMs - leadBeforeZeroMs`. Jeśli na ekranie odliczanie trwa `4000 ms`, a opóźnienie aparatu to `450 ms`, backend odpala migawkę w **`3550 ms`** — dzięki temu fizyczny „klik” lustra pada idealnie w momencie, gdy goście widzą zero!

Dzięki temu cała logika biznesowa działa deterministycznie w zwykłym Node/Vitest (**14/14 testów przechodzi w ułamku sekundy**) bez uruchamiania Windowsa, Tauri ani aparatu.

### 2.3. Renderer Canvas i orkiestracja sesji (`sheetRenderer.ts`, `stores/`)

- **`src/services/sheetRenderer.ts`**: bierze czysty plan z `buildSheetPlan()`, tworzy offscreen `<canvas>` (`1240 × 1844 px`), rysuje zdjęcia z wysokim wygładzaniem (`imageSmoothingQuality = 'high'`), eksportuje JPEG (`JPEG_QUALITY = 0.95`), wstrzykuje `300 DPI` przez `patchJpegDpi()` i zwraca jednocześnie lekki `previewUrl` (`URL.createObjectURL`) oraz payload `jpegBase64` dla backendu Rust.
- **`src/stores/session.ts`**: serce orkiestracji w czasie rzeczywistym. Zwróć uwagę na kilka sprytnych rozwiązań „hardwarowych” już zaszytych w tym pliku:
  - **Pętla Live View (`LIVE_VIEW_INTERVAL_MS = 120`, czyli ~8 fps)** z flagą `liveViewBusy` — nie kolejkuje kolejnych zapytań HTTP, jeśli aparat jeszcze nie zwrócił poprzedniej klatki.
  - **Freeze-frame podczas pre-triggera (`pauseLiveViewLoop`)** — zamiast mignąć gościom czarnym ekranem w momencie wyłączenia Live View przed strzałem, zamraża ostatnią klatkę podglądu aż do pobrania finalnego zdjęcia.
  - **Ochrona przed duplikatem (`bufferFingerprint`)** — `digiCamControl` potrafi przez chwilę podawać jeszcze stare `/preview.jpg`; store liczy szybki odcisk palca (długość + 32 pierwsze i 32 ostatnie bajty) i ponawia pobranie do 3 razy (`IMAGE_DUPLICATE_RETRY_COUNT = 3`), jeśli obraz jest identyczny z poprzednim.
  - **Higiena pamięci na wielogodzinne imprezy** — konsekwentne wołanie `URL.revokeObjectURL()` dla starych klatek Live View, odrzuconych ujęć i poprzednich arkuszy (bez tego po 4 godzinach wesela WebView2 potrafiłby zjeść kilka GB RAM).
  - **Timery bezczynności** (`20 s` po wydruku, `90 s` w podglądzie/podsumowaniu) — budka sama wraca na start, jeśli goście odejdą od ekranu.
- **`src/stores/settings.ts`**: trzyma kalibrację w `localStorage`, wstrzykuje konfigurację do Rusta (`hydrateBackendFolders`) i odpytuje równolegle status aparatu, drukarki i pilota (`Promise.all`).

### 2.4. Backend Rust i pancerz Tauri 2.0 (`src-tauri/`)

Nasz backend w Rust (`edition = "2024"`, `tauri 2.13.1`, `axum 0.8`, `reqwest 0.13`, `tokio 1`) pilnuje kilku zasad, które oszczędzają katastrof na żywo:

- **Least-privilege ACL (`src-tauri/capabilities/default.json`):** okno kiosku ma wyłącznie `core:default`. JavaScript nie ma bezpośredniego dostępu do dysku ani sieci aparatu — cały dostęp do sprzętu przechodzi przez walidowane komendy w `lib.rs`.
- **Zero `.unwrap()` w ścieżkach produkcyjnych + tagowane błędy (`error.rs`):** każda komenda zwraca `Result<T, CommandError>`, a `CommandError` serializuje się jako `{ kind, message }`. Nic nie ma prawa zabić procesu paniką w środku imprezy.
- **Nieblokujący runtime:** ciężkie operacje dyskowe w `printer.rs` lecą przez `tokio::task::spawn_blocking`, współdzielony stan pilota używa `tokio::sync::Mutex`, a obrazy z aparatu wracają do frontendu jako surowe bajty przez `tauri::ipc::Response` (bez marnowania CPU na kodowanie base64 dla każdej klatki Live View!).
- **Atomowy zapis plików (`printer.rs`):** każdy plik dla HFP zapisywany jest najpierw jako ukryty `.tmp_<nazwa>.part`, wymuszany na dysk (`file.sync_all()`) i dopiero wtedy zmieniany jednym atomowym `fs::rename()` na `.jpg`. Dlaczego? Bo watcher HFP potrafiłby złapać plik w połowie zapisu i wydrukować pół zdjęcia albo rzucić błędem korupcji!
- **Pilot LAN offline (`remote.rs`):** `axum` na porcie `3000` z funkcją `detect_local_ipv4()`, która potrafi wyłuskać adres LAN nawet w izolowanej sieci Wi-Fi bez internetu (przez `COMPUTERNAME` i sondę UDP na adresy RFC1918), oraz atomową blokadą double-tap wewnątrz mutexa (`guard.kiosk_ready = false`).

### 2.5. Ewolucja sprzętu w naszych ADR-ach (`ADR-0001` → `0003` → `0004`)

Historia naszych decyzji architektonicznych świetnie pokazuje, jak kontakt z prawdziwym sprzętem weryfikuje teorię:

1. **`ADR-0001` (`Snapshot v8` — bezpieczne MVP):** Canon EOS 1300D przez `digiCamControl :5513` + DNP DS-RX1HS przez foldery `4x6 Default` i `2x6 Default (DriverCut)` + pilot `axum :3000` + ręczna kalibracja stoperem + instalator `.msi` z `offlineInstaller` (zero Dockera/WSL2).
2. **`ADR-0003` (zderzenie z HFP v3.4.60):** Nowa wersja `DNP Hot Folder Print v3.4.60` (przepisana na .NET 8) zmieniła nazwy katalogów na `s4x6` i `s6x2_2`. Co więcej, odkryliśmy pułapkę: katalog `s2x6` czeka 30 sekund (`MultiCutTimeout`) na drugi osobny plik, podczas gdy nasz gotowy arkusz `1240×1844` wymaga katalogu **`s6x2_2`** (`CutterMode: 120`).
3. **`ADR-0004` (przełom ZERO-GUI + UX operatora):** Audyt z perspektywy nietechnicznego operatora (`docs/OPERATOR_UX_AUDIT.md`) oraz badanie pliku sterownika `DSRX1.GPD` ujawniły dwie wielkie rzeczy:
   - **Koniec z `HotFolderPrint.exe`!** Okazało się, że natywny sterownik Windows `DS-RX1` (`USB001`) obsługuje cięcie `2×6` bezpośrednio przez XML-owy `PrintTicket`: `ns0000:PR_4x6` + `ns0000:MarginOff` + `ns0000:CUT_2INCH` (zweryfikowane `NoConflict` przez `MergeAndValidatePrintTicket`; ze względu na `*MaxCopies: 1` w GPD, `N` kopii wysyłamy jako `N` zadań druku). Wyrzucamy ciężki pośrednik .NET 8 z ekranami EULA i zyskujemy zarówno niezawodność, jak i czysty fundament pod komercjalizację (`docs/COMMERCIAL_EVALUATION.md`, Faza 1).
   - **Orkiestracja aparatu i autostart:** `MagicPhotobooth.exe` startuje sam z rejestru `HKCU\...\Run`, po cichu konfiguruje `digiCamControl` w trayu (`StartMinimized`, `HideTrayNotifications`, `UseWebserver`), wysyła `All_Minimize` i przypomina grafiką SVG o wyłączeniu usypiania w samym body Canona (`MENU → 🔧1 → Auto power off → Disable`), bo w kodzie `digiCamControl 2.1.6.0` timer podtrzymujący `_shutdownTimer` jest martwy.
   - **Tryb operator-only + pilot QR+token:** goście nie dotykają ekranu (zero żargonu, lustrzane Live View `scale-x-[-1]`), a operator dostaje pełnego pilota na telefonie (zabezpieczonego losowym tokenem w offline-owym kodzie QR), wbudowany stoper kalibracyjny, próbne zdjęcie i bufor logów gotowy do wklejenia na WhatsApp.

---

## 3. Aparaty Cross-Platform (Windows / Linux / macOS): jak robi to świat

W MVP używamy `digiCamControl` jako gotowego „adaptera HTTP-do-USB”, żeby nie pisać sterownika aparatu w 42 godziny. To świetny skrót na start, ale **nie działa na Linuxie ani macOS**, a w produkcie komercyjnym **nie wolno go bundlować** w instalatorze `.msi` (bo zawiera własnościowy `Canon EDSDK.dll`, `ngrok.exe` i komponenty `LGPL`/`GPL` — zob. `docs/COMMERCIAL_EVALUATION.md`).

Oto 4 drogi, którymi idą twórcy prawdziwych aplikacji fotograficznych i fotobudek na świecie.

### 3.1. `libgphoto2` — król open-source i dlaczego gryzie się z Windowsem

**`libgphoto2`** (`github.com/gphoto/libgphoto2`) to absolutny standard świata Unix/Linux/macOS. To biblioteka w C rozwijana od ponad 20 lat, która potrafi sterować ponad **2500 modelami aparatów** (Canon, Nikon, Sony, Fuji, Olympus…) po standardowym protokole USB PTP — dokładnie tak, jak `ffmpeg` ogarnia wideo.

W Rust mamy do niej bezpieczne wiązania **`gphoto2-rs`** (`github.com/maxicarlos08/gphoto2-rs`).

- **Dlaczego działa świetnie na Linuxie i macOS:** oba systemy pozwalają użytkownikowi otworzyć surowy port USB przez `libusb`.
  - *Jedyna pułapka na Linuxie:* środowisko graficzne (GNOME/XFCE/Raspberry Pi OS) uruchamia w tle usługę **`gvfsd-gphoto2`**, która natychmiast po podpięciu aparatu „przejmuje” go, żeby pokazać ikonę dysku na pulpicie. Każda fotobudka na Linuxie (w tym Darktable!) musi na starcie zabić lub odmontować `gvfsd-gphoto2` (`gio mount -s gphoto2`), inaczej dostanie błąd `Could not claim the USB device`.
- **Dlaczego NIE działa dobrze na Windowsie:**
  1. Kiedy podpinasz aparat do Windowsa, system automatycznie przypina mu sterownik **WPD (*Windows Portable Devices*)**. Ten sterownik blokuje surowy dostęp USB.
  2. Żeby `libgphoto2` (lub `libusb`) w ogóle zobaczyło aparat na Windowsie, użytkownik musi uruchomić zewnętrzne narzędzie **Zadig** i podmienić sterownik aparatu na **`WinUSB` (`winusb.sys`)**.
  3. **Skutek uboczny:** po podmianie na WinUSB aparat znika z Eksploratora Windows i przestaje działać w oryginalnym oprogramowaniu Canona. Dla nietechnicznego klienta kupującego Twoją aplikację na Windowsie to koszmar UX.
  4. Do tego kompilacja samego `libgphoto2` pod Windows wymaga środowiska **MSYS2 / MinGW** zamiast standardowego MSVC.
- **Uwaga licencyjna:** `libgphoto2` jest na licencji **LGPL-2.1** — można go linkować dynamicznie (`.so` / `.dylib`) w aplikacji komercyjnej, ale nie można statycznie wkompilować bez udostępnienia mechanizmu podmiany biblioteki.

### 3.2. Natywne SDK producentów: Canon EDSDK vs Nikon vs Sony

Dlaczego komercyjne fotobudki na Windowsa (DSLRBooth, Breeze, Darkroom Booth) działają „od kopa” po włożeniu kabla USB, bez żadnego Zadiga? Bo rozmawiają z aparatem przez oficjalne **SDK producenta**, które umieją współpracować z natywnym stosem Windowsa.

| Cecha | **Canon EDSDK** (+ **CCAPI**) | **Nikon Remote Module SDK** | **Sony Camera Remote SDK** |
| :--- | :--- | :--- | :--- |
| **Koszt i opłaty** | Bezpłatny (wymaga rejestracji w *Canon Developer Programme*), **0 zł tantiem** za kopię. | Bezpłatny (rejestracja w *Nikon Imaging SDK*), **0 zł tantiem**. | Bezpłatny (rejestracja w *Sony Developer Portal*), **0 zł tantiem**. |
| **Licencja i repo** | Własnościowa — wolno dystrybuować `EDSDK.dll` z własną aplikacją, **nie wolno** wrzucać DLL do publicznego GitHuba. | Własnościowa (EULA). | Własnościowa (EULA). |
| **Systemy operacyjne** | **Windows, macOS** (bardzo dojrzałe). Linux: tylko wybrane/nieoficjalne ścieżki. | **Windows, macOS** (seria Z i lustrzanki). | **Windows, macOS, Linux (x86_64 + ARM / Raspberry Pi!)**. |
| **Live View i stabilność** | Złoty standard branży fotobudek, błyskawiczny Live View po USB, ogromna baza wiedzy. | Bardzo stabilny na nowych bezlusterkowcach Z, ale mniejsza społeczność niż Canon. | Nowoczesne API C++, szybki transfer, najlepsze rozwiązanie dla Linuxa bez `libgphoto2`. |
| **Wariant sieciowy (Wi-Fi)** | **Canon CCAPI** — prawdziwe REST API po HTTP bezpośrednio w nowych body Canona (nie w EOS 1300D). | Ograniczone na potrzeby kiosków. | Obsługa USB i Ethernet/Wi-Fi w ramach jednego SDK. |

**Wniosek dla nas:**
- Jeśli budujemy komercyjny produkt **Windows + macOS dla branży B2B** (gdzie 80% fotografów ma Canona): cienki moduł Rust FFI wołający **Canon EDSDK** to najprostsza droga do plug-and-play.
- Jeśli celujemy w **Linux Kiosk (mini-PC / Raspberry Pi)**: wygrywają **`libgphoto2`** (uniwersalne) oraz **Sony Camera Remote SDK** (natywne, oficjalne wsparcie ARM/Linux).

### 3.3. Czysty Rust po USB (`nusb` vs `rusb` + PTP)

Programiści Rusta często pytają: *„A nie możemy po prostu wysłać komend PTP bezpośrednio z Rusta bez żadnych bibliotek C i SDK?”*

Możemy — i w Rust istnieją do tego dwa główne crate'y:
- **`rusb`** (`github.com/a1ien/rusb`): dojrzały wrapper na C-ową bibliotekę `libusb` (**LGPL-2.1**).
- **`nusb`** (`github.com/kevinmehall/nusb`): nowoczesna, **100% pure-Rust** alternatywa na licencji **MIT / Apache-2.0** (zero zależności C, asynchroniczna, natywnie rozmawia z `usbfs` na Linuxie, `IOKit` na macOS i `WinUSB` na Windowsie).

**Haczyk, o którym trzeba wiedzieć zanim zaczniesz:**
1. `nusb` daje Ci surowy „socket USB” (transfery *Bulk* i *Interrupt*), a nie gotowe metody `take_photo()`. Nad nim musisz dopisać (lub użyć crate'u takiego jak `libptp`) cały parser protokołu **PTP** + specyficzne kody producenta (Canon ma własne rozszerzenia PTP `0x91xx` dla Live View i wyzwalania!).
2. Na Windowsie **`nusb` nadal wymaga sterownika WinUSB** (czyli Zadiga albo własnego podpisanego pliku `.inf`), bo nie przeskoczy blokady WPD. Dlatego w `docs/COMMERCIAL_EVALUATION.md` mamy uczciwy podział: na Windows B2B wygrywa **EDSDK**, a na Linux/macOS albo w pełni otwarty stos **pure-Rust `nusb` + PTP** lub `libgphoto2`.

### 3.4. HDMI → USB (UVC) — sekret płynnego Live View 60 fps

W naszym MVP (`src/stores/session.ts`) pobieramy `/liveview.jpg` co `120 ms` (~8 fps). Na weselu to działa poprawnie, ale dlaczego niektóre nowoczesne fotobudki mają podgląd gładki jak iPhone (**60 fps** i opóźnienie poniżej 50 ms)?

Powodem ograniczeń jest **monopol PTP na kablu USB**: podczas gdy po USB leci podgląd JPEG, kabel jest zapchany i przed strzałem trzeba ten strumień zatrzymać.

**Rozwiązanie sprzętowe stosowane przez prosów: dwa kable zamiast jednego.**
1. **Kabel HDMI → tania karta przechwytująca HDMI-to-USB (UVC)** (np. Elgato Cam Link albo markowy dongle USB 3.0) — aparat wysyła czysty obraz 1080p60 przez złącze HDMI prosto do systemu jako **standardową kamerę internetową UVC**. Zero sterowników!
2. **Kabel USB (PTP)** — służy już **wyłącznie** do wyzwalania migawki i pobierania pełnego zdjęcia 18–24 MP. Zero zatrzymywania Live View, zero mrugania! *(Uwaga praktyczna: stary Canon EOS 1300D na wyjściu HDMI domyślnie pokazuje ramkę ostrości i nakładki HUD — tzw. „clean HDMI” mają nowsze body jak EOS M50/R50/R100 albo wymaga to alternatywnego firmware'u, więc w EOS 1300D zostajemy przy USB Live View, ale architekturę warto na to przygotować!)*

**Jak odbierać UVC 60 fps w Rust cross-platform:**
- **`nokhwa`** (`github.com/l1npengtul/nokhwa`) — najpopularniejszy crate Rust do kamer/kart UVC. Jednym API obsługuje natywne backendy każdego OS:
  - **Linux:** `V4L2` (*Video4Linux2*, `/dev/videoX`)
  - **Windows:** `Media Foundation` (`MSMF`)
  - **macOS:** `AVFoundation`
- **`cameras`** (nowsza, data-oriented alternatywa w Rust) — pozwala precyzyjnie negocjować format i zablokować kartę dokładnie na `60 fps` (żeby nie spadła po cichu na `30 fps`).
- **Ważny detal wydajnościowy:** przy 1080p60 lepiej prosić sterownik o natywny format `NV12` / `YUY2` (po USB 3.0) niż dekodować 60 klatek MJPEG na sekundę na CPU — albo wręcz wystawić strumień UVC bezpośrednio do `<video>` w WebView2 przez standardowe webowe **`navigator.mediaDevices.getUserMedia()`**! Dla web-deva to genialna wiadomość: karta HDMI→USB działa w Tauri/Vue 3 nawet bez pisania linijki kodu w Rust!

### 3.5. Czego uczą nas realne fotobudki open-source (GitHub / Reddit / Hackaday)

Zamiast wyważać otwarte drzwi, zobaczmy, jak podobne problemy rozwiązały największe projekty open-source:

| Projekt (GitHub) | Stack | Co robi świetnie (warto podpatrzeć) | Czego unikać |
| :--- | :--- | :--- | :--- |
| **`PhotoboothProject/photobooth`** (~700+ ⭐) | PHP 8.4 + JS + Apache/Nginx + `gphoto2` / `digiCamControl` + CUPS | Działa całkowicie offline; świetnie ogarnia różne backendy aparatów; używa **`AlexxIT/go2rtc`** do ultraniskoopóźnieniowego streamingu Live View do przeglądarki. | Ciężki narzut serwera WWW + PHP + wywołań CLI przy każdym zdjęciu. |
| **`photobooth-app/photobooth-app`** (~350+ ⭐) | Python + **Vue 3** + `libgphoto2` / `picamera2` / OpenCV | Najbliższy nam duchowo frontend (Vue 3!); genialny tryb **Dual-Camera** (tania kamera/webcam daje maślany Live View 60 fps, a lustrzanka robi tylko finalne zdjęcia!). | Złożoność zarządzania pamięcią i wątkami w Pythonie przy długich eventach. |
| **`pibooth/pibooth`** (~845+ ⭐) | Python + Pygame + `gphoto2` + CUPS | Bardzo czytelna, rygorystyczna maszyna stanów (FSM) + system pluginów + ciężkie operacje (składanie kolażu, wysyłka do CUPS) oddelegowane z wątku UI. | Pygame jako UI jest toporny wizualnie w porównaniu do Tailwind + `shadcn-vue`. |
| **`darktable`** (`darktable-org/darktable`) & **`entangle`** | C / GTK / GStreamer + `libgphoto2` | Wzorcowa obsługa `libgphoto2` (`camctl` w Darktable automatycznie walczy z `gvfsd-gphoto2`, obsługuje polling właściwości aparatu i kolejki transferu). | Ogromna złożoność desktopowych stosów C/GTK. |

#### 5 lekcji „z pola bitwy” z Reddita, Hackaday i Hacker News:
1. **Zasilanie to wróg nr 1 stabilności:** nigdy akumulator w aparacie (zawsze *dummy battery* z gniazdka) i nigdy zasilanie prądożernych akcesoriów z gołych portów Raspberry Pi (aktywny hub USB z własnym zasilaczem).
2. **Kabel USB zawsze ktoś kopnie:** wrapper aparatu MUSI umieć sam się podnieść (auto-reconnect + łagodny ekran „Trwa ponowne łączenie aparatu”), a nie zawieszać aplikację z białym ekranem błędu.
3. **Goście klikają „Drukuj” 5 razy z rzędu:** druk termosublimacyjny trwa 12–15 s; brak twardego debounce / blokady stanu na czas druku kończy się 5 kopiami tego samego zdjęcia (dokładnie to wyłapał też nasz `docs/OPERATOR_UX_AUDIT.md`!).
4. **Zero wiary w Wi-Fi sali weselnej:** hotele, stodoły i sale bankietowe mają tragiczny zasięg. Rdzeń budki (zdjęcia, ramki, druk, pilot na lokalnym routerze) musi być w **100% offline-first** — ewentualna chmura i QR online to tylko asynchroniczny dodatek w tle.
5. **Drukarki domowe (atramentówki, małe Canon SELPHY) zabijają eventy:** szybko kończy się w nich papier (kaseta na 18 arkuszy vs rolka na **700 wydruków** w DNP DS-RX1HS!), zacinają się i drukują po 45 sekund. Nasz wybór **DNP DS-RX1HS** to absolutny złoty standard branży.

---

## 4. Drukarki termosublimacyjne Cross-Platform (DNP, HiTi, Mitsubishi, Sinfonia, Citizen)

Zwykła drukarka biurowa w domu umie czytać PDF albo PostScript i obsługuje standard „IPP Everywhere”. **Drukarki termosublimacyjne eventowe (DNP, Citizen, HiTi, Mitsubishi, Sinfonia) to zupełnie inne bestie.**

Nie mają w środku procesora PDF. Oczekują surowej bitmapy (dokładnie co do piksela, np. `1240 × 1844 px`) plus binarnych komend sterujących grzałką, trybem połysk/mat i **gilotyną** (`CUT_2INCH`), a w drugą stronę odpowiadają po USB, ile klatek zostało jeszcze na rolce i czy pokrywa jest otwarta.

### 4.1. Linux i macOS: CUPS + IPP + `gutenprint` + `selphy_print` Solomona Peachy'ego

Na Linuxie i macOS sercem drukowania jest **CUPS** (*Common Unix Printing System*) — lokalny daemon, który wystawia kolejki drukarek po protokole **IPP** (*Internet Printing Protocol*, w praktyce HTTP POST na porcie `631`!).

Przez lata producenci drukarek fotobudkowych ignorowali Linuxa. Sytuację zmienił jeden inżynier — **Solomon Peachy**, autor projektu **`selphy_print`** (`git://git.shaftnet.org/selphy_print.git`), zintegrowanego z pakietem **`gutenprint`**.

- **Co zrobił Solomon Peachy:** zreverse-engineerował (podsłuchując pakiety USB ze sterowników Windows!) dwukierunkowe protokoły niemal wszystkich profesjonalnych drukarek termosublimacyjnych świata:
  - **DNP:** `DS-RX1`, `DS-RX1HS`, `DS40`, `DS80`, `DS620`, `DS820`, `QW410`
  - **Citizen:** `CY` / `CY-02` *(sprzętowe bliźniaki DNP DS-RX1HS!)*, `CX-02` *(DS620)*, `CZ-01` *(QW410)*
  - **HiTi:** `P510`, `P520L`, `P525L`
  - **Mitsubishi:** `CP-D70DW`, `CP-D80DW`, `CP-D90DW`, `CP-K60DW-S`
  - **Sinfonia / Shinko:** `CHC-S2145 (S2)`, `CHC-S2245 (S3)`, `CHC-S6145 (CS2)`
  - **Canon SELPHY** (`CP100`–`CP1500`), **Kodak**, **Fujifilm ASK-300**.
- **Jak działa cięcie `2×6` na Linuxie / macOS:** instalujesz `printer-driver-gutenprint`, dodajesz DNP DS-RX1HS w CUPS, a z naszej aplikacji wysyłasz obraz przez IPP/CUPS z parametrem rozmiaru/cięcia (np. `PageSize=w288h432` vs profil cięcia `4x6*2` / `2x6` w PPD Gutenprinta). Backend Solomona tłumaczy to na binarne ramki USB dla gilotyny DNP i nawet potrafi odczytać licznik pozostałego papieru!
- **KRYTYCZNA UWAGA LICENCYJNA (patrz `docs/COMMERCIAL_EVALUATION.md`):** `selphy_print` i `gutenprint` są na licencji **GPL (v2/v3 — wirusowy copyleft)**.
  - **NIE WOLNO** wkompilować ani linkować ich kodu w zamkniętej komercyjnej binarce MagicPhotobooth.
  - **WOLNO** (i jest to w 100% czyste prawnie!) traktować CUPS + `gutenprint` jako zewnętrzną usługę systemu operacyjnego, z którą nasza aplikacja rozmawia po standardowym protokole sieciowym **IPP** (przez pure-Rust crate `ipp` na licencji MIT/Apache-2.0) albo przez systemowe `lp`!

### 4.2. Windows: Win32 Print Spooler, `PrintTicket` i `DEVMODE` (`windows-rs`)

Na Windowsie mamy oficjalny sterownik producenta (`DSRX1.GPD` dla DNP DS-RX1HS), ale API drukowania Windows to skamielina z lat 90. połączona z XML-em z ery Visty. Warto rozumieć dwa kluczowe pojęcia, na których opiera się nasz **`ADR-0004`**:

1. **`DEVMODE` (stara szkoła Win32):** struktura binarna w C opisująca rozmiar papieru i orientację. Najgorsza jej cecha: producent drukarki dokleja na końcu struktury swój **prywatny, nieudokumentowany blok bajtów** (`dmDriverExtra`) — to tam często siedzi ustawienie gilotyny czy połysk/mat. Złe policzenie rozmiaru bufora (`dmSize + dmDriverExtra`) potrafi wysypać usługę systemową `spoolsv.exe`.
2. **`PrintTicket` (nowsza szkoła XML / XPS):** czytelny XML, w którym ustawienia drukarki są nazwane po ludzku, na podstawie pliku opisu `DSRX1.GPD`. W naszym badaniu do `ADR-0004` potwierdziliśmy, że DNP DS-RX1HS akceptuje:
   - `ns0000:PR_4x6` (papier 4×6 cala),
   - `ns0000:MarginOff` (bez białych ramek),
   - `ns0000:CUT_STANDARD` (portret `10×15` bez cięcia) albo **`ns0000:CUT_2INCH`** (automatyczne rozcięcie na dwa paski `5×15`!),
   - i pamiętamy o `*MaxCopies: 1` w `DSRX1.GPD`, więc `N` kopii wysyłamy jako `N` zadań.

**Na co uważać pisząc to w Rust (`windows` / `windows-rs`):**
- Most pomiędzy `PrintTicket` a GDI (`PTConvertPrintTicketToDevMode` → `CreateDCW` → `StartDocW` → `StretchDIBits`) wymaga izolowanego modułu `unsafe` i pilnowania modelu wątków **COM** (STA vs MTA — najlepiej zamknąć całą operację druku w dedykowanym wątku `spawn_blocking` z poprawnym `CoInitializeEx` / `CoUninitialize` przez wzorzec RAII `Drop`).
- Zawsze ustawiać twardy timeout na zadanie druku i nigdy nie blokować głównego wątku Tauri.

### 4.3. Przegląd crate'ów Rust do druku — dojrzałość i miny

| Crate Rust | Repozytorium | Licencja | Zastosowanie | Realna dojrzałość i ograniczenia |
| :--- | :--- | :--- | :--- | :--- |
| **`windows` (`windows-rs`)** | `microsoft/windows-rs` | MIT / Apache-2.0 | Oficjalne API Windows (Win32 Spooler, GDI, `PrintTicket`, COM) | **Produkcyjna (10/10)**, utrzymywana przez Microsoft. Wymaga jednak własnego, dobrze przetestowanego wrappera `unsafe` wokół `OpenPrinterW` / `PrintTicket` / `StretchDIBits`. |
| **`ipp`** | `ancwrd1/ipp.rs` | MIT / Apache-2.0 | Pure-Rust klient **IPP** (RFC 8010/8011, async przez `reqwest`) | **Bardzo dobra dla Linux/macOS (CUPS)** i drukarek sieciowych. Zaawansowane opcje wykończenia/cięcia konkretnego producenta przekazuje się jako surowe atrybuty klucz-wartość (IPP attributes). |
| **`printers`** | `talesluna/rust-printers` | MIT | Prosty cross-platform (Winspool + CUPS) | **Dobra tylko do prostych wydruków** (lista drukarek, wysłanie pliku). Za płytka, gdy potrzebujesz precyzyjnego `PrintTicket` (`CUT_2INCH`) albo prywatnych pól `DEVMODE`. |
| **`winprint`** | `ArcticLampyrid/winprint.rs` | BSD-3-Clause | Wrapper nad `windows-rs` do druku PDF/XPS z hookiem `PrintTicket` | Ciekawa inspiracja architektoniczna (pokazuje jak obchodzić zawieszenia asynchronicznego pipeline'u XPS i przechwytywać `DEVMODE`), ale w MagicPhotobooth drukujemy gotowy raster JPEG/bitmapę, więc cieńszy własny moduł nad `windows-rs` jest prostszy i bezpieczniejszy. |
| **`nusb`** | `kevinmehall/nusb` | MIT / Apache-2.0 | Surowy dostęp USB w 100% pure Rust | Świetne do przyszłego **odczytu telemetrii** (np. ile papieru zostało na rolce), ale na Windowsie wchodzi w konflikt ze sterownikiem drukarki, jeśli próbujesz otworzyć to samo urządzenie jednocześnie. |

---

## 5. Dokąd zmierzamy: Cross-Platform + HAL w Rust + ekosystem sprzętu

### 5.1. Wzorzec HAL (`Hardware Abstraction Layer`) w Rust

Jeśli znasz wzorzec **Dependency Inversion / Adapter** z TypeScriptu (np. interfejs `StorageAdapter` z implementacjami `LocalStorageAdapter` i `MemoryStorageAdapter`), to **HAL w Rust jest dokładnie tym samym** — tylko zamiast interfejsów TS używamy **traitów Rust (`trait`)** oraz **kompilacji warunkowej `#[cfg(target_os = "...")]`**.

Spójrz, jak **nasza obecna architektura już odrobiła 80% pracy domowej**:
- `src/domain/` w ogóle nie wie, na jakim systemie operacyjnym działa.
- `src/views/*.vue` i `src/stores/*.ts` wołają wyłącznie abstrakcyjne komendy Tauri (`camera_capture`, `printer_submit_sheet`).
- Jedyne miejsce, które dzisiaj „wie” o `digiCamControl` i Windowsie, to `src-tauri/src/camera.rs` i `src-tauri/src/printer.rs`.

Wystarczy wprowadzić cienką warstwę traitów w Rust:

```rust
// Szkic docelowego HAL w src-tauri/src/hal/mod.rs (ilustracja architektoniczna)
use async_trait::async_trait;

#[async_trait]
pub trait CameraDriver: Send + Sync {
    async fn status(&self) -> CameraStatus;
    async fn start_live_view(&self) -> Result<(), CommandError>;
    async fn live_view_frame(&self) -> Result<Vec<u8>, CommandError>;
    async fn stop_live_view(&self) -> Result<(), CommandError>;
    async fn capture_jpeg(&self) -> Result<CapturedImage, CommandError>;
}

#[async_trait]
pub trait PrinterDriver: Send + Sync {
    async fn status(&self) -> PrinterStatus; // online, kolejka, opcjonalnie media_remaining
    async fn print_sheet(
        &self,
        layout: PrintLayout,
        jpeg_bytes: Vec<u8>,
        copies: u8,
    ) -> Result<PrintJobResult, CommandError>;
}
```

A potem przy starcie aplikacji (albo na podstawie konfiguracji operatora) składamy właściwe klocki dla danego systemu operacyjnego:

```mermaid
flowchart LR
    Tauri["Komendy Tauri (src-tauri/src/lib.rs)"]

    Tauri --> CamTrait["Arc&lt;dyn CameraDriver&gt;"]
    Tauri --> PrnTrait["Arc&lt;dyn PrinterDriver&gt;"]

    CamTrait --> CamDCC["DigiCamControlDriver (Windows BYOT / MVP)"]
    CamTrait --> CamEDSDK["CanonEdsdkDriver (Windows/macOS B2B)"]
    CamTrait --> CamGPhoto["LibGPhoto2Driver (Linux/macOS)"]
    CamTrait --> CamSony["SonySdkDriver (Linux/ARM/Win/Mac)"]
    CamTrait --> CamMock["MockCameraDriver (CI + dev bez aparatu!)"]

    PrnTrait --> PrnWin["Win32PrintTicketDriver (Windows ADR-0004)"]
    PrnTrait --> PrnCups["CupsIppDriver (Linux/macOS + Gutenprint)"]
    PrnTrait --> PrnHfp["LegacyHfpFolderDriver (opcjonalny fallback)"]
    PrnTrait --> PrnMock["MockPrinterDriver (CI + zapis PNG na dysk)"]
```

**Dodatkowy bonus dla developer experience:** dzięki `MockCameraDriver` i `MockPrinterDriver` możesz rozwijać UI, testować ramki weselne i odpalać testy E2E na zwykłym laptopie (albo w GitHub Actions) **bez podpinania lustrzanki i bez marnowania papieru DNP**!

### 5.2. Bitwa platform pod przyszłą budkę: Windows vs Linux Kiosk vs macOS

Kiedy MagicPhotobooth wyjdzie poza jedną budkę i stanie się produktem lub flotą kilku budek eventowych, wybór sprzętu komputerowego i OS robi kolosalną różnicę:

| Kryterium | **Windows 10/11 (`.msi` `offlineInstaller`)** | **Linux Kiosk — Intel N100 (`x86_64`) lub Raspberry Pi 5 (`aarch64`)** | **macOS — Apple Silicon (`.dmg`)** |
| :--- | :--- | :--- | :--- |
| **Sterowniki sprzętu** | **Najlepsze plug-and-play** (oficjalne DNP `DSRX1.GPD`, Canon EDSDK, Nikon SDK, wszystkie ekrany dotykowe). | Świetne przez **CUPS + `gutenprint`/`selphy_print`** i **`libgphoto2` / Sony SDK**, ale wymaga świadomej konfiguracji (zabicie `gvfsd-gphoto2`, dobór wersji Gutenprint). | Bardzo dobre (CUPS wbudowany, Canon/Nikon/Sony SDK, AVFoundation). |
| **Niezawodność w trakcie wesela** | **Główny wróg: Windows Update** (potrafi przejąć fokus, zamrozić system lub zrestartować komputer). Rozwiązanie komercyjne: **Windows 10/11 IoT Enterprise LTSC** + twarde GPO. | **Król niezawodności:** zero wymuszonych restartów! **`systemd`** pilnuje procesu budki i restartuje go w <1 s po crashu, a sprzętowy **`watchdogd`** (wbudowany w N100 i Pi) twardo zrestartuje komputer, gdyby zawiesiło się całe jądro. | Stabilny, ale bywa wybredny przy uprawnieniach TCC (kamera, USB, automatyzacja) i aktualizacjach. |
| **Wydajność i koszt jednostki** | Mini-PC **Intel N100** (~700–1000 zł) + licencja Windows. Płynny WebView2 i Canvas. | **Intel N100** (x86_64, ~700 zł, 0 zł za OS) bije na głowę ceną/mocą; **Raspberry Pi 5** (~350–500 zł + obudowa/zasilacz) wymaga kompilacji pod `aarch64` i Waylanda (`labwc`) zamiast X11 dla płynnego dotyku. | Mac Mini M2/M4 (~2500+ zł) — ogromny zapas mocy, ale droższy w budowie floty budek. |
| **Dystrybucja Tauri 2.0** | Natywny **`.msi`** z `offlineInstaller` (Edge WebView2). | **`.AppImage`** (jeden plik, aktualizacja = podmiana pliku!) lub **`.deb`** (WebKitGTK). Uwaga: osobny build dla `x86_64` (N100) i `aarch64` (Pi). | **`.dmg`** (WKWebView) — wymaga Apple Developer ID + notaryzacji, żeby Gatekeeper nie krzyczał. |
| **Dla kogo najlepszy?** | **MVP teraz + sprzedaż oprogramowania (B2B SaaS/licencja)** klientom z własnymi komputerami/Surface Pro. | **Własna flota budek / gotowe urządzenia „pod klucz” (appliance)**, gdzie budka ma się włączyć z jednego przełącznika i działać 12 godzin bez opieki. | Studio fotograficzne lub premium klienci w ekosystemie Apple. |

### 5.3. Ekosystem sprzętu v2+: światła, przyciski, płatności i chmura

Gdy już masz czystą maszynę stanów w `src/domain/session.ts` (`idle`, `countdown`, `shutter_iris`, `capturing`, `printing`, `printed`) oraz lokalny serwer `axum` w Rust, podpinanie „prawdziwego hardware'u” okazuje się zaskakująco podobne do wołania webhooków!

1. **Oświetlenie zsynchronizowane z sesją (LED / Strobe):**
   - **WLED na ESP32 (najniższy próg wejścia dla web-deva):** wgrywasz darmowy firmware **WLED** na płytkę ESP32 (do budki bierz wersję z **Ethernetem**, np. `WT32-ETH01` lub `QuinLED-ESP32`, bo zatłoczone Wi-Fi na sali daje lagi!). WLED wystawia zwykłe **HTTP JSON API** — gdy nasz FSM przechodzi w `idle`, Rust wysyła `POST /json/state` z łagodną złotą poświatą *Editorial Atelier*; w `countdown` miga w rytm `4 · 3 · 2 · 1`; w `shutter_iris` daje pełne białe światło studyjne `5600K`!
   - **DMX512 / Art-Net / sACN:** jeśli kiedyś podłączysz duże lampy sceniczne lub błyskowe sterowane standardem estradowym DMX, ten sam ESP32 z WLED (albo konwerter USB-DMX) potrafi wypluwać sygnał DMX bezpośrednio z komunikatów sieciowych.

2. **Fizyczne przyciski (grzybek arcade, pedał nożny, czujnik ruchu):**
   - **Sposób najprostszy (zero kodu w Rust!):** podłączasz przycisk arcade do płytki **USB HID** (Arduino Pro Micro / Teensy / „zero-delay arcade encoder” za 30 zł). Dla komputera ten przycisk to zwykła klawiatura naciskająca np. `F5` albo `Spację` — łapiesz go w Vue zwykłym `window.addEventListener('keydown', ...)`.
   - **Sposób sieciowy:** przycisk podpięty do GPIO naszego ESP32 od świateł wysyła lokalny `POST http://<budka>:3000/api/trigger` (z tokenem) dokładnie tak samo jak pilot na telefonie!

3. **Płatności zbliżeniowe (budka samoobsługowa / galerie handlowe / eventy płatne):**
   - **Ścieżka vendingowa — Nayax VPOS Touch + MDB:** standard w automatach z kawą i budkach paszportowych. Terminal Nayax rozmawia po szynie **MDB (*Multi-Drop Bus*)**, którą konwerter **MDB-to-USB** (np. Qibixx) zamienia na zwykły wirtualny port szeregowy (`COM` / `/dev/ttyUSB0`). Rust wysyła kwotę i czeka na event `VEND_APPROVED`. *Uwaga z pola bitwy:* w instalacjach MDB głównym źródłem dziwnych restartów są **pętle mas (*ground loops*)** — używaj izolowanych zasilaczy i izolatora USB!
   - **Ścieżka nowoczesna (API-first) — Stripe Terminal (np. Reader S700 / WisePOS E):** idealna dla web-deva (normalne REST/SDK i Payment Intents, Apple Pay / Google Pay), bez lutowania i MDB, ale wymaga stabilnego internetu (np. własny modem LTE/5G w budce).

4. **Galeria QR, SMS i chmura (architektura *Offline-First Outbox*):**
   - **Złota zasada:** zdjęcie najpierw zawsze trafia na lokalny dysk i do drukarki. Dopiero w tle osobny worker w Rust (wzorzec **Outbox**) próbuje wysłać kopię na S3/Cloudflare R2 + wygenerować link QR lub wysłać SMS (Twilio/SMSAPI). Jeśli na sali padnie zasięg, budka działa dalej bez zająknięcia i dosypuje kolejkę po powrocie sieci — albo wystawia lokalną galerię przez własny hotspot Wi-Fi.

---

## 6. Mapa drogowa: od działającego MVP do produktu komercyjnego

| Faza | Cel i zakres | Zysk dla produktu |
| :--- | :--- | :--- |
| **Faza 0 (Teraz — Krok 7 / `ADR-0004`)** | Bezpośredni druk `DS-RX1` (`PrintTicket` `CUT_2INCH`, bez HFP), orkiestracja `digiCamControl` w trayu, autostart, pilot operatora QR+token + stoper + logi, ramki PNG `1240×1844`, build `.msi` `offlineInstaller`. | **ZERO-GUI** na weselu, zero ręcznego klikania, pierwsza wyeliminowana zależność zewnętrzna (`HotFolderPrint.exe`). |
| **Faza 1 (Refaktor HAL w Rust)** | Wydzielenie traitów `CameraDriver` i `PrinterDriver` w `src-tauri/src/hal/`, dodanie `MockCameraDriver` / `MockPrinterDriver`, wygenerowanie `THIRD_PARTY_LICENSES.txt` i podpisanie kodu `.msi` (Authenticode / Azure Trusted Signing). | Możliwość testów E2E bez fizycznego sprzętu + gotowość prawna i architektoniczna pod zewnętrzną dystrybucję. |
| **Faza 2 (Koniec zależności od `digiCamControl`)** | **Windows/macOS B2B:** cienki adapter **Canon EDSDK** (plug-and-play bez Zadiga) + opcjonalny podgląd **UVC 60 fps** (`getUserMedia` / `nokhwa`) dla nowszych aparatów z clean HDMI. | 100% samodzielny instalator komercyjny (bez BYOT i zewnętrznych narzędzi), błyskawiczny Live View. |
| **Faza 3 (Cross-Platform Linux Kiosk + Akcesoria)** | Dodanie `LibGPhoto2Driver` / `SonySdkDriver` + `CupsIppDriver` (crate `ipp` → CUPS + `gutenprint`), build `.AppImage` na **Intel N100 + `systemd` watchdog**, integracje v2+ (WLED/ESP32, HID, płatności, chmura offline-first). | Budka „appliancowa” odporna na Windows Update, tańsza w produkcji seryjnej i otwarta na rynek globalny. |

---

## 7. Źródła, repozytoria GitHub i lektury pogłębiające

### Dokumenty kotwiczące w naszym repozytorium
- [`GEMINI.md`](../GEMINI.md) — zamrożony stos MVP (`Snapshot v8`) i granice zatrzymania
- [`docs/STATUS.md`](./STATUS.md) — aktualny stan kroków 1–7 i zweryfikowane bramki testów
- [`docs/COMMERCIAL_EVALUATION.md`](./COMMERCIAL_EVALUATION.md) — analiza licencji (`MIT`/`Apache-2.0`/`OFL-1.1`/`MPL-2.0`, zakaz bundlowania `digiCamControl`/HFP, zakaz linkowania GPL)
- [`docs/OPERATOR_UX_AUDIT.md`](./OPERATOR_UX_AUDIT.md) — audyt użyteczności z perspektywy nietechnicznego operatora weselnego
- Decyzje architektoniczne: [`ADR-0001`](./adr/0001-mvp-windows-stack.md), [`ADR-0002`](./adr/0002-workflow-skills-and-roast.md), [`ADR-0003`](./adr/0003-hfp-v3-folders-and-zero-click-automation.md), [`ADR-0004`](./adr/0004-zero-gui-ds-rx1-frames-and-operator-pilot.md)

### Open-source fotobudki i aplikacje tetheringowe (GitHub / GitLab)
- **PhotoboothProject/photobooth** (PHP + JS + `gphoto2` / `digiCamControl` + CUPS): https://github.com/PhotoboothProject/photobooth
- **photobooth-app/photobooth-app** (Python + Vue 3, tryb dual-camera, modularne backendy): https://github.com/photobooth-app/photobooth-app
- **pibooth/pibooth** (Python + Pygame + `gphoto2` + CUPS, wzorcowy FSM): https://github.com/pibooth/pibooth
- **Darktable** (moduł tetheringu `camctl` nad `libgphoto2`): https://github.com/darktable-org/darktable
- **Entangle** (dedykowany tethering GTK + GStreamer + `libgphoto2`): https://gitlab.com/entangle/entangle
- **go2rtc** (niskoopóźnieniowy streaming wideo/Live View do przeglądarki): https://github.com/AlexxIT/go2rtc

### Biblioteki kamer, USB i wideo (C / Rust / SDK producentów)
- **libgphoto2** (standard open-source PTP/USB dla 2500+ aparatów, LGPL-2.1): https://github.com/gphoto/libgphoto2
- **gphoto2-rs** (bezpieczne wiązania Rust do `libgphoto2`): https://github.com/maxicarlos08/gphoto2-rs
- **nusb** (pure-Rust, async dostęp do USB, MIT/Apache-2.0): https://github.com/kevinmehall/nusb
- **rusb** (wrapper Rust na `libusb`): https://github.com/a1ien/rusb
- **nokhwa** (cross-platform UVC w Rust: V4L2 / MediaFoundation / AVFoundation): https://github.com/l1npengtul/nokhwa
- **Canon Developer Programme (EDSDK & CCAPI):** https://developers.canon-europe.com/
- **Nikon Imaging SDK:** https://sdk.nikonimaging.com/
- **Sony Camera Remote SDK (Windows / macOS / Linux + ARM):** https://support.d-imaging.sony.co.jp/app/sdk/en/

### Drukarki termosublimacyjne i crate'y Rust do druku
- **selphy_print (Solomon Peachy — backendy CUPS/Gutenprint dla DNP, Citizen, HiTi, Mitsubishi, Sinfonia, GPL):** `git://git.shaftnet.org/selphy_print.git` (strona projektu: https://www.peachyphotos.com/blog/stories/building-a-modern-gutenprint/)
- **windows-rs (`windows` crate Microsoftu — Win32 Print Spooler, `PrintTicket`, COM):** https://github.com/microsoft/windows-rs
- **ipp.rs** (pure-Rust klient Internet Printing Protocol RFC 8010/8011): https://github.com/ancwrd1/ipp.rs
- **rust-printers** (prosty cross-platform druk Winspool/CUPS): https://github.com/talesluna/rust-printers
- **winprint.rs** (przykład obsługi `PrintTicket` / `DEVMODE` i hooków nad `windows-rs`): https://github.com/ArcticLampyrid/winprint.rs

### Społeczność i praktyczne poradniki DIY / Kiosk
- **Hackaday / Hackaday.io** — logi konstrukcyjne fotobudek DSLR + Raspberry Pi + drukarki termosublimacyjne (zasilanie, obudowy, oświetlenie, kolejki CUPS): https://hackaday.io/ (szukaj: *Raspberry Pi DSLR Photobooth*)
- **Reddit (`r/photobooth`, `r/raspberry_pi`, `r/rust`)** — doświadczenia eventowe (wyższość DNP DS-RX1HS nad atramentówkami, dummy battery, konflikty `gvfsd-gphoto2`, Wayland/`labwc` na Pi 5, pułapki Windows Update)
- **WLED** (sterowanie LED po HTTP JSON / DMX z ESP32): https://github.com/Aircoookie/WLED
