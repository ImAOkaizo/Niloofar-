# Niloofar 2.0 Progress

- **Current milestone:** Milestone 4 (CLI local dev wiring) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization, Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion, tokenizer, `CommandRegistry` + `ItemTypeRegistry`, parser, and unit tests
  - M3: `InMemoryStorage`, `LocalReminderService` (`create`, `list`, `get`, `update`, `delete`, `deleteAll`), `resolveCreateReminderInput` / `resolveEditReminderPatch`, shared `validateDueAtIso`, and `FakeClock` unit tests
  - M4: `@niloofar/cli` REPL (`node:readline`), first-run language prompt + `~/.niloofar/config.json`, DEV-ONLY `DevFileStorage` (`~/.niloofar/dev-data.json`), `/help`, `/exit`, `/setting` menu & quick form, `/set|list|edit|del rem` (flags + guided mode + confirmations), `--ascii` support, and Vitest tests; fixed M2 `help.cmd.*` duplication & name digit preservation
- **Next:** Milestone 5 — Cloudflare Worker + D1 migrations, `D1Storage`, Bearer-authenticated REST API, and CLI `RemoteReminderService`.
- **Known issues / manual steps:** None for M4. (Cloudflare account + BotFather token will be needed starting M5/M6.)
