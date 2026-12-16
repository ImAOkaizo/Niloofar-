# Niloofar 2.0 Progress

- **Current milestone:** Milestone 5 (Worker + D1 + REST API + CLI remote mode) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization, Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion, tokenizer, `CommandRegistry` + `ItemTypeRegistry`, parser, and unit tests
  - M3: `InMemoryStorage`, `LocalReminderService` (`create`, `list`, `get`, `update`, `delete`, `deleteAll`), `resolveCreateReminderInput` / `resolveEditReminderPatch`, shared `validateDueAtIso`, and `FakeClock` unit tests
  - M4: `@niloofar/cli` REPL (`node:readline`), first-run language prompt + `~/.niloofar/config.json`, DEV-ONLY `DevFileStorage`, `/help`, `/exit`, `/setting`, `/set|list|edit|del rem`, `--ascii` support, and welcome on every launch
  - M5: `packages/worker` (`wrangler.toml`, `migrations/0001_init.sql`, `D1Storage`, constant-time Bearer auth, REST API router, `scheduled` skeleton, `.dev.vars.example`, Vitest suite) and `packages/cli` (`RemoteApiClient`, `RemoteReminderService`, `RemoteStorage`, `config` subcommands, default remote mode + `--local` dev flag, Vitest suite)
- **Next:** Milestone 6 — Telegram bot (grammY webhook, owner check, inline button flows, D1 sessions, command menu registration).
- **Known issues / manual steps:** Owner needs to apply D1 migrations (`--local` / `--remote`), set `API_TOKEN` via `.dev.vars` / `wrangler secret put API_TOKEN`, run `wrangler dev` / `wrangler deploy`, and configure CLI `api-url` / `api-token`. BotFather `BOT_TOKEN` + `WEBHOOK_SECRET` + `OWNER_TELEGRAM_ID` will be needed in M6.
