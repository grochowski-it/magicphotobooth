---
trigger: always_on
description: Git commit discipline, destructive command ban, explicit confirmation for push/gh, and mandatory PR Reviewer gate.
---

# Git & GitHub Workflow Rules

1. **Conventional Commits & Cadence**:
   - Use Conventional Commits: `feat:`, `fix:`, `docs:`, `chore:` (plus `refactor:`, `test:` when appropriate).
   - Make **frequent local commits**: commit after every completed milestone/feature and **always before `23:30`** daily stop.

2. **Strict Ban on Destructive Git Commands**:
   - **NEVER** run `git push --force` / `-f`, `git reset --hard`, `git clean -fd`, `git checkout -- .`, or `git branch -D` unless explicitly instructed by the user for a specific recovery.

3. **Remote Operations Require Explicit User Confirmation**:
   - **`git push` and all `gh` commands** (`gh pr create`, `gh pr merge`, `gh issue ...`, etc.) may ONLY be executed after **explicit user confirmation** in the conversation.

4. **Mandatory `PR Reviewer` Gate Before PR or Merge**:
   - Before pushing a branch, opening a PR, or merging, run the dedicated **`PR Reviewer`** workflow (`.agents/skills/pr-reviewer/SKILL.md`).
   - Do not proceed with PR creation/merge until `PR Reviewer` returns `APPROVE`.
