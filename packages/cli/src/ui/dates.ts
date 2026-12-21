import {
  formatDisplayTime,
  utcIsoToLocalDateTime,
  type CalendarType,
  type CliLocale,
} from "@niloofar/core";

const JALALI_MONTHS = [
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

const GREGORIAN_MONTHS = [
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

const WEEKDAYS_FGL: Record<string, string> = {
  Sunday: "Yekshanbeh",
  Monday: "Doshanbeh",
  Tuesday: "Seshanbeh",
  Wednesday: "Chaharshanbeh",
  Thursday: "Panjshanbeh",
  Friday: "Jomeh",
  Saturday: "Shanbeh",
};

/** Month name for terminal output (Finglish for Jalali, English abbreviations for Gregorian). */
export function monthName(month: number, calendar: CalendarType): string {
  const names = calendar === "jalali" ? JALALI_MONTHS : GREGORIAN_MONTHS;
  return names[month - 1] ?? String(month);
}

/** Short date such as `29 Azar`. */
export function formatShortDate(
  parts: { month: number; day: number },
  calendar: CalendarType,
): string {
  return String(parts.day) + " " + monthName(parts.month, calendar);
}

/** Weekday, date and time for the home screen, e.g. `Yekshanbeh · 29 Azar 1405 · 14:32`. */
export function formatHomeDateLine(
  now: Date,
  calendar: CalendarType,
  tz: string,
  locale: CliLocale,
  separator: string,
): string {
  const local = utcIsoToLocalDateTime(now.toISOString(), calendar, tz);
  const time = formatDisplayTime({ hour: local.hour, minute: local.minute }, locale);
  const date = formatShortDate(local, calendar) + " " + String(local.year);
  let weekday: string;
  try {
    const english = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: tz }).format(now);
    weekday = locale === "fgl" ? (WEEKDAYS_FGL[english] ?? english) : english;
  } catch {
    weekday = "";
  }
  return [weekday, date, time].filter((part) => part.length > 0).join(separator);
}
