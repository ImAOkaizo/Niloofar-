# Architecture & Implementation Decisions

- **Static JSON imports for i18n (`core/src/i18n/index.ts`):** Import locale JSON files statically with `with { type: "json" }` instead of `node:fs` so `@niloofar/core` remains 100% pure and runs identically in Node.js and Cloudflare Workers.
- **Scoped i18n key-parity rule:** Shared keys live in all three locales (`en`, `fgl`, `fa`), `cli.*` keys live in `en` + `fgl`, and `tg.*` keys live in `en` + `fa`. This matches `PLAN.md` §6 without forcing CLI-only prompts into Telegram or vice versa.
- **Workspace source exports in M1:** `@niloofar/core` exposes `./src/index.ts` directly in `exports` so `tsc --noEmit`, `eslint`, and `vitest` work across workspace packages without requiring a pre-build step.
- **TypeScript `^5.9.3`:** Pinned TypeScript 5.9 instead of 7.0 preview because `typescript-eslint@8.x` supports `>=4.8.4 <6.1.0`.
- **Keep AI Studio root template intact:** Kept `src/`, `index.html`, `vite.config.ts`, and existing root dependencies untouched while adding pnpm workspace configs and scripts so the workspace builds cleanly in both environments.
- **Unquoted 3-token dates for `-date`/`-d`:** `parseFlags` joins up to 3 consecutive unquoted numeric tokens after `-date`/`-d` so `/set rem -date 1405 09 24` works verbatim alongside quoted or slash/dash dates without relaxing single-value semantics for other flags.
- **Timezone conversion with `Intl.DateTimeFormat`:** Used two-pass `Intl.DateTimeFormat` (`hourCycle: "h23"`) offset refinement for local↔UTC conversion so `core` stays free of extra timezone dependencies and handles historical DST transitions cleanly.
- **Command surface filtering in registry:** `CommandDefinition.surfaces` separates `cli` vs `telegram` visibility (e.g. `/start` is Telegram-only) while sharing one registry for parser, `/help`, and Telegram menu generation.
- **Pending reminders in `list()`:** In M1 `reminders` has no completion status column (`PLAN.md` §8); reminders remain active until deleted, so `list()` returns all stored reminders sorted ascending by `dueAt` (with `id` as tie-breaker).
- **Shared `validateDueAtIso` + local flag resolvers:** Extracted `validateDueAtIso` from `resolveDueAt` so both `LocalReminderService` and `resolveCreateReminderInput`/`resolveEditReminderPatch` share one past-time and ISO validation rule without duplicating logic.
