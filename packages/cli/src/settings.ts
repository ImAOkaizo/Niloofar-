import {
  err,
  isValidTimeZone,
  normalizeDigits,
  ok,
  t,
  validatePreMinutes,
  type CalendarType,
  type CliLocale,
  type NotificationChannel,
  type Result,
  type Storage,
} from "@niloofar/core";
import type { ConfigStore } from "./config.js";

/** Default pre-reminder lead time in minutes. */
export const DEFAULT_PRE_MINUTES = 30;

/** Default calendar system for input and display. */
export const DEFAULT_CALENDAR: CalendarType = "jalali";

/** Default owner IANA timezone. */
export const DEFAULT_TIMEZONE = "Asia/Tehran";

/** Default notification delivery channels. */
export const DEFAULT_CHANNELS: readonly NotificationChannel[] = ["telegram", "windows"];

/** Resolved settings snapshot used by CLI commands. */
export interface ResolvedCliSettings {
  langCli?: CliLocale;
  pre: number;
  calendar: CalendarType;
  tz: string;
  channels: NotificationChannel[];
}

/** Parse a user input (`1`/`en`, `2`/`fgl`) into a valid CLI locale. */
export function parseCliLocaleInput(raw: string): CliLocale | null {
  const normalized = normalizeDigits(raw).trim().toLowerCase();
  if (normalized === "1" || normalized === "en") {
    return "en";
  }
  if (normalized === "2" || normalized === "fgl") {
    return "fgl";
  }
  return null;
}

/** Parse a user input (`1`/`jalali`/`shamsi`, `2`/`gregorian`/`miladi`) into a calendar type. */
export function parseCalendarInput(raw: string): CalendarType | null {
  const normalized = normalizeDigits(raw).trim().toLowerCase();
  if (normalized === "1" || normalized === "jalali" || normalized === "shamsi") {
    return "jalali";
  }
  if (normalized === "2" || normalized === "gregorian" || normalized === "miladi") {
    return "gregorian";
  }
  return null;
}

/** Parse channel list input (`both`, `none`, `telegram`, `windows`, `telegram windows`, etc.). */
export function parseChannelsInput(raw: string): NotificationChannel[] | null {
  const normalized = normalizeDigits(raw).trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (normalized === "both") {
    return ["telegram", "windows"];
  }
  if (normalized === "none") {
    return [];
  }

  const tokens = normalized.split(/[\s,+]+/).filter((part) => part.length > 0);
  if (tokens.length === 0 || tokens.length > 2) {
    return null;
  }

  const chosen = new Set<NotificationChannel>();
  for (const token of tokens) {
    if (token === "telegram" || token === "windows") {
      chosen.add(token);
    } else {
      return null;
    }
  }

  const result: NotificationChannel[] = [];
  if (chosen.has("telegram")) {
    result.push("telegram");
  }
  if (chosen.has("windows")) {
    result.push("windows");
  }
  return result;
}

/** Serialize channel list for Storage persistence. */
export function serializeChannels(channels: readonly NotificationChannel[]): string {
  if (channels.length === 0) {
    return "none";
  }
  return channels.join(",");
}

/** Render a localized channel summary label. */
export function formatChannelsLabel(
  channels: readonly NotificationChannel[],
  locale: CliLocale,
): string {
  const hasTg = channels.includes("telegram");
  const hasWin = channels.includes("windows");
  if (hasTg && hasWin) {
    return t(locale, "channel.both");
  }
  if (hasTg) {
    return t(locale, "channel.telegram");
  }
  if (hasWin) {
    return t(locale, "channel.windows");
  }
  return t(locale, "channel.none");
}

function parseStoredChannels(raw: string | undefined): NotificationChannel[] {
  if (raw === undefined) {
    return [...DEFAULT_CHANNELS];
  }
  const parsed = parseChannelsInput(raw);
  if (parsed !== null) {
    return parsed;
  }
  return [...DEFAULT_CHANNELS];
}

/** Load effective CLI settings from Storage with `PLAN.md` §4 defaults applied. */
export async function loadCliSettings(
  storage: Storage,
  configLang?: CliLocale,
): Promise<ResolvedCliSettings> {
  const raw = await storage.getAllSettings();
  const storedLang = raw["lang.cli"] !== undefined ? parseCliLocaleInput(raw["lang.cli"]) : null;
  const effectiveLang = configLang ?? storedLang ?? undefined;

  let pre = DEFAULT_PRE_MINUTES;
  if (raw.pre !== undefined) {
    const preRes = validatePreMinutes(raw.pre);
    if (preRes.ok) {
      pre = preRes.data;
    }
  }

  const calendar =
    raw.calendar !== undefined
      ? (parseCalendarInput(raw.calendar) ?? DEFAULT_CALENDAR)
      : DEFAULT_CALENDAR;

  const tz =
    raw.tz !== undefined && isValidTimeZone(raw.tz) ? raw.tz.trim() : DEFAULT_TIMEZONE;

  const channels = parseStoredChannels(raw.channels);

  const result: ResolvedCliSettings = { pre, calendar, tz, channels };
  if (effectiveLang !== undefined) {
    result.langCli = effectiveLang;
  }
  return result;
}

/** Apply a single setting update (used by both quick `/setting <k> <v>` and interactive menu). */
export async function applySettingValue(
  rawKey: string,
  rawValue: string,
  options: { storage: Storage; configStore: ConfigStore; currentLocale: CliLocale },
): Promise<Result<{ nextLocale: CliLocale; message: string }>> {
  const key = normalizeDigits(rawKey).trim().toLowerCase();
  const { storage, configStore, currentLocale } = options;

  if (key === "lang" || key === "lang.cli") {
    const parsed = parseCliLocaleInput(rawValue);
    if (parsed === null) {
      return err("err.invalid_setting_value", { key: "lang", value: rawValue });
    }
    await storage.setSetting("lang.cli", parsed);
    const existingConfig = await configStore.load();
    await configStore.save({ ...existingConfig, langCli: parsed });
    return ok({
      nextLocale: parsed,
      message: t(parsed, "setting.updated", {
        label: t(parsed, "setting.lang"),
        value: parsed,
      }),
    });
  }

  if (key === "pre") {
    const preRes = validatePreMinutes(rawValue);
    if (!preRes.ok) {
      return preRes;
    }
    await storage.setSetting("pre", String(preRes.data));
    return ok({
      nextLocale: currentLocale,
      message: t(currentLocale, "setting.pre_updated", { minutes: preRes.data }),
    });
  }

  if (key === "calendar") {
    const parsed = parseCalendarInput(rawValue);
    if (parsed === null) {
      return err("err.invalid_setting_value", { key: "calendar", value: rawValue });
    }
    await storage.setSetting("calendar", parsed);
    return ok({
      nextLocale: currentLocale,
      message: t(currentLocale, "setting.updated", {
        label: t(currentLocale, "setting.calendar"),
        value: t(currentLocale, `calendar.${parsed}`),
      }),
    });
  }

  if (key === "tz") {
    const trimmed = rawValue.trim();
    if (!isValidTimeZone(trimmed)) {
      return err("err.invalid_setting_value", { key: "tz", value: rawValue });
    }
    await storage.setSetting("tz", trimmed);
    return ok({
      nextLocale: currentLocale,
      message: t(currentLocale, "setting.updated", {
        label: t(currentLocale, "setting.tz"),
        value: trimmed,
      }),
    });
  }

  if (key === "channels") {
    const parsed = parseChannelsInput(rawValue);
    if (parsed === null) {
      return err("err.invalid_setting_value", { key: "channels", value: rawValue });
    }
    await storage.setSetting("channels", serializeChannels(parsed));
    return ok({
      nextLocale: currentLocale,
      message: t(currentLocale, "setting.updated", {
        label: t(currentLocale, "setting.channels"),
        value: formatChannelsLabel(parsed, currentLocale),
      }),
    });
  }

  return err("err.invalid_setting_key", { key });
}
