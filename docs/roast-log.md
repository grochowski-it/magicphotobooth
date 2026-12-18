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

### 2026-12-18 02:35
- **[Time / Sleep Fuse]:** Jest `02:35` — 3 godziny po twardym bezpieczniku snu `23:30` z czwartku 17.12, mimo że Kroki 3 i 4 były gotowe i zacommitowane już o `21:38`. **Akcja:** STOP na dziś natychmiast po tym audycie i sen (min. 6–7 h), żeby w piątek rano na świeżo dowieźć Krok 5 i Krok 6.
- **[Overengineering / Design Churn]:** W poprzednim roaście (`19:55`) ogłoszono koniec polerowania SVG, a mimo to dołożono `pencilplaybook` i zrobiono kolejną pełną przebudowę 5 makiet (`093322f`). Rewizja *Editorial Atelier* realnie odchudziła zakres (usunięto slot `2×2` i konflikt `X/✓`), ale opóźniła Krok 5. **Akcja:** Twarde zero dalszych edycji w `docs/design/wireframes/*.svg` do końca MVP — resztę UI budujemy wyłącznie w żywym Vue (`Krok 6`).
- **[Hardware Risk / Krok 1]:** Backend Rust (`camera.rs`, `printer.rs`, `remote.rs :3000`) jest gotowy i przetestowany na mockach (`10/10`), ale fizyczny Canon EOS 1300D (`digiCamControl :5513`) i `DNP Hot Folder Print` nadal nie zostały sprawdzone na żywym sprzęcie. **Akcja:** W piątek rano jako pierwszy krok równolegle do Kroku 5 wykonać fizyczny handoff z `.agents/skills/hardware-handoff/SKILL.md`, zanim wejdziemy w Krok 6.
- **[Architecture / Hygiene — Pass]:** Zrealizowany kod Kroków 3 i 4 spełnia wszystkie bramki `Snapshot v8` (zero `.unwrap()` w Rust, zero `std::sync::Mutex` przez `.await`, czysta granica `src/domain/`, `.msi` + `offlineInstaller`, `10/10` testów Rust, zielone `vue-tsc`/`vite build`, czysty git + tag `snapshot-krok4-2026-12-18`). **Akcja:** Utrzymać tę dyscyplinę i nie rozszerzać zakresu poza rdzeń `Start -> Ujęcia -> Kompozytor -> Druk HFP` w Kroku 5.
