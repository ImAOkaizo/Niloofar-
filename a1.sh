#!/usr/bin/env bash
set -euo pipefail

cat <<'EOF' > packages/worker/migrations/0002_todo.sql
-- Todo lists schema for Niloofar (Milestone 10).
-- Safe to apply once on an existing database; does not touch existing tables.
-- todo_lists.id uses AUTOINCREMENT so list IDs are never reused while lists remain;
-- numbering restarts at 1 via sqlite_sequence only when todo_lists becomes empty.
-- todo_items.id is the task number INSIDE its list (1..n), NOT a global id.
-- The primary key of todo_items is (list_id, id).
-- todo_lists.next_item_id persists the monotonic per-list counter (never MAX(id)+1),
-- so task numbers are never reused even after deleting the last task in a list.
-- ON DELETE CASCADE removes child items automatically; D1Storage also deletes items explicitly.

CREATE TABLE IF NOT EXISTS todo_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  due_date TEXT NULL,
  next_item_id INTEGER NOT NULL DEFAULT 1,
  completed_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_todo_lists_completed_at ON todo_lists (completed_at);

CREATE TABLE IF NOT EXISTS todo_items (
  list_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (list_id, id),
  FOREIGN KEY (list_id) REFERENCES todo_lists(id) ON DELETE CASCADE
);
EOF
echo "Created packages/worker/migrations/0002_todo.sql"

node --input-type=module <<'EOF'
import fs from "node:fs";

// Verify todo.ts uses the exact same jalaali-js import form as utils/time.ts.
const timeSrc = fs.readFileSync("packages/core/src/utils/time.ts", "utf8");
const todoSrc = fs.readFileSync("packages/core/src/services/todo.ts", "utf8");
const timeImport = /^import .+ from "jalaali-js";$/m.exec(timeSrc)?.[0];
const todoImport = /^import .+ from "jalaali-js";$/m.exec(todoSrc)?.[0];
if (!timeImport || !todoImport) {
  throw new Error(`Aborting: missing jalaali-js import (time=${timeImport}, todo=${todoImport}).`);
}
if (!timeImport.includes("toGregorian") || !timeImport.includes("toJalaali")) {
  throw new Error(`Aborting: unexpected jalaali-js import in time.ts: ${timeImport}`);
}
if (!todoImport.includes("toGregorian") || !todoImport.includes("toJalaali")) {
  throw new Error(`Aborting: unexpected jalaali-js import in todo.ts: ${todoImport}`);
}
console.log(`Verified jalaali-js import form matches utils/time.ts: ${todoImport}`);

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
  loadAndPatch("packages/worker/src/storage/d1.ts", [
    {
      label: "d1 imports",
      expected: `import type {
  CreateReminderInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  Storage,
  UpdateReminderPatch,
} from "@niloofar/core";`,
      replacement: `import type {
  CreateReminderInput,
  CreateTodoListInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  Storage,
  TodoItem,
  TodoList,
  UpdateReminderPatch,
  UpdateTodoListStoragePatch,
} from "@niloofar/core";`,
    },
    {
      label: "d1 todo row types and helpers",
      expected: `interface SessionRow {
  chat_id: string;
  state: string;
  expires_at: string;
}`,
      replacement: `interface SessionRow {
  chat_id: string;
  state: string;
  expires_at: string;
}

interface TodoListRow {
  id: number;
  name: string;
  due_date: string | null;
  next_item_id: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface TodoItemRow {
  list_id: number;
  id: number;
  text: string;
  done: number;
  created_at: string;
  updated_at: string;
}

// D1 caps bound parameters at 100 per statement; 15 items * 6 columns = 90 params.
const TODO_INSERT_CHUNK_SIZE = 15;
const TODO_DELETE_CHUNK_SIZE = 90;

function mapTodoItemRow(row: TodoItemRow): TodoItem {
  return {
    id: row.id,
    listId: row.list_id,
    text: row.text,
    done: row.done !== 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTodoListRow(row: TodoListRow, items: TodoItem[]): TodoList {
  return {
    id: row.id,
    name: row.name,
    dueDate: row.due_date,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
  };
}`,
    },
    {
      label: "d1 todo methods",
      expected: `  /** Restart AUTOINCREMENT numbering at 1, but only when the reminders table is empty. */
  private async resetReminderNumberingIfEmpty(): Promise<void> {`,
      replacement: `  /** Insert a todo list and its initial tasks using chunked multi-row inserts. */
  async createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList> {
    const tasks = input.tasks ?? [];
    const nextItemId = tasks.length + 1;
    const row = await this.db
      .prepare(
        "INSERT INTO todo_lists (name, due_date, next_item_id, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, name, due_date, next_item_id, completed_at, created_at, updated_at",
      )
      .bind(input.name, input.dueDate ?? null, nextItemId, null, nowIso, nowIso)
      .first<TodoListRow>();

    if (row === null) {
      throw new Error("D1 insert todo list failed to return created row.");
    }

    const items = await this.insertTodoItems(row.id, 1, tasks, nowIso);
    return mapTodoListRow(row, items);
  }

  /** List all todo lists with their items in exactly 2 queries (constant D1 budget). */
  async listTodoLists(): Promise<TodoList[]> {
    const listRes = await this.db
      .prepare(
        "SELECT id, name, due_date, next_item_id, completed_at, created_at, updated_at FROM todo_lists ORDER BY id ASC",
      )
      .all<TodoListRow>();
    const itemRes = await this.db
      .prepare(
        "SELECT list_id, id, text, done, created_at, updated_at FROM todo_items ORDER BY list_id ASC, id ASC",
      )
      .all<TodoItemRow>();

    const byList = new Map<number, TodoItem[]>();
    for (const itemRow of itemRes.results) {
      const bucket = byList.get(itemRow.list_id) ?? [];
      bucket.push(mapTodoItemRow(itemRow));
      byList.set(itemRow.list_id, bucket);
    }
    return listRes.results.map((listRow) => mapTodoListRow(listRow, byList.get(listRow.id) ?? []));
  }

  /** Fetch one todo list and its items (2 queries) or null if absent. */
  async getTodoList(id: number): Promise<TodoList | null> {
    const row = await this.db
      .prepare(
        "SELECT id, name, due_date, next_item_id, completed_at, created_at, updated_at FROM todo_lists WHERE id = ?",
      )
      .bind(id)
      .first<TodoListRow>();
    if (row === null) {
      return null;
    }
    const itemRes = await this.db
      .prepare(
        "SELECT list_id, id, text, done, created_at, updated_at FROM todo_items WHERE list_id = ? ORDER BY id ASC",
      )
      .bind(id)
      .all<TodoItemRow>();
    return mapTodoListRow(row, itemRes.results.map(mapTodoItemRow));
  }

  /** Update only specified fields; allocates new task numbers from next_item_id. */
  async updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null> {
    const removeIds = patch.removeItemIds ?? [];
    for (let i = 0; i < removeIds.length; i += TODO_DELETE_CHUNK_SIZE) {
      const chunk = removeIds.slice(i, i + TODO_DELETE_CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      await this.db
        .prepare(\`DELETE FROM todo_items WHERE list_id = ? AND id IN (\${placeholders})\`)
        .bind(id, ...chunk)
        .run();
    }

    const addTasks = patch.addTasks ?? [];
    const assignments: string[] = [];
    const params: unknown[] = [];

    if (patch.name !== undefined) {
      assignments.push("name = ?");
      params.push(patch.name);
    }
    if (patch.dueDate !== undefined) {
      assignments.push("due_date = ?");
      params.push(patch.dueDate);
    }
    if (patch.completedAt !== undefined) {
      assignments.push("completed_at = ?");
      params.push(patch.completedAt);
    }
    if (addTasks.length > 0) {
      assignments.push("next_item_id = next_item_id + ?");
      params.push(addTasks.length);
    }

    let updatedRow: TodoListRow | null = null;
    if (assignments.length > 0) {
      assignments.push("updated_at = ?");
      params.push(nowIso, id);
      updatedRow = await this.db
        .prepare(
          \`UPDATE todo_lists SET \${assignments.join(", ")} WHERE id = ? RETURNING id, name, due_date, next_item_id, completed_at, created_at, updated_at\`,
        )
        .bind(...params)
        .first<TodoListRow>();
      if (updatedRow === null) {
        return null;
      }
      if (addTasks.length > 0) {
        const startItemId = updatedRow.next_item_id - addTasks.length;
        await this.insertTodoItems(id, startItemId, addTasks, nowIso);
      }
    }

    return this.getTodoList(id);
  }

  /** Set a task's done flag and persist the computed completedAt on its parent list. */
  async setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    completedAt: string | null,
    nowIso: string,
  ): Promise<TodoList | null> {
    const res = await this.db
      .prepare("UPDATE todo_items SET done = ?, updated_at = ? WHERE list_id = ? AND id = ?")
      .bind(done ? 1 : 0, nowIso, listId, itemId)
      .run();
    if ((res.meta.changes ?? 0) === 0) {
      return null;
    }
    await this.db
      .prepare("UPDATE todo_lists SET completed_at = ?, updated_at = ? WHERE id = ?")
      .bind(completedAt, nowIso, listId)
      .run();
    return this.getTodoList(listId);
  }

  /** Delete one todo list and explicitly delete its items; reset numbering if empty. */
  async deleteTodoList(id: number): Promise<boolean> {
    await this.db.prepare("DELETE FROM todo_items WHERE list_id = ?").bind(id).run();
    const res = await this.db.prepare("DELETE FROM todo_lists WHERE id = ?").bind(id).run();
    const deleted = (res.meta.changes ?? 0) > 0;
    if (deleted) {
      await this.resetTodoNumberingIfEmpty();
    }
    return deleted;
  }

  /** Delete all todo lists and their items, then restart list numbering at 1. */
  async deleteAllTodoLists(): Promise<number> {
    await this.db.prepare("DELETE FROM todo_items").run();
    const res = await this.db.prepare("DELETE FROM todo_lists").run();
    await this.resetTodoNumberingIfEmpty();
    return res.meta.changes ?? 0;
  }

  /** Delete completed lists older than cutoffIso and their items in constant queries. */
  async deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number> {
    await this.db
      .prepare(
        "DELETE FROM todo_items WHERE list_id IN (SELECT id FROM todo_lists WHERE completed_at IS NOT NULL AND completed_at < ?)",
      )
      .bind(cutoffIso)
      .run();
    const res = await this.db
      .prepare("DELETE FROM todo_lists WHERE completed_at IS NOT NULL AND completed_at < ?")
      .bind(cutoffIso)
      .run();
    const deleted = res.meta.changes ?? 0;
    if (deleted > 0) {
      await this.resetTodoNumberingIfEmpty();
    }
    return deleted;
  }

  private async insertTodoItems(
    listId: number,
    startItemId: number,
    tasks: readonly string[],
    nowIso: string,
  ): Promise<TodoItem[]> {
    const created: TodoItem[] = [];
    for (let offset = 0; offset < tasks.length; offset += TODO_INSERT_CHUNK_SIZE) {
      const chunk = tasks.slice(offset, offset + TODO_INSERT_CHUNK_SIZE);
      const tuples: string[] = [];
      const params: unknown[] = [];
      chunk.forEach((text, index) => {
        const itemId = startItemId + offset + index;
        tuples.push("(?, ?, ?, ?, ?, ?)");
        params.push(listId, itemId, text, 0, nowIso, nowIso);
        created.push({ id: itemId, listId, text, done: false, createdAt: nowIso, updatedAt: nowIso });
      });
      await this.db
        .prepare(
          \`INSERT INTO todo_items (list_id, id, text, done, created_at, updated_at) VALUES \${tuples.join(", ")}\`,
        )
        .bind(...params)
        .run();
    }
    return created;
  }

  /** Restart todo_lists AUTOINCREMENT numbering at 1 only when the table is empty. */
  private async resetTodoNumberingIfEmpty(): Promise<void> {
    try {
      await this.db
        .prepare(
          "DELETE FROM sqlite_sequence WHERE name = 'todo_lists' AND NOT EXISTS (SELECT 1 FROM todo_lists)",
        )
        .run();
    } catch {
      // Best effort: if D1 refuses to touch sqlite_sequence, numbering keeps counting.
    }
  }

  /** Restart AUTOINCREMENT numbering at 1, but only when the reminders table is empty. */
  private async resetReminderNumberingIfEmpty(): Promise<void> {`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF