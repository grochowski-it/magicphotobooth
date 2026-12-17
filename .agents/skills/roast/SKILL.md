---
name: roast
description: >-
  Lightweight MVP audit triggered when the user says "roast" or at the 23:30 sleep checkpoint.
  Checks recent steps against the frozen Snapshot v8 MVP scope, karpathy-guidelines, and lean-build,
  then appends dated bullet points to docs/roast-log.md.
---

# Roast — Lightweight MVP Scope & Discipline Audit

Use this skill when the user invokes `roast` (or during the `23:30` daily stop checkpoint).

## Audit Checklist

Inspect the latest changes (`git status`, `git diff`, recent commits, and `history.md` / `docs/STATUS.md`) against:

1. **Frozen MVP Scope (`Snapshot v8`)**:
   - Did we drift into post-MVP features (custom frames/overlays editor, slideshow, consumables dashboard, splash screen/themes, WebRTC, auto-calibration, or Docker/WSL2)?
   - Are we using the exact frozen stack (`Tauri 2.0`, `Vue 3`, `TypeScript`, `Tailwind v4`, `shadcn-vue`, `digiCamControl :5513`, `DNP Hot Folder Print`, `axum :3000`)?
2. **Karpathy & Lean-Build Principles**:
   - Did we overcomplicate abstractions, duplicate logic, or touch unrelated files?
   - Is `src/domain/` pure TypeScript with zero `vue` or `@tauri-apps/api` imports?
   - Is Rust production code free of `.unwrap()` and blocking I/O on the async executor?
3. **Workflow & Verification Hygiene**:
   - Were `pnpm exec vue-tsc --noEmit` / `cargo check` / tests actually run after the last edit?
   - Are `history.md` and `docs/STATUS.md` up to date?
   - Are we respecting the sleep/time budget (`23:30` stop, Saturday `12:00` hard deadline)?

## Output Format

1. Keep the roast sharp, constructive, and concise (3–6 bullet points max — no fluff).
2. Append a dated entry to `docs/roast-log.md` under `## Entries`:
   ```markdown
   ### YYYY-MM-DD HH:MM
   - **[Scope / Overengineering / Hygiene]:** Short observation + concrete corrective action.
   ```
3. Report the summary and corrective action directly to the user so they can reply `TAK` or `POPRAW`.
