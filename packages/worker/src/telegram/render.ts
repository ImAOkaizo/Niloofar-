import {
  formatDisplayDate,
  formatDisplayTime,
  getHelpEntries,
  t,
  toPersianDigits,
  utcIsoToLocalDateTime,
  type CalendarType,
  type CommandRegistry,
  type ErrorCode,
  type MessageParams,
  type NotificationChannel,
  type Reminder,
  type TgLocale,
} from "@niloofar/core";
import type { TelegramInlineKeyboard } from "./types.js";

/** Effective runtime settings loaded from shared D1 storage for Telegram UX. */
export interface TgRuntimeSettings {
  lang: TgLocale;
  pre: number;
  calendar: CalendarType;
  tz: string;
  channels: NotificationChannel[];
}

/** Localize digits for Persian Telegram output while keeping English digits ASCII. */
export function formatTgNumber(value: string | number, locale: TgLocale): string {
  return locale === "fa" ? toPersianDigits(value) : String(value);
}

/** Format a localized error message (with Persian digits in `fa` mode). */
export function formatTgError(locale: TgLocale, code: ErrorCode, params?: MessageParams): string {
  const localizedParams = locale === "fa" && params !== undefined ? localizeParams(params) : params;
  return t(locale, code, localizedParams);
}

function localizeParams(params: MessageParams): MessageParams {
  const out: MessageParams = {};
  for (const [key, val] of Object.entries(params)) {
    out[key] = typeof val === "number" ? toPersianDigits(val) : val;
  }
  return out;
}

/** Render localized notification channel label. */
export function formatChannelsLabel(
  channels: readonly NotificationChannel[],
  locale: TgLocale,
): string {
  if (channels.length === 0) {
    return t(locale, "channel.none");
  }
  const hasTg = channels.includes("telegram");
  const hasWin = channels.includes("windows");
  if (hasTg && hasWin) {
    return t(locale, "channel.both");
  }
  return channels.map((ch) => t(locale, `channel.${ch}`)).join(" + ");
}

/** Compute an ASCII `YYYY MM DD` date string and display label for today + offsetDays in `settings.tz`. */
export function computeDayOption(
  now: Date,
  offsetDays: number,
  settings: TgRuntimeSettings,
): { asciiDate: string; displayDate: string } {
  const todayGreg = utcIsoToLocalDateTime(now.toISOString(), "gregorian", settings.tz);
  // Noon UTC avoids DST boundary shifts when adding whole calendar days.
  const shifted = new Date(
    Date.UTC(todayGreg.year, todayGreg.month - 1, todayGreg.day + offsetDays, 12, 0, 0),
  );
  const cal = utcIsoToLocalDateTime(shifted.toISOString(), settings.calendar, "UTC");
  const asciiDate = `${String(cal.year)} ${String(cal.month).padStart(2, "0")} ${String(cal.day).padStart(2, "0")}`;
  const displayDate = formatDisplayDate(cal, settings.lang);
  return { asciiDate, displayDate };
}

/** Format the pre/due schedule text for a reminder card. */
export function formatScheduleLabel(
  reminder: Reminder,
  settings: TgRuntimeSettings,
  now: Date,
): string {
  const dueLocal = utcIsoToLocalDateTime(reminder.dueAt, settings.calendar, settings.tz);
  const dueTimeStr = formatDisplayTime(
    { hour: dueLocal.hour, minute: dueLocal.minute },
    settings.lang,
  );
  const leadMin = reminder.leadMin ?? settings.pre;
  if (leadMin <= 0) {
    return dueTimeStr;
  }
  const preMs = Date.parse(reminder.dueAt) - leadMin * 60_000;
  if (preMs <= now.getTime()) {
    return dueTimeStr;
  }
  const preLocal = utcIsoToLocalDateTime(
    new Date(preMs).toISOString(),
    settings.calendar,
    settings.tz,
  );
  const preTimeStr = formatDisplayTime(
    { hour: preLocal.hour, minute: preLocal.minute },
    settings.lang,
  );
  return t(settings.lang, "rem.notify_pair", { pre: preTimeStr, due: dueTimeStr });
}

/** Format a reminder card used after creation, edits, and `/list` detail taps. */
export function formatReminderDetailCard(
  reminder: Reminder,
  settings: TgRuntimeSettings,
  now: Date,
): string {
  const dueLocal = utcIsoToLocalDateTime(reminder.dueAt, settings.calendar, settings.tz);
  const dateStr = formatDisplayDate(dueLocal, settings.lang);
  const timeStr = formatDisplayTime(
    { hour: dueLocal.hour, minute: dueLocal.minute },
    settings.lang,
  );
  const schedule = formatScheduleLabel(reminder, settings, now);
  return t(settings.lang, "tg.detail_card", {
    id: formatTgNumber(reminder.id, settings.lang),
    name: reminder.name,
    date: dateStr,
    time: timeStr,
    schedule,
  });
}

/** Format `/help` output directly from the `telegram` command registry. */
export function formatTelegramHelp(registry: CommandRegistry, locale: TgLocale): string {
  const entries = getHelpEntries(registry, "telegram", locale);
  const lines = [t(locale, "help.title")];
  for (const entry of entries) {
    lines.push("");
    lines.push(entry.usage);
    lines.push(entry.description);
    if (entry.example !== undefined) {
      lines.push(`${t(locale, "help.example_label")}: ${entry.example}`);
    }
  }
  return lines.join("\n");
}

/** Format localized `/setting` overview text. */
export function formatSettingSummary(settings: TgRuntimeSettings): string {
  return t(settings.lang, "tg.setting_summary", {
    lang: t(settings.lang, `tg.lang.${settings.lang}`),
    pre: formatTgNumber(settings.pre, settings.lang),
    calendar: t(settings.lang, `calendar.${settings.calendar}`),
    tz: settings.tz,
    channels: formatChannelsLabel(settings.channels, settings.lang),
  });
}

function truncateLabel(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`;
}

export function buildWelcomeKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.reminder"), callback_data: "set:type:rem" },
        { text: t(locale, "tg.list_title").replace(/:$/, ""), callback_data: "rem:list" },
      ],
      [{ text: t(locale, "setting.title"), callback_data: "cfg:menu" }],
    ],
  };
}

export function buildTypeChoiceKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.reminder"), callback_data: "set:type:rem" },
        { text: t(locale, "tg.btn.todo"), callback_data: "set:type:todo" },
      ],
      [{ text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" }],
    ],
  };
}

export function buildDateChoiceKeyboard(
  locale: TgLocale,
  now: Date,
  settings: TgRuntimeSettings,
): TelegramInlineKeyboard {
  const d0 = computeDayOption(now, 0, settings);
  const d1 = computeDayOption(now, 1, settings);
  const d2 = computeDayOption(now, 2, settings);
  return {
    inline_keyboard: [
      [
        { text: `${t(locale, "tg.btn.today")} (${d0.displayDate})`, callback_data: "set:date:0" },
        {
          text: `${t(locale, "tg.btn.tomorrow")} (${d1.displayDate})`,
          callback_data: "set:date:1",
        },
      ],
      [
        {
          text: `${t(locale, "tg.btn.day_after")} (${d2.displayDate})`,
          callback_data: "set:date:2",
        },
        { text: t(locale, "tg.btn.other"), callback_data: "set:date:other" },
      ],
      [{ text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" }],
    ],
  };
}

export function buildTimeChoiceKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: formatTgNumber("08:00", locale), callback_data: "set:time:0800" },
        { text: formatTgNumber("12:00", locale), callback_data: "set:time:1200" },
      ],
      [
        { text: formatTgNumber("18:00", locale), callback_data: "set:time:1800" },
        { text: t(locale, "tg.btn.other"), callback_data: "set:time:other" },
      ],
      [{ text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" }],
    ],
  };
}

export function buildReminderActionKeyboard(
  reminderId: number,
  locale: TgLocale,
  includeBack: boolean,
): TelegramInlineKeyboard {
  const rows: TelegramInlineKeyboard["inline_keyboard"] = [
    [
      { text: t(locale, "tg.btn.edit"), callback_data: `rem:ed:${String(reminderId)}` },
      { text: t(locale, "tg.btn.delete"), callback_data: `rem:del:${String(reminderId)}` },
    ],
  ];
  if (includeBack) {
    rows.push([{ text: t(locale, "tg.btn.back"), callback_data: "rem:list" }]);
  }
  return { inline_keyboard: rows };
}

export function buildListKeyboard(
  reminders: readonly Reminder[],
  settings: TgRuntimeSettings,
): TelegramInlineKeyboard {
  const rows: TelegramInlineKeyboard["inline_keyboard"] = reminders.map((rem) => {
    const local = utcIsoToLocalDateTime(rem.dueAt, settings.calendar, settings.tz);
    const dateStr = formatDisplayDate(local, settings.lang);
    const timeStr = formatDisplayTime({ hour: local.hour, minute: local.minute }, settings.lang);
    const idLabel = formatTgNumber(rem.id, settings.lang);
    const nameLabel = truncateLabel(rem.name, 24);
    return [
      {
        text: `${idLabel} · ${nameLabel} · ${dateStr} ${timeStr}`,
        callback_data: `rem:det:${String(rem.id)}`,
      },
    ];
  });
  rows.push([{ text: t(settings.lang, "tg.btn.delete_all"), callback_data: "rem:delall:1" }]);
  return { inline_keyboard: rows };
}

export function buildEditFieldKeyboard(
  reminderId: number,
  locale: TgLocale,
): TelegramInlineKeyboard {
  const id = String(reminderId);
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.edit_name"), callback_data: `rem:ef:${id}:n` },
        { text: t(locale, "tg.btn.edit_date"), callback_data: `rem:ef:${id}:d` },
      ],
      [
        { text: t(locale, "tg.btn.edit_time"), callback_data: `rem:ef:${id}:t` },
        { text: t(locale, "tg.btn.edit_pre"), callback_data: `rem:ef:${id}:p` },
      ],
      [{ text: t(locale, "tg.btn.back"), callback_data: `rem:det:${id}` }],
    ],
  };
}

export function buildConfirmDeleteKeyboard(
  reminderId: number,
  locale: TgLocale,
): TelegramInlineKeyboard {
  const id = String(reminderId);
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.confirm_delete"), callback_data: `rem:delc:${id}` },
        { text: t(locale, "tg.btn.cancel"), callback_data: `rem:det:${id}` },
      ],
    ],
  };
}

export function buildDeleteAllStep1Keyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.continue_delete_all"), callback_data: "rem:delall:2" },
        { text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" },
      ],
    ],
  };
}

export function buildDeleteAllStep2Keyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.confirm_delete_all"), callback_data: "rem:delall:go" },
        { text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" },
      ],
    ],
  };
}

export function buildSettingsMenuKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.set_lang"), callback_data: "cfg:lang" },
        { text: t(locale, "tg.btn.set_pre"), callback_data: "cfg:pre" },
      ],
      [
        { text: t(locale, "tg.btn.set_calendar"), callback_data: "cfg:cal" },
        { text: t(locale, "tg.btn.set_channels"), callback_data: "cfg:chan" },
      ],
    ],
  };
}

export function buildLangKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.lang_fa"), callback_data: "cfg:lang:fa" },
        { text: t(locale, "tg.btn.lang_en"), callback_data: "cfg:lang:en" },
      ],
      [{ text: t(locale, "tg.btn.back"), callback_data: "cfg:menu" }],
    ],
  };
}

export function buildPreKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  const mins = (m: number): string =>
    t(locale, "tg.btn.pre_min", { minutes: formatTgNumber(m, locale) });
  return {
    inline_keyboard: [
      [
        { text: mins(5), callback_data: "cfg:pre:5" },
        { text: mins(15), callback_data: "cfg:pre:15" },
      ],
      [
        { text: mins(30), callback_data: "cfg:pre:30" },
        { text: mins(60), callback_data: "cfg:pre:60" },
      ],
      [
        { text: t(locale, "tg.btn.custom"), callback_data: "cfg:pre:other" },
        { text: t(locale, "tg.btn.back"), callback_data: "cfg:menu" },
      ],
    ],
  };
}

export function buildCalendarKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "calendar.jalali"), callback_data: "cfg:cal:jalali" },
        { text: t(locale, "calendar.gregorian"), callback_data: "cfg:cal:gregorian" },
      ],
      [{ text: t(locale, "tg.btn.back"), callback_data: "cfg:menu" }],
    ],
  };
}

export function buildChannelsKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "channel.both"), callback_data: "cfg:chan:both" },
        { text: t(locale, "channel.telegram"), callback_data: "cfg:chan:telegram" },
      ],
      [
        { text: t(locale, "channel.windows"), callback_data: "cfg:chan:windows" },
        { text: t(locale, "channel.none"), callback_data: "cfg:chan:none" },
      ],
      [{ text: t(locale, "tg.btn.back"), callback_data: "cfg:menu" }],
    ],
  };
}
