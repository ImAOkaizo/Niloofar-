# Niloofar 2.0 Progress

- **Current milestone:** Milestone 2 (Parser + Jalali/time utils) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization (`normalizeDigits`, `toPersianDigits`), Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion (`jalaali-js`), field validators, tokenizer, generic `CommandRegistry` + `ItemTypeRegistry` + auto-generated `/help`, command parser, and unit tests
- **Next:** Milestone 3 — `ReminderService` + `InMemoryStorage` with full CRUD semantics and unit tests.
- **Known issues / manual steps:** None for M2. (BotFather token & Cloudflare setup are deferred to M5/M6.)
