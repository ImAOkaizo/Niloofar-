import type {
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
import type { D1DatabaseLike } from "../d1Types.js";

interface ReminderRow {
  id: number;
  name: string;
  due_at: string;
  lead_min: number | null;
  created_at: string;
  updated_at: string;
}

interface SettingRow {
  key: string;
  value: string;
}

interface DeliveryRow {
  reminder_id: number;
}

interface DeliveryFullRow {
  reminder_id: number;
  kind: string;
  channel: string;
  delivered_at: string;
}

interface SessionRow {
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
}

const VALID_SETTING_KEYS: ReadonlySet<SettingKey> = new Set<SettingKey>([
  "lang.cli",
  "lang.tg",
  "pre",
  "calendar",
  "tz",
  "channels",
]);

function isSettingKey(key: string): key is SettingKey {
  return VALID_SETTING_KEYS.has(key as SettingKey);
}

function mapReminderRow(row: ReminderRow): Reminder {
  return {
    id: row.id,
    name: row.name,
    dueAt: row.due_at,
    leadMin: row.lead_min,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Cloudflare D1 implementation of the core `Storage` interface. */
export class D1Storage implements Storage {
  constructor(private readonly db: D1DatabaseLike) {}

  /** Insert a new reminder using AUTOINCREMENT so IDs are never reused. */
  async createReminder(input: CreateReminderInput, nowIso: string): Promise<Reminder> {
    const row = await this.db
      .prepare(
        "INSERT INTO reminders (name, due_at, lead_min, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id, name, due_at, lead_min, created_at, updated_at",
      )
      .bind(input.name, input.dueAt, input.leadMin ?? null, nowIso, nowIso)
      .first<ReminderRow>();

    if (row === null) {
      throw new Error("D1 insert reminder failed to return created row.");
    }
    return mapReminderRow(row);
  }

  /** Return all reminders sorted ascending by due time (tie-broken by ID). */
  async listReminders(): Promise<Reminder[]> {
    const res = await this.db
      .prepare(
        "SELECT id, name, due_at, lead_min, created_at, updated_at FROM reminders ORDER BY due_at ASC, id ASC",
      )
      .all<ReminderRow>();
    return res.results.map(mapReminderRow);
  }

  /** Fetch one reminder by ID or null if missing. */
  async getReminder(id: number): Promise<Reminder | null> {
    const row = await this.db
      .prepare(
        "SELECT id, name, due_at, lead_min, created_at, updated_at FROM reminders WHERE id = ?",
      )
      .bind(id)
      .first<ReminderRow>();
    return row === null ? null : mapReminderRow(row);
  }

  /** Update only the fields present in `patch`, keeping other columns intact. */
  async updateReminder(
    id: number,
    patch: UpdateReminderPatch,
    nowIso: string,
  ): Promise<Reminder | null> {
    const assignments: string[] = [];
    const params: unknown[] = [];

    if (patch.name !== undefined) {
      assignments.push("name = ?");
      params.push(patch.name);
    }
    if (patch.dueAt !== undefined) {
      assignments.push("due_at = ?");
      params.push(patch.dueAt);
    }
    if (patch.leadMin !== undefined) {
      assignments.push("lead_min = ?");
      params.push(patch.leadMin);
    }

    if (assignments.length === 0) {
      return this.getReminder(id);
    }

    assignments.push("updated_at = ?");
    params.push(nowIso, id);

    const row = await this.db
      .prepare(
        `UPDATE reminders SET ${assignments.join(", ")} WHERE id = ? RETURNING id, name, due_at, lead_min, created_at, updated_at`,
      )
      .bind(...params)
      .first<ReminderRow>();

    return row === null ? null : mapReminderRow(row);
  }

  /** Delete one reminder and its delivery records. Returns false if absent. */
  async deleteReminder(id: number): Promise<boolean> {
    const result = await this.db.prepare("DELETE FROM reminders WHERE id = ?").bind(id).run();
    const deleted = (result.meta.changes ?? 0) > 0;
    if (deleted) {
      await this.clearDeliveriesForReminder(id);
      await this.resetReminderNumberingIfEmpty();
    }
    return deleted;
  }

  /** Delete all reminders and delivery records, then restart numbering at 1. */
  async deleteAllReminders(): Promise<number> {
    const result = await this.db.prepare("DELETE FROM reminders").run();
    await this.db.prepare("DELETE FROM deliveries").run();
    await this.resetReminderNumberingIfEmpty();
    return result.meta.changes ?? 0;
  }

  /** Delete reminders due before `cutoffIso` and their deliveries in a constant number of queries. */
  async deleteRemindersDueBefore(cutoffIso: string): Promise<number> {
    await this.db
      .prepare(
        "DELETE FROM deliveries WHERE reminder_id IN (SELECT id FROM reminders WHERE due_at < ?)",
      )
      .bind(cutoffIso)
      .run();
    const result = await this.db
      .prepare("DELETE FROM reminders WHERE due_at < ?")
      .bind(cutoffIso)
      .run();
    const deleted = result.meta.changes ?? 0;
    if (deleted > 0) {
      await this.resetReminderNumberingIfEmpty();
    }
    return deleted;
  }

  /** Insert a todo list and its initial tasks using chunked multi-row inserts. */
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
        .prepare(`DELETE FROM todo_items WHERE list_id = ? AND id IN (${placeholders})`)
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

    if (assignments.length > 0) {
      assignments.push("updated_at = ?");
      params.push(nowIso, id);
      const updatedRow = await this.db
        .prepare(
          `UPDATE todo_lists SET ${assignments.join(", ")} WHERE id = ? RETURNING id, name, due_date, next_item_id, completed_at, created_at, updated_at`,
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
        created.push({
          id: itemId,
          listId,
          text,
          done: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      });
      await this.db
        .prepare(
          `INSERT INTO todo_items (list_id, id, text, done, created_at, updated_at) VALUES ${tuples.join(", ")}`,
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
  private async resetReminderNumberingIfEmpty(): Promise<void> {
    try {
      await this.db
        .prepare(
          "DELETE FROM sqlite_sequence WHERE name = 'reminders' AND NOT EXISTS (SELECT 1 FROM reminders)",
        )
        .run();
    } catch {
      // Best effort: if D1 refuses to touch sqlite_sequence, numbering simply keeps counting.
    }
  }

  /** Read a single setting by key. */
  async getSetting(key: SettingKey): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT key, value FROM settings WHERE key = ?")
      .bind(key)
      .first<SettingRow>();
    return row === null ? null : row.value;
  }

  /** Upsert a setting key/value pair. */
  async setSetting(key: SettingKey, value: string): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .bind(key, value)
      .run();
  }

  /** Return all stored settings as a partial key-value map. */
  async getAllSettings(): Promise<Partial<Record<SettingKey, string>>> {
    const res = await this.db.prepare("SELECT key, value FROM settings").all<SettingRow>();
    const settings: Partial<Record<SettingKey, string>> = {};
    for (const row of res.results) {
      if (isSettingKey(row.key)) {
        settings[row.key] = row.value;
      }
    }
    return settings;
  }

  /** Record a notification delivery (idempotent per reminder/kind/channel). */
  async recordDelivery(record: DeliveryRecord): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO deliveries (reminder_id, kind, channel, delivered_at) VALUES (?, ?, ?, ?) ON CONFLICT(reminder_id, kind, channel) DO UPDATE SET delivered_at = excluded.delivered_at",
      )
      .bind(record.reminderId, record.kind, record.channel, record.deliveredAt)
      .run();
  }

  /** List recorded deliveries (optionally filtered by channel) in a single query. */
  async listDeliveries(channel?: NotificationChannel): Promise<DeliveryRecord[]> {
    const res =
      channel !== undefined
        ? await this.db
            .prepare(
              "SELECT reminder_id, kind, channel, delivered_at FROM deliveries WHERE channel = ?",
            )
            .bind(channel)
            .all<DeliveryFullRow>()
        : await this.db
            .prepare("SELECT reminder_id, kind, channel, delivered_at FROM deliveries")
            .all<DeliveryFullRow>();
    return res.results.map((row) => ({
      reminderId: row.reminder_id,
      kind: row.kind as NotificationKind,
      channel: row.channel as NotificationChannel,
      deliveredAt: row.delivered_at,
    }));
  }

  /** Check whether a notification delivery has already been recorded. */
  async hasDelivery(
    reminderId: number,
    kind: NotificationKind,
    channel: NotificationChannel,
  ): Promise<boolean> {
    const row = await this.db
      .prepare(
        "SELECT reminder_id FROM deliveries WHERE reminder_id = ? AND kind = ? AND channel = ?",
      )
      .bind(reminderId, kind, channel)
      .first<DeliveryRow>();
    return row !== null;
  }

  /** Remove all delivery rows for a reminder (used on schedule edit or delete). */
  async clearDeliveriesForReminder(reminderId: number): Promise<void> {
    await this.db.prepare("DELETE FROM deliveries WHERE reminder_id = ?").bind(reminderId).run();
  }

  /** Load a bot session by chatId. */
  async getSession(chatId: string): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare("SELECT chat_id, state, expires_at FROM sessions WHERE chat_id = ?")
      .bind(chatId)
      .first<SessionRow>();
    if (row === null) {
      return null;
    }
    return {
      chatId: row.chat_id,
      state: row.state,
      expiresAt: row.expires_at,
    };
  }

  /** Upsert a bot session record. */
  async setSession(session: SessionRecord): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO sessions (chat_id, state, expires_at) VALUES (?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET state = excluded.state, expires_at = excluded.expires_at",
      )
      .bind(session.chatId, session.state, session.expiresAt)
      .run();
  }

  /** Delete a bot session by chatId. */
  async deleteSession(chatId: string): Promise<void> {
    await this.db.prepare("DELETE FROM sessions WHERE chat_id = ?").bind(chatId).run();
  }
}
