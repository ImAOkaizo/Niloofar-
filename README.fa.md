# نیلوفر (Niloofar)

[![CI](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml/badge.svg)](https://github.com/ImAOkaizo/Niloofar-/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English README](README.md)

**نیلوفر** یک دستیار شخصی یادآور تک‌کاربره با دو رابط کاربری همگام است که روی یک هسته‌ی مشترک TypeScript اجرا می‌شود و رایگان روی **Cloudflare Workers + D1** میزبانی می‌شود:

۱. **ترمینال و سرویس ویندوز (`@niloofar/cli`)** — محیط خط فرمان تعاملی (`en` و فینگلیش `fgl`) به همراه سرویس پس‌زمینه برای نمایش اعلان‌های دسکتاپ ویندوز (`node-notifier`).
۲. **ربات تلگرام (`@niloofar/worker`)** — رابط دکمه‌محور با کیبورد شیشه‌ای (`fa` و `en`) متصل به Cloudflare D1 و Cron Trigger دقیقه‌ای که حتی وقتی کامپیوتر خاموش است، اعلان‌ها را سر وقت می‌فرستد.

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

## پیش‌نمایش (Demo)

<!-- پس از ضبط GIF، فایل docs/demo.gif را قرار دهید -->

> **جایگاه Demo:** پس از ضبط یک ویدیوی کوتاه یا GIF از محیط ترمینال و تلگرام، فایل را با نام `docs/demo.gif` ذخیره و اینجا اضافه کنید (`![Niloofar Demo](docs/demo.gif)`).

---

## راهنمای نصب و راه‌اندازی کامل

### پیش‌نیازها

- **Node.js 20+** و **pnpm 10+**
- اکانت رایگان **Cloudflare** (`wrangler login`)
- ساخت یک ربات تلگرام از طریق [`@BotFather`](https://t.me/BotFather)
- داشتن **شناسه عددی تلگرام** (User ID) خودتان

### ۱. دریافت کد و نصب وابستگی‌ها

```bash
git clone https://github.com/ImAOkaizo/Niloofar-.git
cd Niloofar-
pnpm install
```

### ۲. ساخت دیتابیس D1 و اجرای مایگریشن‌ها

وارد اکانت Cloudflare شوید و دیتابیس D1 را بسازید:

```bash
pnpm --filter @niloofar/worker exec wrangler login
pnpm --filter @niloofar/worker exec wrangler d1 create niloofar-db
```

مقدار `database_id` نمایش‌داده‌شده را در فایل `packages/worker/wrangler.toml` قرار دهید:

```toml
[[d1_databases]]
binding = "DB"
database_name = "niloofar-db"
database_id = "<your-d1-database-id>"
```

سپس جدول‌های دیتابیس را روی D1 ریموت (و در صورت نیاز لوکال) بسازید:

```bash
pnpm --filter @niloofar/worker exec wrangler d1 migrations apply niloofar-db --remote
# اختیاری، برای تست محلی با wrangler dev:
pnpm --filter @niloofar/worker exec wrangler d1 migrations apply niloofar-db --local
```

### ۳. تنظیم Secretهای Worker

دو رشته تصادفی طولانی برای `API_TOKEN` و `WEBHOOK_SECRET` بسازید و هر چهار Secret را در Cloudflare ثبت کنید (هرگز مقادیر واقعی را در مخزن Git ذخیره نکنید):

```bash
pnpm --filter @niloofar/worker exec wrangler secret put API_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put BOT_TOKEN
pnpm --filter @niloofar/worker exec wrangler secret put WEBHOOK_SECRET
pnpm --filter @niloofar/worker exec wrangler secret put OWNER_TELEGRAM_ID
```

برای اجرای محلی با `wrangler dev`، فایل `packages/worker/.dev.vars.example` را با نام `packages/worker/.dev.vars` کپی و تکمیل کنید. فهرست تمام متغیرها در [`.env.example`](.env.example) آمده است.

### ۴. بیلد گرفتن از `@niloofar/core` و دیپلوی Worker

نقطه ورود پیش‌فرض `@niloofar/core` فایل کامپایل‌شده‌ی `./dist/index.js` است؛ بنابراین **حتماً قبل از اجرای `wrangler deploy` باید پکیج `core` بیلد شده باشد**:

```bash
pnpm --filter @niloofar/core build
pnpm --filter @niloofar/worker exec wrangler deploy
```

_(یا از اسکریپت `pnpm --filter @niloofar/worker run deploy` استفاده کنید که هر دو مرحله را پشت سر هم انجام می‌دهد.)_

آدرس Worker دیپلوشده را که Wrangler چاپ می‌کند یادداشت کنید (مثلاً `https://niloofar-worker.<your-subdomain>.workers.dev`).

### ۵. ثبت Webhook و منوی دستورهای تلگرام

ثبت وب‌هوک و دستورهای ربات از سمت سرور Cloudflare انجام می‌شود تا حتی اگر اینترنت سیستم شما مستقیم به `api.telegram.org` دسترسی نداشت، تنظیمات انجام شود:

```bash
curl -X POST "https://niloofar-worker.<your-subdomain>.workers.dev/api/telegram/setup" \
  -H "Authorization: Bearer <your-api-token>"
```

برای اطمینان از وضعیت وب‌هوک:

```bash
curl "https://niloofar-worker.<your-subdomain>.workers.dev/api/telegram/status" \
  -H "Authorization: Bearer <your-api-token>"
```

سپس ربات را در تلگرام باز کنید و `/start` بزنید.

### ۶. بیلد و تنظیم CLI ترمینال

پکیج CLI را بسازید (به‌صورت خودکار ابتدا `@niloofar/core` را هم می‌سازد):

```bash
pnpm --filter @niloofar/cli build
```

آدرس Worker و توکن API را یک بار در `~/.niloofar/config.json` (بیرون از مخزن کد) ذخیره کنید:

```bash
pnpm --filter @niloofar/cli start config set api-url https://niloofar-worker.<your-subdomain>.workers.dev
pnpm --filter @niloofar/cli start config set api-token <your-api-token>
pnpm --filter @niloofar/cli start config show
```

اجرای محیط تعاملی ترمینال:

```bash
pnpm --filter @niloofar/cli start
```

_(همچنین می‌توانید فایل ساخته‌شده را از هر مسیر با `node /path/to/repo/packages/cli/dist/main.js` اجرا کنید، در حالت توسعه از `pnpm --filter @niloofar/cli dev` استفاده کنید، فلگ `--ascii` را برای نمایش ساده بزنید، یا برای تست محلی بدون سرور از `--local` استفاده کنید.)_

### ۷. نصب سرویس پس‌زمینه اعلان ویندوز (Daemon)

ثبت اجرای خودکار هنگام ورود به ویندوز در Task Scheduler:

```bash
pnpm --filter @niloofar/cli start daemon install
```

> **نکته دسترسی Administrator:** بسته به تنظیمات امنیتی ویندوز، اجرای `daemon install` یا `daemon uninstall` ممکن است نیاز به ترمینال با دسترسی مدیر (**Run as Administrator**) داشته باشد. اگر ویندوز خطای `Access is denied` بدهد، برنامه پیام واضحی برای اجرای دوباره در ترمینال Administrator نمایش می‌دهد.

ویژگی‌های سرویس پس‌زمینه:

- **اجرای کاملاً مخفی (بدون پنجره ترمینال):** از اسکریپت `~/.niloofar/daemon-launch.vbs` و `wscript.exe` (`SW_HIDE`) استفاده می‌کند تا هیچ پنجره کنسولی باز نشود یا چشمک نزند.
- **اجرا روی باتری و بدون محدودیت زمانی:** با XML مخصوص Task Scheduler تنظیم می‌شود تا روی باتری لپ‌تاپ هم شروع شود و متوقف نشود (`DisallowStartIfOnBatteries=false` و `StopIfGoingOnBatteries=false`) و بدون سقف زمانی ۷۲ ساعته (`ExecutionTimeLimit=PT0S`) فعال بماند.
- **لاگ بدون افشای رمز:** رویدادهای شروع، نمایش اعلان و کدهای خطا در `~/.niloofar/daemon.log` ذخیره می‌شوند و توکن‌ها به‌طور خودکار به `[REDACTED]` تبدیل می‌شوند.
- **دستورهای جانبی دیمون:**
  - اجرای مستقیم در پیش‌زمینه برای دیباگ: `pnpm --filter @niloofar/cli start daemon run`
  - حذف تسک ویندوز و فایل لانچر: `pnpm --filter @niloofar/cli start daemon uninstall`

---

## مرجع دستورها

نام دستورها و فلگ‌ها در هر دو محیط ترمینال و تلگرام **همیشه انگلیسی** است و فقط پیام‌ها ترجمه می‌شوند (`en`/`fgl` در ترمینال و `fa`/`en` در تلگرام). برای مرجع کامل به همراه مثال‌ها فایل [`docs/commands.md`](docs/commands.md) را ببینید.

### دستورهای ثبت‌شده

| دستور      | ساختار                                                                     | محیط            | توضیح                                                                               |
| ---------- | -------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------- |
| `/set`     | `/set rem [-name <name>] [-date <date>] [-time <time>] [-pre <min>]`       | ترمینال، تلگرام | ساخت یادآور (در نبود فلگ‌ها، سوال مرحله‌به‌مرحله یا دکمه‌های تلگرام)                |
| `/list`    | `/list rem`                                                                | ترمینال، تلگرام | نمایش یادآورهای در انتظار به ترتیب زمان موعد                                        |
| `/edit`    | `/edit rem <id> [-name <name>] [-date <date>] [-time <time>] [-pre <min>]` | ترمینال، تلگرام | ویرایش فقط بخش انتخاب‌شده (تغییر تاریخ/ساعت/پیش‌یادآوری وضعیت اعلان را ریست می‌کند) |
| `/del`     | `/del rem [<id>\|all]`                                                     | ترمینال، تلگرام | حذف یکی با تایید، حذف همه با تایید قوی، یا نمایش فهرست در نبود شناسه                |
| `/setting` | `/setting [<key> <value>]`                                                 | ترمینال، تلگرام | مشاهده یا تغییر تنظیمات                                                             |
| `/help`    | `/help`                                                                    | ترمینال، تلگرام | نمایش فهرست دستورها                                                                 |
| `/home`    | `/home`                                                                    | ترمینال، تلگرام | صفحه اصلی: تاریخ امروز، یادآورهای در انتظار و یادآور بعدی                           |
| `/start`   | `/start`                                                                   | تلگرام          | نمایش پیام خوش‌آمد                                                                  |
| `/exit`    | `/exit`                                                                    | ترمینال         | خروج از محیط خط فرمان                                                               |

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

| مسیر                                                | احراز هویت                                              | کاربرد                                       |
| --------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| `POST /telegram/webhook`                            | `X-Telegram-Bot-Api-Secret-Token` + `OWNER_TELEGRAM_ID` | وب‌هوک تلگرام (`message` و `callback_query`) |
| `POST /api/telegram/setup`                          | `Authorization: Bearer <API_TOKEN>`                     | ثبت وب‌هوک و منوی دستورهای تلگرام            |
| `GET /api/telegram/status`                          | `Authorization: Bearer <API_TOKEN>`                     | بررسی وضعیت فعلی وب‌هوک در تلگرام            |
| `GET / POST / DELETE /api/reminders`                | `Authorization: Bearer <API_TOKEN>`                     | دریافت فهرست، ساخت، یا حذف همه یادآورها      |
| `GET / PATCH / DELETE /api/reminders/:id`           | `Authorization: Bearer <API_TOKEN>`                     | دریافت، ویرایش جزئی، یا حذف یک یادآور        |
| `GET /api/settings`، `GET / PUT /api/settings/:key` | `Authorization: Bearer <API_TOKEN>`                     | خواندن یا تغییر تنظیمات مشترک                |
| `GET /api/due?channel=windows`                      | `Authorization: Bearer <API_TOKEN>`                     | دریافت اعلان‌های در نوبت برای ویندوز         |
| `POST /api/ack`                                     | `Authorization: Bearer <API_TOKEN>`                     | تایید تحویل اعلان‌های نمایش‌داده‌شده         |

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
