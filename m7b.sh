mkdir -p packages/core/src/i18n packages/core/src/services

cat > packages/core/src/i18n/en.json <<'EOF'
{
  "help.title": "Available commands:",
  "help.cmd.set": "Create a reminder",
  "help.cmd.list": "List pending reminders",
  "help.cmd.edit": "Edit a reminder",
  "help.cmd.del": "Delete one or all reminders",
  "help.cmd.help": "Show available commands",
  "help.cmd.setting": "View or change settings",
  "help.cmd.start": "Show welcome message",

  "err.unknown_command": "Unknown command: {command}. Type /help for a list of commands.",
  "err.unknown_type": "Unknown item type: {type}.",
  "err.unknown_flag": "Unknown flag {flag}. Valid flags: {valid}",
  "err.missing_flag_value": "Flag {flag} requires a value.",
  "err.unclosed_quote": "Unclosed quote in command.",
  "err.unexpected_arg": "Unexpected argument: {arg}",
  "err.missing_type": "Missing item type (e.g. rem).",
  "err.missing_id": "Missing reminder ID.",
  "err.invalid_name": "Name must be between 1 and 100 characters.",
  "err.invalid_date": "Invalid date. Expected format: {format}",
  "err.invalid_time": "Invalid time. Expected HH:MM (24-hour).",
  "err.invalid_pre": "Pre-reminder must be an integer between 0 and 1440 minutes.",
  "err.invalid_id": "Invalid reminder ID: {id}",
  "err.past": "That date and time is in the past.",
  "err.not_found": "Reminder #{id} not found.",
  "err.invalid_setting_key": "Unknown setting: {key}",
  "err.invalid_setting_value": "Invalid value for {key}: {value}",
  "err.unauthorized": "Unauthorized. Check your API token.",
  "err.network": "Could not reach the server. Check your connection and API URL.",
  "err.unexpected": "Something went wrong. Please try again.",

  "rem.created": "Reminder created:",
  "rem.item_line": "#{id}  {name}",
  "rem.schedule_line": "Notify: {times}",
  "rem.notify_pair": "{pre} and {due}",
  "rem.list_empty": "No pending reminders.",
  "rem.updated": "Reminder #{id} updated.",
  "rem.deleted": "Reminder #{id} deleted.",
  "rem.deleted_all": "Deleted {count} reminder(s).",
  "rem.cancelled": "Cancelled.",
  "rem.confirm_delete": "Delete reminder #{id} ({name})?",
  "rem.which_delete": "Which reminder do you want to delete?",
  "rem.which_field": "Which field do you want to edit?",
  "rem.field.name": "Name",
  "rem.field.date": "Date",
  "rem.field.time": "Time",
  "rem.field.pre": "Pre-reminder (minutes)",
  "rem.ask_name": "Enter reminder name:",
  "rem.ask_date": "Enter date ({calendar}):",
  "rem.ask_time": "Enter time (HH:MM):",
  "rem.ask_pre": "Enter pre-reminder in minutes (0-1440):",

  "setting.title": "Settings",
  "setting.lang": "Language",
  "setting.pre": "Pre-reminder",
  "setting.pre_value": "{minutes} min",
  "setting.calendar": "Calendar",
  "setting.tz": "Timezone",
  "setting.channels": "Notification channels",
  "setting.updated": "{label} updated to {value}.",
  "setting.pre_updated": "Pre-reminder set to {minutes} minutes.",
  "setting.ask_pre": "How many minutes before a reminder should I notify you? (current: {current})",
  "setting.ask_tz": "Enter IANA timezone (e.g. Asia/Tehran):",

  "calendar.jalali": "Jalali",
  "calendar.gregorian": "Gregorian",

  "channel.telegram": "Telegram",
  "channel.windows": "Windows",
  "channel.both": "Windows + Telegram",
  "channel.none": "None",

  "notify.pre": "Reminder \"{name}\" in {minutes} minutes ({time}).",
  "notify.due": "Reminder: {name} - {time}",
  "notify.missed_pre": "Missed pre-reminder: {name} (was scheduled for {time}).",
  "notify.missed_due": "Missed reminder: {name} (was due at {time}).",
  "notify.missed_group": "You have {count} missed reminders.",

  "cli.first_run_lang": "Choose language: 1) en  2) fgl",
  "cli.welcome": "Hello! I am Niloofar.",
  "cli.help_hint": "Type /help to see available commands.",
  "cli.help.cmd.exit": "Exit Niloofar",
  "cli.menu_prompt": "Enter number (or 0 to exit):",
  "cli.field_prompt": "Enter number or field name (or 0 to cancel):",
  "cli.invalid_choice": "Invalid choice. Please try again.",
  "cli.invalid_lang_choice": "Please enter 1 (en) or 2 (fgl).",
  "cli.setting_ask_lang": "Choose language (1) en  2) fgl):",
  "cli.setting_ask_calendar": "Choose calendar (1) jalali  2) gregorian):",
  "cli.setting_ask_channels": "Choose channels (telegram, windows, both, none):",
  "cli.ask_delete_id": "Enter reminder ID to delete (or 0 to cancel):",
  "cli.confirm_yn": "(y/n)",
  "cli.confirm_delete_all_word": "DELETE",
  "cli.confirm_delete_all": "Type {word} to delete ALL reminders:",
  "cli.list_header_id": "#",
  "cli.list_header_name": "Name",
  "cli.list_header_date": "Date",
  "cli.list_header_time": "Time",
  "cli.goodbye": "Goodbye!",
  "cli.remote_not_configured": "Remote API is not configured. Run config set api-url <url> and config set api-token <token> (or pass --local for local dev mode).",
  "cli.config_saved": "Saved {key} to CLI config.",
  "cli.config_invalid_url": "Invalid API URL. Expected an http:// or https:// URL.",
  "cli.config_invalid_token": "API token cannot be empty.",
  "cli.config_usage": "Usage: config show | config set api-url <url> | config set api-token <token>",
  "cli.config_not_set": "(not set)",
  "cli.config_token_set": "(set, hidden)",
  "cli.config_summary": "API URL: {url} | API token: {token}",
  "cli.daemon_usage": "Usage: daemon run | daemon install | daemon uninstall",
  "cli.daemon_started": "Daemon started (polling every {seconds}s). Press Ctrl+C to stop.",
  "cli.daemon_installed": "Windows startup task \"{taskName}\" installed.",
  "cli.daemon_uninstalled": "Windows startup task \"{taskName}\" removed.",
  "cli.daemon_windows_only": "Daemon autostart install/uninstall is only supported on Windows.",
  "cli.daemon_toast_title": "Niloofar",
  "cli.daemon_poll_error": "Daemon poll error ({code}); retrying on next tick.",

  "tg.welcome": "Hello! I am Niloofar. Choose an action or type a command.",
  "tg.choose_type": "What would you like to create?",
  "tg.btn.reminder": "⏰ Reminder",
  "tg.btn.today": "Today",
  "tg.btn.tomorrow": "Tomorrow",
  "tg.btn.day_after": "Day after",
  "tg.btn.other": "✏️ Other",
  "tg.btn.edit": "✏️ Edit",
  "tg.btn.delete": "🗑 Delete",
  "tg.btn.delete_all": "🗑 Delete all",
  "tg.btn.back": "⬅️ Back",
  "tg.btn.confirm_delete": "Yes, delete",
  "tg.btn.cancel": "Cancel",
  "tg.btn.confirm_delete_all": "Yes, delete everything",
  "tg.confirm_delete_all": "Are you sure you want to delete ALL reminders? This cannot be undone.",
  "tg.confirm_delete_all_step1": "Delete ALL reminders? You will be asked to confirm one more time.",
  "tg.btn.continue_delete_all": "Continue",
  "tg.ask_date_btn": "Choose a date or enter one manually:",
  "tg.ask_time_btn": "Choose a time or enter one manually:",
  "tg.btn.custom": "Custom",
  "tg.enter_custom_date": "Enter date ({calendar}, e.g. {example}):",
  "tg.enter_custom_time": "Enter time (24h HH:MM, e.g. 18:00):",
  "tg.list_title": "Pending reminders:",
  "tg.detail_card": "#{id}  {name}\n📅 {date}  ⏰ {time}\n🔔 {schedule}",
  "tg.session_expired": "This step expired. Please start again.",
  "tg.unsupported_input": "Please send a command such as /help, /set, /list, or /setting.",
  "tg.unsupported_type": "Unsupported item type.",
  "tg.setting_summary": "⚙️ Settings\nLanguage: {lang}\nPre-reminder: {pre} min\nCalendar: {calendar}\nTimezone: {tz}\nChannels: {channels}",
  "tg.btn.set_lang": "🌐 Language",
  "tg.btn.set_pre": "⏰ Pre-reminder",
  "tg.btn.set_calendar": "📅 Calendar",
  "tg.btn.set_channels": "🔔 Channels",
  "tg.btn.lang_fa": "فارسی",
  "tg.btn.lang_en": "English",
  "tg.ask_lang": "Choose Telegram language:",
  "tg.ask_pre_btn": "Choose default pre-reminder lead time:",
  "tg.btn.pre_min": "{minutes}m",
  "tg.ask_calendar": "Choose calendar:",
  "tg.ask_channels": "Choose notification channels:",
  "tg.lang.fa": "Persian (فارسی)",
  "tg.lang.en": "English",
  "tg.btn.edit_name": "Name",
  "tg.btn.edit_date": "Date",
  "tg.btn.edit_time": "Time",
  "tg.btn.edit_pre": "Pre-reminder"
}
EOF

cat > packages/core/src/i18n/fgl.json <<'EOF'
{
  "help.title": "Dastoor-ha:",
  "help.cmd.set": "Sakht-e yaadavar",
  "help.cmd.list": "List-e yaadavar-ha",
  "help.cmd.edit": "Virayesh-e yaadavar",
  "help.cmd.del": "Hazf-e yeki ya hame-ye yaadavar-ha",
  "help.cmd.help": "Namayesh-e dastoor-ha",
  "help.cmd.setting": "Moshahede va taghyir-e tanzimat",
  "help.cmd.start": "Payam-e khosh-amad",

  "err.unknown_command": "Dastoor-e nashenas: {command}. Baraye didan-e dastoor-ha /help bezan.",
  "err.unknown_type": "Noe item nashenas ast: {type}.",
  "err.unknown_flag": "Flag-e nashenas: {flag}. Flag-haye mo'tabar: {valid}",
  "err.missing_flag_value": "Flag-e {flag} meghdar mikhad.",
  "err.unclosed_quote": "Giyume baste nashode.",
  "err.unexpected_arg": "Meghdar-e ezafi: {arg}",
  "err.missing_type": "Noe item ra benevis (masalan rem).",
  "err.missing_id": "Shenase-ye yaadavar ra benevis.",
  "err.invalid_name": "Esm bayad bein-e 1 ta 100 harf bashe.",
  "err.invalid_date": "Tarikh eshtebah ast. Format-e dorost: {format}",
  "err.invalid_time": "Saat eshtebah ast. Format-e dorost HH:MM (24 sa'ate) ast.",
  "err.invalid_pre": "Pish-yaadavari bayad adad-e sahih bein-e 0 ta 1440 daghighe bashe.",
  "err.invalid_id": "Shenase-ye yaadavar eshtebah ast: {id}",
  "err.past": "In tarikh va saat gozashte ast.",
  "err.not_found": "Yaadavar #{id} peyda nashod.",
  "err.invalid_setting_key": "Tanzim-e nashenas: {key}",
  "err.invalid_setting_value": "Meghdar-e na-mo'tabar baraye {key}: {value}",
  "err.unauthorized": "Dastresi gheyr-e mojaz. API token ra check kon.",
  "err.network": "Ertebat ba server bargharar nashod. Internet va API URL ra check kon.",
  "err.unexpected": "Ye moshkeli pish oomad. Dobare emtehan kon.",

  "rem.created": "Yaadavar sakhte shod:",
  "rem.item_line": "#{id}  {name}",
  "rem.schedule_line": "E'lan: {times}",
  "rem.notify_pair": "{pre} va {due}",
  "rem.list_empty": "Hich yaadavar-e baz-i nist.",
  "rem.updated": "Yaadavar #{id} virayesh shod.",
  "rem.deleted": "Yaadavar #{id} hazf shod.",
  "rem.deleted_all": "{count} yaadavar hazf shod.",
  "rem.cancelled": "Laghv shod.",
  "rem.confirm_delete": "Yaadavar #{id} ({name}) hazf shavad?",
  "rem.which_delete": "Kodoom yaadavar hazf shavad?",
  "rem.which_field": "Kodoom bakhsh virayesh shavad?",
  "rem.field.name": "Esm",
  "rem.field.date": "Tarikh",
  "rem.field.time": "Saat",
  "rem.field.pre": "Pish-yaadavari (daghighe)",
  "rem.ask_name": "Esm-e yaadavar ra benevis:",
  "rem.ask_date": "Tarikh ra benevis ({calendar}):",
  "rem.ask_time": "Saat ra benevis (HH:MM):",
  "rem.ask_pre": "Chand daghighe ghabl e'lam shavad (0-1440):",

  "setting.title": "Tanzimat",
  "setting.lang": "Zaban",
  "setting.pre": "Pish-yaadavari",
  "setting.pre_value": "{minutes} daghighe",
  "setting.calendar": "Taghvim",
  "setting.tz": "Mantaghe-ye zamani",
  "setting.channels": "Kanal-e e'lan",
  "setting.updated": "{label} shod {value}.",
  "setting.pre_updated": "Pish-yaadavari shod {minutes} daghighe.",
  "setting.ask_pre": "Chand daghighe ghabl az yaadavari e'lam konam? (felan: {current})",
  "setting.ask_tz": "Mantaghe-ye zamani (IANA) ra benevis (mesl-e Asia/Tehran):",

  "calendar.jalali": "Shamsi",
  "calendar.gregorian": "Miladi",

  "channel.telegram": "Telegram",
  "channel.windows": "Windows",
  "channel.both": "Windows + Telegram",
  "channel.none": "Hichkodoom",

  "notify.pre": "Yaadavar \"{name}\" ta {minutes} daghighe-ye dige ({time}).",
  "notify.due": "Yaadavari: {name} - {time}",
  "notify.missed_pre": "Pish-yaadavari-ye ja-moonde: {name} (baraye {time} bood).",
  "notify.missed_due": "Yaadavari-ye ja-moonde: {name} (baraye {time} bood).",
  "notify.missed_group": "{count} yaadavari-ye ja-moonde dari.",

  "cli.first_run_lang": "Zaban ra entekhab kon: 1) en  2) fgl",
  "cli.welcome": "Salam! Man Niloofar hastam.",
  "cli.help_hint": "Baraye didan-e dastoor-ha /help bezan.",
  "cli.help.cmd.exit": "Khorooj az Niloofar",
  "cli.menu_prompt": "Shomare-ye mored-e nazar ra bezan (ya 0 baraye khorooj):",
  "cli.field_prompt": "Shomare ya esm-e bakhsh ra bezan (ya 0 baraye laghv):",
  "cli.invalid_choice": "Entekhab eshtebah ast. Dobare talash kon.",
  "cli.invalid_lang_choice": "Lotfan 1 (en) ya 2 (fgl) ra vared kon.",
  "cli.setting_ask_lang": "Zaban ra entekhab kon (1) en  2) fgl):",
  "cli.setting_ask_calendar": "Taghvim ra entekhab kon (1) jalali  2) gregorian):",
  "cli.setting_ask_channels": "Kanal-haye e'lan ra benevis (telegram, windows, both, none):",
  "cli.ask_delete_id": "Shenase-ye yaadavar baraye hazf ra bezan (ya 0 baraye laghv):",
  "cli.confirm_yn": "(y/n)",
  "cli.confirm_delete_all_word": "HAZF",
  "cli.confirm_delete_all": "Baraye hazf-e HAME-ye yaadavar-ha kalame-ye {word} ra benevis:",
  "cli.list_header_id": "#",
  "cli.list_header_name": "Esm",
  "cli.list_header_date": "Tarikh",
  "cli.list_header_time": "Saat",
  "cli.goodbye": "Khodahafez!",
  "cli.remote_not_configured": "Server-e remote tanzim nashode. Dastoor-e config set api-url <url> va config set api-token <token> ra bezan (ya baraye halat-e mahali --local bezan).",
  "cli.config_saved": "{key} dar tanzimat-e CLI zakhire shod.",
  "cli.config_invalid_url": "API URL na-mo'tabar ast. Bayad ba http:// ya https:// shoroo she.",
  "cli.config_invalid_token": "API token nemitoone khali bashe.",
  "cli.config_usage": "Ravesh-e estefade: config show | config set api-url <url> | config set api-token <token>",
  "cli.config_not_set": "(tanzim nashode)",
  "cli.config_token_set": "(tanzim shode, makhfi)",
  "cli.config_summary": "API URL: {url} | API token: {token}",
  "cli.daemon_usage": "Ravesh-e estefade: daemon run | daemon install | daemon uninstall",
  "cli.daemon_started": "Daemon shoroo shod (har {seconds} sanie check mikone). Baraye tavaghof Ctrl+C bezan.",
  "cli.daemon_installed": "Task-e shoroo-e Windows \"{taskName}\" nasb shod.",
  "cli.daemon_uninstalled": "Task-e shoroo-e Windows \"{taskName}\" hazf shod.",
  "cli.daemon_windows_only": "Nasb va hazf-e daemon faghat rooye Windows kar mikone.",
  "cli.daemon_toast_title": "Niloofar",
  "cli.daemon_poll_error": "Khata dar check-e daemon ({code}); dar nobat-e ba'd dobare talash mikone."
}
EOF

cat > packages/core/src/services/reminder.test.ts <<'EOF'
import { describe, expect, it } from "vitest";
import type { Clock } from "../ports.js";
import { InMemoryStorage } from "../storage/memory.js";
import {
  LocalReminderService,
  resolveCreateReminderInput,
  resolveEditReminderPatch,
} from "./reminder.js";

class FakeClock implements Clock {
  private currentMs: number;

  constructor(iso: string) {
    this.currentMs = Date.parse(iso);
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  advanceMinutes(minutes: number): void {
    this.currentMs += minutes * 60_000;
  }
}

function makeHarness(nowIso = "2026-12-15T10:00:00.000Z") {
  const storage = new InMemoryStorage();
  const clock = new FakeClock(nowIso);
  const service = new LocalReminderService(storage, clock);
  return { storage, clock, service };
}

describe("LocalReminderService with InMemoryStorage", () => {
  it("creates, retrieves, and lists reminders sorted by due time ascending", async () => {
    const { service } = makeHarness("2026-12-15T10:00:00.000Z");

    const later = await service.create({
      name: "  evening study  ",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 15,
    });
    const earlier = await service.create({
      name: "lunch call",
      dueAt: "2026-12-15T11:00:00.000Z",
    });

    expect(later).toEqual({
      ok: true,
      data: {
        id: 1,
        name: "evening study",
        dueAt: "2026-12-15T14:30:00.000Z",
        leadMin: 15,
        createdAt: "2026-12-15T10:00:00.000Z",
        updatedAt: "2026-12-15T10:00:00.000Z",
      },
    });
    expect(earlier.ok).toBe(true);

    const listRes = await service.list();
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.data.map((r) => r.id)).toEqual([2, 1]);
    }

    const getRes = await service.get(1);
    expect(getRes.ok).toBe(true);
    if (getRes.ok) {
      expect(getRes.data.name).toBe("evening study");
    }
  });

  it("hides past reminders from list() while keeping them in storage for delivery checks", async () => {
    const { service, storage, clock } = makeHarness("2026-12-15T10:00:00.000Z");

    await service.create({ name: "soon", dueAt: "2026-12-15T10:15:00.000Z" });
    await service.create({ name: "later", dueAt: "2026-12-15T12:00:00.000Z" });

    clock.advanceMinutes(15); // 10:15:00 -> "soon" is now due/past
    const listAtDue = await service.list();
    expect(listAtDue.ok).toBe(true);
    if (listAtDue.ok) {
      expect(listAtDue.data.map((r) => r.name)).toEqual(["later"]);
    }

    clock.advanceMinutes(30); // 10:45:00 -> still hidden from /list, still in storage
    const listAfter = await service.list();
    expect(listAfter.ok && listAfter.data.map((r) => r.name)).toEqual(["later"]);
    expect((await storage.listReminders()).map((r) => r.name)).toEqual(["soon", "later"]);
  });

  it("never reuses or renumbers IDs after delete or deleteAll", async () => {
    const { service } = makeHarness();

    const r1 = await service.create({ name: "one", dueAt: "2026-12-15T11:00:00.000Z" });
    const r2 = await service.create({ name: "two", dueAt: "2026-12-15T12:00:00.000Z" });
    expect(r1.ok && r1.data.id).toBe(1);
    expect(r2.ok && r2.data.id).toBe(2);

    expect(await service.delete(1)).toEqual({ ok: true, data: undefined });
    const r3 = await service.create({ name: "three", dueAt: "2026-12-15T13:00:00.000Z" });
    expect(r3.ok && r3.data.id).toBe(3);

    expect(await service.deleteAll()).toEqual({ ok: true, data: 2 });
    expect(await service.list()).toEqual({ ok: true, data: [] });

    const r4 = await service.create({ name: "four", dueAt: "2026-12-15T14:00:00.000Z" });
    expect(r4.ok && r4.data.id).toBe(4);
  });

  it("updates only the fields present in patch and leaves others untouched", async () => {
    const { service, clock } = makeHarness("2026-12-15T10:00:00.000Z");
    await service.create({
      name: "azmon fizik",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 30,
    });

    clock.advanceMinutes(5);
    const nameOnly = await service.update(1, { name: "azmon riazi" });
    expect(nameOnly).toEqual({
      ok: true,
      data: {
        id: 1,
        name: "azmon riazi",
        dueAt: "2026-12-15T14:30:00.000Z",
        leadMin: 30,
        createdAt: "2026-12-15T10:00:00.000Z",
        updatedAt: "2026-12-15T10:05:00.000Z",
      },
    });

    const leadNull = await service.update(1, { leadMin: null });
    expect(leadNull.ok && leadNull.data.leadMin).toBeNull();
    expect(leadNull.ok && leadNull.data.name).toBe("azmon riazi");
    expect(leadNull.ok && leadNull.data.dueAt).toBe("2026-12-15T14:30:00.000Z");
  });

  it("clears deliveries on dueAt or leadMin edit, but preserves them on name-only edit", async () => {
    const { service, storage } = makeHarness("2026-12-15T10:00:00.000Z");
    await service.create({
      name: "physics",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 30,
    });

    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:00:00.000Z",
    });

    await service.update(1, { name: "physics final" });
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(true);

    await service.update(1, { dueAt: "2026-12-15T15:30:00.000Z" });
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);

    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "windows",
      deliveredAt: "2026-12-15T15:00:00.000Z",
    });

    await service.update(1, { leadMin: 15 });
    expect(await storage.hasDelivery(1, "pre", "windows")).toBe(false);
  });

  it("removes delivery records when deleting a reminder", async () => {
    const { service, storage } = makeHarness("2026-12-15T10:00:00.000Z");
    await service.create({ name: "call", dueAt: "2026-12-15T14:30:00.000Z" });
    await storage.recordDelivery({
      reminderId: 1,
      kind: "due",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:30:00.000Z",
    });

    expect(await service.delete(1)).toEqual({ ok: true, data: undefined });
    expect(await storage.hasDelivery(1, "due", "telegram")).toBe(false);
  });

  it("rejects past moments on create and update", async () => {
    const { service } = makeHarness("2026-12-15T10:00:00.000Z");

    expect(
      await service.create({ name: "late", dueAt: "2026-12-15T09:59:00.000Z" }),
    ).toEqual({ ok: false, code: "err.past" });
    expect(
      await service.create({ name: "now", dueAt: "2026-12-15T10:00:00.000Z" }),
    ).toEqual({ ok: false, code: "err.past" });

    await service.create({ name: "future", dueAt: "2026-12-15T11:00:00.000Z" });
    expect(await service.update(1, { dueAt: "2026-12-15T09:00:00.000Z" })).toEqual({
      ok: false,
      code: "err.past",
    });
  });

  it("returns err.not_found for unknown IDs and validates name and leadMin", async () => {
    const { service } = makeHarness("2026-12-15T10:00:00.000Z");

    expect(await service.get(99)).toEqual({ ok: false, code: "err.not_found", params: { id: 99 } });
    expect(await service.update(99, { name: "x" })).toEqual({
      ok: false,
      code: "err.not_found",
      params: { id: 99 },
    });
    expect(await service.delete(99)).toEqual({
      ok: false,
      code: "err.not_found",
      params: { id: 99 },
    });

    expect(await service.create({ name: "  ", dueAt: "2026-12-15T11:00:00.000Z" })).toEqual({
      ok: false,
      code: "err.invalid_name",
    });
    expect(
      await service.create({ name: "a".repeat(101), dueAt: "2026-12-15T11:00:00.000Z" }),
    ).toEqual({ ok: false, code: "err.invalid_name" });
    expect(
      await service.create({ name: "ok", dueAt: "2026-12-15T11:00:00.000Z", leadMin: 1441 }),
    ).toEqual({ ok: false, code: "err.invalid_pre" });
    expect(
      await service.create({ name: "ok", dueAt: "2026-12-15T11:00:00.000Z", leadMin: -1 }),
    ).toEqual({ ok: false, code: "err.invalid_pre" });
  });

  it("resolves Jalali flags for create and single-field edit via M2 utilities", async () => {
    const { service, clock } = makeHarness("2026-12-15T10:00:00.000Z"); // 1405/09/24 13:30 Tehran
    const createInput = resolveCreateReminderInput(
      { name: "azmon fizik", date: "1405 09 24", time: "18:00", pre: "15" },
      { calendar: "jalali", tz: "Asia/Tehran", now: clock.now() },
    );
    expect(createInput.ok).toBe(true);
    if (!createInput.ok) return;

    const created = await service.create(createInput.data);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.dueAt).toBe("2026-12-15T14:30:00.000Z");

    // Edit only time (18:00 -> 19:00); Jalali date 1405/09/24 stays preserved.
    const editPatch = resolveEditReminderPatch(
      created.data,
      { time: "19:00" },
      { calendar: "jalali", tz: "Asia/Tehran", now: clock.now() },
    );
    expect(editPatch).toEqual({ ok: true, data: { dueAt: "2026-12-15T15:30:00.000Z" } });
    if (!editPatch.ok) return;

    const updated = await service.update(created.data.id, editPatch.data);
    expect(updated.ok && updated.data.dueAt).toBe("2026-12-15T15:30:00.000Z");
    expect(updated.ok && updated.data.name).toBe("azmon fizik");
    expect(updated.ok && updated.data.leadMin).toBe(15);
  });
});
EOF

cat > packages/core/src/services/notifications.test.ts <<'EOF'
import { describe, expect, it } from "vitest";
import type { Clock } from "../ports.js";
import { InMemoryStorage } from "../storage/memory.js";
import {
  acknowledgeDeliveries,
  findDueNotifications,
  formatDueNotificationText,
  formatMissedGroupText,
} from "./notifications.js";
import { LocalReminderService } from "./reminder.js";

class FakeClock implements Clock {
  private ms: number;

  constructor(iso: string) {
    this.ms = Date.parse(iso);
  }

  now(): Date {
    return new Date(this.ms);
  }

  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }

  advanceHours(hours: number): void {
    this.ms += hours * 60 * 60_000;
  }
}

describe("Notification scheduling & delivery logic", () => {
  it("triggers pre and due notifications for a 2-minute-ahead reminder without duplicates", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-15T10:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    await service.create({
      name: "Tea break",
      dueAt: "2026-12-15T10:02:00.000Z",
      leadMin: 1,
    });

    // At 10:00 -> neither pre (10:01) nor due (10:02) is due.
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // At 10:01 -> pre is due.
    clock.advanceMinutes(1);
    const preDue = await findDueNotifications(storage, clock, "telegram");
    expect(preDue).toHaveLength(1);
    expect(preDue[0]?.kind).toBe("pre");
    expect(preDue[0]?.missed24h).toBe(false);

    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "pre", channel: "telegram" },
    ]);
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // At 10:02 -> only due fires on telegram; windows still has pre+due since not acked on windows.
    clock.advanceMinutes(1);
    const dueTg = await findDueNotifications(storage, clock, "telegram");
    expect(dueTg.map((item) => item.kind)).toEqual(["due"]);

    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "due", channel: "telegram" },
    ]);
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);
  });

  it("skips pre notification when lead is 0 or when pre moment was already past on creation", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-15T10:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    // #1 has lead=0 -> only due.
    await service.create({
      name: "Zero lead",
      dueAt: "2026-12-15T10:05:00.000Z",
      leadMin: 0,
    });

    // #2 is 10m away with global pre=30 -> pre (09:40) <= createdAt (10:00) -> skip pre.
    await service.create({
      name: "Short notice",
      dueAt: "2026-12-15T10:10:00.000Z",
    });

    clock.advanceMinutes(1); // 10:01
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    clock.advanceMinutes(9); // 10:10
    const due = await findDueNotifications(storage, clock, "telegram");
    expect(due.map((item) => `${String(item.reminderId)}:${item.kind}`)).toEqual([
      "1:due",
      "2:due",
    ]);
  });

  it("resets deliveries when dueAt or leadMin changes, but keeps them when only name changes", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-15T10:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    await service.create({
      name: "Physics",
      dueAt: "2026-12-15T11:00:00.000Z",
      leadMin: 30,
    });

    clock.advanceMinutes(30); // 10:30 -> pre fires
    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "pre", channel: "telegram" },
    ]);
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // Name-only edit keeps delivery state intact.
    await service.update(1, { name: "Physics exam" });
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // Pre edit clears deliveries so the new pre can fire.
    await service.update(1, { leadMin: 20 }); // pre = 10:40
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);
    clock.advanceMinutes(10); // 10:40
    const afterPreEdit = await findDueNotifications(storage, clock, "telegram");
    expect(afterPreEdit.map((item) => item.kind)).toEqual(["pre"]);
    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "pre", channel: "telegram" },
    ]);

    // Date/time edit clears deliveries again.
    await service.update(1, { dueAt: "2026-12-15T12:00:00.000Z" }); // pre = 11:40
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);
    clock.advanceMinutes(60); // 11:40
    const afterDueEdit = await findDueNotifications(storage, clock, "telegram");
    expect(afterDueEdit.map((item) => item.kind)).toEqual(["pre"]);
  });

  it("marks >24h late moments as missed and respects channels setting", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    await service.create({
      name: "Submit form",
      dueAt: "2026-12-10T10:00:00.000Z", // 13:30 Asia/Tehran
      leadMin: 15, // 09:45 -> 13:15 Asia/Tehran
    });

    clock.advanceHours(26); // 2026-12-11T11:00:00.000Z -> >24h late for both pre and due
    const dueTg = await findDueNotifications(storage, clock, "telegram");
    expect(dueTg).toHaveLength(2);
    expect(dueTg.every((item) => item.missed24h)).toBe(true);

    const dueItem = dueTg[1];
    expect(dueItem).toBeDefined();
    if (dueItem === undefined) return;
    const faMissedDue = formatDueNotificationText(dueItem, {
      locale: "fa",
      calendar: "jalali",
      tz: "Asia/Tehran",
    });
    expect(faMissedDue).toContain("یادآوری از دست رفته: Submit form");
    expect(faMissedDue).toContain("۱۳:۳۰");

    expect(formatMissedGroupText(3, "fgl")).toBe("3 yaadavari-ye ja-moonde dari.");

    // Disabling telegram in channels returns empty for telegram but leaves windows active.
    await storage.setSetting("channels", "windows");
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);
    expect(await findDueNotifications(storage, clock, "windows")).toHaveLength(2);
  });

  it("ignores acknowledgements for deleted/unknown reminders and deduplicates items", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const service = new LocalReminderService(storage, clock);
    await service.create({ name: "Active", dueAt: "2026-12-10T10:00:00.000Z" });

    const count = await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "due", channel: "windows" },
      { reminderId: 1, kind: "due", channel: "windows" },
      { reminderId: 999, kind: "due", channel: "windows" },
    ]);
    expect(count).toBe(1);
    expect(await storage.hasDelivery(1, "due", "windows")).toBe(true);
    expect(await storage.hasDelivery(999, "due", "windows")).toBe(false);
  });
});
EOF