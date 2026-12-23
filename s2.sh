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
  loadAndPatch("packages/core/src/types.ts", [
    {
      label: "TodoItem comment",
      expected:
        "/** Persisted task item belonging to a todo list (numbered 1..n inside its list). */",
      replacement:
        "/** Task item in a todo list; id is 1..n per list (never reused; D1 PK is (list_id, id)). */",
    },
  ]),
  loadAndPatch("packages/core/src/index.ts", [
    {
      label: "core index export",
      expected: `export * from "./services/reminder.js";
export * from "./services/notifications.js";`,
      replacement: `export * from "./services/reminder.js";
export * from "./services/todo.js";
export * from "./services/notifications.js";`,
    },
  ]),
];

// Write only after all checks succeeded.
for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF

cat <<'EOF' > packages/core/src/services/todo.ts
import { toGregorian, toJalaali } from "jalaali-js";
import type { Clock, Storage, TodoService } from "../ports.js";
import {
  err,
  ok,
  type CalendarType,
  type CreateTodoListInput,
  type Result,
  type TodoList,
  type UpdateTodoListPatch,
  type UpdateTodoListStoragePatch,
} from "../types.js";
import { normalizeDigits } from "../utils/digits.js";
import { parseDateInput, validateName, type CalendarDate } from "../utils/time.js";

/** Maximum length (characters) of a single todo task text. */
export const MAX_TODO_TASK_LENGTH = 100;

/** Maximum number of tasks allowed in one todo list. */
export const MAX_TODO_TASKS_PER_LIST = 50;

/** Aggregate counts shown on `/home` for open (not fully ticked) todo lists. */
export interface OpenTodoSummary {
  openLists: number;
  doneTasks: number;
  totalTasks: number;
}

function isValidPositiveId(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1;
}

function formatGregorianIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Split raw task input by `#` or newline, trimming whitespace and dropping empty items. */
export function splitTodoTasksInput(raw: string): string[] {
  return raw
    .split(/[#\r\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Validate a single todo task text (trimmed, 1-100 chars; keeps digits as typed). */
export function validateTodoTaskText(raw: string): Result<string> {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_TODO_TASK_LENGTH) {
    return err("err.invalid_task");
  }
  return ok(trimmed);
}

/** Validate a list of tasks and ensure every entry fits within the per-task length limit. */
function validateTasksList(rawTasks: readonly string[]): Result<string[]> {
  const validated: string[] = [];
  for (const raw of rawTasks) {
    const res = validateTodoTaskText(raw);
    if (!res.ok) {
      return res;
    }
    validated.push(res.data);
  }
  return ok(validated);
}

/** Parse a user date string in `calendar` into Gregorian `YYYY-MM-DD`, or `null` for `none`. */
export function resolveTodoDueDate(
  raw: string,
  calendar: CalendarType = "jalali",
): Result<string | null> {
  const normalized = normalizeDigits(raw).trim();
  if (normalized.length === 0 || normalized.toLowerCase() === "none") {
    return ok(null);
  }
  const parsed = parseDateInput(normalized, calendar);
  if (!parsed.ok) {
    return parsed;
  }
  if (calendar === "jalali") {
    const g = toGregorian(parsed.data.year, parsed.data.month, parsed.data.day);
    return ok(formatGregorianIsoDate(g.gy, g.gm, g.gd));
  }
  return ok(formatGregorianIsoDate(parsed.data.year, parsed.data.month, parsed.data.day));
}

/** Validate a date-only Gregorian `YYYY-MM-DD` string (or null/undefined). */
export function validateStoredTodoDueDate(raw: string | null | undefined): Result<string | null> {
  if (raw === null || raw === undefined) {
    return ok(null);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return ok(null);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return err("err.invalid_date", { format: "YYYY-MM-DD" });
  }
  const parsed = parseDateInput(trimmed, "gregorian");
  if (!parsed.ok) {
    return err("err.invalid_date", { format: "YYYY-MM-DD" });
  }
  return ok(formatGregorianIsoDate(parsed.data.year, parsed.data.month, parsed.data.day));
}

/** Convert a stored Gregorian `YYYY-MM-DD` date into a `CalendarDate` in the user's calendar. */
export function isoDateToCalendarDate(isoDate: string, calendar: CalendarType): CalendarDate {
  const parsed = parseDateInput(isoDate, "gregorian");
  if (!parsed.ok) {
    throw new Error(`Invalid stored todo due date: ${isoDate}`);
  }
  if (calendar === "jalali") {
    const j = toJalaali(parsed.data.year, parsed.data.month, parsed.data.day);
    return { year: j.jy, month: j.jm, day: j.jd, calendar: "jalali" };
  }
  return parsed.data;
}

/** Compute `completedAt`: set when >=1 task exists and all are done, null when empty or open. */
export function computeTodoCompletedAt(
  items: readonly { done: boolean }[],
  existingCompletedAt: string | null,
  nowIso: string,
): string | null {
  if (items.length === 0) {
    return null;
  }
  if (items.every((item) => item.done)) {
    return existingCompletedAt ?? nowIso;
  }
  return null;
}

/** Count open (not fully completed) lists and done/total tasks across those open lists. */
export function summarizeOpenTodos(lists: readonly TodoList[]): OpenTodoSummary {
  let openLists = 0;
  let doneTasks = 0;
  let totalTasks = 0;
  for (const list of lists) {
    if (list.completedAt !== null) {
      continue;
    }
    openLists += 1;
    totalTasks += list.items.length;
    for (const item of list.items) {
      if (item.done) {
        doneTasks += 1;
      }
    }
  }
  return { openLists, doneTasks, totalTasks };
}

/** Core todo-list service backed by `Storage` and an injected `Clock`. */
export class LocalTodoService implements TodoService {
  constructor(
    private readonly storage: Storage,
    private readonly clock: Clock,
  ) {}

  /** Validate and create a new todo list (0 to 50 tasks; empty list stays open). */
  async create(input: CreateTodoListInput): Promise<Result<TodoList>> {
    const nameRes = validateName(input.name);
    if (!nameRes.ok) {
      return nameRes;
    }

    const dueRes = validateStoredTodoDueDate(input.dueDate);
    if (!dueRes.ok) {
      return dueRes;
    }

    const rawTasks = input.tasks ?? [];
    if (rawTasks.length > MAX_TODO_TASKS_PER_LIST) {
      return err("err.too_many_tasks", { max: MAX_TODO_TASKS_PER_LIST });
    }
    const tasksRes = validateTasksList(rawTasks);
    if (!tasksRes.ok) {
      return tasksRes;
    }

    const nowIso = this.clock.now().toISOString();
    const createInput: CreateTodoListInput = {
      name: nameRes.data,
      dueDate: dueRes.data,
      tasks: tasksRes.data,
    };
    const created = await this.storage.createTodoList(createInput, nowIso);
    return ok(created);
  }

  /** Return all todo lists ordered by ID with their items sorted by per-list number. */
  async list(): Promise<Result<TodoList[]>> {
    const lists = await this.storage.listTodoLists();
    return ok(lists);
  }

  /** Fetch one todo list by ID, returning `err.not_found` when absent. */
  async get(id: number): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id");
    }
    const found = await this.storage.getTodoList(id);
    if (found === null) {
      return err("err.not_found", { id });
    }
    return ok(found);
  }

  /** Edit only specified fields of a todo list and recompute `completedAt` when tasks change. */
  async update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id");
    }
    const existing = await this.storage.getTodoList(id);
    if (existing === null) {
      return err("err.not_found", { id });
    }

    const storagePatch: UpdateTodoListStoragePatch = {};

    if (patch.name !== undefined) {
      const nameRes = validateName(patch.name);
      if (!nameRes.ok) {
        return nameRes;
      }
      storagePatch.name = nameRes.data;
    }

    if (patch.dueDate !== undefined) {
      const dueRes = validateStoredTodoDueDate(patch.dueDate);
      if (!dueRes.ok) {
        return dueRes;
      }
      storagePatch.dueDate = dueRes.data;
    }

    const removeSet = new Set<number>();
    if (patch.removeItemIds !== undefined) {
      for (const itemId of patch.removeItemIds) {
        if (!isValidPositiveId(itemId)) {
          return err("err.invalid_id");
        }
        if (!existing.items.some((item) => item.id === itemId)) {
          return err("err.task_not_found", { listId: id, taskId: itemId });
        }
        removeSet.add(itemId);
      }
      if (removeSet.size > 0) {
        storagePatch.removeItemIds = [...removeSet];
      }
    }

    let addTasks: string[] = [];
    if (patch.addTasks !== undefined) {
      const tasksRes = validateTasksList(patch.addTasks);
      if (!tasksRes.ok) {
        return tasksRes;
      }
      addTasks = tasksRes.data;
      if (addTasks.length > 0) {
        storagePatch.addTasks = addTasks;
      }
    }

    const remaining = existing.items.filter((item) => !removeSet.has(item.id));
    if (remaining.length + addTasks.length > MAX_TODO_TASKS_PER_LIST) {
      return err("err.too_many_tasks", { max: MAX_TODO_TASKS_PER_LIST });
    }

    const nowIso = this.clock.now().toISOString();
    if (removeSet.size > 0 || addTasks.length > 0) {
      const simulated = [...remaining, ...addTasks.map(() => ({ done: false }))];
      storagePatch.completedAt = computeTodoCompletedAt(simulated, existing.completedAt, nowIso);
    }

    const updated = await this.storage.updateTodoList(id, storagePatch, nowIso);
    if (updated === null) {
      return err("err.not_found", { id });
    }
    return ok(updated);
  }

  /** Set a task's done flag and update the parent list's `completedAt` timestamp. */
  async setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>> {
    if (!isValidPositiveId(listId) || !isValidPositiveId(itemId)) {
      return err("err.invalid_id");
    }
    const existing = await this.storage.getTodoList(listId);
    if (existing === null) {
      return err("err.not_found", { id: listId });
    }
    if (!existing.items.some((item) => item.id === itemId)) {
      return err("err.task_not_found", { listId, taskId: itemId });
    }

    const nowIso = this.clock.now().toISOString();
    const simulated = existing.items.map((item) =>
      item.id === itemId ? { done } : { done: item.done },
    );
    const completedAt = computeTodoCompletedAt(simulated, existing.completedAt, nowIso);

    const updated = await this.storage.setTodoItemDone(listId, itemId, done, completedAt, nowIso);
    if (updated === null) {
      return err("err.not_found", { id: listId });
    }
    return ok(updated);
  }

  /** Delete one todo list and all of its tasks. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id");
    }
    const deleted = await this.storage.deleteTodoList(id);
    if (!deleted) {
      return err("err.not_found", { id });
    }
    return ok(undefined);
  }

  /** Delete all todo lists and tasks and reset list numbering to #1. */
  async deleteAll(): Promise<Result<number>> {
    const count = await this.storage.deleteAllTodoLists();
    return ok(count);
  }
}
EOF
echo "Created packages/core/src/services/todo.ts"