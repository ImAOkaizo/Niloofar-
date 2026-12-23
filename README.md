# Niloofar

[![CI](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml/badge.svg)](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[فارسی (Persian README)](README.fa.md)

**Personal reminders and todo lists with the Jalali calendar, in Telegram and the Windows terminal. Self-hosted for free on your own Cloudflare account.**

- **Telegram bot** (`fa` / `en`): button-driven, and notifications arrive even when your PC is off.
- **Terminal app** (`en` / Finglish): typed commands, plus optional Windows toast notifications.
- **One shared database:** what you add in one place shows up in the other.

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

## Setup

Run every command in a **terminal**, one line at a time and in order. On Windows use **Git Bash** (PowerShell is not compatible with some of them).

### What you need

| Requirement                  | Where to get it                                                           |
| ---------------------------- | ------------------------------------------------------------------------- |
| Git (includes Git Bash)      | [Download](https://git-scm.com/downloads)                                 |
| Node.js 22.19 or newer (LTS) | [Download](https://nodejs.org/en/download)                                |
| pnpm 10                      | [Install guide](https://pnpm.io/installation) or `npm i -g pnpm@10`       |
| Free Cloudflare account      | [Sign up](https://dash.cloudflare.com/sign-up)                            |
| Telegram bot                 | Send `/newbot` to [@BotFather](https://t.me/BotFather) and keep the token |
| Your numeric Telegram ID     | Ask [@userinfobot](https://t.me/userinfobot)                              |

### Quick setup

Have your bot token and numeric Telegram ID ready, then run:

```bash
git clone https://github.com/ImAOkaizo/Niloofar-.git
cd Niloofar-
pnpm install
pnpm setup:niloofar
```

The wizard signs you in to Cloudflare, creates the database, deploys the server, stores your secrets, connects Telegram and configures the terminal app. Answer `y` when it asks to apply migrations. When it finishes, send `/start` to your bot. Open the terminal app any time with `pnpm --filter @niloofar/cli start`.

- `pnpm setup:niloofar --dry-run` previews the steps without changing anything.
- `--name test` creates a separate installation. Use a **second bot** for it, otherwise your main bot stops receiving messages.

<details>
<summary>Manual setup (only if you do not want the wizard)</summary>

### 1. Get the code

```bash
git clone https://github.com/ImAOkaizo/Niloofar-.git
cd Niloofar-
pnpm install
```

Run all the following commands inside this `Niloofar-` folder.

### 2. Create the database

The first command opens your browser. Sign in to Cloudflare and click **Allow**.

```bash
pnpm --filter @niloofar/worker exec wrangler login
pnpm --filter @niloofar/worker exec wrangler d1 create niloofar-db
```

The output contains a `database_id`. If asked to add it to your config automatically, answer no. Open `packages/worker/wrangler.toml` in a text editor, **replace** the existing `database_id` with yours and save. Then create the tables and confirm with `y`:

```bash
pnpm --filter @niloofar/worker exec wrangler d1 migrations apply niloofar-db --remote
```

### 3. Deploy the server

```bash
pnpm --filter @niloofar/worker run deploy
```

The output ends with an address like `https://niloofar-worker.NAME.workers.dev`. **Write it down.**

### 4. Store the secrets

Generate two random strings (run this twice):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The first is your `API_TOKEN`, the second your `WEBHOOK_SECRET`. Keep `API_TOKEN` somewhere safe for steps 5 and 6.

Each command below asks for one value. Paste it and press Enter (nothing appears on screen).

```bash
pnpm --filter @niloofar/worker exec wrangler secret put API_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put WEBHOOK_SECRET
pnpm --filter @niloofar/worker exec wrangler secret put BOT_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put OWNER_TELEGRAM_ID
```

### 5. Connect Telegram

Replace `WORKER_URL` with the address from step 3. The first line waits for you to paste `API_TOKEN` and press Enter.

```bash
read -rs API_TOKEN
curl -X POST "WORKER_URL/api/telegram/setup" -H "Authorization: Bearer $API_TOKEN"
```

Now open your bot in Telegram and send `/start`.

### 6. Set up the terminal app

Replace `WORKER_URL`. Use the same terminal as step 5.

```bash
pnpm --filter @niloofar/cli build
pnpm --filter @niloofar/cli start config set api-url WORKER_URL
pnpm --filter @niloofar/cli start config set api-token "$API_TOKEN"
pnpm --filter @niloofar/cli start
```

The last command opens the app. Type `/exit` to leave.

### 7. Windows notifications (optional)

```bash
pnpm --filter @niloofar/cli start daemon install
```

If you see `Access is denied`, open the terminal with **Run as Administrator** and try again. To remove it:

```bash
pnpm --filter @niloofar/cli start daemon uninstall
```

</details>

## Troubleshooting

| Problem                                          | What to do                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| A reminder did not arrive                        | Times are 24-hour: half past midnight is `00:30`, `12:30` is noon                         |
| `Node.js 22.19.0+ is required`                   | Install the current LTS and reopen the terminal                                           |
| No `workers.dev` subdomain                       | Register one in the Cloudflare dashboard under Workers & Pages, then run the wizard again |
| The wizard stopped while connecting Telegram     | Run it again. If it cannot find your `API_TOKEN`, answer `y` to replace it                |
| `Access is denied` when installing notifications | Run the terminal as Administrator                                                         |

---

## Command Reference

Command names and flags are **always English** across CLI and Telegram; only UI messages are localized (`en` / `fgl` in CLI, `fa` / `en` in Telegram). See [`docs/commands.md`](docs/commands.md) for the complete standalone reference and examples.

### Registered Commands (CLI & Telegram)

| Command    | Usage                          | Where         | Description                                         |
| ---------- | ------------------------------ | ------------- | --------------------------------------------------- |
| `/set`     | `/set rem\|todo [flags]`       | CLI, Telegram | Create a reminder or todo list                      |
| `/list`    | `/list rem\|todo`              | CLI, Telegram | Show reminders or todo lists                        |
| `/edit`    | `/edit rem\|todo <id> [flags]` | CLI, Telegram | Change only the chosen fields                       |
| `/del`     | `/del rem\|todo [<id>\|all]`   | CLI, Telegram | Delete one item or all of a type, with confirmation |
| `/done`    | `/done todo <list> <task>`     | CLI, Telegram | Mark a task done                                    |
| `/undone`  | `/undone todo <list> <task>`   | CLI, Telegram | Mark a task not done                                |
| `/setting` | `/setting [<key> <value>]`     | CLI, Telegram | View or change settings                             |
| `/help`    | `/help`                        | CLI, Telegram | Commands and examples                               |
| `/home`    | `/home`                        | CLI, Telegram | Today, your next reminder and todo summary          |
| `/start`   | `/start`                       | Telegram      | Welcome message                                     |
| `/exit`    | `/exit`                        | CLI           | Leave the terminal app                              |

### `todo` flags

| Flag          | Used with       | Meaning                            |
| ------------- | --------------- | ---------------------------------- |
| `-name`, `-n` | `/set`, `/edit` | List name                          |
| `-date`, `-d` | `/set`, `/edit` | Optional date (`none` for no date) |
| `-tasks`      | `/set`          | Tasks separated by `#`             |
| `-add`        | `/edit`         | Add tasks                          |
| `-rm`         | `/edit`         | Remove a task by number            |

```text
/set todo -name "shopping" -tasks "rice # oil"
/done todo 1 2
```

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

| Route                                                   | Auth                                                    | Purpose                                            |
| ------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------- |
| `POST /telegram/webhook`                                | `X-Telegram-Bot-Api-Secret-Token` + `OWNER_TELEGRAM_ID` | Telegram webhook (`message` and `callback_query`)  |
| `POST /api/telegram/setup`                              | `Authorization: Bearer <API_TOKEN>`                     | Register Telegram webhook & localized command menu |
| `GET /api/telegram/status`                              | `Authorization: Bearer <API_TOKEN>`                     | Inspect Telegram `getWebhookInfo`                  |
| `GET / POST / DELETE /api/reminders`                    | `Authorization: Bearer <API_TOKEN>`                     | List pending, create, or delete all reminders      |
| `GET / PATCH / DELETE /api/reminders/:id`               | `Authorization: Bearer <API_TOKEN>`                     | Read, partially update, or delete one reminder     |
| `GET / POST / DELETE /api/todos` (and `/api/todos/:id`) | `Authorization: Bearer <API_TOKEN>`                     | Manage todo lists                                  |
| `GET /api/settings`, `GET / PUT /api/settings/:key`     | `Authorization: Bearer <API_TOKEN>`                     | Read or update shared settings                     |
| `GET /api/due?channel=windows`                          | `Authorization: Bearer <API_TOKEN>`                     | Fetch undelivered notifications for a channel      |
| `POST /api/ack`                                         | `Authorization: Bearer <API_TOKEN>`                     | Acknowledge delivered notifications                |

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
