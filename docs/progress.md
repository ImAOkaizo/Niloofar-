# Niloofar 2.0 Progress

- **Current milestone:** Milestone 1 (Foundation) — complete
- **Done:**
  - Monorepo layout (`pnpm-workspace.yaml`, `packages/{core,cli,worker}`)
  - Strict TypeScript base config (`tsconfig.base.json`) and per-package `tsconfig.json`
  - ESLint flat config + Prettier + GitHub Actions CI workflow (`.github/workflows/ci.yml`)
  - Pure `@niloofar/core` skeleton (`types.ts`, `ports.ts`, `index.ts`)
  - i18n loader (`createTranslator`, `t`, `formatMessage`) and `en`, `fgl`, `fa` locales with Vitest parity tests
- **Next:** Milestone 2 — Parser, tokenizer, command registry, and Jalali/time utilities (`jalaali-js`).
- **Known issues / manual steps:** None for M1. (BotFather token & Cloudflare setup are deferred to M5/M6.)
