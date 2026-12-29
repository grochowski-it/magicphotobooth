---
trigger: always_on
description: Strict TypeScript, pure functional domain logic, Pinia Setup Stores, and thin Vue 3 components.
---

# TypeScript, Functional Domain & Vue 3 Rules

1. **Strict TypeScript**:
   - `tsconfig.json` must keep `"strict": true`.
   - Zero `any` (use `unknown` + narrowing or explicit types).
   - Model finite states and session transitions with **discriminated unions** (e.g. `type SessionState = { kind: 'idle' } | ...`).
   - Model fallible domain operations with an explicit `Result<T, E>` union (`{ ok: true; value: T } | { ok: false; error: E }`) rather than throwing untyped exceptions.

2. **Pure `src/domain/` Layer**:
   - Keep pure business logic, compositor geometry (`1844 × 1240 px` for `photo_4x6` landscape, `1240 × 1844 px` for `strips_2x6` with `OUTER_BLEED = 24 px`, `VISIBLE_MARGIN = 32 px`, `SAFE_MARGIN = 56 px`, `STRIP_GAP = 20 px`, slots `532×418`, 3 vertical alignments `top`/`center`/`bottom`, `+596 px` right shift), and session state transitions inside `src/domain/`.
   - **`src/domain/` MUST NOT import `vue`, `pinia`, or `@tauri-apps/api`** (keep it 100% deterministic and unit-testable in Node/Vitest without Tauri or DOM mocks where pure, or isolate Canvas/ImageData adapters cleanly).
   - Prefer immutable data transforms and pure functions over mutating shared objects.

3. **Pinia Setup Stores Only**:
   - Use **Setup Stores** (`defineStore('name', () => { ... })`) exclusively — no Options API stores.
   - Always destructure reactive state and getters in components using **`storeToRefs(store)`**; destructure actions directly from `store`.
   - Isolate Tauri `invoke` / event calls into dedicated service/adapter modules (e.g. `src/services/`), called by stores — never directly inside `.vue` components.

4. **Thin `.vue` Components & Styling**:
   - Components in `src/components/` and `src/views/` stay thin: presentation, user input wiring, and `shadcn-vue` (`Reka UI v2`) + Tailwind CSS v4 classes.
   - Translate Inkscape `Plain SVG` mockups cleanly into Tailwind + `shadcn-vue` components.

5. **Mandatory Verification Gate**:
   - Run **`pnpm exec vue-tsc --noEmit`** after TypeScript/Vue edits and verify zero errors before claiming completion.
