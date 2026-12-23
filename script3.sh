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

// 1. packages/core/src/storage/memory.ts
replaceExact(
  "packages/core/src/storage/memory.ts",
  `import type {
  CreateReminderInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  UpdateReminderPatch,
} from "../types.js";`,
  `import { compareTodoLists, computeTodoCompletedAt } from "../services/todo.js";
import type {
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
} from "../types.js";`,
);

replaceExact(
  "packages/core/src/storage/memory.ts",
  `  private readonly sessions = new Map<string, SessionRecord>();
  // Monotonic ID counter; restarts at 1 only when no reminders remain.
  private nextId = 1;`,
  `  private readonly sessions = new Map<string, SessionRecord>();
  private readonly todoLists = new Map<number, TodoList>();
  // Per-list monotonic task counters so deleted task IDs are never reused within a list.
  private readonly todoNextItemIds = new Map<number, number>();
  // Monotonic ID counter; restarts at 1 only when no reminders remain.
  private nextId = 1;
  // Monotonic todo list ID counter; restarts at 1 only when no todo lists remain.
  private nextTodoListId = 1;`,
);

replaceExact(
  "packages/core/src/storage/memory.ts",
  `  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}`,
  `  /** Create and persist a new todo list with per-list sequential task IDs starting at 1. */
  createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList> {
    const id = this.nextTodoListId++;
    let nextItemId = 1;
    const items: TodoItem[] = (input.tasks ?? []).map((text) => ({
      id: nextItemId++,
      text,
      done: false,
      createdAt: nowIso,
    }));
    const list: TodoList = {
      id,
      name: input.name,
      dueDate: input.dueDate ?? null,
      items,
      completedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.todoLists.set(id, list);
    this.todoNextItemIds.set(id, nextItemId);
    return Promise.resolve(cloneTodoList(list));
  }

  /** List all todo lists sorted with open lists first. */
  listTodoLists(): Promise<TodoList[]> {
    const lists = [...this.todoLists.values()].map(cloneTodoList);
    lists.sort(compareTodoLists);
    return Promise.resolve(lists);
  }

  /** Fetch one todo list by ID or null if absent. */
  getTodoList(id: number): Promise<TodoList | null> {
    const found = this.todoLists.get(id);
    return Promise.resolve(found === undefined ? null : cloneTodoList(found));
  }

  /** Apply only fields present in \`patch\`, preserving existing task IDs and monotonic counter. */
  updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null> {
    const existing = this.todoLists.get(id);
    if (existing === undefined) {
      return Promise.resolve(null);
    }

    const removeSet = new Set<number>(patch.removeTaskIds ?? []);
    const nextItems = existing.items.filter((item) => !removeSet.has(item.id));
    let nextItemId = this.todoNextItemIds.get(id) ?? nextMaxItemId(existing.items);

    for (const text of patch.addTasks ?? []) {
      nextItems.push({
        id: nextItemId++,
        text,
        done: false,
        createdAt: nowIso,
      });
    }
    this.todoNextItemIds.set(id, nextItemId);

    const tasksChanged =
      (patch.removeTaskIds !== undefined && patch.removeTaskIds.length > 0) ||
      (patch.addTasks !== undefined && patch.addTasks.length > 0);
    const completedAt =
      patch.completedAt !== undefined
        ? patch.completedAt
        : tasksChanged
          ? computeTodoCompletedAt(nextItems, existing.completedAt, nowIso)
          : existing.completedAt;

    const updated: TodoList = {
      id: existing.id,
      name: patch.name !== undefined ? patch.name : existing.name,
      dueDate: patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
      items: nextItems,
      completedAt,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
    };
    this.todoLists.set(id, updated);
    return Promise.resolve(cloneTodoList(updated));
  }

  /** Toggle one task'\''s done state and recompute the parent list'\''s \`completedAt\`. */
  setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    nowIso: string,
  ): Promise<TodoList | null> {
    const existing = this.todoLists.get(listId);
    if (existing === undefined) {
      return Promise.resolve(null);
    }
    let found = false;
    const nextItems = existing.items.map((item) => {
      if (item.id === itemId) {
        found = true;
        return { ...item, done };
      }
      return { ...item };
    });
    if (!found) {
      return Promise.resolve(null);
    }
    const updated: TodoList = {
      ...existing,
      items: nextItems,
      completedAt: computeTodoCompletedAt(nextItems, existing.completedAt, nowIso),
      updatedAt: nowIso,
    };
    this.todoLists.set(listId, updated);
    return Promise.resolve(cloneTodoList(updated));
  }

  /** Delete one todo list and its items. Returns false if not found. */
  deleteTodoList(id: number): Promise<boolean> {
    const existed = this.todoLists.delete(id);
    if (existed) {
      this.todoNextItemIds.delete(id);
      this.restartTodoNumberingIfEmpty();
    }
    return Promise.resolve(existed);
  }

  /** Delete all todo lists and reset numbering to 1. */
  deleteAllTodoLists(): Promise<number> {
    const count = this.todoLists.size;
    this.todoLists.clear();
    this.todoNextItemIds.clear();
    this.nextTodoListId = 1;
    return Promise.resolve(count);
  }

  /** Delete todo lists completed before \`cutoffIso\`. */
  deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number> {
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const [id, list] of this.todoLists.entries()) {
      if (list.completedAt !== null && Date.parse(list.completedAt) < cutoffMs) {
        this.todoLists.delete(id);
        this.todoNextItemIds.delete(id);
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
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}

function cloneTodoList(list: TodoList): TodoList {
  return {
    ...list,
    items: list.items.map((item) => ({ ...item })),
  };
}

function nextMaxItemId(items: readonly TodoItem[]): number {
  let maxId = 0;
  for (const item of items) {
    if (item.id > maxId) {
      maxId = item.id;
    }
  }
  return maxId + 1;
}`,
);

// 2. packages/cli/src/storage/devFile.ts
replaceExact(
  "packages/cli/src/storage/devFile.ts",
  `import type {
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
  `import {
  compareTodoLists,
  computeTodoCompletedAt,
  type CreateReminderInput,
  type CreateTodoListInput,
  type DeliveryRecord,
  type NotificationChannel,
  type NotificationKind,
  type Reminder,
  type SessionRecord,
  type SettingKey,
  type Storage,
  type TodoItem,
  type TodoList,
  type UpdateReminderPatch,
  type UpdateTodoListStoragePatch,
} from "@niloofar/core";`,
);

replaceExact(
  "packages/cli/src/storage/devFile.ts",
  `interface DevStorageSnapshot {
  nextId: number;
  reminders: Reminder[];
  settings: Partial<Record<SettingKey, string>>;
  deliveries: DeliveryRecord[];
  sessions: SessionRecord[];
}`,
  `interface DevStorageSnapshot {
  nextId: number;
  reminders: Reminder[];
  settings: Partial<Record<SettingKey, string>>;
  deliveries: DeliveryRecord[];
  sessions: SessionRecord[];
  nextTodoListId?: number;
  todoLists?: TodoList[];
  todoNextItemIds?: Record<string, number>;
}`,
);

replaceExact(
  "packages/cli/src/storage/devFile.ts",
  `  private nextId = 1;
  private readonly reminders = new Map<number, Reminder>();
  private readonly settings = new Map<SettingKey, string>();
  private readonly deliveries = new Map<string, DeliveryRecord>();
  private readonly sessions = new Map<string, SessionRecord>();`,
  `  private nextId = 1;
  private nextTodoListId = 1;
  private readonly reminders = new Map<number, Reminder>();
  private readonly settings = new Map<SettingKey, string>();
  private readonly deliveries = new Map<string, DeliveryRecord>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly todoLists = new Map<number, TodoList>();
  private readonly todoNextItemIds = new Map<number, number>();`,
);

replaceExact(
  "packages/cli/src/storage/devFile.ts",
  `      if (Array.isArray(data.sessions)) {
        for (const item of data.sessions) {
          const sess = item as SessionRecord;
          this.sessions.set(sess.chatId, { ...sess });
        }
      }
    } catch {`,
  `      if (Array.isArray(data.sessions)) {
        for (const item of data.sessions) {
          const sess = item as SessionRecord;
          this.sessions.set(sess.chatId, { ...sess });
        }
      }
      if (
        typeof data.nextTodoListId === "number" &&
        Number.isSafeInteger(data.nextTodoListId) &&
        data.nextTodoListId >= 1
      ) {
        this.nextTodoListId = data.nextTodoListId;
      }
      if (Array.isArray(data.todoLists)) {
        for (const item of data.todoLists) {
          const list = item as TodoList;
          this.todoLists.set(list.id, cloneTodoList(list));
          if (list.id >= this.nextTodoListId) {
            this.nextTodoListId = list.id + 1;
          }
          const maxNext = nextMaxItemId(list.items);
          this.todoNextItemIds.set(list.id, maxNext);
        }
      }
      if (
        typeof data.todoNextItemIds === "object" &&
        data.todoNextItemIds !== null &&
        !Array.isArray(data.todoNextItemIds)
      ) {
        for (const [key, value] of Object.entries(
          data.todoNextItemIds as Record<string, unknown>,
        )) {
          const listId = Number(key);
          if (
            Number.isSafeInteger(listId) &&
            listId >= 1 &&
            typeof value === "number" &&
            Number.isSafeInteger(value) &&
            value >= 1
          ) {
            const current = this.todoNextItemIds.get(listId) ?? 1;
            this.todoNextItemIds.set(listId, Math.max(current, value));
          }
        }
      }
    } catch {`,
);

replaceExact(
  "packages/cli/src/storage/devFile.ts",
  `    const snapshot: DevStorageSnapshot = {
      nextId: this.nextId,
      reminders: [...this.reminders.values()].map((r) => ({ ...r })),
      settings: settingsObj,
      deliveries: [...this.deliveries.values()].map((d) => ({ ...d })),
      sessions: [...this.sessions.values()].map((s) => ({ ...s })),
    };`,
  `    const todoNextItemIdsObj: Record<string, number> = {};
    for (const [listId, nextItemId] of this.todoNextItemIds.entries()) {
      todoNextItemIdsObj[String(listId)] = nextItemId;
    }
    const snapshot: DevStorageSnapshot = {
      nextId: this.nextId,
      reminders: [...this.reminders.values()].map((r) => ({ ...r })),
      settings: settingsObj,
      deliveries: [...this.deliveries.values()].map((d) => ({ ...d })),
      sessions: [...this.sessions.values()].map((s) => ({ ...s })),
      nextTodoListId: this.nextTodoListId,
      todoLists: [...this.todoLists.values()].map(cloneTodoList),
      todoNextItemIds: todoNextItemIdsObj,
    };`,
);

replaceExact(
  "packages/cli/src/storage/devFile.ts",
  `  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}`,
  `  /** Create and persist a new todo list with per-list sequential task IDs starting at 1. */
  async createTodoList(input: CreateTodoListInput, nowIso: string): Promise<TodoList> {
    await this.ensureLoaded();
    const id = this.nextTodoListId++;
    let nextItemId = 1;
    const items: TodoItem[] = (input.tasks ?? []).map((text) => ({
      id: nextItemId++,
      text,
      done: false,
      createdAt: nowIso,
    }));
    const list: TodoList = {
      id,
      name: input.name,
      dueDate: input.dueDate ?? null,
      items,
      completedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.todoLists.set(id, list);
    this.todoNextItemIds.set(id, nextItemId);
    await this.flush();
    return cloneTodoList(list);
  }

  /** List all todo lists sorted with open lists first. */
  async listTodoLists(): Promise<TodoList[]> {
    await this.ensureLoaded();
    const lists = [...this.todoLists.values()].map(cloneTodoList);
    lists.sort(compareTodoLists);
    return lists;
  }

  /** Fetch one todo list by ID or null if absent. */
  async getTodoList(id: number): Promise<TodoList | null> {
    await this.ensureLoaded();
    const found = this.todoLists.get(id);
    return found === undefined ? null : cloneTodoList(found);
  }

  /** Apply only fields present in \`patch\`, keeping the per-list task counter monotonic. */
  async updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    nowIso: string,
  ): Promise<TodoList | null> {
    await this.ensureLoaded();
    const existing = this.todoLists.get(id);
    if (existing === undefined) {
      return null;
    }

    const removeSet = new Set<number>(patch.removeTaskIds ?? []);
    const nextItems = existing.items.filter((item) => !removeSet.has(item.id));
    let nextItemId = this.todoNextItemIds.get(id) ?? nextMaxItemId(existing.items);

    for (const text of patch.addTasks ?? []) {
      nextItems.push({
        id: nextItemId++,
        text,
        done: false,
        createdAt: nowIso,
      });
    }
    this.todoNextItemIds.set(id, nextItemId);

    const tasksChanged =
      (patch.removeTaskIds !== undefined && patch.removeTaskIds.length > 0) ||
      (patch.addTasks !== undefined && patch.addTasks.length > 0);
    const completedAt =
      patch.completedAt !== undefined
        ? patch.completedAt
        : tasksChanged
          ? computeTodoCompletedAt(nextItems, existing.completedAt, nowIso)
          : existing.completedAt;

    const updated: TodoList = {
      id: existing.id,
      name: patch.name !== undefined ? patch.name : existing.name,
      dueDate: patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
      items: nextItems,
      completedAt,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
    };
    this.todoLists.set(id, updated);
    await this.flush();
    return cloneTodoList(updated);
  }

  /** Toggle one task'\''s done state and recompute \`completedAt\`. */
  async setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    nowIso: string,
  ): Promise<TodoList | null> {
    await this.ensureLoaded();
    const existing = this.todoLists.get(listId);
    if (existing === undefined) {
      return null;
    }
    let found = false;
    const nextItems = existing.items.map((item) => {
      if (item.id === itemId) {
        found = true;
        return { ...item, done };
      }
      return { ...item };
    });
    if (!found) {
      return null;
    }
    const updated: TodoList = {
      ...existing,
      items: nextItems,
      completedAt: computeTodoCompletedAt(nextItems, existing.completedAt, nowIso),
      updatedAt: nowIso,
    };
    this.todoLists.set(listId, updated);
    await this.flush();
    return cloneTodoList(updated);
  }

  /** Delete one todo list and its items. */
  async deleteTodoList(id: number): Promise<boolean> {
    await this.ensureLoaded();
    const existed = this.todoLists.delete(id);
    if (existed) {
      this.todoNextItemIds.delete(id);
      this.restartTodoNumberingIfEmpty();
      await this.flush();
    }
    return existed;
  }

  /** Delete all todo lists and reset numbering to 1. */
  async deleteAllTodoLists(): Promise<number> {
    await this.ensureLoaded();
    const count = this.todoLists.size;
    this.todoLists.clear();
    this.todoNextItemIds.clear();
    this.nextTodoListId = 1;
    await this.flush();
    return count;
  }

  /** Delete todo lists completed before \`cutoffIso\`. */
  async deleteCompletedTodoListsBefore(cutoffIso: string): Promise<number> {
    await this.ensureLoaded();
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const [id, list] of this.todoLists.entries()) {
      if (list.completedAt !== null && Date.parse(list.completedAt) < cutoffMs) {
        this.todoLists.delete(id);
        this.todoNextItemIds.delete(id);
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
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}

function cloneTodoList(list: TodoList): TodoList {
  return {
    ...list,
    items: list.items.map((item) => ({ ...item })),
  };
}

function nextMaxItemId(items: readonly TodoItem[]): number {
  let maxId = 0;
  for (const item of items) {
    if (item.id > maxId) {
      maxId = item.id;
    }
  }
  return maxId + 1;
}`,
);

// 3. packages/cli/src/remote/client.ts
replaceExact(
  "packages/cli/src/remote/client.ts",
  `  type CreateReminderInput,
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
  type UpdateReminderPatch,`,
  `  type CreateReminderInput,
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
  type UpdateTodoListStoragePatch,`,
);

replaceExact(
  "packages/cli/src/remote/client.ts",
  `  /** Delete all reminders via \`DELETE /api/reminders\`. */
  deleteAll(): Promise<Result<number>> {
    return this.client.request<number>("DELETE", "/api/reminders");
  }
}`,
  `  /** Delete all reminders via \`DELETE /api/reminders\`. */
  deleteAll(): Promise<Result<number>> {
    return this.client.request<number>("DELETE", "/api/reminders");
  }
}

/** \`TodoService\` implementation backed by the remote Worker REST API. */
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

  /** Toggle one task'\''s done flag via \`PATCH /api/todos/:id/items/:itemId\`. */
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
}`,
);

replaceExact(
  "packages/cli/src/remote/client.ts",
  `  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  deleteSession(_chatId: string): Promise<void> {
    return Promise.reject(new Error("deleteSession is not supported by the remote CLI client."));
  }
}`,
  `  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  deleteSession(_chatId: string): Promise<void> {
    return Promise.reject(new Error("deleteSession is not supported by the remote CLI client."));
  }

  /** Create a todo list through the remote API. */
  async createTodoList(input: CreateTodoListInput, _nowIso: string): Promise<TodoList> {
    return unwrapOrThrow(await this.client.request<TodoList>("POST", "/api/todos", input));
  }

  /** List todo lists through the remote API. */
  async listTodoLists(): Promise<TodoList[]> {
    return unwrapOrThrow(await this.client.request<TodoList[]>("GET", "/api/todos"));
  }

  /** Fetch one todo list through the remote API, returning null if not found. */
  async getTodoList(id: number): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>("GET", \`/api/todos/\${String(id)}\`);
    if (!res.ok) {
      if (res.code === "err.todo_not_found" || res.code === "err.not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Update a todo list through the remote API, returning null if not found. */
  async updateTodoList(
    id: number,
    patch: UpdateTodoListStoragePatch,
    _nowIso: string,
  ): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>("PATCH", \`/api/todos/\${String(id)}\`, patch);
    if (!res.ok) {
      if (res.code === "err.todo_not_found" || res.code === "err.not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Toggle one todo item through the remote API, returning null if list or item is missing. */
  async setTodoItemDone(
    listId: number,
    itemId: number,
    done: boolean,
    _nowIso: string,
  ): Promise<TodoList | null> {
    const res = await this.client.request<TodoList>(
      "PATCH",
      \`/api/todos/\${String(listId)}/items/\${String(itemId)}\`,
      { done },
    );
    if (!res.ok) {
      if (
        res.code === "err.todo_not_found" ||
        res.code === "err.task_not_found" ||
        res.code === "err.not_found"
      ) {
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
      if (res.code === "err.todo_not_found" || res.code === "err.not_found") {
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

  /** Cleanup runs on the Worker'\''s daily cron, never from the CLI. */
  deleteCompletedTodoListsBefore(_cutoffIso: string): Promise<number> {
    return Promise.reject(
      new Error("deleteCompletedTodoListsBefore is not supported by the remote CLI client."),
    );
  }
}`,
);

// 4. packages/cli/src/index.ts
replaceExact(
  "packages/cli/src/index.ts",
  `  RemoteReminderService,
  RemoteStorage,`,
  `  RemoteReminderService,
  RemoteStorage,
  RemoteTodoService,`,
);

// 5. packages/core/src/storage/numbering.test.ts
replaceExact(
  "packages/core/src/storage/numbering.test.ts",
  `    expect(next.id).toBe(1);
  });
});`,
  `    expect(next.id).toBe(1);
  });

  it("never reuses deleted task IDs inside a todo list and restarts list IDs when empty", async () => {
    const storage = new InMemoryStorage();
    const list = await storage.createTodoList({ name: "groceries", tasks: ["milk", "eggs"] }, NOW);
    expect(list.items.map((item) => item.id)).toEqual([1, 2]);

    const afterRemove = await storage.updateTodoList(list.id, { removeTaskIds: [2] }, NOW);
    expect(afterRemove?.items.map((item) => item.id)).toEqual([1]);

    const afterAdd = await storage.updateTodoList(list.id, { addTasks: ["bread"] }, NOW);
    expect(afterAdd?.items.map((item) => item.id)).toEqual([1, 3]);

    expect(await storage.deleteTodoList(list.id)).toBe(true);
    const nextList = await storage.createTodoList({ name: "fresh" }, NOW);
    expect(nextList.id).toBe(1);
  });

  it("deleteCompletedTodoListsBefore removes only old completed lists", async () => {
    const storage = new InMemoryStorage();
    const oldList = await storage.createTodoList({ name: "old", tasks: ["a"] }, NOW);
    await storage.setTodoItemDone(oldList.id, 1, true, "2026-12-01T10:00:00.000Z");

    const recentList = await storage.createTodoList({ name: "recent", tasks: ["b"] }, NOW);
    await storage.setTodoItemDone(recentList.id, 1, true, "2026-12-19T10:00:00.000Z");

    await storage.createTodoList({ name: "open", tasks: ["c"] }, NOW);

    expect(await storage.deleteCompletedTodoListsBefore("2026-12-13T09:00:00.000Z")).toBe(1);
    expect((await storage.listTodoLists()).map((item) => item.name)).toEqual(["open", "recent"]);
  });
});`,
);
'

cat <<'TS' > packages/core/src/services/todo.test.ts
import { describe, expect, it } from "vitest";
import type { Clock } from "../ports.js";
import { InMemoryStorage } from "../storage/memory.js";
import {
  LocalTodoService,
  TODO_MAX_TASK_LENGTH,
  TODO_MAX_TASKS,
  isoDateToCalendarDate,
  resolveTodoDueDate,
} from "./todo.js";

function makeClock(iso: string): Clock {
  let current = new Date(iso);
  return {
    now: () => new Date(current.getTime()),
    // Expose advance via helper closure below when needed.
  };
}

function makeMutableClock(initialIso: string): { clock: Clock; setIso: (iso: string) => void } {
  let currentIso = initialIso;
  return {
    clock: { now: () => new Date(currentIso) },
    setIso: (iso: string) => {
      currentIso = iso;
    },
  };
}

describe("todo date helpers", () => {
  it("converts Jalali 1405 10 05 to 2026-12-26 and round-trips", () => {
    const resolved = resolveTodoDueDate("1405 10 05", "jalali");
    expect(resolved).toEqual({ ok: true, data: "2026-12-26" });

    expect(isoDateToCalendarDate("2026-12-26", "jalali")).toEqual({
      year: 1405,
      month: 10,
      day: 5,
      calendar: "jalali",
    });
    expect(isoDateToCalendarDate("2026-12-26", "gregorian")).toEqual({
      year: 2026,
      month: 12,
      day: 26,
      calendar: "gregorian",
    });
  });

  it("clears the due date when given none (case-insensitive)", () => {
    expect(resolveTodoDueDate("none", "jalali")).toEqual({ ok: true, data: null });
    expect(resolveTodoDueDate("  NONE ", "gregorian")).toEqual({ ok: true, data: null });
  });
});

describe("LocalTodoService", () => {
  it("keeps Persian and Arabic digits verbatim in list names and tasks", async () => {
    const service = new LocalTodoService(new InMemoryStorage(), makeClock("2026-12-20T09:00:00.000Z"));
    const created = await service.create({
      name: "خرید ۱۴۰۵",
      tasks: ["۲ کیلو سیب", "٣ نان"],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.name).toBe("خرید ۱۴۰۵");
    expect(created.data.items.map((item) => item.text)).toEqual(["۲ کیلو سیب", "٣ نان"]);
  });

  it("enforces completedAt rules across set, unset, add, and remove", async () => {
    const { clock, setIso } = makeMutableClock("2026-12-20T09:00:00.000Z");
    const service = new LocalTodoService(new InMemoryStorage(), clock);

    const created = await service.create({ name: "errands", tasks: ["a", "b"] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.completedAt).toBeNull();

    setIso("2026-12-20T10:00:00.000Z");
    const firstDone = await service.setItemDone(created.data.id, 1, true);
    expect(firstDone.ok && firstDone.data.completedAt).toBeNull();

    setIso("2026-12-20T11:00:00.000Z");
    const allDone = await service.setItemDone(created.data.id, 2, true);
    expect(allDone.ok && allDone.data.completedAt).toBe("2026-12-20T11:00:00.000Z");

    // Removing a task from an already-completed list preserves the original completedAt.
    setIso("2026-12-20T12:00:00.000Z");
    const removeOneDone = await service.update(created.data.id, { removeTaskIds: [1] });
    expect(removeOneDone.ok && removeOneDone.data.completedAt).toBe("2026-12-20T11:00:00.000Z");

    // Adding a new undone task reopens the list.
    setIso("2026-12-20T13:00:00.000Z");
    const added = await service.update(created.data.id, { addTasks: ["c"] });
    expect(added.ok && added.data.completedAt).toBeNull();

    // Removing the last undone task marks the list completed now.
    setIso("2026-12-20T14:00:00.000Z");
    const completedAgain = await service.update(created.data.id, { removeTaskIds: [3] });
    expect(completedAgain.ok && completedAgain.data.completedAt).toBe("2026-12-20T14:00:00.000Z");

    // Unticking reopens the list.
    setIso("2026-12-20T15:00:00.000Z");
    const reopened = await service.setItemDone(created.data.id, 2, false);
    expect(reopened.ok && reopened.data.completedAt).toBeNull();

    // Removing all remaining tasks leaves an empty list with completedAt = null.
    setIso("2026-12-20T16:00:00.000Z");
    const emptied = await service.update(created.data.id, { removeTaskIds: [2] });
    expect(emptied.ok && emptied.data.items).toEqual([]);
    expect(emptied.ok && emptied.data.completedAt).toBeNull();
  });

  it("enforces 50-task and 100-character limits", async () => {
    const service = new LocalTodoService(new InMemoryStorage(), makeClock("2026-12-20T09:00:00.000Z"));
    const fiftyOne = Array.from({ length: TODO_MAX_TASKS + 1 }, (_, i) => `t${String(i + 1)}`);
    const tooMany = await service.create({ name: "big", tasks: fiftyOne });
    expect(tooMany).toEqual({ ok: false, code: "err.too_many_tasks", params: { max: TODO_MAX_TASKS } });

    const tooLong = await service.create({
      name: "long",
      tasks: ["x".repeat(TODO_MAX_TASK_LENGTH + 1)],
    });
    expect(tooLong).toEqual({ ok: false, code: "err.invalid_task" });

    const created = await service.create({
      name: "exact",
      tasks: Array.from({ length: TODO_MAX_TASKS }, (_, i) => `t${String(i + 1)}`),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const addOneMore = await service.update(created.data.id, { addTasks: ["overflow"] });
    expect(addOneMore).toEqual({
      ok: false,
      code: "err.too_many_tasks",
      params: { max: TODO_MAX_TASKS },
    });
  });

  it("returns err.todo_not_found, err.task_not_found, and err.invalid_id with params", async () => {
    const service = new LocalTodoService(new InMemoryStorage(), makeClock("2026-12-20T09:00:00.000Z"));
    expect(await service.get(0)).toEqual({ ok: false, code: "err.invalid_id", params: { id: "0" } });
    expect(await service.get(9)).toEqual({ ok: false, code: "err.todo_not_found", params: { id: 9 } });

    const created = await service.create({ name: "one", tasks: ["alpha"] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await service.setItemDone(created.data.id, 99, true)).toEqual({
      ok: false,
      code: "err.task_not_found",
      params: { id: 99 },
    });
    expect(await service.update(created.data.id, { removeTaskIds: [99] })).toEqual({
      ok: false,
      code: "err.task_not_found",
      params: { id: 99 },
    });
  });
});
TS

echo "script3 done."
