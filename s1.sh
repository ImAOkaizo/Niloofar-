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
      label: "ItemType",
      expected: `/** Registered item types in Niloofar (extensible in future milestones). */
export type ItemType = "rem";`,
      replacement: `/** Registered item types in Niloofar (extensible in future milestones). */
export type ItemType = "rem" | "todo";`,
    },
    {
      label: "Todo interfaces",
      expected: `export interface UpdateReminderPatch {
  name?: string;
  dueAt?: string;
  leadMin?: number | null;
}

/** Delivery log entry preventing duplicate notifications per channel/kind. */`,
      replacement: `export interface UpdateReminderPatch {
  name?: string;
  dueAt?: string;
  leadMin?: number | null;
}

/** Persisted task item belonging to a todo list (numbered 1..n inside its list). */
export interface TodoItem {
  id: number;
  listId: number;
  text: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Persisted todo list entity (dueDate is date-only Gregorian YYYY-MM-DD or null). */
export interface TodoList {
  id: number;
  name: string;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: TodoItem[];
}

/** Input required to create a new todo list. */
export interface CreateTodoListInput {
  name: string;
  dueDate?: string | null;
  tasks?: string[];
}

/** Partial patch for editing a todo list (name, date, add/remove tasks). */
export interface UpdateTodoListPatch {
  name?: string;
  dueDate?: string | null;
  addTasks?: string[];
  removeItemIds?: number[];
}

/** Storage-level patch including the computed completedAt state. */
export interface UpdateTodoListStoragePatch extends UpdateTodoListPatch {
  completedAt?: string | null;
}

/** Delivery log entry preventing duplicate notifications per channel/kind. */`,
    },
    {
      label: "ErrorCode",
      expected: `  | "err.invalid_id"
  | "err.past"
  | "err.not_found"`,
      replacement: `  | "err.invalid_id"
  | "err.invalid_task"
  | "err.too_many_tasks"
  | "err.task_not_found"
  | "err.past"
  | "err.not_found"`,
    },
  ]),
  loadAndPatch("packages/core/src/ports.ts", [
    {
      label: "ports imports",
      expected: `import type {
  CreateReminderInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  Result,
  SessionRecord,
  SettingKey,
  UpdateReminderPatch,
} from "./types.js";`,
      replacement: `import type {
  CreateReminderInput,
  CreateTodoListInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  Result,
  SessionRecord,
  SettingKey,
  TodoList,
  UpdateReminderPatch,
  UpdateTodoListPatch,
  UpdateTodoListStoragePatch,
} from "./types.js";`,
    },
    {
      label: "Storage todo methods and TodoService",
      expected: `  getSession(chatId: string): Promise<SessionRecord | null>;
  setSession(session: SessionRecord): Promise<void>;
  deleteSession(chatId: string): Promise<void>;
}

/** Core reminder service contract shared between CLI and Worker front-ends. */
export interface ReminderService {
  create(input: CreateReminderInput): Promise<Result<Reminder>>;
  list(): Promise<Result<Reminder[]>>;
  get(id: number): Promise<Result<Reminder>>;
  update(id: number, patch: UpdateReminderPatch): Promise<Result<Reminder>>;
  delete(id: number): Promise<Result<void>>;
  deleteAll(): Promise<Result<number>>;
}`,
      replacement: `  createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList>;
  listTodoLists(): Promise<TodoList[]>;
  getTodoList(id: number): Promise<TodoList | null>;
  updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null>;
  setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    completedAt: string | null,
    nowIso: string,
  ): Promise<TodoList | null>;
  deleteTodoList(id: number): Promise<boolean>;
  deleteAllTodoLists(): Promise<number>;
  /** Delete completed lists with completedAt < cutoffIso and their items; return removed count. */
  deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number>;

  getSession(chatId: string): Promise<SessionRecord | null>;
  setSession(session: SessionRecord): Promise<void>;
  deleteSession(chatId: string): Promise<void>;
}

/** Core reminder service contract shared between CLI and Worker front-ends. */
export interface ReminderService {
  create(input: CreateReminderInput): Promise<Result<Reminder>>;
  list(): Promise<Result<Reminder[]>>;
  get(id: number): Promise<Result<Reminder>>;
  update(id: number, patch: UpdateReminderPatch): Promise<Result<Reminder>>;
  delete(id: number): Promise<Result<void>>;
  deleteAll(): Promise<Result<number>>;
}

/** Core todo-list service contract shared between CLI and Worker front-ends. */
export interface TodoService {
  create(input: CreateTodoListInput): Promise<Result<TodoList>>;
  list(): Promise<Result<TodoList[]>>;
  get(id: number): Promise<Result<TodoList>>;
  update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>>;
  setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>>;
  delete(id: number): Promise<Result<void>>;
  deleteAll(): Promise<Result<number>>;
}`,
    },
  ]),
];

// Write only after all checks succeeded.
for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF