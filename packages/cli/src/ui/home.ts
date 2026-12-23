import {
  formatDisplayTime,
  summarizeOpenTodos,
  t,
  utcIsoToLocalDateTime,
  type CalendarType,
  type CliLocale,
  type OpenTodoSummary,
  type ReminderService,
  type Storage,
  type TodoService,
} from "@niloofar/core";
import { loadCliSettings } from "../settings.js";
import { formatHomeDateLine, formatShortDate } from "./dates.js";

/** The next pending reminder shown on the home screen. */
export interface HomeNextReminder {
  name: string;
  when: string;
}

/** Live data shown on the home screen; `pendingCount` is null when the server is unreachable. */
export interface HomeInfo {
  locale: CliLocale;
  now: Date;
  calendar: CalendarType;
  tz: string;
  pendingCount: number | null;
  next: HomeNextReminder | null;
  todoSummary?: OpenTodoSummary | null;
}

const SKY_UNICODE = "·   ✦   ·    ˚    ·   ☾   ·    ✦    ·   ˚   ✦";
const SKY_ASCII = "*   .   *    .    *   (   .   *    .   .   *";

const LOTUS: readonly string[] = [
  "          .  |  .       ",
  "       \\ \\ \\ | / / /    ",
  "     ~~~~\\_\\_|_/_/~~~~  ",
  "    ~  ~  ~  ~  ~  ~    ",
];

const MAX_NAME = 14;

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join("") + "…";
}

/** Hint row shown at the bottom of each framed screen. */
export function screenHint(screen: "help" | "list" | "settings" | "home", ascii: boolean): string {
  const parts: Record<typeof screen, readonly string[]> = {
    help: ["/set rem", "/list rem", "/setting"],
    list: ["/set rem", "/edit rem", "/del rem"],
    settings: ["/setting <key> <value>", "/help"],
    home: ["/set rem", "/list rem", "/setting", "/help"],
  };
  return parts[screen].join(ascii ? " | " : " · ");
}

/** Gather the live data for the home screen; never throws (offline shows the banner only). */
export async function collectHomeInfo(params: {
  service: ReminderService;
  todoService?: TodoService;
  storage: Storage;
  locale: CliLocale;
  now: Date;
}): Promise<HomeInfo> {
  const info: HomeInfo = {
    locale: params.locale,
    now: params.now,
    calendar: "jalali",
    tz: "Asia/Tehran",
    pendingCount: null,
    next: null,
  };
  try {
    const settings = await loadCliSettings(params.storage, params.locale);
    info.calendar = settings.calendar;
    info.tz = settings.tz;

    if (params.todoService !== undefined) {
      const todoRes = await params.todoService.list();
      if (todoRes.ok) {
        info.todoSummary = summarizeOpenTodos(todoRes.data);
      }
    }

    const res = await params.service.list();
    if (!res.ok) {
      return info;
    }
    info.pendingCount = res.data.length;
    const first = res.data[0];
    if (first !== undefined) {
      const dueLocal = utcIsoToLocalDateTime(first.dueAt, info.calendar, info.tz);
      const todayLocal = utcIsoToLocalDateTime(params.now.toISOString(), info.calendar, info.tz);
      const time = formatDisplayTime(
        { hour: dueLocal.hour, minute: dueLocal.minute },
        params.locale,
      );
      const sameDay =
        dueLocal.year === todayLocal.year &&
        dueLocal.month === todayLocal.month &&
        dueLocal.day === todayLocal.day;
      info.next = {
        name: first.name,
        when: sameDay ? time : formatShortDate(dueLocal, info.calendar) + " " + time,
      };
    }
  } catch {
    // Offline or misconfigured: the banner is still shown, just without live data.
  }
  return info;
}

/** Lines of the home / welcome screen (the frame is drawn around them by `FramedIo`). */
export function buildHomeScreenLines(info: HomeInfo, ascii: boolean): string[] {
  const bullet = ascii ? "*" : "◆";
  const arrow = ascii ? ">" : "▸";
  const separator = ascii ? " - " : " · ";

  const pending =
    info.pendingCount === null
      ? "?"
      : t(info.locale, "cli.home_pending", { count: info.pendingCount });
  const right: string[] = [
    bullet + " " + t(info.locale, "cli.screen_list") + "   " + pending,
    "",
    "",
    "",
  ];
  if (info.next !== null) {
    right[1] =
      arrow +
      " " +
      t(info.locale, "cli.home_next") +
      "  " +
      clip(info.next.name, MAX_NAME) +
      "  " +
      info.next.when;
  } else if (info.pendingCount === 0) {
    right[1] = arrow + " " + t(info.locale, "cli.home_none");
  }
  if (
    info.todoSummary !== undefined &&
    info.todoSummary !== null &&
    info.todoSummary.openLists > 0
  ) {
    right[2] =
      bullet +
      " " +
      t(info.locale, "cli.home_todo_line", {
        lists: info.todoSummary.openLists,
        done: info.todoSummary.doneTasks,
        total: info.todoSummary.totalTasks,
      });
  }

  let dateLine: string;
  try {
    dateLine = formatHomeDateLine(info.now, info.calendar, info.tz, info.locale, separator);
  } catch {
    dateLine = "";
  }

  const art = LOTUS.map((left, index) => left + (right[index] ?? ""));
  const lines = [
    ascii ? SKY_ASCII : SKY_UNICODE,
    "",
    "N I L O O F A R",
    t(info.locale, "cli.welcome"),
  ];
  if (dateLine.length > 0) {
    lines.push(dateLine);
  }
  lines.push("", ...art, "", t(info.locale, "cli.help_hint"));
  return lines;
}
