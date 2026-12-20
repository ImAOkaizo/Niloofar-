import { isValidJalaaliDate, toGregorian, toJalaali } from "jalaali-js";
import { err, ok, type CalendarType, type Locale, type Result } from "../types.js";
import { normalizeDigits, toPersianDigits } from "./digits.js";

/** Parsed calendar date components (month and day are 1-based). */
export interface CalendarDate {
  year: number;
  month: number;
  day: number;
  calendar: CalendarType;
}

/** Parsed 24-hour clock time components. */
export interface ClockTime {
  hour: number;
  minute: number;
}

/** Local wall-clock date and time in a calendar and timezone. */
export interface LocalDateTime extends CalendarDate, ClockTime {}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const JALALI_MONTHS_LATIN = [
  "Farvardin",
  "Ordibehesht",
  "Khordad",
  "Tir",
  "Mordad",
  "Shahrivar",
  "Mehr",
  "Aban",
  "Azar",
  "Dey",
  "Bahman",
  "Esfand",
] as const;

const JALALI_MONTHS_FA = [
  "فروردین",
  "اردیبهشت",
  "خرداد",
  "تیر",
  "مرداد",
  "شهریور",
  "مهر",
  "آبان",
  "آذر",
  "دی",
  "بهمن",
  "اسفند",
] as const;

const GREGORIAN_MONTHS_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const GREGORIAN_MONTHS_FA = [
  "ژانویه",
  "فوریه",
  "مارس",
  "آوریل",
  "مه",
  "ژوئن",
  "ژوئیه",
  "اوت",
  "سپتامبر",
  "اکتبر",
  "نوامبر",
  "دسامبر",
] as const;

function isValidGregorianDate(gy: number, gm: number, gd: number): boolean {
  if (!Number.isInteger(gy) || !Number.isInteger(gm) || !Number.isInteger(gd)) {
    return false;
  }
  if (gy < 1 || gy > 9999 || gm < 1 || gm > 12 || gd < 1) {
    return false;
  }
  const probe = new Date(Date.UTC(gy, gm - 1, gd));
  return (
    probe.getUTCFullYear() === gy && probe.getUTCMonth() + 1 === gm && probe.getUTCDate() === gd
  );
}

/** Parse and validate a date string (`YYYY MM DD`, `YY/MM/DD`, `YYYY-MM-DD`) in Jalali or Gregorian. */
export function parseDateInput(
  raw: string,
  calendar: CalendarType = "jalali",
): Result<CalendarDate> {
  const normalized = normalizeDigits(raw).trim();
  const formatHint = calendar === "jalali" ? "YYYY MM DD" : "YYYY-MM-DD";

  if (!/^\d{2,4}(?:[\s/-]+\d{1,2}){2}$/.test(normalized)) {
    return err("err.invalid_date", { format: formatHint });
  }

  const parts = normalized.split(/[\s/-]+/);
  const [yearRaw, monthRaw, dayRaw] = parts;
  if (yearRaw === undefined || monthRaw === undefined || dayRaw === undefined) {
    return err("err.invalid_date", { format: formatHint });
  }
  if (yearRaw.length !== 2 && yearRaw.length !== 4) {
    return err("err.invalid_date", { format: formatHint });
  }

  const rawYear = Number(yearRaw);
  const year =
    yearRaw.length === 2 ? (calendar === "jalali" ? 1400 + rawYear : 2000 + rawYear) : rawYear;
  const month = Number(monthRaw);
  const day = Number(dayRaw);

  if (calendar === "jalali") {
    if (year < 1 || year > 3177 || !isValidJalaaliDate(year, month, day)) {
      return err("err.invalid_date", { format: formatHint });
    }
    return ok({ year, month, day, calendar });
  }

  if (!isValidGregorianDate(year, month, day)) {
    return err("err.invalid_date", { format: formatHint });
  }
  return ok({ year, month, day, calendar });
}

/** Parse and validate a 24-hour time string (`HH:MM` or `H:MM`, supporting Persian/Arabic digits). */
export function parseTimeInput(raw: string): Result<ClockTime> {
  const normalized = normalizeDigits(raw).trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(normalized);
  if (match === null) {
    return err("err.invalid_time");
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) {
    return err("err.invalid_time");
  }
  return ok({ hour, minute });
}

/** Check whether a string is a valid IANA timezone identifier. */
export function isValidTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (trimmed.length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function getZonedParts(date: Date, tz: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((part) => part.type === type);
    return found === undefined ? 0 : Number(found.value);
  };

  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  };
}

function partsAsUtcMs(parts: ZonedParts): number {
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0,
  );
}

/** Convert a validated local calendar date and time in `tz` into a UTC ISO-8601 string. */
export function localDateTimeToUtcIso(
  date: CalendarDate,
  time: ClockTime,
  tz = "Asia/Tehran",
): Result<string> {
  if (!isValidTimeZone(tz)) {
    return err("err.invalid_setting_value", { key: "tz", value: tz });
  }

  const gregorian =
    date.calendar === "jalali"
      ? toGregorian(date.year, date.month, date.day)
      : { gy: date.year, gm: date.month, gd: date.day };

  const targetUtcGuess = Date.UTC(
    gregorian.gy,
    gregorian.gm - 1,
    gregorian.gd,
    time.hour,
    time.minute,
    0,
    0,
  );

  // Two-pass offset refinement handles DST transitions without third-party tz libraries.
  const firstOffset = partsAsUtcMs(getZonedParts(new Date(targetUtcGuess), tz)) - targetUtcGuess;
  const candidate1 = targetUtcGuess - firstOffset;
  const secondOffset = partsAsUtcMs(getZonedParts(new Date(candidate1), tz)) - candidate1;
  const candidate2 = targetUtcGuess - secondOffset;

  const finalParts = getZonedParts(new Date(candidate2), tz);
  if (partsAsUtcMs(finalParts) !== targetUtcGuess) {
    return err("err.invalid_time");
  }

  return ok(new Date(candidate2).toISOString());
}

/** Convert a UTC ISO-8601 timestamp into local calendar date and time in `tz`. */
export function utcIsoToLocalDateTime(
  utcIso: string,
  calendar: CalendarType = "jalali",
  tz = "Asia/Tehran",
): LocalDateTime {
  const date = new Date(utcIso);
  const parts = getZonedParts(date, tz);

  if (calendar === "jalali") {
    const j = toJalaali(parts.year, parts.month, parts.day);
    return {
      year: j.jy,
      month: j.jm,
      day: j.jd,
      hour: parts.hour,
      minute: parts.minute,
      calendar,
    };
  }

  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    calendar,
  };
}

const ISO_UTC_OR_OFFSET_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Validate an ISO-8601 timestamp string, normalize it to UTC ISO, and reject past moments. */
export function validateDueAtIso(dueAt: string, now: Date): Result<string> {
  const trimmed = dueAt.trim();
  const ms = Date.parse(trimmed);
  if (!ISO_UTC_OR_OFFSET_RE.test(trimmed) || !Number.isFinite(ms)) {
    return err("err.invalid_date", { format: "ISO-8601" });
  }
  if (ms <= now.getTime()) {
    return err("err.past");
  }
  return ok(new Date(ms).toISOString());
}

/** Parse date + time strings, convert to UTC ISO in `tz`, and reject past moments. */
export function resolveDueAt(
  dateRaw: string,
  timeRaw: string,
  options: { calendar?: CalendarType; tz?: string; now: Date },
): Result<string> {
  const calendar = options.calendar ?? "jalali";
  const tz = options.tz ?? "Asia/Tehran";

  const parsedDate = parseDateInput(dateRaw, calendar);
  if (!parsedDate.ok) {
    return parsedDate;
  }

  const parsedTime = parseTimeInput(timeRaw);
  if (!parsedTime.ok) {
    return parsedTime;
  }

  const utcResult = localDateTimeToUtcIso(parsedDate.data, parsedTime.data, tz);
  if (!utcResult.ok) {
    return utcResult;
  }

  return validateDueAtIso(utcResult.data, options.now);
}

/** Validate a reminder name (trimmed, 1–100 chars; keeps digits as typed). */
export function validateName(raw: string): Result<string> {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 100) {
    return err("err.invalid_name");
  }
  return ok(trimmed);
}

/** Validate a pre-reminder lead value in integer minutes (0–1440). */
export function validatePreMinutes(raw: string | number): Result<number> {
  const normalized = normalizeDigits(String(raw)).trim();
  if (!/^-?\d+$/.test(normalized)) {
    return err("err.invalid_pre");
  }
  const minutes = Number(normalized);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
    return err("err.invalid_pre");
  }
  return ok(minutes);
}

/** Validate a positive integer reminder ID. */
export function validateReminderId(raw: string): Result<number> {
  const normalized = normalizeDigits(raw).trim();
  if (!/^[1-9]\d*$/.test(normalized)) {
    return err("err.invalid_id", { id: raw });
  }
  const id = Number(normalized);
  if (!Number.isSafeInteger(id) || id < 1) {
    return err("err.invalid_id", { id: raw });
  }
  return ok(id);
}

/** Format a local calendar date for user-facing display (`24 Azar 1405` / `۲۴ آذر ۱۴۰۵`). */
export function formatDisplayDate(date: CalendarDate, locale: Locale): string {
  const monthNames =
    date.calendar === "jalali"
      ? locale === "fa"
        ? JALALI_MONTHS_FA
        : JALALI_MONTHS_LATIN
      : locale === "fa"
        ? GREGORIAN_MONTHS_FA
        : GREGORIAN_MONTHS_EN;

  const monthLabel = monthNames[date.month - 1] ?? String(date.month);
  const raw = `${String(date.day)} ${monthLabel} ${String(date.year)}`;
  return locale === "fa" ? toPersianDigits(raw) : raw;
}

/** Format a 24-hour time (`18:00` or `۱۸:۰۰` in Persian UI). */
export function formatDisplayTime(time: ClockTime, locale: Locale): string {
  const hh = String(time.hour).padStart(2, "0");
  const mm = String(time.minute).padStart(2, "0");
  const raw = `${hh}:${mm}`;
  return locale === "fa" ? toPersianDigits(raw) : raw;
}
