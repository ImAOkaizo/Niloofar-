# Niloofar 2.0 — Project Plan (Milestone 1: Reminders)

> Read this file fully before writing code. Then read `AGENTS.md` for working rules.
> This spec is the source of truth. If something is ambiguous, pick the simplest option consistent with this document, note it in `docs/decisions.md`, and continue.

## 1. What we are building

**Niloofar 2.0** is a personal command-based assistant with two front-ends that share one brain:

1. **Terminal (CLI)** — an interactive REPL on the owner's Windows PC.
2. **Telegram bot** — hosted on the **free** Cloudflare Workers plan, mostly **button-driven**.

Both front-ends talk to the same data (stored in Cloudflare) and run the same core logic, so a reminder created in Telegram appears in the terminal and vice versa.

It is a portfolio project for GitHub: clean architecture, tests, bilingual README, CI.

**Milestone 1 scope (this document):** `/help`, `/setting`, and the **reminder** feature (`rem`): `/set`, `/list`, `/edit`, `/del`, plus notifications (Telegram at exact time, Windows toast when PC is on).

**Out of scope for M1** (design so they can be added later, do NOT build): notes, todos, other item types, recurring reminders, multi-user, LLM/natural-language chat, offline CLI mode, web UI.

## 2. Tech stack (decided)

| Concern               | Choice                                            |
| --------------------- | ------------------------------------------------- |
| Language              | TypeScript (strict), Node 20+                     |
| Monorepo              | pnpm workspaces                                   |
| Telegram              | grammY (`webhookCallback(bot, "cloudflare-mod")`) |
| Hosting               | Cloudflare Workers (free plan) + Wrangler         |
| Database              | Cloudflare D1 (SQLite)                            |
| Scheduling            | Workers Cron Trigger, every minute                |
| Jalali calendar       | `jalaali-js`                                      |
| Windows notifications | `node-notifier`                                   |
| CLI input             | `node:readline` (no heavy CLI framework)          |
| Tests                 | Vitest                                            |
| Lint/format           | ESLint + Prettier                                 |

Do not add other dependencies without a clear reason written in `docs/decisions.md`.

## 3. Repository layout

```
niloofar/
├─ packages/
│  ├─ core/        # pure logic: parser, commands, services, i18n, jalali/time utils, types
│  ├─ cli/         # REPL + daemon (Windows notifier)
│  └─ worker/      # Cloudflare Worker: Telegram webhook, REST API, cron
├─ docs/           # architecture.md, decisions.md
├─ .github/workflows/ci.yml
├─ .env.example
├─ AGENTS.md  PLAN.md  README.md  README.fa.md  LICENSE (MIT)
└─ package.json, pnpm-workspace.yaml, tsconfig.base.json
```

### Architecture rule

`core` has **no** knowledge of terminal, Telegram, HTTP, or D1. It depends only on interfaces:

```ts
interface Storage {
  /* reminders + settings + sessions + notification log */
}
interface Clock {
  now(): Date;
}
interface ReminderService {
  create(input): Promise<Reminder>;
  list(): Promise<Reminder[]>;
  get(id): Promise<Reminder | null>;
  update(id, patch): Promise<Reminder>; // patch = only changed fields
  delete(id): Promise<void>;
  deleteAll(): Promise<number>;
}
```

- `worker` provides `D1Storage` and exposes the service over a REST API (`/api/...`, Bearer token).
- `cli` provides `RemoteReminderService` which implements the **same interface** by calling that REST API.
- Tests use `InMemoryStorage` and a fake `Clock`.

## 4. Command language (identical in terminal and Telegram)

Command words and flags are **always English and never translated**, regardless of UI language. Only messages are localized.

```
/<verb> <type> [id|all] [-flag value ...]
```

Verbs: `set`, `list`, `edit`, `del`, plus standalone `/help`, `/setting`, `/start` (Telegram only, = welcome).
Type: `rem` (only type in M1; parser must be generic so `note`/`todo` can be registered later by adding one module).

### Tokenizer

- Whitespace separated; double quotes group words: `-name "azmon fizik"`.
- Flags start with `-`. A flag takes exactly one value.
- Unknown flag → localized error `err.unknown_flag` listing valid flags.
- Normalize Persian/Arabic digits (۰-۹, ٠-٩) to ASCII everywhere in input.

### `rem` fields

| Field | Flags         | Format                                                    | Rules                                                                               |
| ----- | ------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| name  | `-name`, `-n` | text                                                      | required, 1–100 chars                                                               |
| date  | `-date`, `-d` | Jalali **year month day**, separated by space, `/` or `-` | e.g. `1405 09 24`, `05/09/24` (2-digit year ⇒ `14xx`). Must be a valid Jalali date. |
| time  | `-time`, `-t` | `HH:MM` 24h                                               | `18:00`, also accept `8:05` and Persian digits                                      |
| lead  | `-pre`        | integer minutes (0–1440)                                  | optional; overrides the default pre-reminder for this item only                     |

Due moment = (date, time) in the owner's timezone (default `Asia/Tehran`) → stored as UTC ISO string. Reject moments in the past (`err.past`).

### Verbs

- **`/set rem [flags]`** — create. If any required flag is missing, switch to **guided mode** (ask only for the missing fields, one at a time). Success shows `#id`, name, Jalali date, time, and the notification times.
- **`/list rem`** — all pending reminders sorted by due time: `id, name, jalali date, time`. Empty state has its own message.
- **`/edit rem <id> [flags]`** — with flags: change only those fields. Without flags: ask "which field?" (`name`/`date`/`time`/`pre`), then ask the new value, change **only that field**. Editing date/time resets that reminder's notification state (it can fire again).
- **`/del rem <id>`** — delete one, with y/n confirmation.
- **`/del rem all`** — delete everything of that type, with a strong confirmation (terminal: user must type `HAZF`/`DELETE` depending on language; Telegram: confirm button).
- **`/del rem`** (no id, no `all`) — never deletes; shows the list and asks which one.
- IDs are stable per owner, auto-increment, **never reused or renumbered** after deletes.
- Unknown id → `err.not_found`.

### `/help`

Auto-generated from the command registry (each command registers name, usage, one-line description per language). Adding a command must automatically update `/help`, the Telegram command menu, and docs.

### `/setting`

Settings (stored in D1, shared by both front-ends unless noted):

| Key        | Values                       | Default            | Notes                          |
| ---------- | ---------------------------- | ------------------ | ------------------------------ |
| `lang.cli` | `en`, `fgl`                  | asked on first run | terminal only                  |
| `lang.tg`  | `fa`, `en`                   | `fa`               | Telegram only                  |
| `pre`      | minutes (0–1440)             | 30                 | default pre-reminder lead time |
| `calendar` | `jalali`, `gregorian`        | `jalali`           | input + display format         |
| `tz`       | IANA tz                      | `Asia/Tehran`      |                                |
| `channels` | any of `telegram`, `windows` | both               | which channels notify          |

- Terminal: `/setting` shows a numbered menu (pick number → prompt for new value). Quick form: `/setting pre 15`, `/setting lang fgl`.
- Telegram: `/setting` shows inline buttons (language, pre-reminder with presets 5/15/30/60/custom, calendar, channels).
- Language is chosen once; later launches skip the prompt.

## 5. UX specs

### Terminal (languages `en`, `fgl`)

First run: language prompt (`1) en  2) fgl`) → welcome → hint to type `/help`. After that, straight to the prompt. Prompt string: `> `. No Persian script in terminal output (Finglish = Persian in Latin letters, e.g. "Salam! Man Niloofar hastam"). Use plain ASCII + a few safe symbols (`✔`, `─`); provide `NO_COLOR`/`--ascii` fallback.

Reference session (fgl):

```
> /setting
  ── Tanzimat ──────────────────────────
  1) Zaban ............ fgl
  2) Pish-yaadavari ... 30 daghighe
  3) Taghvim .......... Shamsi
  4) Mantaghe-ye zamani  Asia/Tehran
  5) Kanal-e e'lan .... Windows + Telegram
  Shomare-ye mored-e nazar ra bezan (ya 0 baraye khorooj):
> 2
  Chand daghighe ghabl az yaadavari e'lam konam? (felan: 30)
> 15
  ✔ Pish-yaadavari shod 15 daghighe.

> /set rem -date 1405 09 24 -time 18:00 -name "azmon fizik"
  ✔ Yaadavar sakhte shod:
    #1  azmon fizik
        24 Azar 1405 - 18:00
        E'lan: 17:45 va 18:00

> /list rem
  #  Esm             Tarikh          Saat
  1  azmon fizik     24 Azar 1405    18:00

> /del rem 1
  Yaadavar #1 (azmon fizik) hazf shavad? (y/n)
> y
  ✔ Hazf shod.
```

### Telegram (languages `fa`, `en`)

**Button-driven. Users are never expected to type flags**, though flag syntax must still work if typed (same parser). Commands (`/set`, `/list`, `/del`, `/edit`, `/setting`, `/help`) are entry points registered in Telegram's command menu; everything after is inline keyboards plus short free-text answers (name, custom date, custom time).

Flows:

- **`/set`** → choose type `[⏰ Reminder]` → ask name (text) → date buttons `[Today][Tomorrow][Day after][✏️ other]` → time buttons `[08:00][12:00][18:00][✏️ other]` → confirmation card with `[✏️ Edit][🗑 Delete]`.
- **`/list`** → one button per reminder (`id · name · date time`) + `[🗑 Delete all]`. Tapping one opens a detail card `[✏️ Edit][🗑 Delete][⬅️ Back]`.
- **Edit** → buttons `[Name][Date][Time][Lead]` → ask new value → update only that field.
- **Delete** → `[Yes, delete][No]`. Delete-all is the `/del rem all` equivalent with a double confirmation.
- **`/setting`** → inline keyboard for each setting.
- Notification message (fa): `⏰ یادآوری: آزمون فیزیک — ۱۸:۰۰` (and the pre-reminder variant: "تا ۳۰ دقیقه دیگه").

Telegram specifics:

- Workers are stateless ⇒ store conversation state (current step, partial draft) in a D1 `sessions` table with expiry (15 min).
- `callback_data` max 64 bytes ⇒ use compact encodings like `rem:del:3`.
- Persian UI uses Persian digits and Jalali dates in messages; internally always ASCII digits.

### Shared-text rule

Same operation ⇒ same command syntax and same result data in both front-ends. **Only the presentation layer differs** (REPL text vs buttons; welcome/help/explanatory messages may differ per front-end and language). Core returns structured results (`{ok, data}` / `{ok:false, errorCode, params}`), never preformatted strings; each front-end renders via i18n keys.

## 6. i18n

- Locale files: `core/src/i18n/{en,fgl,fa}.json` (flat dotted keys, `{param}` placeholders). Ship UI messages for: welcome, help (per-command descriptions), setting labels/prompts, rem success/list/empty/confirm texts, all error codes, notification texts (pre + due).
- **No user-facing string may be hardcoded** outside locale files.
- Terminal uses `en` + `fgl`; Telegram uses `fa` + `en`. `fgl` is a hand-written Finglish style (casual, e.g. "salam", "hazf shod", "daghighe").
- Test: every locale defines the same set of keys it needs (CLI locales share keys with each other; TG locales share keys with each other); failing key-parity test breaks CI.

## 7. Notifications

Source of truth: D1. Each reminder has two notification moments: **pre** = due − lead (lead = per-item `-pre` or global `pre`) and **due**.

Tables track delivery per `(reminder_id, kind[pre|due], channel[telegram|windows])` so nothing sends twice.

**Telegram (always at the exact time, even if PC is off):**
Cron Trigger runs every minute → find undelivered `pre`/`due` moments that are ≤ now → send Telegram message to the owner → mark delivered. If a moment is more than 24 h late, still send once with a "missed" wording.

**Windows (when PC is on):**
`niloofar daemon` polls `GET /api/due?channel=windows` every 30 s, shows a toast via `node-notifier`, then `POST /api/ack`. On daemon start it also shows undelivered/missed items (grouped into one toast if several).

- `niloofar daemon install` registers autostart at user logon (Task Scheduler `schtasks`), `daemon uninstall` removes it, `daemon run` runs in foreground (for debugging).
- Channels are respected via the `channels` setting.

Edge cases: editing date/time/lead clears delivery state for that reminder; deleting removes it; `lead = 0` ⇒ no pre notification; if pre moment is already past when creating, skip the pre notification (only `due`).

## 8. Data model (D1)

```
reminders(id INTEGER PK AUTOINCREMENT, name TEXT, due_at TEXT /*UTC ISO*/, lead_min INTEGER NULL,
          created_at TEXT, updated_at TEXT)
settings(key TEXT PK, value TEXT)
deliveries(reminder_id INTEGER, kind TEXT, channel TEXT, delivered_at TEXT,
           PRIMARY KEY(reminder_id, kind, channel))
sessions(chat_id TEXT PK, state TEXT /*JSON*/, expires_at TEXT)
```

Use AUTOINCREMENT so ids are never reused. Single-owner system in M1 (owner = `OWNER_TELEGRAM_ID`); keep storage access behind the `Storage` interface so multi-user could be added later. Migrations live in `packages/worker/migrations/`.

## 9. Security

- Telegram webhook: set `secret_token`, verify `X-Telegram-Bot-Api-Secret-Token`; ignore any update whose sender id ≠ `OWNER_TELEGRAM_ID`.
- REST API: `Authorization: Bearer <API_TOKEN>` on every route; constant-time compare.
- Secrets (`BOT_TOKEN`, `API_TOKEN`, `WEBHOOK_SECRET`, `OWNER_TELEGRAM_ID`) via `wrangler secret`; local dev via `.dev.vars` (git-ignored). CLI stores `API_URL` + `API_TOKEN` in a per-user config file outside the repo, git-ignored if it ever lands inside.
- Never log tokens. Commit only `.env.example`.
- Validate every input at the boundary (parser), not deep inside.

## 10. Testing & quality gates

Must have (Vitest):

- tokenizer/parser (quotes, flags, short flags, Persian digits, errors)
- Jalali ↔ UTC conversion (incl. 2-digit year, invalid dates, month lengths, Esfand leap year, tz Asia/Tehran)
- `ReminderService` against `InMemoryStorage` with fake `Clock` (create/list/edit-only-one-field/delete/delete-all/past-date rejection/id never reused)
- notification scheduling logic: pre/due due-ness, no double send, edit resets, lead 0, missed-late case
- i18n key parity
- API auth (valid/invalid token), webhook secret/owner check (with mocks)

CI (`.github/workflows/ci.yml`): install → lint → typecheck → test on push/PR.

## 11. Milestones (build in this order; commit at the end of each)

1. **Foundation** — monorepo, tsconfig, lint/format, CI, `core` skeleton, i18n loader + locale files (`en`,`fgl`,`fa`) with parity test.
   _Done when:_ `pnpm test` and CI pass.
2. **Parser + Jalali/time utils** — tokenizer, command registry, date/time validation.
   _Done when:_ parser and date tests pass.
3. **Reminder service + InMemoryStorage** — full CRUD semantics from §4.
   _Done when:_ service tests pass.
4. **CLI (local dev wiring)** — REPL, language first-run prompt, `/help`, `/setting`, `/set|list|edit|del rem`, guided mode, confirmations. Runs against `InMemoryStorage` first (dev flag), then remote.
   _Done when:_ the reference session in §5 works verbatim in `fgl` and an equivalent in `en`.
5. **Worker + D1** — migrations, `D1Storage`, REST API with auth, cron skeleton.
   _Done when:_ CLI remote mode works against `wrangler dev`.
6. **Telegram bot** — webhook, owner check, button flows (§5), sessions table, command menu registration script.
   _Done when:_ the Telegram flows work against a real test bot; a reminder created in Telegram shows in the CLI `/list rem` and vice versa.
7. **Notifications** — Cron sender for Telegram, Windows daemon + install/uninstall, delivery tracking.
   _Done when:_ a reminder 2 minutes ahead gets pre + due messages on Telegram exactly once and a toast on Windows.
8. **Polish for GitHub** — `README.md` (EN) + `README.fa.md` (FA): what/why, architecture diagram, setup (Cloudflare, BotFather, wrangler deploy, secrets, CLI config, daemon), command reference, demo GIF placeholder; `docs/architecture.md`; MIT license; `.env.example`; issue/PR hygiene.
   _Done when:_ a stranger can deploy from the README alone.

## 12. Acceptance checklist (M1 complete)

- [ ] First terminal run asks `en`/`fgl` once; never again unless changed in `/setting`
- [ ] `/help` lists every registered command with a one-line description (per language)
- [ ] `/set rem` works with flags and in guided mode; Jalali date input validated
- [ ] `/edit rem <id>` changes only the chosen field
- [ ] `/del rem <id>` asks confirmation; `/del rem all` requires strong confirmation; `/del rem` alone never deletes
- [ ] `/list rem` shows id, name, date, time
- [ ] `/setting` changes language, pre-reminder, calendar, tz, channels in both front-ends
- [ ] Telegram is button-driven; typed flag syntax also works
- [ ] Same data visible from CLI and Telegram
- [ ] Telegram notifications at exact pre + due times with PC off; Windows toast with PC on; missed ones surfaced on daemon start
- [ ] No secrets in git; owner-only access enforced
- [ ] Tests + CI green; README (EN/FA) complete
