---
trigger: always_on
description: Incremental TAK/POPRAW workflow, karpathy/lean-build discipline, history.md micro-reports, ZAPIS protocol, and stop boundaries.
---

# Workflow, Scope & Safety Rules

1. **Engineering Discipline**:
   - Strictly follow `karpathy-guidelines` and `lean-build`: minimal surgical diffs, reuse existing helpers, zero speculative abstractions, zero post-MVP scope creep.
   - Use the incremental **`TAK / POPRAW`** workflow: present small, verifiable steps and wait for `TAK` (proceed) or `POPRAW` (fix) at milestone checkpoints.

2. **Mandatory `history.md` Micro-Reports**:
   - After every completed feature or milestone, update **`history.md`**:
     - Update `## Aktualny punkt stopu` at the top.
     - Append a concise **4–6 line Polish micro-report** (what changed, files touched, verification run, next step) so any offline local LLM (Ollama / LM Studio) can immediately resume from `GEMINI.md` + `history.md`.

3. **Emergency `ZAPIS` Protocol (80% Context / Yellow Warning)**:
   - When the user enters **`ZAPIS`** (or context hits 80%):
     1. Stop making code changes and do not start new tests.
     2. Immediately update `docs/STATUS.md` and `history.md` (what works, file currently being edited, one concrete next step).
     3. Record any new architectural decision in `docs/adr/` if one was made.
     4. Reply with a stop-point summary in **max 5 lines**.

4. **When to Stop and Ask the Developer**:
   - Proceed autonomously within the frozen `Snapshot v8` plan. Stop and ask the developer **ONLY** when:
     - **(a)** A new architectural decision (**ADR**) is needed.
     - **(b)** A **physical hardware / OS / installer action** is required (use `.agents/skills/hardware-handoff/SKILL.md`, mark `[WYMAGANA AKCJA FIZYCZNA]`, and wait for `GOTOWE`).
     - **(c)** Something **diverges from `Snapshot v8`** (new dependency, changed port/folder, scope question).
