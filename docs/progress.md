# Niloofar 2.0 Progress

- **Current milestone:** Milestone 8 (Polish for GitHub) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization, Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion, tokenizer, `CommandRegistry` + `ItemTypeRegistry`, parser, and unit tests
  - M3: `InMemoryStorage`, `LocalReminderService` (`create`, `list`, `get`, `update`, `delete`, `deleteAll`), `resolveCreateReminderInput` / `resolveEditReminderPatch`, shared `validateDueAtIso`, and `FakeClock` unit tests
  - M4: `@niloofar/cli` REPL (`node:readline`), first-run language prompt + `~/.niloofar/config.json`, DEV-ONLY `DevFileStorage`, `/help`, `/exit`, `/setting`, `/set|list|edit|del rem`, `--ascii` support, and welcome on every launch
  - M5: `packages/worker` (`wrangler.toml`, `migrations/0001_init.sql`, `D1Storage`, constant-time Bearer auth, REST API router, `scheduled` skeleton, `.dev.vars.example`, Vitest suite) and `packages/cli` (`RemoteApiClient`, `RemoteReminderService`, `RemoteStorage`, `config` subcommands, default remote mode + `--local` dev flag, Vitest suite)
  - M6: Telegram bot (`grammy` `cloudflare-mod` webhook at `POST /telegram/webhook`, constant-time `WEBHOOK_SECRET` & owner-only checks, pure `TelegramBotHandler`, D1 15-min sessions, button flows for `/start`, `/help`, `/set`, `/list`, `/edit`, `/del`, `/del all`, `/setting`, Persian digits + Jalali defaults, protected `POST /api/telegram/setup` & `GET /api/telegram/status` routes, Vitest suite)
  - M7: Scheduled notifications (pure notification selector/formatter + hiding past reminders from `/list rem`, Worker Cron `* * * * *` Telegram sender + `GET /api/due` & `POST /api/ack` with constant 3-query D1 reads, Windows daemon polling via `node-notifier` + startup missed grouping + `schtasks.exe` `install`/`uninstall`, Vitest suites)
  - M8: Bilingual `README.md` + `README.fa.md`, standalone `docs/commands.md`, `docs/architecture.md`, `LICENSE` (MIT), `.env.example`, GitHub issue/PR templates, Vitest `dist/` exclusion, hidden battery-safe Windows daemon XML + secret-free `daemon.log` + access-denied handling, and Worker deploy prerequisite docs/script (`pnpm --filter @niloofar/worker run deploy`)
- **Next:** Ready to tag & publish on GitHub.
- **Known issues / manual steps:** Run `pnpm --filter @niloofar/core build` before `pnpm --filter @niloofar/worker exec wrangler deploy` (or use `pnpm --filter @niloofar/worker run deploy`); re-run `pnpm --filter @niloofar/cli build` and `pnpm --filter @niloofar/cli start daemon install` (in an elevated Windows terminal if Task Scheduler returns access denied) to update the scheduled task to hidden/battery-safe mode.
