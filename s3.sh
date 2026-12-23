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
      label: "add err.todo_not_found",
      expected: `  | "err.invalid_task"
  | "err.too_many_tasks"
  | "err.task_not_found"`,
      replacement: `  | "err.invalid_task"
  | "err.too_many_tasks"
  | "err.todo_not_found"
  | "err.task_not_found"`,
    },
  ]),
  loadAndPatch("packages/core/src/services/todo.ts", [
    {
      label: "todo.get errors",
      expected: `  async get(id: number): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id");
    }
    const found = await this.storage.getTodoList(id);
    if (found === null) {
      return err("err.not_found", { id });
    }
    return ok(found);
  }`,
      replacement: `  async get(id: number): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const found = await this.storage.getTodoList(id);
    if (found === null) {
      return err("err.todo_not_found", { id });
    }
    return ok(found);
  }`,
    },
    {
      label: "todo.update id and missing",
      expected: `  async update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id");
    }
    const existing = await this.storage.getTodoList(id);
    if (existing === null) {
      return err("err.not_found", { id });
    }`,
      replacement: `  async update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const existing = await this.storage.getTodoList(id);
    if (existing === null) {
      return err("err.todo_not_found", { id });
    }`,
    },
    {
      label: "todo.update removeItemIds invalid_id",
      expected: `      for (const itemId of patch.removeItemIds) {
        if (!isValidPositiveId(itemId)) {
          return err("err.invalid_id");
        }`,
      replacement: `      for (const itemId of patch.removeItemIds) {
        if (!isValidPositiveId(itemId)) {
          return err("err.invalid_id", { id: String(itemId) });
        }`,
    },
    {
      label: "todo.update missing after write",
      expected: `    const updated = await this.storage.updateTodoList(id, storagePatch, nowIso);
    if (updated === null) {
      return err("err.not_found", { id });
    }
    return ok(updated);
  }`,
      replacement: `    const updated = await this.storage.updateTodoList(id, storagePatch, nowIso);
    if (updated === null) {
      return err("err.todo_not_found", { id });
    }
    return ok(updated);
  }`,
    },
    {
      label: "todo.setItemDone errors",
      expected: `  async setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>> {
    if (!isValidPositiveId(listId) || !isValidPositiveId(itemId)) {
      return err("err.invalid_id");
    }
    const existing = await this.storage.getTodoList(listId);
    if (existing === null) {
      return err("err.not_found", { id: listId });
    }`,
      replacement: `  async setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>> {
    if (!isValidPositiveId(listId)) {
      return err("err.invalid_id", { id: String(listId) });
    }
    if (!isValidPositiveId(itemId)) {
      return err("err.invalid_id", { id: String(itemId) });
    }
    const existing = await this.storage.getTodoList(listId);
    if (existing === null) {
      return err("err.todo_not_found", { id: listId });
    }`,
    },
    {
      label: "todo.setItemDone missing after write",
      expected: `    const updated = await this.storage.setTodoItemDone(listId, itemId, done, completedAt, nowIso);
    if (updated === null) {
      return err("err.not_found", { id: listId });
    }
    return ok(updated);
  }`,
      replacement: `    const updated = await this.storage.setTodoItemDone(listId, itemId, done, completedAt, nowIso);
    if (updated === null) {
      return err("err.todo_not_found", { id: listId });
    }
    return ok(updated);
  }`,
    },
    {
      label: "todo.delete errors",
      expected: `  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id");
    }
    const deleted = await this.storage.deleteTodoList(id);
    if (!deleted) {
      return err("err.not_found", { id });
    }
    return ok(undefined);
  }`,
      replacement: `  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const deleted = await this.storage.deleteTodoList(id);
    if (!deleted) {
      return err("err.todo_not_found", { id });
    }
    return ok(undefined);
  }`,
    },
  ]),
  loadAndPatch("packages/core/src/storage/memory.ts", [
    {
      label: "memory imports",
      expected: `import type {
  CreateReminderInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  UpdateReminderPatch,
} from "../types.js";`,
      replacement: `import type {
  CreateReminderInput,
  CreateTodoListInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  TodoItem,
  TodoList,
  UpdateReminderPatch,
  UpdateTodoListStoragePatch,
} from "../types.js";

interface StoredTodoList {
  list: TodoList;
  nextItemId: number;
}

function cloneTodoList(list: TodoList): TodoList {
  return {
    ...list,
    items: list.items.map((item) => ({ ...item })),
  };
}`,
    },
    {
      label: "memory fields",
      expected: `  // Monotonic ID counter; restarts at 1 only when no reminders remain.
  private nextId = 1;`,
      replacement: `  private readonly todoLists = new Map<number, StoredTodoList>();
  // Monotonic ID counter; restarts at 1 only when no reminders remain.
  private nextId = 1;
  // Monotonic list ID counter; restarts at 1 only when no todo lists remain.
  private nextTodoListId = 1;`,
    },
    {
      label: "memory todo methods",
      expected: `  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }`,
      replacement: `  /** Create and persist a todo list with a monotonic list ID and per-list item counter. */
  createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList> {
    const id = this.nextTodoListId++;
    let nextItemId = 1;
    const items: TodoItem[] = (input.tasks ?? []).map((text) => ({
      id: nextItemId++,
      listId: id,
      text,
      done: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));
    const list: TodoList = {
      id,
      name: input.name,
      dueDate: input.dueDate ?? null,
      completedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      items,
    };
    this.todoLists.set(id, { list, nextItemId });
    return Promise.resolve(cloneTodoList(list));
  }

  /** Return all todo lists ordered ascending by ID with items ordered by per-list number. */
  listTodoLists(): Promise<TodoList[]> {
    const lists = [...this.todoLists.values()]
      .sort((a, b) => a.list.id - b.list.id)
      .map((entry) => cloneTodoList(entry.list));
    return Promise.resolve(lists);
  }

  /** Fetch one todo list by ID or null if absent. */
  getTodoList(id: number): Promise<TodoList | null> {
    const entry = this.todoLists.get(id);
    return Promise.resolve(entry === undefined ? null : cloneTodoList(entry.list));
  }

  /** Update only specified fields of a todo list without reusing deleted task numbers. */
  updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null> {
    const entry = this.todoLists.get(id);
    if (entry === undefined) {
      return Promise.resolve(null);
    }

    const list = entry.list;
    if (patch.name !== undefined) {
      list.name = patch.name;
    }
    if (patch.dueDate !== undefined) {
      list.dueDate = patch.dueDate;
    }
    if (patch.removeItemIds !== undefined && patch.removeItemIds.length > 0) {
      const removeSet = new Set(patch.removeItemIds);
      list.items = list.items.filter((item) => !removeSet.has(item.id));
    }
    if (patch.addTasks !== undefined && patch.addTasks.length > 0) {
      for (const text of patch.addTasks) {
        list.items.push({
          id: entry.nextItemId++,
          listId: id,
          text,
          done: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
    if (patch.completedAt !== undefined) {
      list.completedAt = patch.completedAt;
    }
    list.updatedAt = nowIso;
    list.items.sort((a, b) => a.id - b.id);
    return Promise.resolve(cloneTodoList(list));
  }

  /** Toggle a task's done flag and apply the computed completedAt on its parent list. */
  setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    completedAt: string | null,
    nowIso: string,
  ): Promise<TodoList | null> {
    const entry = this.todoLists.get(listId);
    if (entry === undefined) {
      return Promise.resolve(null);
    }
    const item = entry.list.items.find((candidate) => candidate.id === itemId);
    if (item === undefined) {
      return Promise.resolve(null);
    }
    item.done = done;
    item.updatedAt = nowIso;
    entry.list.completedAt = completedAt;
    entry.list.updatedAt = nowIso;
    return Promise.resolve(cloneTodoList(entry.list));
  }

  /** Delete one todo list and its items; restart list numbering if no lists remain. */
  deleteTodoList(id: number): Promise<boolean> {
    const existed = this.todoLists.delete(id);
    if (existed) {
      this.restartTodoNumberingIfEmpty();
    }
    return Promise.resolve(existed);
  }

  /** Delete all todo lists and items and restart list numbering at 1. */
  deleteAllTodoLists(): Promise<number> {
    const count = this.todoLists.size;
    this.todoLists.clear();
    this.nextTodoListId = 1;
    return Promise.resolve(count);
  }

  /** Delete completed todo lists with completedAt < cutoffIso and restart numbering if empty. */
  deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number> {
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const [id, entry] of this.todoLists.entries()) {
      if (entry.list.completedAt !== null && Date.parse(entry.list.completedAt) < cutoffMs) {
        this.todoLists.delete(id);
        count += 1;
      }
    }
    this.restartTodoNumberingIfEmpty();
    return Promise.resolve(count);
  }

  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }

  private restartTodoNumberingIfEmpty(): void {
    if (this.todoLists.size === 0) {
      this.nextTodoListId = 1;
    }
  }`,
    },
  ]),
  loadAndPatch("packages/cli/src/storage/devFile.ts", [
    {
      label: "devFile imports and snapshot",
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
} from "@niloofar/core";
import { resolveNiloofarHome } from "../config.js";

interface DevStorageSnapshot {
  nextId: number;
  reminders: Reminder[];
  settings: Partial<Record<SettingKey, string>>;
  deliveries: DeliveryRecord[];
  sessions: SessionRecord[];
}`,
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
} from "@niloofar/core";
import { resolveNiloofarHome } from "../config.js";

interface StoredTodoList {
  list: TodoList;
  nextItemId: number;
}

interface DevStorageSnapshot {
  nextId: number;
  nextTodoListId?: number;
  reminders: Reminder[];
  todoLists?: StoredTodoList[];
  settings: Partial<Record<SettingKey, string>>;
  deliveries: DeliveryRecord[];
  sessions: SessionRecord[];
}

function cloneTodoList(list: TodoList): TodoList {
  return {
    ...list,
    items: list.items.map((item) => ({ ...item })),
  };
}`,
    },
    {
      label: "devFile fields",
      expected: `  private nextId = 1;
  private readonly reminders = new Map<number, Reminder>();`,
      replacement: `  private nextId = 1;
  private nextTodoListId = 1;
  private readonly reminders = new Map<number, Reminder>();
  private readonly todoLists = new Map<number, StoredTodoList>();`,
    },
    {
      label: "devFile load todoLists",
      expected: `      if (Array.isArray(data.sessions)) {
        for (const item of data.sessions) {
          const sess = item as SessionRecord;
          this.sessions.set(sess.chatId, { ...sess });
        }
      }`,
      replacement: `      if (
        typeof data.nextTodoListId === "number" &&
        Number.isSafeInteger(data.nextTodoListId) &&
        data.nextTodoListId >= 1
      ) {
        this.nextTodoListId = data.nextTodoListId;
      }
      if (Array.isArray(data.todoLists)) {
        for (const rawEntry of data.todoLists) {
          const entry = rawEntry as StoredTodoList;
          const cloned = cloneTodoList(entry.list);
          const maxItemId = cloned.items.reduce((max, item) => Math.max(max, item.id), 0);
          const nextItemId =
            Number.isSafeInteger(entry.nextItemId) && entry.nextItemId > maxItemId
              ? entry.nextItemId
              : maxItemId + 1;
          this.todoLists.set(cloned.id, { list: cloned, nextItemId });
          if (cloned.id >= this.nextTodoListId) {
            this.nextTodoListId = cloned.id + 1;
          }
        }
      }
      if (Array.isArray(data.sessions)) {
        for (const item of data.sessions) {
          const sess = item as SessionRecord;
          this.sessions.set(sess.chatId, { ...sess });
        }
      }`,
    },
    {
      label: "devFile flush todoLists",
      expected: `    const snapshot: DevStorageSnapshot = {
      nextId: this.nextId,
      reminders: [...this.reminders.values()].map((r) => ({ ...r })),
      settings: settingsObj,
      deliveries: [...this.deliveries.values()].map((d) => ({ ...d })),
      sessions: [...this.sessions.values()].map((s) => ({ ...s })),
    };`,
      replacement: `    const snapshot: DevStorageSnapshot = {
      nextId: this.nextId,
      nextTodoListId: this.nextTodoListId,
      reminders: [...this.reminders.values()].map((r) => ({ ...r })),
      todoLists: [...this.todoLists.values()].map((entry) => ({
        list: cloneTodoList(entry.list),
        nextItemId: entry.nextItemId,
      })),
      settings: settingsObj,
      deliveries: [...this.deliveries.values()].map((d) => ({ ...d })),
      sessions: [...this.sessions.values()].map((s) => ({ ...s })),
    };`,
    },
    {
      label: "devFile todo methods",
      expected: `  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }`,
      replacement: `  /** Create and persist a todo list with a monotonic list ID and per-list item counter. */
  async createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList> {
    await this.ensureLoaded();
    const id = this.nextTodoListId++;
    let nextItemId = 1;
    const items: TodoItem[] = (input.tasks ?? []).map((text) => ({
      id: nextItemId++,
      listId: id,
      text,
      done: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));
    const list: TodoList = {
      id,
      name: input.name,
      dueDate: input.dueDate ?? null,
      completedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      items,
    };
    this.todoLists.set(id, { list, nextItemId });
    await this.flush();
    return cloneTodoList(list);
  }

  /** Return all todo lists ordered ascending by ID. */
  async listTodoLists(): Promise<TodoList[]> {
    await this.ensureLoaded();
    return [...this.todoLists.values()]
      .sort((a, b) => a.list.id - b.list.id)
      .map((entry) => cloneTodoList(entry.list));
  }

  /** Fetch one todo list by ID or null if absent. */
  async getTodoList(id: number): Promise<TodoList | null> {
    await this.ensureLoaded();
    const entry = this.todoLists.get(id);
    return entry === undefined ? null : cloneTodoList(entry.list);
  }

  /** Update specified fields of a todo list without reusing deleted task numbers. */
  async updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null> {
    await this.ensureLoaded();
    const entry = this.todoLists.get(id);
    if (entry === undefined) {
      return null;
    }

    const list = entry.list;
    if (patch.name !== undefined) {
      list.name = patch.name;
    }
    if (patch.dueDate !== undefined) {
      list.dueDate = patch.dueDate;
    }
    if (patch.removeItemIds !== undefined && patch.removeItemIds.length > 0) {
      const removeSet = new Set(patch.removeItemIds);
      list.items = list.items.filter((item) => !removeSet.has(item.id));
    }
    if (patch.addTasks !== undefined && patch.addTasks.length > 0) {
      for (const text of patch.addTasks) {
        list.items.push({
          id: entry.nextItemId++,
          listId: id,
          text,
          done: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
    if (patch.completedAt !== undefined) {
      list.completedAt = patch.completedAt;
    }
    list.updatedAt = nowIso;
    list.items.sort((a, b) => a.id - b.id);
    await this.flush();
    return cloneTodoList(list);
  }

  /** Toggle a task's done flag and persist the computed completedAt timestamp. */
  async setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    completedAt: string | null,
    nowIso: string,
  ): Promise<TodoList | null> {
    await this.ensureLoaded();
    const entry = this.todoLists.get(listId);
    if (entry === undefined) {
      return null;
    }
    const item = entry.list.items.find((candidate) => candidate.id === itemId);
    if (item === undefined) {
      return null;
    }
    item.done = done;
    item.updatedAt = nowIso;
    entry.list.completedAt = completedAt;
    entry.list.updatedAt = nowIso;
    await this.flush();
    return cloneTodoList(entry.list);
  }

  /** Delete one todo list and its items; restart list numbering if empty. */
  async deleteTodoList(id: number): Promise<boolean> {
    await this.ensureLoaded();
    const existed = this.todoLists.delete(id);
    if (existed) {
      this.restartTodoNumberingIfEmpty();
      await this.flush();
    }
    return existed;
  }

  /** Delete all todo lists and items and restart list numbering at 1. */
  async deleteAllTodoLists(): Promise<number> {
    await this.ensureLoaded();
    const count = this.todoLists.size;
    this.todoLists.clear();
    this.nextTodoListId = 1;
    await this.flush();
    return count;
  }

  /** Delete completed todo lists with completedAt < cutoffIso and restart numbering if empty. */
  async deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number> {
    await this.ensureLoaded();
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const [id, entry] of this.todoLists.entries()) {
      if (entry.list.completedAt !== null && Date.parse(entry.list.completedAt) < cutoffMs) {
        this.todoLists.delete(id);
        count += 1;
      }
    }
    this.restartTodoNumberingIfEmpty();
    if (count > 0) {
      await this.flush();
    }
    return count;
  }

  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }

  private restartTodoNumberingIfEmpty(): void {
    if (this.todoLists.size === 0) {
      this.nextTodoListId = 1;
    }
  }`,
    },
  ]),
  loadAndPatch("packages/cli/src/remote/client.ts", [
    {
      label: "client imports",
      expected: `import {
  err,
  ok,
  type CreateReminderInput,
  type DeliveryAckItem,
  type DeliveryRecord,
  type DueNotification,
  type ErrorCode,
  type MessageParams,
  type NotificationChannel,
  type NotificationKind,
  type Reminder,
  type ReminderService,
  type Result,
  type SessionRecord,
  type SettingKey,
  type Storage,
  type UpdateReminderPatch,
} from "@niloofar/core";`,
      replacement: `import {
  err,
  ok,
  type CreateReminderInput,
  type CreateTodoListInput,
  type DeliveryAckItem,
  type DeliveryRecord,
  type DueNotification,
  type ErrorCode,
  type MessageParams,
  type NotificationChannel,
  type NotificationKind,
  type Reminder,
  type ReminderService,
  type Result,
  type SessionRecord,
  type SettingKey,
  type Storage,
  type TodoList,
  type TodoService,
  type UpdateReminderPatch,
  type UpdateTodoListPatch,
  type UpdateTodoListStoragePatch,
} from "@niloofar/core";`,
    },
    {
      label: "RemoteTodoService",
      expected: `function unwrapOrThrow<T>(res: Result<T>): T {`,
      replacement: `/** \`TodoService\` implementation backed by the remote Worker REST API. */
export class RemoteTodoService implements TodoService {
  constructor(private readonly client: RemoteApiClient) {}

  /** Create a new todo list via \`POST /api/todos\`. */
  create(input: CreateTodoListInput): Promise<Result<TodoList>> {
    return this.client.request<TodoList>("POST", "/api/todos", input);
  }

  /** List all todo lists via \`GET /api/todos\`. */
  list(): Promise<Result<TodoList[]>> {
    return this.client.request<TodoList[]>("GET", "/api/todos");
  }

  /** Fetch one todo list by ID via \`GET /api/todos/:id\`. */
  get(id: number): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<TodoList>("GET", \`/api/todos/\${String(id)}\`);
  }

  /** Update selected fields of a todo list via \`PATCH /api/todos/:id\`. */
  update(id: number, patch: UpdateTodoListPatch): Promise<Result<TodoList>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<TodoList>("PATCH", \`/api/todos/\${String(id)}\`, patch);
  }

  /** Toggle a task's done flag via \`PATCH /api/todos/:id/items/:itemId\`. */
  setItemDone(listId: number, itemId: number, done: boolean): Promise<Result<TodoList>> {
    if (!isValidPositiveId(listId)) {
      return Promise.resolve(err("err.invalid_id", { id: String(listId) }));
    }
    if (!isValidPositiveId(itemId)) {
      return Promise.resolve(err("err.invalid_id", { id: String(itemId) }));
    }
    return this.client.request<TodoList>(
      "PATCH",
      \`/api/todos/\${String(listId)}/items/\${String(itemId)}\`,
      { done },
    );
  }

  /** Delete one todo list via \`DELETE /api/todos/:id\`. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const res = await this.client.request<null>("DELETE", \`/api/todos/\${String(id)}\`);
    if (!res.ok) {
      return res;
    }
    return ok(undefined);
  }

  /** Delete all todo lists via \`DELETE /api/todos\`. */
  deleteAll(): Promise<Result<number>> {
    return this.client.request<number>("DELETE", "/api/todos");
  }
}

function unwrapOrThrow<T>(res: Result<T>): T {`,
    },
    {
      label: "RemoteStorage todo methods",
      expected: `  /** Cleanup runs on the Worker's daily cron, never from the CLI. */
  deleteRemindersDueBefore(_cutoffIso: string): Promise<number> {
    return Promise.reject(
      new Error("deleteRemindersDueBefore is not supported by the remote CLI client."),
    );
  }`,
      replacement: `  /** Cleanup runs on the Worker's daily cron, never from the CLI. */
  deleteRemindersDueBefore(_cutoffIso: string): Promise<number> {
    return Promise.reject(
      new Error("deleteRemindersDueBefore is not supported by the remote CLI client."),
    );
  }

  /** Create a todo list through the remote API. */
  async createTodoList(input: CreateTodoListInput, _nowIso: string): Promise<TodoList> {
    return unwrapOrThrow(await this.client.request<TodoList>("POST", "/api/todos", input));
  }

  /** List all todo lists through the remote API. */
  async listTodoLists(): Promise<TodoList[]> {
    return unwrapOrThrow(await this.client.request<TodoList[]>("GET", "/api/todos"));
  }

  /** Get one todo list through the remote API, returning null on \`err.todo_not_found\`. */
  async getTodoList(id: number): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>("GET", \`/api/todos/\${String(id)}\`);
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Update a todo list through the remote API, returning null on \`err.todo_not_found\`. */
  async updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    _nowIso: string,
  ): Promise<TodoList | null> {
    const payload: UpdateTodoListPatch = {};
    if (patch.name !== undefined) {
      payload.name = patch.name;
    }
    if (patch.dueDate !== undefined) {
      payload.dueDate = patch.dueDate;
    }
    if (patch.addTasks !== undefined) {
      payload.addTasks = patch.addTasks;
    }
    if (patch.removeItemIds !== undefined) {
      payload.removeItemIds = patch.removeItemIds;
    }
    const res = await this.client.request<TodoList>("PATCH", \`/api/todos/\${String(id)}\`, payload);
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Toggle a task's done flag through the remote API, returning null on \`err.todo_not_found\`. */
  async setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    _completedAt: string | null,
    _nowIso: string,
  ): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>(
      "PATCH",
      \`/api/todos/\${String(listId)}/items/\${String(itemId)}\`,
      { done },
    );
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Delete one todo list through the remote API. */
  async deleteTodoList(id: number): Promise<boolean> {
    const res = await this.client.request<null>("DELETE", \`/api/todos/\${String(id)}\`);
    if (!res.ok) {
      if (res.code === "err.todo_not_found") {
        return false;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return true;
  }

  /** Delete all todo lists through the remote API. */
  async deleteAllTodoLists(): Promise<number> {
    return unwrapOrThrow(await this.client.request<number>("DELETE", "/api/todos"));
  }

  /** Todo cleanup runs on the Worker's daily cron, never from the CLI. */
  deleteCompletedTodoListsBefore(_cutoffIso: string): Promise<number> {
    return Promise.reject(
      new Error("deleteCompletedTodoListsBefore is not supported by the remote CLI client."),
    );
  }`,
    },
  ]),
  loadAndPatch("packages/cli/src/index.ts", [
    {
      label: "export RemoteTodoService",
      expected: `  RemoteReminderService,
  RemoteStorage,`,
      replacement: `  RemoteReminderService,
  RemoteTodoService,
  RemoteStorage,`,
    },
  ]),
  loadAndPatch("packages/core/src/storage/numbering.test.ts", [
    {
      label: "todo numbering tests",
      expected: `    const next = await storage.createReminder(
      { name: "new", dueAt: "2026-12-30T10:00:00.000Z" },
      NOW,
    );
    expect(next.id).toBe(1);
  });
});`,
      replacement: `    const next = await storage.createReminder(
      { name: "new", dueAt: "2026-12-30T10:00:00.000Z" },
      NOW,
    );
    expect(next.id).toBe(1);
  });

  it("restarts todo list numbering when empty and never reuses deleted task numbers", async () => {
    const storage = new InMemoryStorage();
    const first = await storage.createTodoList({ name: "a", tasks: ["t1", "t2"] }, NOW);
    expect(first.id).toBe(1);
    expect(first.items.map((item) => item.id)).toEqual([1, 2]);

    const afterRemove = await storage.updateTodoList(1, { removeItemIds: [2] }, NOW);
    expect(afterRemove?.items.map((item) => item.id)).toEqual([1]);

    const afterAdd = await storage.updateTodoList(1, { addTasks: ["t3"] }, NOW);
    expect(afterAdd?.items.map((item) => item.id)).toEqual([1, 3]);

    expect(await storage.deleteTodoList(1)).toBe(true);
    const restarted = await storage.createTodoList({ name: "b", tasks: ["x"] }, NOW);
    expect(restarted.id).toBe(1);
    expect(restarted.items.map((item) => item.id)).toEqual([1]);
  });

  it("deletes only completed todo lists older than cutoff and restarts when empty", async () => {
    const storage = new InMemoryStorage();
    await storage.createTodoList({ name: "old-done", tasks: ["a"] }, NOW);
    await storage.setTodoItemDone(1, 1, true, "2026-12-01T10:00:00.000Z", NOW);
    await storage.createTodoList({ name: "recent-done", tasks: ["b"] }, NOW);
    await storage.setTodoItemDone(2, 1, true, "2026-12-19T10:00:00.000Z", NOW);
    await storage.createTodoList({ name: "open", tasks: ["c"] }, NOW);

    expect(await storage.deleteCompletedTodoListsBefore("2026-12-13T09:00:00.000Z")).toBe(1);
    expect((await storage.listTodoLists()).map((list) => list.id)).toEqual([2, 3]);

    expect(await storage.deleteAllTodoLists()).toBe(2);
    const next = await storage.createTodoList({ name: "fresh" }, NOW);
    expect(next.id).toBe(1);
  });
});`,
    },
  ]),
];

// Write only after all checks succeeded.
for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF

cat <<'EOF' > packages/core/src/services/todo.test.ts
import { describe, expect, it } from "vitest";
import { InMemoryStorage } from "../storage/memory.js";
import {
  LocalTodoService,
  MAX_TODO_TASK_LENGTH,
  MAX_TODO_TASKS_PER_LIST,
  isoDateToCalendarDate,
  resolveTodoDueDate,
  splitTodoTasksInput,
  summarizeOpenTodos,
} from "./todo.js";

function createHarness(initialIso = "2026-12-20T09:00:00.000Z") {
  let currentIso = initialIso;
  const storage = new InMemoryStorage();
  const clock = { now: () => new Date(currentIso) };
  const service = new LocalTodoService(storage, clock);
  return {
    storage,
    service,
    setNow: (iso: string) => {
      currentIso = iso;
    },
  };
}

describe("todo helpers", () => {
  it("splits tasks by # and newline while dropping empty pieces and keeping Persian digits", () => {
    expect(splitTodoTasksInput("berenj # rob\n# \n۲ کیلو سیب  # ")).toEqual([
      "berenj",
      "rob",
      "۲ کیلو سیب",
    ]);
  });

  it("converts Jalali 1405 10 05 to 2026-12-26 and round-trips back", () => {
    const resolved = resolveTodoDueDate("1405 10 05", "jalali");
    expect(resolved).toEqual({ ok: true, data: "2026-12-26" });
    if (resolved.ok && resolved.data !== null) {
      expect(isoDateToCalendarDate(resolved.data, "jalali")).toEqual({
        year: 1405,
        month: 10,
        day: 5,
        calendar: "jalali",
      });
      expect(isoDateToCalendarDate(resolved.data, "gregorian")).toEqual({
        year: 2026,
        month: 12,
        day: 26,
        calendar: "gregorian",
      });
    }
  });

  it("supports clearing the due date with none", () => {
    expect(resolveTodoDueDate("none", "jalali")).toEqual({ ok: true, data: null });
    expect(resolveTodoDueDate("NONE", "gregorian")).toEqual({ ok: true, data: null });
  });

  it("summarizes only open todo lists", async () => {
    const { service } = createHarness();
    await service.create({ name: "open-1", tasks: ["a", "b", "c"] });
    await service.setItemDone(1, 1, true);
    await service.create({ name: "done-list", tasks: ["x"] });
    await service.setItemDone(2, 1, true);
    await service.create({ name: "open-2", tasks: ["m", "n"] });

    const lists = await service.list();
    expect(lists.ok).toBe(true);
    if (lists.ok) {
      expect(summarizeOpenTodos(lists.data)).toEqual({
        openLists: 2,
        doneTasks: 1,
        totalTasks: 5,
      });
    }
  });
});

describe("LocalTodoService", () => {
  it("allows creating an empty list with completedAt = null and keeps Persian digits", async () => {
    const { service } = createHarness();
    const created = await service.create({
      name: "خرید ۲",
      dueDate: "2026-12-26",
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.data.id).toBe(1);
      expect(created.data.name).toBe("خرید ۲");
      expect(created.data.dueDate).toBe("2026-12-26");
      expect(created.data.completedAt).toBeNull();
      expect(created.data.items).toEqual([]);
    }
  });

  it("preserves Persian digits in task text and supports clearing dueDate", async () => {
    const { service } = createHarness();
    await service.create({ name: "kharid", dueDate: "2026-12-26", tasks: ["۳ عدد نان"] });
    const updated = await service.update(1, { dueDate: null });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.dueDate).toBeNull();
      expect(updated.data.items[0]?.text).toBe("۳ عدد نان");
    }
  });

  it("updates completedAt across set/unset/add/remove according to completion rules", async () => {
    const { service, setNow } = createHarness("2026-12-20T10:00:00.000Z");
    await service.create({ name: "tasks", tasks: ["a", "b"] });

    // Ticking first task leaves list open.
    const step1 = await service.setItemDone(1, 1, true);
    expect(step1.ok && step1.data.completedAt).toBeNull();

    // Ticking last remaining task sets completedAt.
    setNow("2026-12-20T11:00:00.000Z");
    const step2 = await service.setItemDone(1, 2, true);
    expect(step2.ok && step2.data.completedAt).toBe("2026-12-20T11:00:00.000Z");

    // Adding a task clears completedAt.
    setNow("2026-12-20T12:00:00.000Z");
    const step3 = await service.update(1, { addTasks: ["c"] });
    expect(step3.ok && step3.data.completedAt).toBeNull();
    expect(step3.ok && step3.data.items.map((item) => item.id)).toEqual([1, 2, 3]);

    // Removing the last unticked task (while ticked ones remain) sets completedAt.
    setNow("2026-12-20T13:00:00.000Z");
    const step4 = await service.update(1, { removeItemIds: [3] });
    expect(step4.ok && step4.data.completedAt).toBe("2026-12-20T13:00:00.000Z");

    // Unticking a task clears completedAt.
    const step5 = await service.setItemDone(1, 1, false);
    expect(step5.ok && step5.data.completedAt).toBeNull();

    // Removing all remaining tasks leaves completedAt = null.
    const step6 = await service.update(1, { removeItemIds: [1, 2] });
    expect(step6.ok && step6.data.items).toEqual([]);
    expect(step6.ok && step6.data.completedAt).toBeNull();
  });

  it("enforces the 50-task limit and the 100-character task length limit", async () => {
    const { service } = createHarness();
    const fifty = Array.from({ length: MAX_TODO_TASKS_PER_LIST }, (_, i) => `t${String(i + 1)}`);
    const fiftyOne = [...fifty, "extra"];

    const tooMany = await service.create({ name: "big", tasks: fiftyOne });
    expect(tooMany).toEqual({
      ok: false,
      code: "err.too_many_tasks",
      params: { max: MAX_TODO_TASKS_PER_LIST },
    });

    const created = await service.create({ name: "full", tasks: fifty });
    expect(created.ok).toBe(true);
    const addOverflow = await service.update(1, { addTasks: ["overflow"] });
    expect(addOverflow).toEqual({
      ok: false,
      code: "err.too_many_tasks",
      params: { max: MAX_TODO_TASKS_PER_LIST },
    });

    const tooLong = "x".repeat(MAX_TODO_TASK_LENGTH + 1);
    expect(await service.create({ name: "len", tasks: [tooLong] })).toEqual({
      ok: false,
      code: "err.invalid_task",
    });
  });

  it("returns todo-specific not found codes and invalid_id params", async () => {
    const { service } = createHarness();
    expect(await service.get(0)).toEqual({ ok: false, code: "err.invalid_id", params: { id: "0" } });
    expect(await service.get(9)).toEqual({ ok: false, code: "err.todo_not_found", params: { id: 9 } });

    await service.create({ name: "list", tasks: ["one"] });
    expect(await service.setItemDone(1, 0, true)).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "0" },
    });
    expect(await service.setItemDone(1, 9, true)).toEqual({
      ok: false,
      code: "err.task_not_found",
      params: { listId: 1, taskId: 9 },
    });
  });
});
EOF
echo "Created packages/core/src/services/todo.test.ts"