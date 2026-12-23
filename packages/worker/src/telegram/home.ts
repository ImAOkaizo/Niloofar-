import {
  formatDisplayTime,
  formatHomeDateText,
  homeShortDate,
  summarizeOpenTodos,
  t,
  toPersianDigits,
  utcIsoToLocalDateTime,
  type Reminder,
  type TodoList,
} from "@niloofar/core";
import type { TgRuntimeSettings } from "./render.js";

/** Data needed to render the Telegram home screen. */
export interface TelegramHomeInput {
  settings: TgRuntimeSettings;
  now: Date;
  /** Pending (future) reminders sorted by due time, soonest first. */
  reminders: readonly Reminder[];
  /** Optional todo lists used to show the open-todo summary line when non-empty. */
  todoLists?: readonly TodoList[];
}

function safeDateLine(settings: TgRuntimeSettings, now: Date): string {
  try {
    return formatHomeDateText(now, settings.calendar, settings.tz, settings.lang, " · ");
  } catch {
    return "";
  }
}

/** Plain-text home screen: today's date, number of pending reminders and the next one. */
export function formatTelegramHome(input: TelegramHomeInput): string {
  const { settings, now, reminders, todoLists } = input;
  const locale = settings.lang;
  const lines: string[] = [t(locale, "tg.home_title")];

  const dateLine = safeDateLine(settings, now);
  if (dateLine.length > 0) {
    lines.push("📅 " + dateLine);
  }

  const count = locale === "fa" ? toPersianDigits(reminders.length) : reminders.length;
  lines.push(t(locale, "tg.home_pending", { count }));

  const next = reminders[0];
  if (next === undefined) {
    lines.push(t(locale, "tg.home_none"));
  } else {
    const due = utcIsoToLocalDateTime(next.dueAt, settings.calendar, settings.tz);
    const today = utcIsoToLocalDateTime(now.toISOString(), settings.calendar, settings.tz);
    const time = formatDisplayTime({ hour: due.hour, minute: due.minute }, locale);
    const sameDay = due.year === today.year && due.month === today.month && due.day === today.day;
    const when = sameDay ? time : homeShortDate(due, settings.calendar, locale) + " " + time;
    lines.push(t(locale, "tg.home_next", { name: next.name, when }));
  }

  if (todoLists !== undefined) {
    const summary = summarizeOpenTodos(todoLists);
    if (summary.openLists > 0) {
      const fmt = (n: number) => (locale === "fa" ? toPersianDigits(n) : n);
      lines.push(
        t(locale, "tg.home_todo", {
          lists: fmt(summary.openLists),
          done: fmt(summary.doneTasks),
          total: fmt(summary.totalTasks),
        }),
      );
    }
  }
  return lines.join("\n");
}
