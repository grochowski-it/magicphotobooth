# ADR-0003: Foldery DNP Hot Folder Print v3.4.60 (`s4x6` / `s6x2_2`) i zasada „Zero klikania”

- **Status:** Accepted
- **Data:** 2026-12-19
- **Kontekst:** Instalacja oficjalnego `DNP Hot Folder Print v3.4.60` (przepisany na .NET 8) wykazała zmianę nazw katalogów monitorowanych względem starszej wersji v2.x opisanej w `ADR-0001` (`Snapshot v8`). Dodatkowo operator na sali weselnej nie ma ekranu na drukarce i nie może ręcznie przeklikiwać zewnętrznych programów (`HotFolderPrint.exe`, `CameraControl.exe`).

## Decyzje

1. **Aktualizacja domyślnych folderów HFP na standard v3.4.60 (zatwierdzone odstępstwo od `Snapshot v8`):**
   - Scenariusz 1 (`10×15` portret, bez cięcia): **`C:\DNP\HotFolderPrint\Prints\s4x6`** (zamiast `4x6 Default`).
   - Scenariusz 2 (`5×15` dwa paski z 1 pełnego arkusza `1240×1844`, `CutterMode: 120`): **`C:\DNP\HotFolderPrint\Prints\s6x2_2`** (zamiast `2x6 Default (DriverCut)`). Folder `s2x6` wymaga 2 oddzielnych plików i czeka 30 s (`MultiCutTimeout`), więc właściwym folderem dla naszego arkusza `1240×1844` jest `s6x2_2`.
2. **Automatyzacja startu usług towarzyszących („Zero klikania”):**
   - Aplikacja MagicPhotobooth przy uruchomieniu ma sama wykrywać i uruchamiać w tle (zminimalizowane) procesy `HotFolderPrint.exe` oraz `CameraControl.exe` (jeśli są zainstalowane, a nie działają), minimalizować okna `digiCamControl` (`/?CMD=All_Minimize`) oraz programowo konfigurować parametry aparatu dostępne przez API `digiCamControl` (np. jakość JPEG, wyłączenie uśpienia / keep-alive).
   - Ścieżki HFP operatora zapisane w `localStorage` są wstrzykiwane do backendu Rust przed pierwszym odczytem statusu (`hydrateBackendFolders`).

## Konsekwencje
- Utrzymujemy 100% zgodność z formatem arkusza `1240 × 1844 px @ 300 DPI` oraz `SAFE_MARGIN = 36 px` (w `PrintSizesWindows.json` HFP v3.4.60 ma `PrintWidth: 1844, PrintHeight: 1240`, `ImageLayout` z ~20 px overbleed).
- Operator uruchamia wyłącznie **MagicPhotobooth** — bez ręcznego odpalania HFP ani `digiCamControl`.
