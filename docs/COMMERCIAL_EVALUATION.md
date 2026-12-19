# Wytyczne ewaluacji licencyjnej i komercjalizacji — MagicPhotobooth

> **Cel dokumentu:** Zapis długofalowych wytycznych licencyjnych i architektonicznych na potrzeby przyszłej ewaluacji produktu (przejście z własnej fotobudki eventowej na komercyjny produkt dystrybuowany klientom zewnętrznym).  
> **Stan bazowy audytu:** `2026-12-19` (MVP `Snapshot v8`). Analiza techniczno-licencyjna (nie stanowi formalnej porady prawnej).

---

## 1. Stan obecny (MVP i własne eventy komercyjne)

- **Własne imprezy komercyjne:** obecny stos (`Tauri 2.0` + `Vue 3` + `Rust` + `digiCamControl :5513` + `DNP Hot Folder Print` + sterownik `DNP DS-RX1HS`) może być **legalnie i bezpłatnie** używany do obsługi komercyjnych eventów przez właściciela sprzętu.
- **Twarda zasada pakowania `.msi`:** do instalatora MagicPhotobooth `.msi` **nie wolno** bundlować ani re-hostować instalatorów/binarek **`digiCamControl`** (mimo MIT w kodzie rdzenia paczka zawiera własnościowe `Canon EDSDK.dll`, `ngrok.exe` oraz komponenty `LGPL`/`GPL`) ani **`DNP Hot Folder Print` / sterownika DNP** (własnościowe EULA DNP). W modelu MVP oba narzędzia instaluje operator oddzielnie z oficjalnych źródeł.
- **Microsoft Edge WebView2 (`offlineInstaller`):** Microsoft pozwala na bundlowanie `Evergreen Standalone / Offline Installer` w komercyjnym `.msi` pod warunkiem zachowania not copyright, braku odsprzedaży WebView2 jako osobnego produktu i uwzględnienia telemetrii MS w polityce prywatności.

---

## 2. Obowiązki licencyjne przed pierwszą zewnętrzną dystrybucją

Przed wydaniem binarki osobom trzecim należy wygenerować i dołączyć plik **`THIRD_PARTY_LICENSES.txt`** (np. przez `cargo-about` / `cargo-license` + `pnpm licenses list`), obejmujący:

1. **MIT / Apache-2.0 / ISC:** pełny rdzeń Vue 3, Pinia, Reka UI, `shadcn-vue`, `@lucide/vue`, Tailwind CSS v4, Tauri 2.0, `axum`, `tokio`, `reqwest`, `serde`, `thiserror`, `base64`, `uuid`.
2. **SIL OFL 1.1 (`@fontsource/lora`):** dozwolone bundlowanie w płatnej aplikacji; zakaz sprzedaży samego fontu osobno, obowiązek dołączenia oryginalnej noty copyright + tekstu `OFL-1.1`, zakaz użycia nazwy zastrzeżonej (*Reserved Font Name*) „Lora” po modyfikacji plików fontu.
3. **MPL-2.0 (zależności przechodnie Rust: `cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`):** statyczne linkowanie nie infekuje własnego kodu; wymaga dołączenia tekstu MPL-2.0 oraz linku/oferty kodu źródłowego tych crate’ów.
4. **Zero zależności GPL/AGPL/LGPL** w wynikowym bundlu frontendu i binarium Rust (dla `r-efi` wybieramy gałąź `MIT OR Apache-2.0`).

---

## 3. Mapa drogowa uniezależnienia się od zewnętrznych narzędzi (komercjalizacja produktu)

### Faza 1 — Usunięcie `DNP Hot Folder Print` (najwyższy zwrot z inwestycji)
- **Docelowy zamiennik:** bezpośredni druk przez **Win32 GDI / Print Spooler** z użyciem oficjalnego crate’u Microsoftu **`windows` (`MIT OR Apache-2.0`)** (alternatywnie `winprint` na `BSD-3-Clause` po weryfikacji obsługi prywatnych pól `DEVMODE`).
- **Mechanizm cięcia `2×6` bez HFP:** drukowanie wprost na zainstalowany sterownik Windows `DNP DS-RX1HS` (`OpenPrinterW` → `DocumentPropertiesW` / `DEVMODE` → `CreateDCW` → `StartDocW` → `StretchDIBits`), z dwiema kolejkami Windows (`4x6` i `2x6 Cut` z włączonym `2 inch cut`) lub zapisem bloku `DEVMODE`.
- **Czego unikać:** `gutenprint` / `selphy_print` (**GPL-2.0** — wirusowy copyleft).

### Faza 2 — Usunięcie `digiCamControl` (tethering aparatów)
- **Ścieżka A (Plug-and-Play Windows dla klientów B2B):** rejestracja w **Canon Developer Programme Europe** i własny cienki adapter **Canon EDSDK** w Rust/FFI (działa na standardowych sterownikach Windows bez podmiany WinUSB; uwaga: `EDSDK.dll` nie może trafić do publicznego repozytorium).
- **Ścieżka B (100% permissive open-source, `MIT OR Apache-2.0`):** własny lekki moduł Canon PTP nad **`nusb`** (zamiast `rusb`/`libusb` na `LGPL-2.1` i zamiast `libgphoto2` na `LGPL-2.1`). Wymaga jednak jednorazowej konfiguracji sterownika WinUSB (np. Zadig) na docelowym Windows.
- **Model przejściowy przed Fazą 2:** wsparcie `digiCamControl :5513` wyłącznie jako opcjonalnego zewnętrznego backendu *Bring Your Own Tool* (BYOT), instalowanego samodzielnie przez użytkownika.

---

## 4. Kryteria ewaluacji przed decyzją o komercjalizacji

1. **Test niezawodności eventowej:** min. 3 pełne imprezy bez zawieszenia USB, bez utraty wydruku i bez ręcznego restartu aplikacji.
2. **Automatyzacja druku (Faza 1):** usunięcie ręcznej konfiguracji folderów HFP po stronie klienta.
3. **Higiena prawna:** wygenerowany `THIRD_PARTY_LICENSES.txt`, podpis kodu Windows (Authenticode / Azure Trusted Signing) usuwający ostrzeżenia SmartScreen dla `.msi` oraz polityka prywatności (WebView2).


## 5. TODO — Przyszłe skille do ewaluacji i rozwoju produktu

### Skill: `visual-callout-explainer` (omawianie problemów na obrazku ze strzałkami)
- **Cel:** Zamiast tłumaczyć błędy UX/UI, ergonomii dotyku lub założeń ścianą tekstu, agent renderuje żywy ekran (np. przez Playwright MCP) albo makietę SVG, nakłada czytelne strzałki/ramki z numeracją (SVG overlay) i osadza gotowy obraz w panelu podglądu Antigravity (Artifact).
- **Kiedy używać:** Ewaluacja produktu, przeglądy UX/UI z operatorem, tłumaczenie różnic między ekranem a fizycznym sprzętem (np. kadrowanie, lustrzane odbicie Live View, ślepe zaułki nawigacji).
- **Status:** TODO do stworzenia i zrefinowania po MVP (w przyszłości również do sprawdzenia, czy istnieje gotowy odpowiednik w ekosystemie skilli).

### Pomysły produktowe zapisane po testach MVP (v0.2 / ewaluacja)
- **Tryb samoobsługowy dla gości (przełącznik w panelu operatora):** możliwość oddania gościom prostego dotyku (Start / Powtórz / Drukuj) na dużych imprezach przy zachowaniu nadrzędnego pilota operatora (uwaga z audytu `non-technical-operator`).
- **Dynamiczny efekt *Glow / Glass* z kolorów ramki weselnej:** odczyt dominującej palety z wgranej przez operatora ramki PNG (np. fioletowa lawenda + biel) i subtelne rozświetlenie okolic zdjęć oraz efekt lekkiego szkła (*glass*) na elementach UI bez łamania bazowego motywu *Editorial Atelier*.
