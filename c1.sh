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
  loadAndPatch("packages/core/src/i18n/en.json", [
    {
      label: "en tg todo keys",
      expected: `  "tg.btn.edit_pre": "Pre-reminder"
}`,
      replacement: `  "tg.btn.edit_pre": "Pre-reminder",
  "tg.btn.todo": "📝 Todo list",
  "tg.todo_list_title": "Todo lists:",
  "tg.todo_ask_date": "Choose a deadline date (optional):",
  "tg.todo_enter_custom_date": "Enter date ({calendar}, e.g. {example}) or \"none\":",
  "tg.btn.none": "None",
  "tg.btn.todo_add": "➕ Add task",
  "tg.btn.todo_rename": "✏️ Rename",
  "tg.btn.todo_date": "📅 Date",
  "tg.btn.prev": "◀ Prev",
  "tg.btn.next": "Next ▶",
  "tg.todo_confirm_delete_all_step1": "Delete ALL todo lists? You will be asked to confirm one more time.",
  "tg.todo_confirm_delete_all": "Are you sure you want to delete ALL todo lists? This cannot be undone.",
  "tg.home_todo": "📝 todo: {lists} open lists · {done}/{total} done"
}`,
    },
  ]),
  loadAndPatch("packages/core/src/i18n/fa.json", [
    {
      label: "fa tg todo keys",
      expected: `  "tg.btn.edit_pre": "پیش‌یادآوری"
}`,
      replacement: `  "tg.btn.edit_pre": "پیش‌یادآوری",
  "tg.btn.todo": "📝 لیست کار",
  "tg.todo_list_title": "لیست‌های کار:",
  "tg.todo_ask_date": "تاریخ اختیاری را انتخاب کنید:",
  "tg.todo_enter_custom_date": "تاریخ را وارد کنید ({calendar}، مثلاً {example}) یا \"none\":",
  "tg.btn.none": "بدون تاریخ",
  "tg.btn.todo_add": "➕ افزودن کار",
  "tg.btn.todo_rename": "✏️ تغییر نام",
  "tg.btn.todo_date": "📅 تاریخ",
  "tg.btn.prev": "◀ قبلی",
  "tg.btn.next": "بعدی ▶",
  "tg.todo_confirm_delete_all_step1": "همه لیست‌های کار حذف شوند؟ در مرحله بعد تایید نهایی گرفته می‌شود.",
  "tg.todo_confirm_delete_all": "آیا مطمئن هستید که همه لیست‌های کار حذف شوند؟ این کار قابل بازگشت نیست.",
  "tg.home_todo": "📝 لیست کار: {lists} لیست باز · {done}/{total} انجام شده"
}`,
    },
  ]),
  loadAndPatch("packages/worker/src/telegram/types.ts", [
    {
      label: "extend TelegramSessionState with todo flows",
      expected: `  | {
      flow: "setting_pre";
      step: "custom";
    };`,
      replacement: `  | {
      flow: "setting_pre";
      step: "custom";
    }
  | {
      flow: "todo_set";
      step: "name" | "date" | "date_custom" | "tasks";
      name?: string;
      dueDate?: string | null;
    }
  | {
      flow: "todo_edit";
      step: "add" | "rename" | "date_custom";
      listId: number;
    }
  | {
      flow: "todo_del_all";
      step: "confirm1" | "confirm2";
    };`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF

cat <<'EOF' > packages/worker/src/telegram/todoRender.ts
import {
  formatDisplayDate,
  isoDateToCalendarDate,
  t,
  type TodoList,
  type TgLocale,
} from "@niloofar/core";
import { computeDayOption, formatTgNumber, type TgRuntimeSettings } from "./render.js";
import type { TelegramInlineButton, TelegramInlineKeyboard } from "./types.js";

/** Tasks shown per toggle-button page on a Telegram todo card. */
export const TODO_PAGE_SIZE = 10;

/** Toggle buttons rendered per row on a Telegram todo card. */
export const TODO_ROW_SIZE = 5;

/** Format one todo list card with progress (`done/total`) and the full task list in text. */
export function formatTodoCard(list: TodoList, settings: TgRuntimeSettings): string {
  const locale = settings.lang;
  const doneCount = list.items.filter((item) => item.done).length;
  const header = t(locale, "todo.item_line", {
    id: formatTgNumber(list.id, locale),
    name: list.name,
    done: formatTgNumber(doneCount, locale),
    total: formatTgNumber(list.items.length, locale),
  });
  const lines = [header];
  if (list.dueDate !== null) {
    const cal = isoDateToCalendarDate(list.dueDate, settings.calendar);
    lines.push(`📅 ${formatDisplayDate(cal, locale)}`);
  }
  for (const item of list.items) {
    const box = item.done ? "☑" : "☐";
    lines.push(`${formatTgNumber(item.id, locale)}. ${box} ${item.text}`);
  }
  return lines.join("\n");
}

/** Build the `/list todo` overview keyboard: one button per list + Delete all. */
export function buildTodoListKeyboard(
  lists: readonly TodoList[],
  locale: TgLocale,
): TelegramInlineKeyboard {
  const rows: TelegramInlineButton[][] = lists.map((list) => {
    const done = list.items.filter((item) => item.done).length;
    const label = `${formatTgNumber(list.id, locale)} · ${list.name} (${formatTgNumber(done, locale)}/${formatTgNumber(list.items.length, locale)})`;
    return [{ text: label, callback_data: `td:o:${String(list.id)}:0` }];
  });
  rows.push([{ text: t(locale, "tg.btn.delete_all"), callback_data: "td:da1" }]);
  return { inline_keyboard: rows };
}

/** Build the paginated card keyboard: numbered toggle buttons in rows of 5, 10 per page. */
export function buildTodoCardKeyboard(
  list: TodoList,
  page: number,
  locale: TgLocale,
): TelegramInlineKeyboard {
  const totalPages = Math.max(1, Math.ceil(list.items.length / TODO_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const start = safePage * TODO_PAGE_SIZE;
  const pageItems = list.items.slice(start, start + TODO_PAGE_SIZE);

  const rows: TelegramInlineButton[][] = [];
  for (let i = 0; i < pageItems.length; i += TODO_ROW_SIZE) {
    const chunk = pageItems.slice(i, i + TODO_ROW_SIZE);
    rows.push(
      chunk.map((item) => ({
        text: `${item.done ? "☑" : "☐"} ${formatTgNumber(item.id, locale)}`,
        callback_data: `td:tg:${String(list.id)}:${String(item.id)}:${String(safePage)}`,
      })),
    );
  }

  if (totalPages > 1) {
    const nav: TelegramInlineButton[] = [];
    if (safePage > 0) {
      nav.push({
        text: t(locale, "tg.btn.prev"),
        callback_data: `td:pg:${String(list.id)}:${String(safePage - 1)}`,
      });
    }
    if (safePage < totalPages - 1) {
      nav.push({
        text: t(locale, "tg.btn.next"),
        callback_data: `td:pg:${String(list.id)}:${String(safePage + 1)}`,
      });
    }
    rows.push(nav);
  }

  rows.push([
    { text: t(locale, "tg.btn.todo_add"), callback_data: `td:a:${String(list.id)}` },
    { text: t(locale, "tg.btn.todo_rename"), callback_data: `td:rn:${String(list.id)}` },
    { text: t(locale, "tg.btn.todo_date"), callback_data: `td:dt:${String(list.id)}` },
  ]);
  rows.push([
    { text: t(locale, "tg.btn.delete"), callback_data: `td:del:${String(list.id)}` },
    { text: t(locale, "tg.btn.back"), callback_data: "td:ls" },
  ]);
  return { inline_keyboard: rows };
}

/** Build the optional deadline date keyboard (today / tomorrow / none / custom). */
export function buildTodoDateKeyboard(
  locale: TgLocale,
  now: Date,
  settings: TgRuntimeSettings,
  prefix: "sd" | number,
): TelegramInlineKeyboard {
  const d0 = computeDayOption(now, 0, settings);
  const d1 = computeDayOption(now, 1, settings);
  const cb = (choice: "0" | "1" | "n" | "c"): string =>
    prefix === "sd" ? `td:sd:${choice}` : `td:d${choice}:${String(prefix)}`;
  return {
    inline_keyboard: [
      [
        { text: `${t(locale, "tg.btn.today")} (${d0.displayDate})`, callback_data: cb("0") },
        { text: `${t(locale, "tg.btn.tomorrow")} (${d1.displayDate})`, callback_data: cb("1") },
      ],
      [
        { text: t(locale, "tg.btn.none"), callback_data: cb("n") },
        { text: t(locale, "tg.btn.custom"), callback_data: cb("c") },
      ],
      [{ text: t(locale, "tg.btn.cancel"), callback_data: "td:c" }],
    ],
  };
}

/** Build single-list delete confirmation keyboard. */
export function buildTodoConfirmDeleteKeyboard(
  listId: number,
  locale: TgLocale,
): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.confirm_delete"), callback_data: `td:dy:${String(listId)}` },
        { text: t(locale, "tg.btn.cancel"), callback_data: `td:o:${String(listId)}:0` },
      ],
    ],
  };
}

/** Build step-1 confirmation keyboard for deleting all todo lists. */
export function buildTodoDeleteAllStep1Keyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.continue_delete_all"), callback_data: "td:da2" },
        { text: t(locale, "tg.btn.cancel"), callback_data: "td:c" },
      ],
    ],
  };
}

/** Build step-2 confirmation keyboard for deleting all todo lists. */
export function buildTodoDeleteAllStep2Keyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.confirm_delete_all"), callback_data: "td:day" },
        { text: t(locale, "tg.btn.cancel"), callback_data: "td:c" },
      ],
    ],
  };
}
EOF
echo "Created packages/worker/src/telegram/todoRender.ts"