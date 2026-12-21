import {
  formatHomeDateText,
  homeShortDate,
  type CalendarType,
  type CliLocale,
} from "@niloofar/core";

/** Short date such as `29 Azar` (Finglish month names for the terminal). */
export function formatShortDate(
  parts: { month: number; day: number },
  calendar: CalendarType,
): string {
  return homeShortDate(parts, calendar, "fgl");
}

/** Weekday, date and time for the home screen, e.g. `Yekshanbeh · 29 Azar 1405 · 14:32`. */
export function formatHomeDateLine(
  now: Date,
  calendar: CalendarType,
  tz: string,
  locale: CliLocale,
  separator: string,
): string {
  return formatHomeDateText(now, calendar, tz, locale, separator);
}
