# AGENTS.md — Role agentów i protokół handoff offline

## 1. Role w projekcie

### Main Implementer (Główny Implementer)
- **Zakres:** realizacja kroków MVP (`.agents/rules/*`, `src/`, `src-tauri/`), weryfikacja (`pnpm exec vue-tsc --noEmit`, `cargo check`, testy), aktualizacja `history.md` i `docs/STATUS.md` po każdym kamieniu milowym.
- **Zasady:** ścisłe trzymanie się `Snapshot v8`, `karpathy-guidelines` oraz `lean-build`. Zatrzymuje się wyłącznie na progu ADR, akcji sprzętowej (`[WYMAGANA AKCJA FIZYCZNA]`) lub rozbieżności względem `Snapshot v8`.

### PR Reviewer (Dedykowany Recenzent PR / Gałęzi)
- **Skill:** `.agents/skills/pr-reviewer/SKILL.md` (wspierany przez `code-review` / `caveman-review`).
- **Kiedy uruchamiać:** obowiązkowo przed każdym `git push`, utworzeniem PR (`gh pr create`) lub scaleniem gałęzi (`merge`).
- **Zakres audytu:**
  1. Zgodność diffu (`git diff` / `gh pr view` / `gh pr diff`) z zamrożonym zakresem MVP `Snapshot v8`.
  2. Tauri 2.0 `capabilities` ACL, asynchroniczne I/O (`spawn_blocking` / `tokio::fs`), **zero `.unwrap()`** w ścieżkach produkcyjnych Rust, `tokio::sync::Mutex` przez `.await`.
  3. Czystość `src/domain/` (brak importów `vue`, `pinia`, `@tauri-apps/api`) oraz `pnpm exec vue-tsc --noEmit`.
  4. Aktualność `history.md` oraz `docs/STATUS.md`.
  5. Zweryfikowane wyniki testów i kompilacji po ostatniej edycji.
- **Werdykt:** wyłącznie `APPROVE` albo `REQUEST CHANGES` z konkretnymi uwagami `plik:linia`.

### DevOps / Release & Hardware Operator Bridge
- **Zakres:** budowa sidecara NativeAOT (`pnpm run build:camera` + bramka Zero-LGPL) i instalatora `.msi` (`offlineInstaller`, WiX `installer-hooks.wxs`) na natywnym Windows 11, higiena lokalnych commitów Git (Conventional Commits, zakaz operacji destrukcyjnych), uruchamianie procedury `.agents/skills/hardware-handoff/SKILL.md` przy testach z Canon EOS 1300D (sidecar WPD `:5513` wg `ADR-0005`), DNP DS-RX1HS (bezpośredni druk ZERO-GUI `TFSM+0x78` wg `ADR-0004`) i kalibracji stoperem.
- **Operacje zdalne (`git push`, `gh`):** wyłącznie po jawnym potwierdzeniu użytkownika i po werdykcie `APPROVE` od **PR Reviewer**.

---

## 2. Protokół przejęcia pracy offline (Lokalne LLM: Ollama / LM Studio)

Aby dowolny lokalny model AI (bez dostępu do chmury i bez historii czatu Antigravity) mógł natychmiast kontynuować pracę:

1. **Przeczytaj najpierw [`GEMINI.md`](./GEMINI.md)** — zasady współpracy (**Darek**, zero przeprosin, ostrzeganie przed ruchem sprzętu), aktualny stack (`ADR-0001`–`ADR-0005`) i granice zatrzymania.
2. **Przeczytaj [`docs/SESSION_HANDOFF.md`](./docs/SESSION_HANDOFF.md)** (pełny handoff stanu `08ae2ac`, lista subagentów, odkrycia sprzętowe `ADR-0005` WPD / `DS-RX1 TFSM+0x78` i zmienne MSVC) oraz [`docs/CLOUD_VM_HANDOFF.md`](./docs/CLOUD_VM_HANDOFF.md) (jeśli pracujesz bez sprzętu).
3. **Przeczytaj [`history.md`](./history.md)** — sekcję `## Aktualny punkt stopu` oraz ostatnie 3–5 mikro-raportów (każdy ma 4–6 linijek: co zrobiono, zmienione pliki, wynik weryfikacji, następny krok).
4. **Przeczytaj [`docs/STATUS.md`](./docs/STATUS.md)** oraz właściwy **`docs/adr/*.md`** dla bieżącego etapu (`0001`–`0005`).
5. **Sprawdź stan repozytorium:** `git status` oraz `git log -n 5 --oneline`.
6. **Kontynuuj w trybie `TAK / POPRAW`:** wykonaj jeden spójny krok, uruchom weryfikację (`pnpm exec vue-tsc --noEmit` / `cargo check`), zaktualizuj `history.md` (4–6 linijek po polsku) oraz `docs/STATUS.md`, a następnie zrób lokalny commit.
