---
name: pr-reviewer
description: >-
  Dedicated PR Reviewer workflow triggered before merging branches, creating PRs, or running git push.
  Audits diffs via git diff / gh pr view / gh pr diff against Snapshot v8 MVP scope, Tauri 2.0 safety,
  pure TypeScript domain boundaries, updated history.md & docs/STATUS.md, and verified checks.
---

# PR Reviewer — Pre-Merge & Pre-Push Gate

Invoke this skill in a dedicated **PR Reviewer** role (or subagent) before any `git push`, `gh pr create`, `gh pr merge`, or branch integration. Follow `code-review` and `caveman-review` conventions: terse, one line per finding with `file:line`, problem, and concrete fix.

## 1. Gather the Diff & Context

Run read-only inspection commands:
- Local branch / working diff: `git status`, `git diff`, `git log -n 5 --oneline`
- Open PR (if reviewing a GitHub PR): `gh pr view <number>` and `gh pr diff <number>` (only when explicitly checking a PR).

## 2. Five-Point Audit Gate

Check every changed file against these 5 axes:

### (a) Frozen `Snapshot v8` MVP Scope
- Changes strictly serve the 7-step MVP (`digiCamControl :5513`, `DNP HFP` `4x6 Default` / `2x6 Default (DriverCut)`, `axum :3000` LAN trigger, `1240 x 1844 px` compositor, `opóźnienie odliczania (ms)` calibration, `.msi` `offlineInstaller`).
- Flag any unrequested post-MVP scope creep (custom frame editors, slideshows, themes, Docker/WSL2).

### (b) Rust & Tauri 2.0 Safety
- Exclusively Tauri 2.0 APIs (`capabilities` ACL in `src-tauri/capabilities/`).
- All I/O (`reqwest`, `std::fs` via `tokio::fs` or `tauri::async_runtime::spawn_blocking`) is async / non-blocking.
- Commands return `Result<T, E>` where `E: serde::Serialize`.
- **Zero `.unwrap()`** (or `.expect()` without invariant proof) in Rust production paths.
- `tokio::sync::Mutex` used when holding locks across `.await` points.

### (c) TypeScript & Pure Domain Separation
- `tsconfig` strictness (`strict: true`, no `any`, discriminated unions, explicit error handling).
- `src/domain/` contains **zero** imports from `vue`, `pinia`, or `@tauri-apps/api`.
- Pinia uses Setup Stores (`defineStore(id, () => ...)`) and callers destructure with `storeToRefs()`.
- `.vue` components stay thin and delegate business/state logic to domain/stores.
- `pnpm exec vue-tsc --noEmit` passes cleanly.

### (d) Documentation & Handoff Sync
- `history.md` contains an up-to-date 4–6 line Polish micro-report and current `## Aktualny punkt stopu`.
- `docs/STATUS.md` accurately reflects completed/remaining MVP steps.
- Any architectural change has a corresponding `docs/adr/XXXX-*.md` file.

### (e) Verified Test & Build Evidence
- Confirm actual post-edit output was observed for `pnpm exec vue-tsc --noEmit`, `cargo check` / `cargo test`, and unit tests. Reject claims without fresh verification output.

## 3. Verdict Format

End the review with a clear verdict:
- **APPROVE** — No blocking findings. Safe to commit / await user confirmation for `git push` or `gh` PR action.
- **REQUEST CHANGES** — List blocking findings (`[BLOCKER] file:line — issue -> fix`) and non-blocking notes (`[NIT] ...`). Never push or merge until resolved.
