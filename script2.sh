#!/usr/bin/env bash
set -euo pipefail

node -e '
const fs = require("fs");

function replaceExact(file, from, to) {
  const src = fs.readFileSync(file, "utf8");
  const count = src.split(from).length - 1;
  if (count !== 1) {
    throw new Error(`${file}: expected 1 match, found ${count} for: ${from.trim().slice(0, 70)}`);
  }
  fs.writeFileSync(file, src.replace(from, to), "utf8");
}

// 1. packages/core/src/types.ts — add err.todo_not_found (idempotent) & clarify TodoItem.id comment if present
const typesPath = "packages/core/src/types.ts";
let typesSrc = fs.readFileSync(typesPath, "utf8");
if (!typesSrc.includes("\"err.todo_not_found\"")) {
  replaceExact(
    typesPath,
    "  | \"err.not_found\"\n",
    "  | \"err.not_found\"\n  | \"err.todo_not_found\"\n",
  );
}
typesSrc = fs.readFileSync(typesPath, "utf8");
const oldItemDoc = "/** Single task inside a todo list. */";
if (typesSrc.includes(oldItemDoc)) {
  replaceExact(
    typesPath,
    oldItemDoc,
    "/** Single task inside a todo list (`id` is 1..n inside its list, never reused; D1 PK is `(list_id, id)`). */",
  );
}

// 2. packages/core/src/index.ts — export todo service
const indexPath = "packages/core/src/index.ts";
const indexSrc = fs.readFileSync(indexPath, "utf8");
if (!indexSrc.includes("./services/todo.js")) {
  replaceExact(
    indexPath,
    "export * from \"./services/notifications.js\";\n",
    "export * from \"./services/notifications.js\";\nexport * from \"./services/todo.js\";\n",
  );
}
'

mkdir -p packages/core/src/services
cat <<'TS' > packages/core/src/services/todo.ts
import { toGregorian, toJalaali } from "jalaali-js";
import type { Clock, Storage, TodoService } from "../ports.js";
import {
  err,
  ok,
  type CalendarType,
  type CreateTodoListInput,
  type Result,
  type TodoItem,
  type TodoList,
  type UpdateTodoListPatch,
  type UpdateTodoListStoragePatch,
} from "../types.js";
import { normalizeDigits } from "../utils/digits.js";
import { parseDateInput, validateName, type CalendarDate } from "../utils/time.js";

/** Maximum number of tasks allowed in a single todo list. */
export const TODO_MAX_TASKS = 50;

/** Maximum character length of a single task description. */
export const TODO_MAX_TASK_LENGTH = 100;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidPositiveId(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1;
}

function isValidGregorianDate(gy: number, gm: number, gd: number): boolean {
  if (gy < 1 || gy > 9999 || gm < 1 || gm > 12 || gd < 1) {
    return false;
  }
  const probe = new Date(Date.UTC(gy, gm - 1, gd));
  return (
    probe.getUTCFullYear() === gy && probe.getUTCMonth() + 1 === gm && probe.getUTCDate() === gd
  );
}

/** Validate a single task text (trimmed, 1..100 chars; keeps digits as typed). */
export function validateTaskText(raw: string): Result<string> {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > TODO_MAX_TASK_LENGTH) {
    return err("err.invalid_task");
  }
  return ok(trimmed);
}

/** Validate a calendar ISO date (`YYYY-MM-DD`). */
export function validateTodoDueDateIso(raw: string): Result<string> {
  const trimmed = raw.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (match === null) {
    return err("err.invalid_date", { format: "YYYY-MM-DD" });
  }
  const gy = Number(match[1]);
  const gm = Number(match[2]);
  const gd = Number(match[3]);
  if (!isValidGregorianDate(gy, gm, gd)) {
    return err("err.invalid_date", { format: "YYYY-MM-DD" });
  }
  return ok(trimmed);
}

/** Parse a user-facing todo due date (`none` clears to `null`, otherwise returns `YYYY-MM-DD`). */
export function resolveTodoDueDate(
  raw: string,
  calendar: CalendarType = "jalali",
): Result<string | null> {
  const normalized = normalizeDigits(raw).trim();
  if (normalized.toLowerCase() === "none") {
    return ok(null);
  }
  const parsed = parseDateInput(raw, calendar);
  if (!parsed.ok) {
    return parsed;
  }
  const g =
    parsed.data.calendar === "jalali"
      ? toGregorian(parsed.data.year, parsed.data.month, parsed.data.day)
      : { gy: parsed.data.year, gm: parsed.data.month, gd: parsed.data.day };
  const iso = `${String(g.gy).padStart(4, "0")}-${String(g.gm).padStart(2, "0")}-${String(g.gd).padStart(2, "0")}`;
  return ok(iso);
}

/** Convert a stored `YYYY-MM-DD` due date into a Jalali or Gregorian `CalendarDate`. */
export function isoDateToCalendarDate(
  isoDate: string,
  calendar: CalendarType = "jalali",
): CalendarDate {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (match === null) {
    throw new Error(`Invalid stored todo due date: ${isoDate}`);
  }
  const gy = Number(match[1]);
  const gm = Number(match[2]);
  const gd = Number(match[3]);
  if (calendar === "jalali") {
    const j = toJalaali(gy, gm, gd);
    return { year: j.jy, month: j.jm, day: j.jd, calendar };
  }
  return { year: gy, month: gm, day: gd, calendar };
}

/** Compute `completedAt` for a todo list given its items and prior completion timestamp. */
export function computeTodoCompletedAt(
  items: readonly Pick<TodoItem, "done">[],
  previousCompletedAt: string | null,
  nowIso: string,
): string | null {
  if (items.length === 0) {
    return null;
  }
  return items.every((item) => item.done) ? (previousCompletedAt ?? nowIso) : null;
}

/** Compare two todo lists: open first, then dated ascending, then id ascending. */
export function compareTodoLists(a: TodoList, b: TodoList): number {
  const aDone = a.completedAt !== null ? 1 : 0;
  const bDone = b.completedAt !== null ? 1 : 0;
  if (aDone !== bDone) {
    return aDone - bDone;
  }
  if (a.dueDate !== null && b.dueDate !== null) {
    const cmp = a.dueDate.localeCompare(b.dueDate);
    if (cmp !== 0) {
      return cmp;
    }
  } else if (a.dueDate !== null) {
    return -1;
  } else if (b.dueDate !== null) {
    return 1;
  }
  return a.id - b.id;
}

/** Pure core TodoService backed by Storage and Clock. */
export class LocalTodoService implements TodoService {
  constructor(
    private readonly storage: Storage,
    private readonly clock: Clock,
  ) {}

  /** Validate input and create a new todo list. */
  async create(input: CreateTodoListInput): Promise<Result<TodoList>> {
    const nameRes = validateName(input.name);
    if (!nameRes.ok) {
      return nameRes;
    }

    let dueDate: string | null = null;
    if (input.dueDate !== undefined && input.dueDate !== null) {
      const dueRes = validateTodoDueDateIso(input.dueDate);
      if (!dueRes.ok) {
        return dueRes;
      }
      dueDate = dueRes.data;
    }

    const rawTasks = input.tasks ?? [];
    if (rawTasks.length > TODO_MAX_TASKS) {
      return err("err.too_many_tasks", { max: TODO_MAX_TASKS });
    }

    const cleanTasks: string[] = [];
    for (const rawTask of rawTasks) {
      const taskRes = validateTaskText(rawTask);
      if (!taskRes.ok) {
        return taskRes;
      }
      cleanTasks.push(taskRes.data);
    }

    const created = await this.storage.createTodoList(
      { name: nameRes.data, dueDate, tasks: cleanTasks },
      this.clock.now().toISOString(),
    );
    return ok(created);
  }

  /** List all todo lists sorted with open lists first. */
  async list(): Promise<Result<TodoList[]>> {
    const lists = await this.storage.listTodoLists();
    lists.sort(compareTodoLists);
    return ok(lists);
  }

  /** Fetch one todo list by ID or return `err.todo_not_found`. */
  async get(id: number): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const found = await this.storage.getTodoList(id);
    if (found === null) {
      return err("err.todo_not_found", { id });
    }
    return ok(found);
  }

  /** Update only fields present in `patch` and recompute `completedAt` when tasks change. */
  async update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const existing = await this.storage.getTodoList(id);
    if (existing === null) {
      return err("err.todo_not_found", { id });
    }

    const storagePatch: UpdateTodoListStoragePatch = {};
    let changed = false;

    if (patch.name !== undefined) {
      const nameRes = validateName(patch.name);
      if (!nameRes.ok) {
        return nameRes;
      }
      storagePatch.name = nameRes.data;
      changed = true;
    }

    if (patch.dueDate !== undefined) {
      if (patch.dueDate === null) {
        storagePatch.dueDate = null;
      } else {
        const dueRes = validateTodoDueDateIso(patch.dueDate);
        if (!dueRes.ok) {
          return dueRes;
        }
        storagePatch.dueDate = dueRes.data;
      }
      changed = true;
    }

    const removeSet = new Set<number>();
    if (patch.removeTaskIds !== undefined && patch.removeTaskIds.length > 0) {
      const existingIds = new Set(existing.items.map((item) => item.id));
      const uniqueRemove: number[] = [];
      for (const taskId of patch.removeTaskIds) {
        if (!isValidPositiveId(taskId)) {
          return err("err.invalid_id", { id: String(taskId) });
        }
        if (!existingIds.has(taskId)) {
          return err("err.task_not_found", { id: taskId });
        }
        if (!removeSet.has(taskId)) {
          removeSet.add(taskId);
          uniqueRemove.push(taskId);
        }
      }
      storagePatch.removeTaskIds = uniqueRemove;
      changed = true;
    }

    const addTasks: string[] = [];
    if (patch.addTasks !== undefined && patch.addTasks.length > 0) {
      for (const rawTask of patch.addTasks) {
        const taskRes = validateTaskText(rawTask);
        if (!taskRes.ok) {
          return taskRes;
        }
        addTasks.push(taskRes.data);
      }
      storagePatch.addTasks = addTasks;
      changed = true;
    }

    if (!changed) {
      return ok(existing);
    }

    const remaining = existing.items.filter((item) => !removeSet.has(item.id));
    if (remaining.length + addTasks.length > TODO_MAX_TASKS) {
      return err("err.too_many_tasks", { max: TODO_MAX_TASKS });
    }

    const nowIso = this.clock.now().toISOString();
    if (removeSet.size > 0 || addTasks.length > 0) {
      const simulated: Pick<TodoItem, "done">[] = [
        ...remaining.map((item) => ({ done: item.done })),
        ...addTasks.map(() => ({ done: false })),
      ];
      storagePatch.completedAt = computeTodoCompletedAt(simulated, existing.completedAt, nowIso);
    }

    const updated = await this.storage.updateTodoList(id, storagePatch, nowIso);
    if (updated === null) {
      return err("err.todo_not_found", { id });
    }
    return ok(updated);
  }

  /** Set a single task's done flag and recompute the list's `completedAt`. */
  async setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>> {
    if (!isValidPositiveId(listId)) {
      return err("err.invalid_id", { id: String(listId) });
    }
    if (!isValidPositiveId(itemId)) {
      return err("err.invalid_id", { id: String(itemId) });
    }
    const existing = await this.storage.getTodoList(listId);
    if (existing === null) {
      return err("err.todo_not_found", { id: listId });
    }
    if (!existing.items.some((item) => item.id === itemId)) {
      return err("err.task_not_found", { id: itemId });
    }
    const updated = await this.storage.setTodoItemDone(
      listId,
      itemId,
      done,
      this.clock.now().toISOString(),
    );
    if (updated === null) {
      return err("err.task_not_found", { id: itemId });
    }
    return ok(updated);
  }

  /** Delete one todo list and all of its tasks. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const deleted = await this.storage.deleteTodoList(id);
    if (!deleted) {
      return err("err.todo_not_found", { id });
    }
    return ok(undefined);
  }

  /** Delete all todo lists and return the deleted count. */
  async deleteAll(): Promise<Result<number>> {
    const count = await this.storage.deleteAllTodoLists();
    return ok(count);
  }
}
TS

echo "script2 done."
