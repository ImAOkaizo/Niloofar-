import type { CalendarType, Locale } from "../types.js";
import { toPersianDigits } from "./digits.js";
import { formatDisplayTime, utcIsoToLocalDateTime } from "./time.js";

const JALALI_FGL = [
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

const JALALI_FA = [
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

const GREGORIAN_EN = [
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

const GREGORIAN_FA = [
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

const WEEKDAYS_FGL: Record<string, string> = {
  Sunday: "Yekshanbeh",
  Monday: "Doshanbeh",
  Tuesday: "Seshanbeh",
  Wednesday: "Chaharshanbeh",
  Thursday: "Panjshanbeh",
  Friday: "Jomeh",
  Saturday: "Shanbeh",
};

function monthLabel(month: number, calendar: CalendarType, locale: Locale): string {
  let names: readonly string[];
  if (locale === "fa") {
    names = calendar === "jalali" ? JALALI_FA : GREGORIAN_FA;
  } else {
    names = calendar === "jalali" ? JALALI_FGL : GREGORIAN_EN;
  }
  return names[month - 1] ?? String(month);
}

function weekdayLabel(now: Date, tz: string, locale: Locale): string {
  try {
    if (locale === "fa") {
      return new Intl.DateTimeFormat("fa-IR", { weekday: "long", timeZone: tz }).format(now);
    }
    const english = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: tz }).format(now);
    return locale === "fgl" ? (WEEKDAYS_FGL[english] ?? english) : english;
  } catch {
    return "";
  }
}

/** Short date such as `29 Azar` (Finglish/English) or `۲۹ آذر` (Persian). */
export function homeShortDate(
  parts: { month: number; day: number },
  calendar: CalendarType,
  locale: Locale,
): string {
  const day = locale === "fa" ? toPersianDigits(parts.day) : String(parts.day);
  return day + " " + monthLabel(parts.month, calendar, locale);
}

/** Weekday, full date and time for the home screens, e.g. `Yekshanbeh · 29 Azar 1405 · 14:32`. */
export function formatHomeDateText(
  now: Date,
  calendar: CalendarType,
  tz: string,
  locale: Locale,
  separator: string,
): string {
  const local = utcIsoToLocalDateTime(now.toISOString(), calendar, tz);
  const time = formatDisplayTime({ hour: local.hour, minute: local.minute }, locale);
  const year = locale === "fa" ? toPersianDigits(local.year) : String(local.year);
  const date = homeShortDate(local, calendar, locale) + " " + year;
  return [weekdayLabel(now, tz, locale), date, time]
    .filter((part) => part.length > 0)
    .join(separator);
}
