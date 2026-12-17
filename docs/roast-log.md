# Roast Log — Audyt zakresu MVP i dyscypliny pracy

Dziennik wpisów generowanych przez skill [`roast`](../.agents/skills/roast/SKILL.md) na komendę `roast` oraz podczas wieczornych checkpointów (`23:30`).

## Entries

<!-- Nowe wpisy dopisywać poniżej w formacie:
### YYYY-MM-DD HH:MM
- **[Scope / Overengineering / Hygiene]:** Krótka obserwacja + konkretna akcja naprawcza.
-->

### 2026-12-17 19:55
- **[Time / Execution]:** Minęło prawie 1,5 h z wieczornego okna (do `23:30` zostało ~3,5 h), a w repo nie ma jeszcze ani linii kodu w `src/` / `src-tauri/`. **Akcja:** Zamrozić dyskusje i natychmiast uruchomić Krok 3 (inicjalizacja Tauri 2.0 + Vue 3).
- **[Overengineering]:** `docs/design/` urosło do ~61,5 KB (`UI_SPEC.md` 15,5 KB + 5 makiet SVG po 3 iteracjach), zanim w ogóle powstał `package.json`. **Akcja:** Koniec z polerowaniem makiet SVG — dalsze dopieszczanie UI robimy już w żywym Vue w Kroku 6.
- **[Scope Creep Risk]:** Do specyfikacji UI weszły rozbudowane funkcje ze starych szkiców (`X / ✓` per kafel, ponawianie pojedynczego kafelka, slot 2x2 ramek), które komplikują Krok 5 ponad rdzeń `Snapshot v8`. **Akcja:** W Kroku 5 najpierw dowożimy najprostszą ścieżkę `Start -> Ujęcia -> Druk HFP`, a powtórki pojedynczych kafelków dokładamy dopiero po działającym wydruku.
- **[Hygiene / Git]:** Nadal zero lokalnych commitów (`git status` ma same `??` nieśledzone pliki) mimo ukończonego Kroku 2 i zmian w `docs/`. **Akcja:** Zrobić natychmiastowy lokalny commit przed odpaleniem generatora Tauri w Kroku 3.
