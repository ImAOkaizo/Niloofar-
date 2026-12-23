# نیلوفر (Niloofar)

[![CI](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml/badge.svg)](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English README](README.md)

**یادآور و لیست کار شخصی با تقویم شمسی، در تلگرام و ترمینال ویندوز؛ رایگان، روی Cloudflare خودتان.**

- **ربات تلگرام** (`fa` و `en`): دکمه‌محور است و اعلان‌ها حتی وقتی کامپیوتر خاموش است می‌رسند.
- **برنامه‌ی ترمینال** (`en` و فینگلیش): دستورهای تایپی، به همراه اعلان اختیاری ویندوز.
- **یک دیتابیس مشترک:** هر چه در یکی اضافه کنید، در دیگری هم دیده می‌شود.

---

## چرا نیلوفر؟

- **یک هسته، دو رابط:** پکیج `@niloofar/core` کاملاً خالص است و هیچ وابستگی به Node، تلگرام، HTTP یا D1 ندارد. هر یادآوری که در تلگرام بسازید یا ویرایش کنید بلافاصله در ترمینال هم دیده می‌شود و برعکس.
- **پشتیبانی بومی از تقویم شمسی:** ورود و نمایش تاریخ شمسی (`1405 09 24`، `05/09/24`)، امکان تغییر به میلادی، تبدیل خودکار ارقام فارسی/عربی، نمایش ارقام فارسی در تلگرام و منطقه‌ی زمانی `Asia/Tehran` به‌صورت پیش‌فرض.
- **تلگرام دکمه‌محور + دستورهای یکسان:** در تلگرام همه‌چیز با دکمه انجام می‌شود و نیازی به تایپ فلگ نیست، اما اگر دستورهای متنی مثل `/set rem -date 1405 09 24 -time 18:00 -name "azmon fizik"` را هم بفرستید، با همان پارسر ترمینال اجرا می‌شوند.
- **اعلان دقیق بدون تکرار:** ثبت وضعیت ارسال به ازای `(reminder_id, kind, channel)` در D1 (فقط ۳ کوئری ثابت در هر اجرای کران)، نمایش اعلان‌های جامانده هنگام روشن شدن ویندوز، و اجرای بی‌سروصدا در پس‌زمینه.
- **میزبانی رایگان:** طراحی‌شده برای اجرای کامل روی پلن رایگان Cloudflare Workers و D1.

---

## معماری سیستم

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

جزئیات کامل معماری و امنیت در [`docs/architecture.md`](docs/architecture.md) نوشته شده است.

---

## راهنمای نصب و راه‌اندازی

همه‌ی دستورها در **ترمینال** اجرا می‌شوند. در ویندوز از **Git Bash** استفاده کنید (PowerShell با بعضی از دستورها سازگار نیست). دستورها را خط به خط و به ترتیب اجرا کنید.

### پیش‌نیازها

| چیزی که لازم دارید                          | از کجا                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| Git (همراه Git Bash)                        | [دانلود](https://git-scm.com/downloads)                                               |
| Node.js نسخه‌ی 22.19 یا بالاتر (نسخه‌ی LTS) | [دانلود](https://nodejs.org/en/download)                                              |
| pnpm نسخه‌ی 10                              | [راهنمای نصب](https://pnpm.io/installation) یا `npm i -g pnpm@10`                     |
| اکانت رایگان Cloudflare                     | [ثبت‌نام](https://dash.cloudflare.com/sign-up)                                        |
| ربات تلگرام                                 | در [@BotFather](https://t.me/BotFather) دستور `/newbot` را بزنید و token را نگه دارید |
| شناسه‌ی عددی تلگرام خودتان                  | از [@userinfobot](https://t.me/userinfobot)                                           |

### نصب سریع

token ربات و شناسه‌ی عددی تلگرام خود را آماده کنید و این دستورها را بزنید:

```bash
git clone https://github.com/ImAOkaizo/Niloofar-.git
cd Niloofar-
pnpm install
pnpm setup:niloofar
```

ویزارد شما را وارد Cloudflare می‌کند، دیتابیس را می‌سازد، سرور را منتشر می‌کند، رمزها را ذخیره می‌کند، تلگرام را وصل می‌کند و برنامه‌ی ترمینال را تنظیم می‌کند. وقتی برای migration پرسید، `y` بزنید. در پایان به ربات خود `/start` بفرستید. برنامه‌ی ترمینال را هر وقت خواستید با `pnpm --filter @niloofar/cli start` باز کنید.

- دستور `pnpm setup:niloofar --dry-run` مراحل را بدون هیچ تغییری نشان می‌دهد.
- گزینه‌ی `--name test` یک نصب جدا می‌سازد. برای آن از **ربات دوم** استفاده کنید، وگرنه ربات اصلی دیگر پیام دریافت نمی‌کند.

<details>
<summary>نصب دستی (فقط اگر نمی‌خواهید از ویزارد استفاده کنید)</summary>

### ۱. دریافت برنامه

```bash
git clone https://github.com/ImAOkaizo/Niloofar-.git
cd Niloofar-
pnpm install
```

### ۲. ساخت دیتابیس

دستور اول مرورگر را باز می‌کند؛ وارد حساب Cloudflare شوید و **Allow** را بزنید.

```bash
pnpm --filter @niloofar/worker exec wrangler login
pnpm --filter @niloofar/worker exec wrangler d1 create niloofar-db
```

خروجی دستور دوم یک `database_id` دارد. اگر پرسید آن را خودکار به config اضافه کند، «نه» بگویید.
فایل `packages/worker/wrangler.toml` را با یک ویرایشگر متن باز کنید، مقدار `database_id` موجود را با مقدار خودتان **جایگزین** و فایل را ذخیره کنید. سپس جدول‌ها را بسازید و با `y` تأیید کنید:

```bash
pnpm --filter @niloofar/worker exec wrangler d1 migrations apply niloofar-db --remote
```

### ۳. انتشار سرور

```bash
pnpm --filter @niloofar/worker run deploy
```

در آخر خروجی آدرسی شبیه `https://niloofar-worker.NAME.workers.dev` می‌بینید. **آن را یادداشت کنید.**

### ۴. ثبت رمزها

اول دو رشته‌ی تصادفی بسازید (این دستور را دو بار اجرا کنید):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

اولی `API_TOKEN` و دومی `WEBHOOK_SECRET` است. `API_TOKEN` را جای امنی نگه دارید، چون در مرحله‌های ۵ و ۶ لازم می‌شود.

هر دستور زیر یک مقدار از شما می‌پرسد. آن را paste کنید و Enter بزنید (چیزی روی صفحه دیده نمی‌شود).

```bash
pnpm --filter @niloofar/worker exec wrangler secret put API_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put WEBHOOK_SECRET
pnpm --filter @niloofar/worker exec wrangler secret put BOT_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put OWNER_TELEGRAM_ID
```

### ۵. اتصال تلگرام

در دستور زیر `WORKER_URL` را با آدرس مرحله‌ی ۳ عوض کنید. خط اول منتظر می‌ماند تا `API_TOKEN` را paste کنید و Enter بزنید.

```bash
read -rs API_TOKEN
curl -X POST "WORKER_URL/api/telegram/setup" -H "Authorization: Bearer $API_TOKEN"
```

حالا در تلگرام ربات خود را باز کنید و `/start` بزنید.

### ۶. تنظیم ترمینال

`WORKER_URL` را عوض کنید. `API_TOKEN` همان مقداری است که در مرحله‌ی ۵ وارد کردید.

```bash
pnpm --filter @niloofar/cli build
pnpm --filter @niloofar/cli start config set api-url WORKER_URL
pnpm --filter @niloofar/cli start config set api-token "$API_TOKEN"
pnpm --filter @niloofar/cli start
```

دستور آخر برنامه را باز می‌کند. برای خروج `/exit` را بزنید.

### ۷. اعلان ویندوز (اختیاری)

```bash
pnpm --filter @niloofar/cli start daemon install
```

اگر خطای `Access is denied` دیدید، ترمینال را با **Run as Administrator** باز کنید و دوباره اجرا کنید. برای حذف:

```bash
pnpm --filter @niloofar/cli start daemon uninstall
```

</details>

## رفع مشکلات

| مشکل                                    | راه حل                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| یادآور نرسید                            | ساعت ۲۴ ساعته است: نیم ساعت بعد از نیمه‌شب `00:30` است و `12:30` یعنی ظهر        |
| خطای `Node.js 22.19.0+ is required`     | نسخه‌ی LTS فعلی را نصب و ترمینال را دوباره باز کنید                              |
| زیردامنه‌ی `workers.dev` ندارید         | در داشبورد Cloudflare بخش Workers & Pages آن را ثبت و ویزارد را دوباره اجرا کنید |
| ویزارد هنگام اتصال تلگرام متوقف شد      | دوباره اجرایش کنید. اگر `API_TOKEN` را پیدا نکرد، با `y` آن را عوض کنید          |
| خطای `Access is denied` هنگام نصب اعلان | ترمینال را با Run as Administrator باز کنید                                      |

---

## مرجع دستورها

نام دستورها و فلگ‌ها در هر دو محیط ترمینال و تلگرام **همیشه انگلیسی** است و فقط پیام‌ها ترجمه می‌شوند (`en`/`fgl` در ترمینال و `fa`/`en` در تلگرام). برای مرجع کامل به همراه مثال‌ها فایل [`docs/commands.md`](docs/commands.md) را ببینید.

### دستورهای ثبت‌شده

| دستور      | ساختار                         | محیط            | توضیح                                                     |
| ---------- | ------------------------------ | --------------- | --------------------------------------------------------- |
| `/set`     | `/set rem\|todo [flags]`       | ترمینال، تلگرام | ساخت یادآور یا لیست کار                                   |
| `/list`    | `/list rem\|todo`              | ترمینال، تلگرام | نمایش یادآورها یا لیست‌های کار                            |
| `/edit`    | `/edit rem\|todo <id> [flags]` | ترمینال، تلگرام | تغییر فقط بخش انتخاب‌شده                                  |
| `/del`     | `/del rem\|todo [<id>\|all]`   | ترمینال، تلگرام | حذف یک مورد یا همه‌ی یک نوع، با تأیید                     |
| `/done`    | `/done todo <list> <task>`     | ترمینال، تلگرام | تیک زدن یک کار                                            |
| `/undone`  | `/undone todo <list> <task>`   | ترمینال، تلگرام | برداشتن تیک یک کار                                        |
| `/setting` | `/setting [<key> <value>]`     | ترمینال، تلگرام | مشاهده یا تغییر تنظیمات                                   |
| `/help`    | `/help`                        | ترمینال، تلگرام | نمایش فهرست دستورها                                       |
| `/home`    | `/home`                        | ترمینال، تلگرام | صفحه اصلی: تاریخ امروز، یادآورهای در انتظار و یادآور بعدی |
| `/start`   | `/start`                       | تلگرام          | نمایش پیام خوش‌آمد                                        |
| `/exit`    | `/exit`                        | ترمینال         | خروج از محیط خط فرمان                                     |

### فلگ‌های `todo`

| فلگ           | دستور           | کاربرد                                 |
| ------------- | --------------- | -------------------------------------- |
| `-name`، `-n` | `/set`، `/edit` | نام لیست                               |
| `-date`، `-d` | `/set`، `/edit` | تاریخ اختیاری (`none` یعنی بدون تاریخ) |
| `-tasks`      | `/set`          | کارها، جدا شده با `#`                  |
| `-add`        | `/edit`         | اضافه کردن کار                         |
| `-rm`         | `/edit`         | حذف کار با شماره‌ی آن                  |

```text
/set todo -name "kharid" -tasks "berenj # rob"
/done todo 1 2
```

### فلگ‌ها و قالب ورودی `rem`

| فیلد   | فلگ‌ها        | قالب و قوانین                                                                                                                                                                                        |
| ------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name` | `-name`، `-n` | ۱ تا ۱۰۰ کاراکتر. برای نام‌های چندکلمه‌ای از گیومه استفاده کنید: `-name "azmon fizik"`.                                                                                                              |
| `date` | `-date`، `-d` | پیش‌فرض شمسی (`YYYY MM DD`، `YYYY/MM/DD`، `YYYY-MM-DD` یا سال دو رقمی مثل `05/09/24` به معنی `1405/09/24`). در صورت تغییر تنظیم تقویم، میلادی نیز پشتیبانی می‌شود. ارقام فارسی/عربی پذیرفته می‌شوند. |
| `time` | `-time`، `-t` | ساعت ۲۴ ساعته `HH:MM` (مثل `18:00` یا `8:05` و ارقام فارسی). زمان گذشته رد می‌شود.                                                                                                                   |
| `lead` | `-pre`        | عدد صحیح بین `0` تا `1440` دقیقه برای این یادآور (`0` پیش‌یادآوری را غیرفعال می‌کند).                                                                                                                |

### تنظیمات (`/setting`)

| کلید                              | مقادیر مجاز                           | پیش‌فرض            | توضیح                            |
| --------------------------------- | ------------------------------------- | ------------------ | -------------------------------- |
| `lang.cli` (یا `lang` در ترمینال) | `en`، `fgl`                           | پرسش در اولین اجرا | زبان رابط ترمینال                |
| `lang.tg` (یا `lang` در تلگرام)   | `fa`، `en`                            | `fa`               | زبان ربات تلگرام                 |
| `pre`                             | `0` تا `1440`                         | `30`               | پیش‌یادآوری پیش‌فرض (دقیقه)      |
| `calendar`                        | `jalali`، `gregorian`                 | `jalali`           | تقویم ورودی و نمایش              |
| `tz`                              | شناسه IANA                            | `Asia/Tehran`      | منطقه‌ی زمانی تبدیل تاریخ و ساعت |
| `channels`                        | `telegram`، `windows`، `both`، `none` | `both`             | کانال‌های فعال ارسال اعلان       |

### زیرفرمان‌های خط فرمان (CLI Subcommands)

```text
config show
config set api-url <url>
config set api-token <token>
daemon run
daemon install
daemon uninstall
```

### مسیرهای HTTP در Worker

| مسیر                                                  | احراز هویت                                              | کاربرد                                       |
| ----------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| `POST /telegram/webhook`                              | `X-Telegram-Bot-Api-Secret-Token` + `OWNER_TELEGRAM_ID` | وب‌هوک تلگرام (`message` و `callback_query`) |
| `POST /api/telegram/setup`                            | `Authorization: Bearer <API_TOKEN>`                     | ثبت وب‌هوک و منوی دستورهای تلگرام            |
| `GET /api/telegram/status`                            | `Authorization: Bearer <API_TOKEN>`                     | بررسی وضعیت فعلی وب‌هوک در تلگرام            |
| `GET / POST / DELETE /api/reminders`                  | `Authorization: Bearer <API_TOKEN>`                     | دریافت فهرست، ساخت، یا حذف همه یادآورها      |
| `GET / PATCH / DELETE /api/reminders/:id`             | `Authorization: Bearer <API_TOKEN>`                     | دریافت، ویرایش جزئی، یا حذف یک یادآور        |
| `GET / POST / DELETE /api/todos` (و `/api/todos/:id`) | `Authorization: Bearer <API_TOKEN>`                     | مدیریت لیست‌های کار                          |
| `GET /api/settings`، `GET / PUT /api/settings/:key`   | `Authorization: Bearer <API_TOKEN>`                     | خواندن یا تغییر تنظیمات مشترک                |
| `GET /api/due?channel=windows`                        | `Authorization: Bearer <API_TOKEN>`                     | دریافت اعلان‌های در نوبت برای ویندوز         |
| `POST /api/ack`                                       | `Authorization: Bearer <API_TOKEN>`                     | تایید تحویل اعلان‌های نمایش‌داده‌شده         |

---

## توسعه و بررسی کیفیت

```bash
pnpm lint            # بررسی قوانین سخت‌گیرانه‌ی ESLint
pnpm format:check    # بررسی فرمت کدها با Prettier
pnpm typecheck       # بررسی تایپ‌ها در کل workspace
pnpm build:packages  # ساخت core، cli و worker
pnpm test            # ساخت core و اجرای تست‌های Vitest (بدون تکرار dist/)
```

---

## مجوز (License)

این پروژه تحت مجوز [MIT](LICENSE) منتشر شده است.
