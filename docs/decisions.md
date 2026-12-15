# Architecture & Implementation Decisions

- **Static JSON imports for i18n (`core/src/i18n/index.ts`):** Import locale JSON files statically with `with { type: "json" }` instead of `node:fs` so `@niloofar/core` remains 100% pure and runs identically in Node.js and Cloudflare Workers.
- **Scoped i18n key-parity rule:** Shared keys live in all three locales (`en`, `fgl`, `fa`), `cli.*` keys live in `en` + `fgl`, and `tg.*` keys live in `en` + `fa`. This matches `PLAN.md` §6 without forcing CLI-only prompts into Telegram or vice versa.
- **Workspace source exports in M1:** `@niloofar/core` exposes `./src/index.ts` directly in `exports` so `tsc --noEmit`, `eslint`, and `vitest` work across workspace packages without requiring a pre-build step.
- **TypeScript `^5.9.3`:** Pinned TypeScript 5.9 instead of 7.0 preview because `typescript-eslint@8.x` supports `>=4.8.4 <6.1.0`.
- **Keep AI Studio root template intact:** Kept `src/`, `index.html`, `vite.config.ts`, and existing root dependencies untouched while adding pnpm workspace configs and scripts so the workspace builds cleanly in both environments.
