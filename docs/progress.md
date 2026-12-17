# Niloofar 2.0 Progress

- **Current milestone:** Milestone 7 (Notifications) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization, Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion, tokenizer, `CommandRegistry` + `ItemTypeRegistry`, parser, and unit tests
  - M3: `InMemoryStorage`, `LocalReminderService` (`create`, `list`, `get`, `update`, `delete`, `deleteAll`), `resolveCreateReminderInput` / `resolveEditReminderPatch`, shared `validateDueAtIso`, and `FakeClock` unit tests
  - M4: `@niloofar/cli` REPL (`node:readline`), first-run language prompt + `~/.niloofar/config.json`, DEV-ONLY `DevFileStorage`, `/help`, `/exit`, `/setting`, `/set|list|edit|del rem`, `--ascii` support, and welcome on every launch
  - M5: `packages/worker` (`wrangler.toml`, `migrations/0001_init.sql`, `D1Storage`, constant-time Bearer auth, REST API router, `scheduled` skeleton, `.dev.vars.example`, Vitest suite) and `packages/cli` (`RemoteApiClient`, `RemoteReminderService`, `RemoteStorage`, `config` subcommands, default remote mode + `--local` dev flag, Vitest suite)
  - M6: Telegram bot (`grammy` `cloudflare-mod` webhook at `POST /telegram/webhook`, constant-time `WEBHOOK_SECRET` & owner-only checks, pure `TelegramBotHandler`, D1 15-min sessions, button flows for `/start`, `/help`, `/set`, `/list`, `/edit`, `/del`, `/del all`, `/setting`, Persian digits + Jalali defaults, protected `POST /api/telegram/setup` & `GET /api/telegram/status` routes, Vitest suite)
  - M7: Scheduled notifications (pure notification selector/formatter + hiding past reminders from `/list rem`, Worker Cron `* * * * *` Telegram sender + `GET /api/due` & `POST /api/ack`, Windows daemon polling via `node-notifier` + startup missed grouping + `schtasks.exe` `install`/`uninstall`, Vitest suites)
- **Next:** Milestone 8 — Polish, bilingual READMEs (EN + FA), architecture doc, command reference, MIT license, and final checks.
- **Known issues / manual steps:** Run `pnpm --filter @niloofar/worker deploy` after updating `wrangler.toml` so Cloudflare enables the `* * * * *` Cron Trigger, build CLI (`pnpm --filter @niloofar/cli build`), and run `daemon install` on Windows for logon autostart.
