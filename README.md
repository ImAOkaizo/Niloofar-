# Niloofar

[![CI](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml/badge.svg)](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[فارسی (Persian README)](README.fa.md)

**Niloofar** is a single-owner personal reminder assistant with two synced front-ends powered by one pure TypeScript core and hosted on the **Cloudflare Workers free plan**:

1. **Terminal REPL & Windows Daemon (`@niloofar/cli`)** — fast command-line interface (`en` / Finglish `fgl`) plus a silent background daemon that pops up Windows toast notifications (`node-notifier`).
2. **Telegram Bot (`@niloofar/worker`)** — button-driven inline-keyboard experience (`fa` / `en`) backed by Cloudflare D1 and a 1-minute Cron Trigger so notifications still arrive on time when your PC is off.

---

## Why Niloofar?

- **One brain, two surfaces:** `@niloofar/core` has zero Node/Telegram/HTTP/D1 imports. Creating, editing, or deleting a reminder in Telegram immediately reflects in the CLI and vice versa.
- **Jalali-first:** Native Jalali calendar (`1405 09 24`, `05/09/24`), Gregorian option, Persian/Arabic digit normalization on input, Persian digits in Telegram messages, and `Asia/Tehran` timezone conversion by default.
- **Button-driven Telegram + identical typed commands:** Tap inline buttons in Telegram without remembering flags—or type `/set rem -date 1405 09 24 -time 18:00 -name "azmon fizik"` identically in either terminal or Telegram.
- **Reliable notifications:** Pre-reminder + due alerts tracked per `(reminder_id, kind, channel)` in D1 (no duplicates, constant 3-query D1 reads), missed-reminder catch-up on Windows startup, and silent background execution.
- **Zero-cost personal hosting:** Fits comfortably inside Cloudflare Workers + D1 free-tier limits.

---

## Architecture

```mermaid
flowchart LR
  CLI["Terminal CLI\n(node:readline)"] -->|"HTTPS + Bearer API_TOKEN"| Router
  Daemon["Windows Daemon\n(wscript hidden + 30s poll)"] -->|"GET /api/due\nPOST /api/ack"| Router
  Daemon -->|"node-notifier"| Toast["Windows Toast"]
  Daemon -->|"Redacted logs"| Log["~/.niloofar/daemon.log"]

  TG["Telegram (Owner Only)"] <-->|"Webhook + Secret Header"| Webhook
  Cron["CF Cron (* * * * *)"] --> Core

  subgraph Worker["Cloudflare Worker (@niloofar/worker)"]
    Router["REST API (/api/*)"]
    Webhook["grammY Webhook Handler"]
    D1Storage["D1Storage"]
  end

  Router --> Core["@niloofar/core\n(Parser, Registry, Services, Jalali/TZ, i18n)"]
  Webhook --> Core
  Core --> D1Storage
  D1Storage <--> D1[("Cloudflare D1")]
```

Read the full technical breakdown in [`docs/architecture.md`](docs/architecture.md).

---

## Demo

<!-- Replace the placeholder below once you record a terminal/Telegram demo GIF -->

> **Demo Placeholder:** Record a short terminal + Telegram demo (`docs/demo.gif`) and embed it here (`![Niloofar Demo](docs/demo.gif)`).

---

## Setup & Deployment Guide

### Prerequisites

- **Node.js 20+** and **pnpm 10+** (`corepack enable` or `npm i -g pnpm`)
- A free **Cloudflare** account (`wrangler login`)
- A **Telegram bot** created with [`@BotFather`](https://t.me/BotFather)
- Your numeric **Telegram user ID** (e.g. from `@userinfobot` or a Telegram client)

### 1. Clone & Install

```bash
git clone https://github.com/ImAOkaizo/Niloofar-.git
cd Niloofar-
pnpm install
```

### 2. Create & Migrate the D1 Database

Authenticate Wrangler with Cloudflare and create the D1 database:

```bash
pnpm --filter @niloofar/worker exec wrangler login
pnpm --filter @niloofar/worker exec wrangler d1 create niloofar-db
```

Copy the returned `database_id` into `packages/worker/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "niloofar-db"
database_id = "<your-d1-database-id>"
```

Apply the SQL migrations to your remote D1 database (and optionally local Wrangler state):

```bash
pnpm --filter @niloofar/worker exec wrangler d1 migrations apply niloofar-db --remote
# Optional, for local `wrangler dev`:
pnpm --filter @niloofar/worker exec wrangler d1 migrations apply niloofar-db --local
```

### 3. Configure Secrets

Generate two long random strings (for `API_TOKEN` and `WEBHOOK_SECRET`), then store all four secrets in Cloudflare Workers (never commit real values):

```bash
pnpm --filter @niloofar/worker exec wrangler secret put API_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put BOT_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put WEBHOOK_SECRET
pnpm --filter @niloofar/worker exec wrangler secret put OWNER_TELEGRAM_ID
```

For local `wrangler dev`, copy `packages/worker/.dev.vars.example` to `packages/worker/.dev.vars` (git-ignored) and fill in your local test values. See root [`.env.example`](.env.example) for all environment variable names.

### 4. Build `@niloofar/core` & Deploy the Worker

`@niloofar/core` exports compiled `./dist/index.js` as its default runtime entry point, so **`@niloofar/core` must be built before deploying with Wrangler**:

```bash
pnpm --filter @niloofar/core build
pnpm --filter @niloofar/worker exec wrangler deploy
```

_(Or use the workspace script `pnpm --filter @niloofar/worker run deploy`, which runs both steps.)_

Note the deployed Worker URL printed by Wrangler, e.g. `https://niloofar-worker.<your-subdomain>.workers.dev`.

### 5. Register Telegram Webhook & Command Menu

Niloofar registers the Telegram webhook and `setMyCommands` directly from Cloudflare via a Bearer-protected route (helpful if your local network cannot reach `api.telegram.org` reliably):

```bash
curl -X POST "https://niloofar-worker.<your-subdomain>.workers.dev/api/telegram/setup" \
  -H "Authorization: Bearer <your-api-token>"
```

Verify webhook registration:

```bash
curl "https://niloofar-worker.<your-subdomain>.workers.dev/api/telegram/status" \
  -H "Authorization: Bearer <your-api-token>"
```

Then open your bot in Telegram and send `/start`.

### 6. Build & Configure the Terminal CLI

Build the CLI (automatically builds `@niloofar/core` first):

```bash
pnpm --filter @niloofar/cli build
```

Save your Worker URL and API token once into `~/.niloofar/config.json` (mode `0600`, outside the repo):

```bash
pnpm --filter @niloofar/cli start config set api-url https://niloofar-worker.<your-subdomain>.workers.dev
pnpm --filter @niloofar/cli start config set api-token <your-api-token>
pnpm --filter @niloofar/cli start config show
```

Launch the interactive terminal REPL:

```bash
pnpm --filter @niloofar/cli start
```

_(You can also run the built CLI from any directory with `node /path/to/repo/packages/cli/dist/main.js`, run in dev mode with `pnpm --filter @niloofar/cli dev`, pass `--ascii` for plain symbols, or pass `--local` for DEV-ONLY `~/.niloofar/dev-data.json` storage.)_

### 7. Install the Windows Notification Daemon

Register logon autostart via Windows Task Scheduler:

```bash
pnpm --filter @niloofar/cli start daemon install
```

> **Administrator note:** Creating or deleting a scheduled task on Windows may require an **elevated terminal ("Run as Administrator")** depending on local Windows security policy. If Task Scheduler rejects permission (`Access is denied`), Niloofar shows a clear error telling you to re-run in an elevated terminal.

How the Windows daemon behaves:

- **Completely hidden:** Uses `~/.niloofar/daemon-launch.vbs` + `wscript.exe` (`SW_HIDE`) so no console window flashes or stays open on login.
- **Battery & uptime safe:** Configured via Task Scheduler XML with `DisallowStartIfOnBatteries=false`, `StopIfGoingOnBatteries=false`, and `ExecutionTimeLimit=PT0S` (runs continuously on battery or AC without a 72-hour cutoff).
- **Secret-free logging:** Logs startup, toast deliveries, and sanitized error codes to `~/.niloofar/daemon.log` (API tokens and `Bearer` headers are always stripped).
- **Foreground & removal commands:**
  - Debug in foreground: `pnpm --filter @niloofar/cli start daemon run`
  - Remove startup task & launcher script: `pnpm --filter @niloofar/cli start daemon uninstall`

---

## Command Reference

Command names and flags are **always English** across CLI and Telegram; only UI messages are localized (`en` / `fgl` in CLI, `fa` / `en` in Telegram). See [`docs/commands.md`](docs/commands.md) for the complete standalone reference and examples.

### Registered Commands (CLI & Telegram)

| Command    | Usage                                                                      | Surfaces      | Description                                                                                          |
| ---------- | -------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------- |
| `/set`     | `/set rem [-name <name>] [-date <date>] [-time <time>] [-pre <min>]`       | CLI, Telegram | Create a reminder (guided prompts if flags omitted; inline buttons in Telegram)                      |
| `/list`    | `/list rem`                                                                | CLI, Telegram | List pending reminders sorted by due time                                                            |
| `/edit`    | `/edit rem <id> [-name <name>] [-date <date>] [-time <time>] [-pre <min>]` | CLI, Telegram | Edit only the chosen field(s); editing date/time/pre resets delivery state                           |
| `/del`     | `/del rem [<id>\|all]`                                                     | CLI, Telegram | Delete one reminder (`y/n` confirm), delete all (`DELETE`/`HAZF` or 2-step button), or list if no ID |
| `/setting` | `/setting [<key> <value>]`                                                 | CLI, Telegram | View or update settings interactively or directly                                                    |
| `/help`    | `/help`                                                                    | CLI, Telegram | Show registered commands and usage                                                                   |
| `/home`    | `/home`                                                                    | CLI, Telegram | Dashboard with today's date, pending reminders and the next reminder                                 |
| `/start`   | `/start`                                                                   | Telegram      | Show welcome message                                                                                 |
| `/exit`    | `/exit`                                                                    | CLI           | Exit the interactive terminal REPL                                                                   |

### `rem` Flags & Formats

| Field  | Flags         | Format & Rules                                                                                                                                                                  |
| ------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name` | `-name`, `-n` | 1–100 characters. Quote multi-word names: `-name "azmon fizik"`.                                                                                                                |
| `date` | `-date`, `-d` | Jalali by default (`YYYY MM DD`, `YYYY/MM/DD`, `YYYY-MM-DD`, or 2-digit year `05/09/24` -> `1405/09/24`). Supports `gregorian` when configured. Persian/Arabic digits accepted. |
| `time` | `-time`, `-t` | 24-hour `HH:MM` (also accepts single-digit hour like `8:05` and Persian digits). Past moments are rejected.                                                                     |
| `lead` | `-pre`        | Integer minutes `0`–`1440` overriding the global `pre` for this reminder (`0` disables pre-reminder).                                                                           |

### Settings (`/setting`)

| Key                                  | Valid Values                          | Default                    | Notes                                        |
| ------------------------------------ | ------------------------------------- | -------------------------- | -------------------------------------------- |
| `lang.cli` (alias `lang` in CLI)     | `en`, `fgl`                           | Prompted once on first run | Terminal UI language                         |
| `lang.tg` (alias `lang` in Telegram) | `fa`, `en`                            | `fa`                       | Telegram UI language                         |
| `pre`                                | `0`–`1440`                            | `30`                       | Default pre-reminder lead time (minutes)     |
| `calendar`                           | `jalali`, `gregorian`                 | `jalali`                   | Date input & display calendar                |
| `tz`                                 | IANA timezone                         | `Asia/Tehran`              | Local timezone used for date/time conversion |
| `channels`                           | `telegram`, `windows`, `both`, `none` | `both`                     | Active notification channels                 |

### CLI Subcommands (Non-Interactive)

```text
config show
config set api-url <url>
config set api-token <token>
daemon run
daemon install
daemon uninstall
```

### Worker HTTP Routes

| Route                                               | Auth                                                    | Purpose                                            |
| --------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------- |
| `POST /telegram/webhook`                            | `X-Telegram-Bot-Api-Secret-Token` + `OWNER_TELEGRAM_ID` | Telegram webhook (`message` and `callback_query`)  |
| `POST /api/telegram/setup`                          | `Authorization: Bearer <API_TOKEN>`                     | Register Telegram webhook & localized command menu |
| `GET /api/telegram/status`                          | `Authorization: Bearer <API_TOKEN>`                     | Inspect Telegram `getWebhookInfo`                  |
| `GET / POST / DELETE /api/reminders`                | `Authorization: Bearer <API_TOKEN>`                     | List pending, create, or delete all reminders      |
| `GET / PATCH / DELETE /api/reminders/:id`           | `Authorization: Bearer <API_TOKEN>`                     | Read, partially update, or delete one reminder     |
| `GET /api/settings`, `GET / PUT /api/settings/:key` | `Authorization: Bearer <API_TOKEN>`                     | Read or update shared settings                     |
| `GET /api/due?channel=windows`                      | `Authorization: Bearer <API_TOKEN>`                     | Fetch undelivered notifications for a channel      |
| `POST /api/ack`                                     | `Authorization: Bearer <API_TOKEN>`                     | Acknowledge delivered notifications                |

---

## Development & Checks

```bash
pnpm lint            # ESLint strict TypeScript rules across all packages
pnpm format:check    # Prettier formatting check
pnpm typecheck       # tsc --noEmit across core, cli, worker
pnpm build:packages  # Build core, cli, and worker
pnpm test            # Build core & run Vitest suites (dist/ excluded)
```

---

## License

Released under the [MIT License](LICENSE).
