# Niloofar Command Reference

Command words (`set`, `list`, `edit`, `del`, `done`, `undone`, `home`, `setting`, `help`, `start`, `exit`), item types (`rem`, `todo`), and flags (`-name`, `-n`, `-date`, `-d`, `-time`, `-t`, `-pre`, `-tasks`, `-add`, `-rm`) are **always English** and identical across CLI and Telegram. Only user-facing prompts, responses, and `/help` descriptions are localized (`en` / `fgl` in CLI; `fa` / `en` in Telegram).

All interactive commands and menus below derive from `@niloofar/core` (`DEFAULT_COMMANDS` `remItemType` and `todoItemType` in `packages/core/src/commands/registry.ts`).

---

## Interactive Commands (CLI & Telegram)

| Command    | Syntax                         | Surfaces      | Purpose                                                                                                        |
| ---------- | ------------------------------ | ------------- | -------------------------------------------------------------------------------------------------------------- |
| `/set`     | `/set rem\|todo [flags]`       | CLI, Telegram | Create a reminder or todo list. Omitted fields are asked for.                                                  |
| `/list`    | `/list rem\|todo`              | CLI, Telegram | Show reminders or todo lists.                                                                                  |
| `/edit`    | `/edit rem\|todo <id> [flags]` | CLI, Telegram | Update only the chosen fields. Editing a reminder’s date, time or lead resets its delivery state.              |
| `/del`     | `/del rem\|todo [<id>\|all]`   | CLI, Telegram | Delete one item or all of a type, with confirmation.                                                           |
| `/done`    | `/done todo <list> <task>`     | CLI, Telegram | Mark a task done.                                                                                              |
| `/undone`  | `/undone todo <list> <task>`   | CLI, Telegram | Mark a task not done.                                                                                          |
| `/setting` | `/setting [<key> <value>]`     | CLI, Telegram | View all settings or update one setting interactively / inline.                                                |
| `/help`    | `/help`                        | CLI, Telegram | Display commands registered for the current surface in the active locale.                                      |
| `/home`    | `/home`                        | CLI, Telegram | Dashboard: today's date, pending reminders and the next reminder (`/start` in Telegram opens the same screen). |
| `/start`   | `/start`                       | Telegram      | Show welcome message (with quick-action menu).                                                                 |
| `/exit`    | `/exit`                        | CLI           | Exit the interactive terminal REPL.                                                                            |

---

## `todo` Flags

| Flag          | Used with       | Meaning                            |
| ------------- | --------------- | ---------------------------------- |
| `-name`, `-n` | `/set`, `/edit` | List name                          |
| `-date`, `-d` | `/set`, `/edit` | Optional date (`none` for no date) |
| `-tasks`      | `/set`          | Tasks separated by `#`             |
| `-add`        | `/edit`         | Add tasks                          |
| `-rm`         | `/edit`         | Remove a task by number            |

```text
/set todo -name "shopping" -tasks "rice # oil"
/list todo
/done todo 1 2
/undone todo 1 2
/edit todo 1 -add "milk"
/del todo 1
```

---

## `rem` Flags & Input Rules

| Field  | Flags         | Accepted Formats & Validation                                                                                                                                                    |
| ------ | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name` | `-name`, `-n` | 1–100 non-empty characters. Quote multi-word names: `-name "azmon fizik"`. Digits inside reminder names are preserved as entered.                                                |
| `date` | `-date`, `-d` | Jalali by default (`YYYY MM DD`, `YYYY/MM/DD`, `YYYY-MM-DD`, or 2-digit year like `05/09/24` -> `1405/09/24`). Supports `gregorian` when configured. Persian/Arabic digits work. |
| `time` | `-time`, `-t` | 24-hour `HH:MM` (also accepts single-digit hour like `8:05` and Persian/Arabic digits). Combined date+time in the past returns `err.past`.                                       |
| `lead` | `-pre`        | Integer `0`–`1440` minutes overriding the global `pre` setting for that reminder (`0` disables pre-reminder).                                                                    |

### Examples

```text
/set rem -name "azmon fizik" -date 1405 09 24 -time 18:00
/set rem -n Dentist -d 1405/10/03 -t 10:30 -pre 45
/list rem
/edit rem 1 -time 19:00
/edit rem 1 -name "azmon shimi"
/del rem 1
/del rem all
```

---

## Settings (`/setting`)

| Key                                  | Values                                | Default            | Effect                                                             |
| ------------------------------------ | ------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `lang.cli` (alias `lang` in CLI)     | `en`, `fgl`                           | Prompted first run | Terminal UI language (`fgl` uses ASCII Latin script only)          |
| `lang.tg` (alias `lang` in Telegram) | `fa`, `en`                            | `fa`               | Telegram bot UI & notification language (`fa` uses Persian digits) |
| `pre`                                | `0`–`1440`                            | `30`               | Default pre-reminder lead time in minutes                          |
| `calendar`                           | `jalali`, `gregorian`                 | `jalali`           | Calendar used when parsing and formatting dates                    |
| `tz`                                 | Valid IANA timezone                   | `Asia/Tehran`      | Local timezone for converting inputs to/from stored UTC ISO-8601   |
| `channels`                           | `telegram`, `windows`, `both`, `none` | `both`             | Target channels for Worker Cron and Windows daemon notifications   |

---

## CLI Non-Interactive Subcommands & Flags

```text
# Interactive REPL flags
pnpm --filter @niloofar/cli start [--ascii] [--local]

# Remote connection config (~/.niloofar/config.json, mode 0600)
pnpm --filter @niloofar/cli start config show
pnpm --filter @niloofar/cli start config set api-url <https-worker-url>
pnpm --filter @niloofar/cli start config set api-token <api-token>

# Windows notification daemon
pnpm --filter @niloofar/cli start daemon run
pnpm --filter @niloofar/cli start daemon install
pnpm --filter @niloofar/cli start daemon uninstall
```

- `--local` uses DEV-ONLY `~/.niloofar/dev-data.json` storage instead of the remote Worker API.
- `--ascii` forces plain ASCII symbols in terminal output (`NO_COLOR=1` disables ANSI styling).
- `daemon install` / `daemon uninstall` may require an **elevated terminal ("Run as Administrator")** on Windows; permission failures return `cli.daemon_access_denied`.
- Background logs are written to `~/.niloofar/daemon.log` with `apiToken` and `Bearer` headers redacted.

---

## Worker Scripts & HTTP Routes

### Build & Deploy Scripts

`@niloofar/core` exports `./dist/index.js` as its default runtime entry point, so **`@niloofar/core` must be built before deploying with Wrangler**:

```bash
pnpm --filter @niloofar/core build
pnpm --filter @niloofar/worker exec wrangler deploy
# or both together:
pnpm --filter @niloofar/worker run deploy
```

### HTTP Endpoints

| Method & Path                         | Auth Header                                             | Purpose                                                    |
| ------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| `POST /telegram/webhook`              | `X-Telegram-Bot-Api-Secret-Token` + `OWNER_TELEGRAM_ID` | Telegram update webhook (`message`, `callback_query`)      |
| `POST /api/telegram/setup`            | `Authorization: Bearer <API_TOKEN>`                     | Register webhook & localized `setMyCommands` menu          |
| `GET /api/telegram/status`            | `Authorization: Bearer <API_TOKEN>`                     | Query Telegram `getWebhookInfo`                            |
| `GET /api/reminders`                  | `Authorization: Bearer <API_TOKEN>`                     | List pending reminders sorted by due time                  |
| `POST /api/reminders`                 | `Authorization: Bearer <API_TOKEN>`                     | Create a reminder                                          |
| `DELETE /api/reminders`               | `Authorization: Bearer <API_TOKEN>`                     | Delete all reminders (returns the deleted count in `data`) |
| `GET /api/reminders/:id`              | `Authorization: Bearer <API_TOKEN>`                     | Get one reminder by ID                                     |
| `PATCH /api/reminders/:id`            | `Authorization: Bearer <API_TOKEN>`                     | Partially update a reminder                                |
| `DELETE /api/reminders/:id`           | `Authorization: Bearer <API_TOKEN>`                     | Delete one reminder and its delivery records               |
| `GET / POST / DELETE /api/todos`      | `Authorization: Bearer <API_TOKEN>`                     | List, create, or delete all todo lists                     |
| `GET / PATCH / DELETE /api/todos/:id` | `Authorization: Bearer <API_TOKEN>`                     | Read, update, or delete one todo list                      |
| `PATCH /api/todos/:id/items/:task`    | `Authorization: Bearer <API_TOKEN>`                     | Mark a task done or not done                               |
| `GET /api/settings`                   | `Authorization: Bearer <API_TOKEN>`                     | Get all settings                                           |
| `GET / PUT /api/settings/:key`        | `Authorization: Bearer <API_TOKEN>`                     | Get or update one setting                                  |
| `GET /api/due?channel=windows`        | `Authorization: Bearer <API_TOKEN>`                     | Fetch undelivered notifications for a channel              |
| `POST /api/ack`                       | `Authorization: Bearer <API_TOKEN>`                     | Acknowledge delivered notifications                        |

---

## Short launch command (`nilo`)

```bash
pnpm --filter @niloofar/cli build
node packages/cli/dist/main.js shortcut install
```

`shortcut install` writes `nilo.cmd` (PowerShell, cmd) and `nilo` (Git Bash) into `~/.niloofar/bin` and prints a PowerShell statement that adds that folder to your user PATH once (it never uses `setx`). After opening a new terminal, `nilo` starts the app and `nilo daemon install`, `nilo config show`, `nilo --ascii` work like the long form. The shortcut runs the built `dist/` files, so rebuild with `pnpm --filter @niloofar/cli build` after changing the code, and run `shortcut install` again if Node moves. `shortcut uninstall` removes the files and prints the PowerShell statement that removes the folder from PATH.
