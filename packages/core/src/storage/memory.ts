import type { Storage } from "../ports.js";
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
}

function deliveryKey(
  reminderId: number,
  kind: NotificationKind,
  channel: NotificationChannel,
): string {
  return `${String(reminderId)}:${kind}:${channel}`;
}

function compareReminders(a: Reminder, b: Reminder): number {
  const diff = Date.parse(a.dueAt) - Date.parse(b.dueAt);
  return diff !== 0 ? diff : a.id - b.id;
}

/** Pure in-memory Storage implementation for unit tests and local dev mode. */
export class InMemoryStorage implements Storage {
  private readonly reminders = new Map<number, Reminder>();
  private readonly settings = new Map<SettingKey, string>();
  private readonly deliveries = new Map<string, DeliveryRecord>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly todoLists = new Map<number, StoredTodoList>();
  // Monotonic ID counter; restarts at 1 only when no reminders remain.
  private nextId = 1;
  // Monotonic list ID counter; restarts at 1 only when no todo lists remain.
  private nextTodoListId = 1;

  /** Create and persist a new reminder with a strictly monotonic ID. */
  createReminder(input: CreateReminderInput, nowIso: string): Promise<Reminder> {
    const reminder: Reminder = {
      id: this.nextId++,
      name: input.name,
      dueAt: input.dueAt,
      leadMin: input.leadMin ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.reminders.set(reminder.id, reminder);
    return Promise.resolve({ ...reminder });
  }

  /** List all reminders sorted ascending by dueAt (tie-broken by id). */
  listReminders(): Promise<Reminder[]> {
    const items = [...this.reminders.values()].sort(compareReminders).map((r) => ({ ...r }));
    return Promise.resolve(items);
  }

  /** Fetch a single reminder by ID or null if absent. */
  getReminder(id: number): Promise<Reminder | null> {
    const found = this.reminders.get(id);
    return Promise.resolve(found === undefined ? null : { ...found });
  }

  /** Apply only fields present in `patch`, keeping all other fields unchanged. */
  updateReminder(id: number, patch: UpdateReminderPatch, nowIso: string): Promise<Reminder | null> {
    const existing = this.reminders.get(id);
    if (existing === undefined) {
      return Promise.resolve(null);
    }

    const updated: Reminder = {
      id: existing.id,
      name: patch.name !== undefined ? patch.name : existing.name,
      dueAt: patch.dueAt !== undefined ? patch.dueAt : existing.dueAt,
      leadMin: patch.leadMin !== undefined ? patch.leadMin : existing.leadMin,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
    };
    this.reminders.set(id, updated);
    return Promise.resolve({ ...updated });
  }

  /** Delete one reminder and its delivery records. Returns false if not found. */
  deleteReminder(id: number): Promise<boolean> {
    const existed = this.reminders.delete(id);
    if (existed) {
      this.removeDeliveriesForReminder(id);
      this.restartNumberingIfEmpty();
    }
    return Promise.resolve(existed);
  }

  /** Delete all reminders and delivery records, then restart numbering at 1. */
  deleteAllReminders(): Promise<number> {
    const count = this.reminders.size;
    this.reminders.clear();
    this.deliveries.clear();
    this.nextId = 1;
    return Promise.resolve(count);
  }

  /** Read a setting value by key. */
  getSetting(key: SettingKey): Promise<string | null> {
    return Promise.resolve(this.settings.get(key) ?? null);
  }

  /** Persist a setting value. */
  setSetting(key: SettingKey, value: string): Promise<void> {
    this.settings.set(key, value);
    return Promise.resolve();
  }

  /** Return all stored settings as a key-value map. */
  getAllSettings(): Promise<Partial<Record<SettingKey, string>>> {
    const result: Partial<Record<SettingKey, string>> = {};
    for (const [key, value] of this.settings.entries()) {
      result[key] = value;
    }
    return Promise.resolve(result);
  }

  /** Record a notification delivery to prevent duplicate sends. */
  recordDelivery(record: DeliveryRecord): Promise<void> {
    this.deliveries.set(deliveryKey(record.reminderId, record.kind, record.channel), { ...record });
    return Promise.resolve();
  }

  /** List recorded deliveries, optionally filtered by channel. */
  listDeliveries(channel?: NotificationChannel): Promise<DeliveryRecord[]> {
    const items: DeliveryRecord[] = [];
    for (const record of this.deliveries.values()) {
      if (channel === undefined || record.channel === channel) {
        items.push({ ...record });
      }
    }
    return Promise.resolve(items);
  }

  /** Check whether a notification delivery has already been recorded. */
  hasDelivery(
    reminderId: number,
    kind: NotificationKind,
    channel: NotificationChannel,
  ): Promise<boolean> {
    return Promise.resolve(this.deliveries.has(deliveryKey(reminderId, kind, channel)));
  }

  /** Remove all delivery records belonging to a specific reminder. */
  clearDeliveriesForReminder(reminderId: number): Promise<void> {
    this.removeDeliveriesForReminder(reminderId);
    return Promise.resolve();
  }

  /** Fetch a bot session by chatId. */
  getSession(chatId: string): Promise<SessionRecord | null> {
    const found = this.sessions.get(chatId);
    return Promise.resolve(found === undefined ? null : { ...found });
  }

  /** Persist a bot session. */
  setSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.chatId, { ...session });
    return Promise.resolve();
  }

  /** Delete a bot session by chatId. */
  deleteSession(chatId: string): Promise<void> {
    this.sessions.delete(chatId);
    return Promise.resolve();
  }

  /** Delete reminders due before `cutoffIso` together with their deliveries. */
  deleteRemindersDueBefore(cutoffIso: string): Promise<number> {
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const [id, reminder] of this.reminders.entries()) {
      if (Date.parse(reminder.dueAt) < cutoffMs) {
        this.reminders.delete(id);
        this.removeDeliveriesForReminder(id);
        count += 1;
      }
    }
    this.restartNumberingIfEmpty();
    return Promise.resolve(count);
  }

  /** Create and persist a todo list with a monotonic list ID and per-list item counter. */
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
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}
