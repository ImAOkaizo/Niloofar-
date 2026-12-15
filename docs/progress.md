# Niloofar 2.0 Progress

- **Current milestone:** Milestone 3 (Reminder service + InMemoryStorage) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization, Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion, tokenizer, `CommandRegistry` + `ItemTypeRegistry`, parser, and unit tests
  - M3: `InMemoryStorage`, `LocalReminderService` (`create`, `list`, `get`, `update`, `delete`, `deleteAll`), `resolveCreateReminderInput` / `resolveEditReminderPatch`, shared `validateDueAtIso`, and `FakeClock` unit tests
- **Next:** Milestone 4 — CLI REPL, first-run language prompt, `/help`, `/setting`, `/set|list|edit|del rem`, guided mode, and confirmations.
- **Known issues / manual steps:** None for M3. (BotFather token & Cloudflare setup are deferred to M5/M6.)
