# Niloofar Architecture

Niloofar is a single-owner personal reminder assistant with two front-ends (**Windows CLI/daemon** and **button-driven Telegram bot**) sharing one pure domain core (`@niloofar/core`) and one Cloudflare D1 source of truth.

## System Overview

```mermaid
flowchart LR
  CLI["@niloofar/cli\nInteractive REPL (node:readline)"] -->|"HTTPS + Bearer API_TOKEN"| Router
  Daemon["@niloofar/cli Daemon\nHidden wscript.exe + 30s poller"] -->|"GET /api/due\nPOST /api/ack"| Router
  Daemon -->|"node-notifier"| Toast["Windows Toast Notification"]
  Daemon -->|"Sanitized logs"| Log["~/.niloofar/daemon.log"]

  TG["Telegram User\n(Owner Only)"] <-->|"Webhook + X-Telegram-Bot-Api-Secret-Token"| Webhook
  Cron["Workers Cron Trigger\n(* * * * *)"] -->|"handleWorkerScheduled"| Core

  subgraph Worker["@niloofar/worker (Cloudflare Workers Free Plan)"]
    Router["REST Router (/api/*)"]
    Webhook["grammY Webhook Handler"]
    D1Storage["D1Storage (implements Storage)"]
  end

  Router --> Core["@niloofar/core\nPure Logic: Parser, Registry,\nServices, Jalali/TZ, i18n"]
  Webhook --> Core
  Core --> D1Storage
  D1Storage <--> D1[("Cloudflare D1\n(SQLite)")]
```

## Workspace Packages

| Package            | Runtime Target        | Responsibility                                                                                                                                                                                                                                                                                 |
| ------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@niloofar/core`   | Pure ESM (Node / CFW) | Command & flag tokenizer/parser, command/item-type registries, `LocalReminderService`, `InMemoryStorage`, notification selection/formatting, Jalali & TZ conversion, static JSON i18n (`en`, `fgl`, `fa`). Zero Node/HTTP/D1/Telegram imports.                                                 |
| `@niloofar/cli`    | Node.js 20+ (Windows) | `node:readline` REPL, per-user `~/.niloofar/config.json`, `RemoteApiClient` + `RemoteReminderService` + `RemoteStorage`, `--local` dev mode (`DevFileStorage`), hidden Task Scheduler daemon (`daemon run/install/uninstall`) + `node-notifier` toasts + secret-free `~/.niloofar/daemon.log`. |
| `@niloofar/worker` | Cloudflare Workers    | Constant-time SHA-256 Bearer auth, REST API (`/api/*`), `D1Storage` + D1 migrations, `grammY` (`cloudflare-mod`) Telegram webhook + 15-min D1 sessions, `/api/telegram/setup` & `/status`, 1-minute Cron notification sender.                                                                  |

## Core Purity & Ports (`@niloofar/core`)

`packages/core` depends only on `jalaali-js` and two injected interfaces defined in `packages/core/src/ports.ts`:

- **`Clock`**: `{ now(): Date }` — guarantees deterministic testing without `Date.now()` inside core logic.
- **`Storage`**: unified persistence port for reminders, shared settings, delivery logs (`recordDelivery`, `listDeliveries`, `hasDelivery`, `clearDeliveriesForReminder`), and Telegram conversation sessions.
- **`ReminderService`**: shared contract (`create`, `list`, `get`, `update`, `delete`, `deleteAll`) implemented by `LocalReminderService` (in core/Worker) and `RemoteReminderService` (in CLI).

All expected domain errors return structured values (`{ ok: true, data } | { ok: false, code, params }`) and are localized through `t(locale, key, params)` at the presentation boundary.

### Build & Exports Contract

`@niloofar/core` uses conditional package `exports`:

- `"types"` and `"development"` resolve to `./src/*.ts` (used by `tsc --noEmit`, `vitest`, and `tsx --conditions=development`).
- `"default"` resolves to `./dist/*.js` (used by plain `node packages/cli/dist/main.js` and `wrangler deploy`).

Because `"default"` points to compiled output, **`pnpm --filter @niloofar/core build` must run before `pnpm --filter @niloofar/worker exec wrangler deploy` or running `packages/cli/dist/main.js`** (or use `pnpm --filter @niloofar/worker run deploy`). See [`docs/commands.md`](commands.md) for the full command and API reference.

## D1 Schema (`packages/worker/migrations/0001_init.sql`)

- **`reminders`**: `id INTEGER PRIMARY KEY AUTOINCREMENT`, `name`, `due_at` (UTC ISO-8601), `lead_min` (`INTEGER NULL`), `created_at`, `updated_at`. `AUTOINCREMENT` keeps IDs stable (never reused or renumbered) while any reminder exists; numbering restarts at 1 once the table is empty. A daily cron removes reminders that finished more than 7 days ago.
- **`settings`**: `key TEXT PRIMARY KEY`, `value` — stores `lang.cli`, `lang.tg`, `pre`, `calendar`, `tz`, `channels`.
- **`deliveries`**: `(reminder_id, kind ['pre'|'due'], channel ['telegram'|'windows'], delivered_at)` with `PRIMARY KEY (reminder_id, kind, channel)`.
- **`sessions`**: `(chat_id TEXT PRIMARY KEY, state TEXT JSON, expires_at TEXT)` — persists stateless Telegram multi-step flows for 15 minutes.

## Command Registry & Parser Pipeline

1. **Digits & Tokenizer**: Persian (`۰-۹`) and Arabic (`٠-٩`) digits are normalized for numeric/date/time tokens while preserving reminder names as entered. Double quotes group multi-word values.
2. **Registries (`packages/core/src/commands/registry.ts`)**: `CommandRegistry` and `ItemTypeRegistry` serve as the single source of truth for parser validation, CLI/Telegram `/help`, Telegram `setMyCommands` (excluding CLI-only `/exit`), and command documentation.
3. **Dates & Timezones**: Jalali dates (`YYYY MM DD`, `YYYY/MM/DD`, `YY/MM/DD` -> `14xx`) and Gregorian dates convert via `jalaali-js` and two-pass `Intl.DateTimeFormat` (`hourCycle: "h23"`) timezone offset resolution into UTC ISO-8601 timestamps.

## Notification Lifecycle & Constant-Query D1 Budget

Each reminder produces up to two moments:

- **`pre`**: `dueAt - leadMin` (skipped if `leadMin === 0` or if `pre` was already in the past at creation time).
- **`due`**: `dueAt`.

To stay well within Cloudflare D1 free plan limits (50 queries per Worker invocation):

- `findDueNotifications` loads all settings (`getAllSettings`), all reminders (`listReminders`), and all channel deliveries (`listDeliveries(channel)`) in **3 constant queries**, regardless of reminder count.
- Editing `dueAt` or `leadMin` clears that reminder's delivery rows (`clearDeliveriesForReminder`) so notifications re-arm; editing only `name` preserves deliveries.
- Past reminders (`dueAt <= now`) are hidden from `/list rem` (`LocalReminderService.list()`), while remaining visible to `findDueNotifications` so Cron and the Windows daemon still deliver missed reminders (switching to "missed" wording after 24 hours, and grouping 2+ overdue items into a single startup toast).

### Windows Daemon Architecture

- `daemon install` writes a zero-console VBScript wrapper (`~/.niloofar/daemon-launch.vbs` running `wscript.exe` -> `node.exe <abs>/dist/main.js daemon run` with `SW_HIDE`) and registers Windows Task Scheduler via `schtasks.exe /Create /XML`:
  - `DisallowStartIfOnBatteries = false` and `StopIfGoingOnBatteries = false`
  - `ExecutionTimeLimit = PT0S` (runs indefinitely)
  - `Hidden = true`, `InteractiveToken` logon, `MultipleInstancesPolicy = IgnoreNew`
- `daemon run` polls `GET /api/due?channel=windows` every 30s, displays desktop toasts via `node-notifier`, sends `POST /api/ack` after display succeeds, and writes sanitized events to `~/.niloofar/daemon.log` (automatically redacting `apiToken` and `Bearer` headers).
- Depending on local Windows policy, registering or deleting the scheduled task may require an elevated terminal ("Run as Administrator"); `Access denied` errors map cleanly to `cli.daemon_access_denied`.

## Security Model

- **REST API**: Every `/api/*` route validates `Authorization: Bearer <API_TOKEN>` with constant-time SHA-256 comparison (`crypto.subtle.digest`) before touching D1.
- **Telegram Webhook**: Validates `X-Telegram-Bot-Api-Secret-Token` in constant time and ignores any update where `from.id !== OWNER_TELEGRAM_ID` with `200 OK` and zero D1 reads.
- **Remote Telegram Setup**: `POST /api/telegram/setup` configures `setWebhook` and `setMyCommands` directly from Cloudflare, so setup succeeds even when local machines cannot reach `api.telegram.org`.
- **Secrets Hygiene**: Secrets live only in `wrangler secret` (or git-ignored `.dev.vars`) and `~/.niloofar/config.json` (`0600`). Error logs and `daemon.log` strip `BOT_TOKEN`, `WEBHOOK_SECRET`, and `API_TOKEN`.
