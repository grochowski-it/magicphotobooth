# ADR-0002: Organizacja pracy z AI, styl funkcyjny, Inkscape Plain SVG, `roast` i `PR Reviewer`

- **Status:** Accepted
- **Data:** 2026-12-17
- **Kontekst:** Potrzeba szybkiej, bezbłędnej realizacji MVP w 42 h przy ograniczonym budżecie kontekstu/tokenów oraz możliwości płynnego przejęcia pracy przez lokalny model LLM offline (Ollama / LM Studio).

## Decyzje

1. **Architektura kodu (funkcyjny TS/Vue + bezpieczny Rust):**
   - `src/domain/` zawiera wyłącznie czyste funkcje domenowe (maszyna stanów sesji, geometria kompozytora `1240 x 1844 px`, `Result<T, E>`, unie dyskryminowane) bez importów `vue`, `pinia` ani `@tauri-apps/api`.
   - Zarządzanie stanem UI wyłącznie przez **Pinia Setup Stores** + `storeToRefs()` w cienkich komponentach `.vue`.
   - Obowiązkowa bramka typów `pnpm exec vue-tsc --noEmit` po zmianach we frontendzie.

2. **Makiety UI w Inkscape (`Plain SVG`) -> `shadcn-vue` + Tailwind CSS v4:**
   - Makiety ekranów projektowane są w Inkscape i eksportowane jako **`Plain SVG`** (z opcjonalnym PNG do podglądu), a następnie przekładane na komponenty `shadcn-vue` (`Reka UI v2`) i klasy Tailwind v4.

3. **Higiena kontekstu, `history.md` i protokół `ZAPIS`:**
   - Tryb przyrostowy `TAK / POPRAW` zgodny z `karpathy-guidelines` oraz `lean-build`.
   - Po każdym kamieniu milowym aktualizowane są `history.md` (zwięzły mikro-raport 4–6 linijek po polsku + `## Aktualny punkt stopu`) oraz `docs/STATUS.md`.
   - Przy 80% okna kontekstu uruchamiany jest protokół `ZAPIS` (stop edycji, zapis stanu do `docs/STATUS.md` i `history.md`, podsumowanie max 5 linijek).

4. **Audyt `roast` oraz dedykowana rola `PR Reviewer`:**
   - Komenda `roast` (`.agents/skills/roast/SKILL.md`) weryfikuje ostatnie kroki pod kątem dryfu poza MVP `Snapshot v8` i dopisuje wpis do `docs/roast-log.md`.
   - Przed każdym `git push`, utworzeniem PR lub scaleniem gałęzi uruchamiany jest dedykowany agent **`PR Reviewer`** (`.agents/skills/pr-reviewer/SKILL.md`). Operacje `git push` i `gh` wymagają jawnego potwierdzenia użytkownika.
   - Zamiast ciężkiego `graphify` projekt opiera się na lekkich plikach kotwiczących (`GEMINI.md`, `AGENTS.md`, `history.md`, `.agents/rules/*`, `docs/STATUS.md`, `docs/adr/*`).

## Konsekwencje
- Pełna przenośność kontekstu między sesjami Antigravity i modelami lokalnymi offline bez utraty ciągłości.
- Stała kontrola zakresu MVP i dyscyplina czasowa (bezpieczniki snu o `23:30`).
