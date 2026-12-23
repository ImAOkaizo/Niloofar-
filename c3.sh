#!/usr/bin/env bash
set -euo pipefail

node --input-type=module <<'EOF'
import fs from "node:fs";

function loadAndPatch(filePath, replacements) {
  const original = fs.readFileSync(filePath, "utf8");
  let next = original;
  for (const { label, expected, replacement } of replacements) {
    const count = next.split(expected).length - 1;
    if (count !== 1) {
      throw new Error(
        `Aborting: expected exactly 1 match for [${label}] in ${filePath}, found ${count}.`,
      );
    }
    next = next.replace(expected, replacement);
  }
  return { filePath, next };
}

const patches = [
  loadAndPatch("packages/worker/src/telegram/home.ts", [
    {
      label: "telegram home imports and input",
      expected: `import {
  formatDisplayTime,
  formatHomeDateText,
  homeShortDate,
  t,
  toPersianDigits,
  utcIsoToLocalDateTime,
  type Reminder,
} from "@niloofar/core";
import type { TgRuntimeSettings } from "./render.js";

/** Data needed to render the Telegram home screen. */
export interface TelegramHomeInput {
  settings: TgRuntimeSettings;
  now: Date;
  /** Pending (future) reminders sorted by due time, soonest first. */
  reminders: readonly Reminder[];
}`,
      replacement: `import {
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
}`,
    },
    {
      label: "telegram home append todo line",
      expected: `export function formatTelegramHome(input: TelegramHomeInput): string {
  const { settings, now, reminders } = input;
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
    return lines.join("\\n");
  }

  const due = utcIsoToLocalDateTime(next.dueAt, settings.calendar, settings.tz);
  const today = utcIsoToLocalDateTime(now.toISOString(), settings.calendar, settings.tz);
  const time = formatDisplayTime({ hour: due.hour, minute: due.minute }, locale);
  const sameDay = due.year === today.year && due.month === today.month && due.day === today.day;
  const when = sameDay ? time : homeShortDate(due, settings.calendar, locale) + " " + time;
  lines.push(t(locale, "tg.home_next", { name: next.name, when }));
  return lines.join("\\n");
}`,
      replacement: `export function formatTelegramHome(input: TelegramHomeInput): string {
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
  return lines.join("\\n");
}`,
    },
  ]),
  loadAndPatch("packages/worker/src/telegram/handler.ts", [
    {
      label: "sendHome loads todoLists in constant queries",
      expected: `    const pending = (await this.storage.listReminders()).filter(
      (item) => Date.parse(item.dueAt) > nowMs,
    );
    await this.api.sendMessage(chatId, formatTelegramHome({ settings, now, reminders: pending }), {
      replyMarkup: buildWelcomeKeyboard(settings.lang),
    });`,
      replacement: `    const pending = (await this.storage.listReminders()).filter(
      (item) => Date.parse(item.dueAt) > nowMs,
    );
    const todoLists = await this.storage.listTodoLists();
    await this.api.sendMessage(
      chatId,
      formatTelegramHome({ settings, now, reminders: pending, todoLists }),
      { replyMarkup: buildWelcomeKeyboard(settings.lang) },
    );`,
    },
  ]),
  loadAndPatch("packages/cli/src/ui/home.ts", [
    {
      label: "cli home imports",
      expected: `import {
  formatDisplayTime,
  t,
  utcIsoToLocalDateTime,
  type CalendarType,
  type CliLocale,
  type ReminderService,
  type Storage,
} from "@niloofar/core";`,
      replacement: `import {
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
} from "@niloofar/core";`,
    },
    {
      label: "HomeInfo optional todoSummary",
      expected: `  pendingCount: number | null;
  next: HomeNextReminder | null;
}`,
      replacement: `  pendingCount: number | null;
  next: HomeNextReminder | null;
  todoSummary?: OpenTodoSummary | null;
}`,
    },
    {
      label: "collectHomeInfo todoService param",
      expected: `export async function collectHomeInfo(params: {
  service: ReminderService;
  storage: Storage;
  locale: CliLocale;
  now: Date;
}): Promise<HomeInfo> {`,
      replacement: `export async function collectHomeInfo(params: {
  service: ReminderService;
  todoService?: TodoService;
  storage: Storage;
  locale: CliLocale;
  now: Date;
}): Promise<HomeInfo> {`,
    },
    {
      label: "collectHomeInfo populate todoSummary",
      expected: `    const res = await params.service.list();
    if (!res.ok) {
      return info;
    }`,
      replacement: `    if (params.todoService !== undefined) {
      const todoRes = await params.todoService.list();
      if (todoRes.ok) {
        info.todoSummary = summarizeOpenTodos(todoRes.data);
      }
    }

    const res = await params.service.list();
    if (!res.ok) {
      return info;
    }`,
    },
    {
      label: "buildHomeScreenLines todo line",
      expected: `  } else if (info.pendingCount === 0) {
    right[1] = arrow + " " + t(info.locale, "cli.home_none");
  }`,
      replacement: `  } else if (info.pendingCount === 0) {
    right[1] = arrow + " " + t(info.locale, "cli.home_none");
  }
  if (info.todoSummary !== undefined && info.todoSummary !== null && info.todoSummary.openLists > 0) {
    right[2] =
      bullet +
      " " +
      t(info.locale, "cli.home_todo_line", {
        lists: info.todoSummary.openLists,
        done: info.todoSummary.doneTasks,
        total: info.todoSummary.totalTasks,
      });
  }`,
    },
  ]),
  loadAndPatch("packages/cli/src/app.ts", [
    {
      label: "pass todoService into collectHomeInfo",
      expected: `    const info = await collectHomeInfo({
      service: this.service,
      storage: this.storage,
      locale: this.locale,
      now: this.clock.now(),
    });`,
      replacement: `    const info = await collectHomeInfo({
      service: this.service,
      todoService: this.todoService,
      storage: this.storage,
      locale: this.locale,
      now: this.clock.now(),
    });`,
    },
  ]),
  loadAndPatch("packages/worker/src/telegram/home.test.ts", [
    {
      label: "telegram home todo line test",
      expected: `    expect(api.sent[0]?.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe("set:type:rem");
  });
});`,
      replacement: `    expect(api.sent[0]?.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe("set:type:rem");
    expect(api.sent[0]?.text).not.toContain("open lists");
  });

  it("shows open todo summary on /home and hides it when all lists are done", () => {
    const base = {
      settings: { lang: "en" as const, pre: 30, calendar: "gregorian" as const, tz: "UTC", channels: ["telegram" as const] },
      now: new Date("2026-12-20T09:00:00.000Z"),
      reminders: [],
    };
    const withOpen = formatTelegramHome({
      ...base,
      todoLists: [
        {
          id: 1,
          name: "a",
          dueDate: null,
          completedAt: null,
          createdAt: "2026-12-20T09:00:00.000Z",
          updatedAt: "2026-12-20T09:00:00.000Z",
          items: [
            { id: 1, listId: 1, text: "x", done: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z" },
            { id: 2, listId: 1, text: "y", done: false, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z" },
          ],
        },
      ],
    });
    expect(withOpen).toContain("1 open lists");
    expect(withOpen).toContain("1/2 done");

    const onlyDone = formatTelegramHome({
      ...base,
      todoLists: [
        {
          id: 1,
          name: "a",
          dueDate: null,
          completedAt: "2026-12-20T09:00:00.000Z",
          createdAt: "2026-12-20T09:00:00.000Z",
          updatedAt: "2026-12-20T09:00:00.000Z",
          items: [
            { id: 1, listId: 1, text: "x", done: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z" },
          ],
        },
      ],
    });
    expect(onlyDone).not.toContain("open lists");
  });
});`,
    },
  ]),
  loadAndPatch("packages/cli/src/ui/home.test.ts", [
    {
      label: "cli home todo line test",
      expected: `    expect(collected.next?.when).toContain("18");
  });
});`,
      replacement: `    expect(collected.next?.when).toContain("18");
  });

  it("shows the open todo line only when open lists exist", () => {
    const withTodo = buildHomeScreenLines(
      { ...info, todoSummary: { openLists: 2, doneTasks: 1, totalTasks: 5 } },
      true,
    ).join("\\n");
    expect(withTodo).toContain("todo: 2 open lists - 1/5 done");

    const noOpen = buildHomeScreenLines(
      { ...info, todoSummary: { openLists: 0, doneTasks: 0, totalTasks: 0 } },
      true,
    ).join("\\n");
    expect(noOpen).not.toContain("todo:");
  });
});`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF

cat <<'EOF' > packages/worker/src/telegram/todo.test.ts
import { InMemoryStorage, type Clock } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { TelegramBotHandler } from "./handler.js";
import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramInlineKeyboard,
  TelegramUpdateLike,
  TelegramWebhookInfo,
} from "./types.js";

const OWNER_ID = "100200300";

function assertCallbacksUnder64Bytes(kb?: TelegramInlineKeyboard): void {
  for (const row of kb?.inline_keyboard ?? []) {
    for (const btn of row) {
      expect(Buffer.byteLength(btn.callback_data, "utf8"), btn.callback_data).toBeLessThan(64);
    }
  }
}

class MockApi implements TelegramApi {
  readonly messages: { text: string; replyMarkup?: TelegramInlineKeyboard }[] = [];

  sendMessage(
    _chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    assertCallbacksUnder64Bytes(options?.replyMarkup);
    this.messages.push({
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  editMessageText(
    _chatId: string | number,
    _messageId: number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    assertCallbacksUnder64Bytes(options?.replyMarkup);
    this.messages.push({
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  answerCallbackQuery(): Promise<void> {
    return Promise.resolve();
  }

  setWebhook(): Promise<void> {
    return Promise.resolve();
  }

  setMyCommands(_commands: readonly TelegramBotCommand[]): Promise<void> {
    return Promise.resolve();
  }

  getWebhookInfo(): Promise<TelegramWebhookInfo> {
    return Promise.resolve({ url: "", hasCustomCertificate: false, pendingUpdateCount: 0 });
  }
}

function msg(id: number, text: string): TelegramUpdateLike {
  return {
    update_id: id,
    message: { message_id: id, chat: { id: Number(OWNER_ID) }, from: { id: Number(OWNER_ID) }, text },
  };
}

function cb(id: number, data: string): TelegramUpdateLike {
  return {
    update_id: id,
    callback_query: {
      id: `cb-${String(id)}`,
      from: { id: Number(OWNER_ID) },
      data,
      message: { message_id: 1, chat: { id: Number(OWNER_ID) } },
    },
  };
}

describe("Telegram todo flows", () => {
  it("runs create -> paginated card -> toggle -> add -> rename -> clear date -> delete", async () => {
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.tg", "en");
    const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };
    const api = new MockApi();
    const handler = new TelegramBotHandler({ storage, clock, api, ownerTelegramId: OWNER_ID });

    await handler.handleUpdate(msg(1, "/set"));
    expect(
      api.messages.at(-1)?.replyMarkup?.inline_keyboard[0]?.some((b) => b.callback_data === "set:type:todo"),
    ).toBe(true);

    await handler.handleUpdate(cb(2, "set:type:todo"));
    await handler.handleUpdate(msg(3, "Groceries"));
    await handler.handleUpdate(cb(4, "td:sd:1"));

    const twelve = Array.from({ length: 12 }, (_, i) => `item ${String(i + 1)}`).join("\n");
    await handler.handleUpdate(msg(5, twelve));

    const card = api.messages.at(-1);
    expect(card?.text).toContain("Groceries (0/12)");
    // First page has 10 numbered toggles in rows of 5 + Next button.
    expect(card?.replyMarkup?.inline_keyboard[0]).toHaveLength(5);
    expect(card?.replyMarkup?.inline_keyboard[1]).toHaveLength(5);
    expect(card?.replyMarkup?.inline_keyboard[2]?.[0]?.callback_data).toBe("td:pg:1:1");

    await handler.handleUpdate(cb(6, "td:tg:1:1:0"));
    expect(api.messages.at(-1)?.text).toContain("Groceries (1/12)");

    await handler.handleUpdate(cb(7, "td:pg:1:1"));
    expect(api.messages.at(-1)?.replyMarkup?.inline_keyboard[0]).toHaveLength(2);

    await handler.handleUpdate(cb(8, "td:a:1"));
    await handler.handleUpdate(msg(9, "extra"));
    expect(api.messages.at(-1)?.text).toContain("Groceries (1/13)");

    await handler.handleUpdate(cb(10, "td:rn:1"));
    await handler.handleUpdate(msg(11, "Renamed"));
    expect(api.messages.at(-1)?.text).toContain("Renamed (1/13)");

    await handler.handleUpdate(cb(12, "td:dt:1"));
    await handler.handleUpdate(cb(13, "td:dn:1"));
    expect((await storage.getTodoList(1))?.dueDate).toBeNull();

    await handler.handleUpdate(cb(14, "td:del:1"));
    await handler.handleUpdate(cb(15, "td:dy:1"));
    expect(await storage.listTodoLists()).toHaveLength(0);
  });

  it("supports typed /list todo, /done todo, /undone todo, and double-confirm delete all", async () => {
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.tg", "en");
    const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };
    const api = new MockApi();
    const handler = new TelegramBotHandler({ storage, clock, api, ownerTelegramId: OWNER_ID });

    await handler.handleUpdate(msg(1, '/set todo -name "List A" -date none -tasks "t1 # t2"'));
    await handler.handleUpdate(msg(2, "/list todo"));
    expect(api.messages.at(-1)?.replyMarkup?.inline_keyboard[0]?.[0]?.callback_data).toBe("td:o:1:0");

    await handler.handleUpdate(msg(3, "/done todo 1 1"));
    expect(api.messages.at(-1)?.text).toContain("(1/2)");

    await handler.handleUpdate(msg(4, "/undone todo 1 1"));
    expect(api.messages.at(-1)?.text).toContain("(0/2)");

    await handler.handleUpdate(msg(5, "/del todo all"));
    await handler.handleUpdate(cb(6, "td:da2"));
    await handler.handleUpdate(cb(7, "td:day"));
    expect(await storage.listTodoLists()).toHaveLength(0);
  });
});
EOF
echo "Created packages/worker/src/telegram/todo.test.ts"