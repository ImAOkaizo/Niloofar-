import type { Clock, DueNotification, Reminder, Result } from "@niloofar/core";
import { describe, expect, it, vi } from "vitest";
import { authorizeBearerRequest, constantTimeEqual } from "./auth.js";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
  WorkerEnv,
} from "./d1Types.js";
import worker, { handleWorkerRequest, handleWorkerScheduled } from "./index.js";
import { D1Storage } from "./storage/d1.js";
import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramInlineKeyboard,
  TelegramWebhookInfo,
} from "./telegram/types.js";

interface ReminderRow {
  id: number;
  name: string;
  due_at: string;
  lead_min: number | null;
  created_at: string;
  updated_at: string;
}

interface DeliveryRow {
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

/** Minimal SQL-aware fake D1Database modeling AUTOINCREMENT, RETURNING, and deliveries/settings. */
function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

interface FakeTodoListRow {
  id: number;
  name: string;
  due_date: string | null;
  next_item_id: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface FakeTodoItemRow {
  list_id: number;
  id: number;
  text: string;
  done: number;
  created_at: string;
  updated_at: string;
}

class FakeD1Database implements D1DatabaseLike {
  prepareCalls = 0;
  private nextId = 1;
  private nextTodoListId = 1;
  private readonly reminders = new Map<number, ReminderRow>();
  private readonly todoLists = new Map<number, FakeTodoListRow>();
  private readonly todoItems = new Map<string, FakeTodoItemRow>();
  private readonly settings = new Map<string, string>();
  private readonly deliveries = new Map<string, DeliveryRow>();
  private readonly sessions = new Map<string, SessionRow>();

  prepare(query: string): D1PreparedStatementLike {
    this.prepareCalls += 1;
    const bound: unknown[] = [];

    const stmt: D1PreparedStatementLike = {
      bind: (...values: unknown[]): D1PreparedStatementLike => {
        bound.push(...values);
        return stmt;
      },
      first: <T = Record<string, unknown>>(): Promise<T | null> =>
        Promise.resolve(this.executeFirst(query, bound) as T | null),
      all: <T = Record<string, unknown>>(): Promise<D1ResultLike<T>> =>
        Promise.resolve(this.executeAll<T>(query, bound)),
      run: (): Promise<D1ResultLike> => Promise.resolve(this.executeRun(query, bound)),
    };
    return stmt;
  }

  private executeFirst(sql: string, params: readonly unknown[]): Record<string, unknown> | null {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.startsWith("INSERT INTO reminders")) {
      const id = this.nextId++;
      const row: ReminderRow = {
        id,
        name: String(params[0]),
        due_at: String(params[1]),
        lead_min: params[2] === null || params[2] === undefined ? null : Number(params[2]),
        created_at: String(params[3]),
        updated_at: String(params[4]),
      };
      this.reminders.set(id, row);
      return { ...row };
    }

    if (
      normalized.startsWith(
        "SELECT id, name, due_at, lead_min, created_at, updated_at FROM reminders WHERE id = ?",
      )
    ) {
      const id = Number(params[0]);
      const found = this.reminders.get(id);
      return found === undefined ? null : { ...found };
    }

    if (normalized.startsWith("UPDATE reminders SET ")) {
      const setMatch = /^UPDATE reminders SET (.+) WHERE id = \? RETURNING/.exec(normalized);
      if (setMatch === null || setMatch[1] === undefined) {
        throw new Error(`Unsupported UPDATE query: ${normalized}`);
      }
      const assignments = setMatch[1].split(",").map((part) => part.trim());
      const id = Number(params[params.length - 1]);
      const existing = this.reminders.get(id);
      if (existing === undefined) {
        return null;
      }
      const updated: ReminderRow = { ...existing };
      assignments.forEach((assignment, idx) => {
        const val = params[idx];
        if (assignment === "name = ?") {
          updated.name = String(val);
        } else if (assignment === "due_at = ?") {
          updated.due_at = String(val);
        } else if (assignment === "lead_min = ?") {
          updated.lead_min = val === null || val === undefined ? null : Number(val);
        } else if (assignment === "updated_at = ?") {
          updated.updated_at = String(val);
        } else {
          throw new Error(`Unsupported UPDATE column: ${assignment}`);
        }
      });
      this.reminders.set(id, updated);
      return { ...updated };
    }

    if (normalized === "SELECT key, value FROM settings WHERE key = ?") {
      const key = String(params[0]);
      const value = this.settings.get(key);
      return value === undefined ? null : { key, value };
    }

    if (
      normalized ===
      "SELECT reminder_id FROM deliveries WHERE reminder_id = ? AND kind = ? AND channel = ?"
    ) {
      const key = `${String(params[0])}:${String(params[1])}:${String(params[2])}`;
      const found = this.deliveries.get(key);
      return found === undefined ? null : { reminder_id: found.reminder_id };
    }

    if (normalized.startsWith("INSERT INTO todo_lists")) {
      const id = this.nextTodoListId++;
      const row: FakeTodoListRow = {
        id,
        name: String(params[0]),
        due_date: nullableString(params[1]),
        next_item_id: Number(params[2]),
        completed_at: nullableString(params[3]),
        created_at: String(params[4]),
        updated_at: String(params[5]),
      };
      this.todoLists.set(id, row);
      return { ...row };
    }

    if (
      normalized ===
      "SELECT id, name, due_date, next_item_id, completed_at, created_at, updated_at FROM todo_lists WHERE id = ?"
    ) {
      const found = this.todoLists.get(Number(params[0]));
      return found === undefined ? null : { ...found };
    }

    if (normalized.startsWith("UPDATE todo_lists SET ")) {
      const match = /^UPDATE todo_lists SET (.+) WHERE id = \? RETURNING/.exec(normalized);
      if (match === null || match[1] === undefined) {
        throw new Error(`Unsupported UPDATE todo_lists query: ${normalized}`);
      }
      const id = Number(params[params.length - 1]);
      const existing = this.todoLists.get(id);
      if (existing === undefined) {
        return null;
      }
      const updated: FakeTodoListRow = { ...existing };
      match[1]
        .split(",")
        .map((part) => part.trim())
        .forEach((assignment, idx) => {
          const val = params[idx];
          if (assignment === "name = ?") {
            updated.name = String(val);
          } else if (assignment === "due_date = ?") {
            updated.due_date = nullableString(val);
          } else if (assignment === "completed_at = ?") {
            updated.completed_at = nullableString(val);
          } else if (assignment === "next_item_id = next_item_id + ?") {
            updated.next_item_id += Number(val);
          } else if (assignment === "updated_at = ?") {
            updated.updated_at = String(val);
          } else {
            throw new Error(`Unsupported todo_lists column: ${assignment}`);
          }
        });
      this.todoLists.set(id, updated);
      return { ...updated };
    }

    if (normalized === "SELECT chat_id, state, expires_at FROM sessions WHERE chat_id = ?") {
      const found = this.sessions.get(String(params[0]));
      return found === undefined ? null : { ...found };
    }

    throw new Error(`Unsupported first() SQL: ${normalized}`);
  }

  private executeAll<T>(sql: string, params: readonly unknown[]): D1ResultLike<T> {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (
      normalized ===
      "SELECT id, name, due_at, lead_min, created_at, updated_at FROM reminders ORDER BY due_at ASC, id ASC"
    ) {
      const results = [...this.reminders.values()]
        .sort((a, b) => {
          const diff = Date.parse(a.due_at) - Date.parse(b.due_at);
          return diff !== 0 ? diff : a.id - b.id;
        })
        .map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }

    if (normalized === "SELECT key, value FROM settings") {
      const results = [...this.settings.entries()].map(
        ([key, value]) => ({ key, value }) as unknown as T,
      );
      return { results, success: true, meta: {} };
    }

    if (
      normalized ===
      "SELECT reminder_id, kind, channel, delivered_at FROM deliveries WHERE channel = ?"
    ) {
      const channel = String(params[0]);
      const results = [...this.deliveries.values()]
        .filter((row) => row.channel === channel)
        .map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }

    if (
      normalized ===
      "SELECT id, name, due_date, next_item_id, completed_at, created_at, updated_at FROM todo_lists ORDER BY id ASC"
    ) {
      const results = [...this.todoLists.values()]
        .sort((a, b) => a.id - b.id)
        .map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }

    if (
      normalized ===
      "SELECT list_id, id, text, done, created_at, updated_at FROM todo_items ORDER BY list_id ASC, id ASC"
    ) {
      const results = [...this.todoItems.values()]
        .sort((a, b) => (a.list_id !== b.list_id ? a.list_id - b.list_id : a.id - b.id))
        .map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }

    if (
      normalized ===
      "SELECT list_id, id, text, done, created_at, updated_at FROM todo_items WHERE list_id = ? ORDER BY id ASC"
    ) {
      const listId = Number(params[0]);
      const results = [...this.todoItems.values()]
        .filter((row) => row.list_id === listId)
        .sort((a, b) => a.id - b.id)
        .map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }

    if (normalized === "SELECT reminder_id, kind, channel, delivered_at FROM deliveries") {
      const results = [...this.deliveries.values()].map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }

    throw new Error(`Unsupported all() SQL: ${normalized}`);
  }

  private executeRun(sql: string, params: readonly unknown[]): D1ResultLike {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized === "DELETE FROM reminders WHERE id = ?") {
      const existed = this.reminders.delete(Number(params[0]));
      return { results: [], success: true, meta: { changes: existed ? 1 : 0 } };
    }

    if (normalized === "DELETE FROM reminders") {
      const count = this.reminders.size;
      this.reminders.clear();
      return { results: [], success: true, meta: { changes: count } };
    }

    if (normalized === "DELETE FROM deliveries WHERE reminder_id = ?") {
      const targetId = Number(params[0]);
      let changes = 0;
      for (const [key, row] of this.deliveries.entries()) {
        if (row.reminder_id === targetId) {
          this.deliveries.delete(key);
          changes += 1;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    if (normalized === "DELETE FROM deliveries") {
      const changes = this.deliveries.size;
      this.deliveries.clear();
      return { results: [], success: true, meta: { changes } };
    }

    if (normalized.startsWith("INSERT INTO settings")) {
      this.settings.set(String(params[0]), String(params[1]));
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (normalized.startsWith("INSERT INTO deliveries")) {
      const key = `${String(params[0])}:${String(params[1])}:${String(params[2])}`;
      this.deliveries.set(key, {
        reminder_id: Number(params[0]),
        kind: String(params[1]),
        channel: String(params[2]),
        delivered_at: String(params[3]),
      });
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (normalized.startsWith("INSERT INTO sessions")) {
      const chatId = String(params[0]);
      this.sessions.set(chatId, {
        chat_id: chatId,
        state: String(params[1]),
        expires_at: String(params[2]),
      });
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (normalized === "DELETE FROM sessions WHERE chat_id = ?") {
      const existed = this.sessions.delete(String(params[0]));
      return { results: [], success: true, meta: { changes: existed ? 1 : 0 } };
    }

    if (
      normalized.startsWith(
        "INSERT INTO todo_items (list_id, id, text, done, created_at, updated_at) VALUES ",
      )
    ) {
      for (let i = 0; i < params.length; i += 6) {
        const listId = Number(params[i]);
        const id = Number(params[i + 1]);
        this.todoItems.set(`${String(listId)}:${String(id)}`, {
          list_id: listId,
          id,
          text: String(params[i + 2]),
          done: Number(params[i + 3]),
          created_at: String(params[i + 4]),
          updated_at: String(params[i + 5]),
        });
      }
      return { results: [], success: true, meta: { changes: params.length / 6 } };
    }

    if (normalized.startsWith("DELETE FROM todo_items WHERE list_id = ? AND id IN (")) {
      const listId = Number(params[0]);
      let changes = 0;
      for (const rawId of params.slice(1)) {
        if (this.todoItems.delete(`${String(listId)}:${String(Number(rawId))}`)) {
          changes += 1;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    if (normalized === "DELETE FROM todo_items WHERE list_id = ?") {
      const listId = Number(params[0]);
      let changes = 0;
      for (const [key, item] of this.todoItems.entries()) {
        if (item.list_id === listId) {
          this.todoItems.delete(key);
          changes += 1;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    if (normalized === "DELETE FROM todo_items") {
      const changes = this.todoItems.size;
      this.todoItems.clear();
      return { results: [], success: true, meta: { changes } };
    }

    if (
      normalized ===
      "DELETE FROM todo_items WHERE list_id IN (SELECT id FROM todo_lists WHERE completed_at IS NOT NULL AND completed_at < ?)"
    ) {
      const cutoffMs = Date.parse(String(params[0]));
      let changes = 0;
      for (const [key, item] of this.todoItems.entries()) {
        const parent = this.todoLists.get(item.list_id);
        if (
          parent !== undefined &&
          parent.completed_at !== null &&
          Date.parse(parent.completed_at) < cutoffMs
        ) {
          this.todoItems.delete(key);
          changes += 1;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    if (
      normalized === "UPDATE todo_items SET done = ?, updated_at = ? WHERE list_id = ? AND id = ?"
    ) {
      const key = `${String(Number(params[2]))}:${String(Number(params[3]))}`;
      const existing = this.todoItems.get(key);
      if (existing === undefined) {
        return { results: [], success: true, meta: { changes: 0 } };
      }
      existing.done = Number(params[0]);
      existing.updated_at = String(params[1]);
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (normalized === "UPDATE todo_lists SET completed_at = ?, updated_at = ? WHERE id = ?") {
      const existing = this.todoLists.get(Number(params[2]));
      if (existing === undefined) {
        return { results: [], success: true, meta: { changes: 0 } };
      }
      existing.completed_at = nullableString(params[0]);
      existing.updated_at = String(params[1]);
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (normalized === "DELETE FROM todo_lists WHERE id = ?") {
      const id = Number(params[0]);
      const existed = this.todoLists.delete(id);
      return { results: [], success: true, meta: { changes: existed ? 1 : 0 } };
    }

    if (normalized === "DELETE FROM todo_lists") {
      const changes = this.todoLists.size;
      this.todoLists.clear();
      return { results: [], success: true, meta: { changes } };
    }

    if (
      normalized === "DELETE FROM todo_lists WHERE completed_at IS NOT NULL AND completed_at < ?"
    ) {
      const cutoffMs = Date.parse(String(params[0]));
      let changes = 0;
      for (const [id, list] of this.todoLists.entries()) {
        if (list.completed_at !== null && Date.parse(list.completed_at) < cutoffMs) {
          this.todoLists.delete(id);
          changes += 1;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    if (
      normalized ===
      "DELETE FROM sqlite_sequence WHERE name = 'todo_lists' AND NOT EXISTS (SELECT 1 FROM todo_lists)"
    ) {
      if (this.todoLists.size === 0) {
        this.nextTodoListId = 1;
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }

    if (
      normalized ===
      "DELETE FROM sqlite_sequence WHERE name = 'reminders' AND NOT EXISTS (SELECT 1 FROM reminders)"
    ) {
      if (this.reminders.size === 0) {
        this.nextId = 1;
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }

    throw new Error(`Unsupported run() SQL: ${normalized}`);
  }
}

class FakeClock implements Clock {
  constructor(private currentIso = "2026-12-10T09:00:00.000Z") {}

  now(): Date {
    return new Date(this.currentIso);
  }
}

const TEST_TOKEN = "super-secret-token-123";

function makeRequest(
  path: string,
  options: { method?: string; token?: string; authHeader?: string; body?: unknown } = {},
): Request {
  const headers: Record<string, string> = {};
  if (options.authHeader !== undefined) {
    headers.authorization = options.authHeader;
  } else if (options.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return new Request(`https://worker.example${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined
      ? { body: typeof options.body === "string" ? options.body : JSON.stringify(options.body) }
      : {}),
  });
}

describe("Worker Bearer auth", () => {
  it("compares tokens in constant time", async () => {
    expect(await constantTimeEqual("abc", "abc")).toBe(true);
    expect(await constantTimeEqual("abc", "abd")).toBe(false);
    expect(await constantTimeEqual("abc", "abcd")).toBe(false);
  });

  it("rejects missing, malformed, or wrong Bearer tokens with 401 before touching DB", async () => {
    const db = new FakeD1Database();
    const env: WorkerEnv = { DB: db, API_TOKEN: TEST_TOKEN };

    const cases = [
      makeRequest("/api/reminders"),
      makeRequest("/api/reminders", { authHeader: "Basic abc" }),
      makeRequest("/api/reminders", { token: "wrong-token" }),
      makeRequest("/api/settings", { token: `${TEST_TOKEN}-extra` }),
    ];

    for (const req of cases) {
      const res = await handleWorkerRequest(req, env, new FakeClock());
      expect(res.status).toBe(401);
      const json = (await res.json()) as Result<unknown>;
      expect(json).toEqual({ ok: false, code: "err.unauthorized" });
    }
    expect(db.prepareCalls).toBe(0);
  });

  it("fails closed when server API_TOKEN is unset", async () => {
    const db = new FakeD1Database();
    const res = await handleWorkerRequest(
      makeRequest("/api/reminders", { token: TEST_TOKEN }),
      { DB: db },
      new FakeClock(),
    );
    expect(res.status).toBe(500);
    expect(db.prepareCalls).toBe(0);

    const authOnly = await authorizeBearerRequest(
      makeRequest("/api/reminders", { token: TEST_TOKEN }),
      "",
    );
    expect(authOnly).toEqual({ ok: false, status: 500, code: "err.unexpected" });
  });
});

describe("D1Storage", () => {
  it("supports reminders CRUD, never reuses IDs, and manages deliveries/settings/sessions", async () => {
    const db = new FakeD1Database();
    const storage = new D1Storage(db);

    const first = await storage.createReminder(
      { name: "First", dueAt: "2026-12-15T14:30:00.000Z", leadMin: 15 },
      "2026-12-10T09:00:00.000Z",
    );
    const second = await storage.createReminder(
      { name: "Second", dueAt: "2026-12-14T10:00:00.000Z", leadMin: null },
      "2026-12-10T09:00:00.000Z",
    );

    expect(first.id).toBe(1);
    expect(second.id).toBe(2);

    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:15:00.000Z",
    });
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(true);

    const updated = await storage.updateReminder(
      1,
      { name: "First renamed" },
      "2026-12-10T09:05:00.000Z",
    );
    expect(updated?.name).toBe("First renamed");
    expect(updated?.dueAt).toBe("2026-12-15T14:30:00.000Z");

    expect(await storage.deleteReminder(1)).toBe(true);
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);
    expect(await storage.deleteReminder(1)).toBe(false);

    expect(await storage.deleteAllReminders()).toBe(1);
    const third = await storage.createReminder(
      { name: "Third", dueAt: "2026-12-16T08:00:00.000Z" },
      "2026-12-10T09:10:00.000Z",
    );
    expect(third.id).toBe(1);

    await storage.setSetting("pre", "15");
    expect(await storage.getSetting("pre")).toBe("15");
    expect(await storage.getAllSettings()).toEqual({ pre: "15" });

    await storage.setSession({
      chatId: "42",
      state: '{"step":"name"}',
      expiresAt: "2026-12-10T09:25:00.000Z",
    });
    expect(await storage.getSession("42")).toEqual({
      chatId: "42",
      state: '{"step":"name"}',
      expiresAt: "2026-12-10T09:25:00.000Z",
    });
    await storage.deleteSession("42");
    expect(await storage.getSession("42")).toBeNull();
  });
});

describe("Worker REST API", () => {
  it("handles reminder CRUD, patch isolation, delivery reset on schedule edit, and ID stability", async () => {
    const db = new FakeD1Database();
    const env: WorkerEnv = { DB: db, API_TOKEN: TEST_TOKEN };
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");

    const createRes = await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "azmon fizik", dueAt: "2026-12-15T14:30:00.000Z", leadMin: 15 },
      }),
      env,
      clock,
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as Result<{ id: number; name: string }>;
    expect(createdJson.ok).toBe(true);
    if (createdJson.ok) {
      expect(createdJson.data.id).toBe(1);
      expect(createdJson.data.name).toBe("azmon fizik");
    }

    const storage = new D1Storage(db);
    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:15:00.000Z",
    });

    // Editing only name must NOT clear deliveries or alter dueAt.
    const patchNameRes = await handleWorkerRequest(
      makeRequest("/api/reminders/1", {
        method: "PATCH",
        token: TEST_TOKEN,
        body: { name: "azmon riazi" },
      }),
      env,
      clock,
    );
    expect(patchNameRes.status).toBe(200);
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(true);

    // Editing dueAt resets delivery state.
    const patchDueRes = await handleWorkerRequest(
      makeRequest("/api/reminders/1", {
        method: "PATCH",
        token: TEST_TOKEN,
        body: { dueAt: "2026-12-16T14:30:00.000Z" },
      }),
      env,
      clock,
    );
    expect(patchDueRes.status).toBe(200);
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);

    const listRes = await handleWorkerRequest(
      makeRequest("/api/reminders", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as Result<{ id: number; name: string }[]>;
    expect(listJson).toEqual({
      ok: true,
      data: [
        expect.objectContaining({
          id: 1,
          name: "azmon riazi",
          dueAt: "2026-12-16T14:30:00.000Z",
        }),
      ],
    });

    const delAllRes = await handleWorkerRequest(
      makeRequest("/api/reminders", { method: "DELETE", token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(delAllRes.status).toBe(200);
    expect(await delAllRes.json()).toEqual({ ok: true, data: 1 });

    // After deleting everything, numbering restarts at 1.
    const afterAllRes = await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "after all", dueAt: "2026-12-17T10:00:00.000Z" },
      }),
      env,
      clock,
    );
    expect(afterAllRes.status).toBe(201);
    const afterAllJson = (await afterAllRes.json()) as Result<Reminder>;
    expect(afterAllJson.ok).toBe(true);
    if (afterAllJson.ok) {
      expect(afterAllJson.data.id).toBe(1);
      expect(afterAllJson.data.name).toBe("after all");
    }
  });

  it("rejects past dates, unknown IDs, and malformed payloads with structured Result errors", async () => {
    const db = new FakeD1Database();
    const env: WorkerEnv = { DB: db, API_TOKEN: TEST_TOKEN };
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");

    const pastRes = await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "past", dueAt: "2026-12-09T09:00:00.000Z" },
      }),
      env,
      clock,
    );
    expect(pastRes.status).toBe(400);
    expect(await pastRes.json()).toEqual({ ok: false, code: "err.past" });

    const missingRes = await handleWorkerRequest(
      makeRequest("/api/reminders/99", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toEqual({
      ok: false,
      code: "err.not_found",
      params: { id: 99 },
    });

    const badJsonRes = await handleWorkerRequest(
      makeRequest("/api/reminders", { method: "POST", token: TEST_TOKEN, body: "{broken" }),
      env,
      clock,
    );
    expect(badJsonRes.status).toBe(400);
    expect(await badJsonRes.json()).toEqual({ ok: false, code: "err.unexpected" });
  });

  it("reads and validates shared settings over /api/settings", async () => {
    const db = new FakeD1Database();
    const env: WorkerEnv = { DB: db, API_TOKEN: TEST_TOKEN };
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");

    const putRes = await handleWorkerRequest(
      makeRequest("/api/settings/pre", {
        method: "PUT",
        token: TEST_TOKEN,
        body: { value: "15" },
      }),
      env,
      clock,
    );
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual({ ok: true, data: { key: "pre", value: "15" } });

    const badPreRes = await handleWorkerRequest(
      makeRequest("/api/settings/pre", {
        method: "PUT",
        token: TEST_TOKEN,
        body: { value: "9999" },
      }),
      env,
      clock,
    );
    expect(badPreRes.status).toBe(400);
    expect(await badPreRes.json()).toEqual({ ok: false, code: "err.invalid_pre" });

    const getAllRes = await handleWorkerRequest(
      makeRequest("/api/settings", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(getAllRes.status).toBe(200);
    expect(await getAllRes.json()).toEqual({ ok: true, data: { pre: "15" } });

    await expect(
      worker.scheduled({ scheduledTime: Date.now(), cron: "* * * * *" }, env, {
        waitUntil: () => undefined,
      }),
    ).resolves.toBeUndefined();
  });
});

class RecordingTelegramApi implements TelegramApi {
  readonly sent: { kind: "send" | "edit"; text: string; replyMarkup?: TelegramInlineKeyboard }[] =
    [];
  readonly setWebhookCalls: {
    url: string;
    secretToken: string;
    allowedUpdates: readonly string[];
  }[] = [];
  readonly setMyCommandsCalls: {
    commands: readonly TelegramBotCommand[];
    languageCode?: string;
  }[] = [];

  sendMessage(
    _chatId: string | number,
    text: string,
    options?: { replyMarkup?: TelegramInlineKeyboard },
  ): Promise<void> {
    this.sent.push({
      kind: "send",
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
    this.sent.push({
      kind: "edit",
      text,
      ...(options?.replyMarkup !== undefined ? { replyMarkup: options.replyMarkup } : {}),
    });
    return Promise.resolve();
  }

  answerCallbackQuery(_callbackQueryId: string): Promise<void> {
    return Promise.resolve();
  }

  setWebhook(params: {
    url: string;
    secretToken: string;
    allowedUpdates: readonly string[];
  }): Promise<void> {
    this.setWebhookCalls.push(params);
    return Promise.resolve();
  }

  setMyCommands(
    commands: readonly TelegramBotCommand[],
    options?: { languageCode?: string },
  ): Promise<void> {
    this.setMyCommandsCalls.push({
      commands,
      ...(options?.languageCode !== undefined ? { languageCode: options.languageCode } : {}),
    });
    return Promise.resolve();
  }

  getWebhookInfo(): Promise<TelegramWebhookInfo> {
    return Promise.resolve({
      url: "https://worker.example/telegram/webhook",
      hasCustomCertificate: false,
      pendingUpdateCount: 2,
    });
  }
}

const TEST_BOT_TOKEN = "123456:TEST_BOT_TOKEN_SECRET";
const TEST_WEBHOOK_SECRET = "webhook-secret-xyz";
const TEST_OWNER_ID = "777888999";

function makeWebhookRequest(body: unknown, secretHeader?: string): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (secretHeader !== undefined) {
    headers["X-Telegram-Bot-Api-Secret-Token"] = secretHeader;
  }
  return new Request("https://worker.example/telegram/webhook", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("Telegram webhook and setup routes", () => {
  it("fails closed when bot secrets are missing and rejects invalid webhook secrets before DB", async () => {
    const db = new FakeD1Database();
    const api = new RecordingTelegramApi();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");

    const missingEnvRes = await handleWorkerRequest(
      makeWebhookRequest({ update_id: 1 }, TEST_WEBHOOK_SECRET),
      { DB: db, API_TOKEN: TEST_TOKEN },
      clock,
      { telegramApi: api },
    );
    expect(missingEnvRes.status).toBe(500);
    expect(db.prepareCalls).toBe(0);

    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    const noSecretRes = await handleWorkerRequest(
      makeWebhookRequest({ update_id: 2 }),
      env,
      clock,
      { telegramApi: api },
    );
    expect(noSecretRes.status).toBe(401);

    const wrongSecretRes = await handleWorkerRequest(
      makeWebhookRequest({ update_id: 3 }, "wrong-secret"),
      env,
      clock,
      { telegramApi: api },
    );
    expect(wrongSecretRes.status).toBe(401);
    expect(db.prepareCalls).toBe(0);
  });

  it("ignores non-owner updates at webhook middleware with 200 and zero DB calls", async () => {
    const db = new FakeD1Database();
    const api = new RecordingTelegramApi();
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    const res = await handleWorkerRequest(
      makeWebhookRequest(
        {
          update_id: 10,
          message: {
            message_id: 1,
            date: 1700000000,
            chat: { id: 555111, type: "private" },
            from: { id: 555111, is_bot: false, first_name: "Stranger" },
            text: "/list",
          },
        },
        TEST_WEBHOOK_SECRET,
      ),
      env,
      new FakeClock("2026-12-10T09:00:00.000Z"),
      { telegramApi: api },
    );

    expect(res.status).toBe(200);
    expect(db.prepareCalls).toBe(0);
    expect(api.sent).toHaveLength(0);
  });

  it("shares D1 reminders between REST API and grammY Telegram webhook", async () => {
    const db = new FakeD1Database();
    const api = new RecordingTelegramApi();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    // Create via REST API (same path CLI uses).
    const restCreate = await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "Shared D1 task", dueAt: "2026-12-15T14:30:00.000Z", leadMin: 15 },
      }),
      env,
      clock,
    );
    expect(restCreate.status).toBe(201);

    // Owner runs /list via Telegram webhook and sees the exact reminder created over REST.
    const tgList = await handleWorkerRequest(
      makeWebhookRequest(
        {
          update_id: 20,
          message: {
            message_id: 2,
            date: 1700000000,
            chat: { id: Number(TEST_OWNER_ID), type: "private" },
            from: { id: Number(TEST_OWNER_ID), is_bot: false, first_name: "Owner" },
            text: "/list",
          },
        },
        TEST_WEBHOOK_SECRET,
      ),
      env,
      clock,
      { telegramApi: api },
    );

    expect(tgList.status).toBe(200);
    expect(api.sent).toHaveLength(1);
    const buttonText = api.sent[0]?.replyMarkup?.inline_keyboard[0]?.[0]?.text ?? "";
    expect(buttonText).toContain("Shared D1 task");
  });

  it("protects /api/telegram/setup and /api/telegram/status with Bearer token and hides secrets", async () => {
    const db = new FakeD1Database();
    const api = new RecordingTelegramApi();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    const unauth = await handleWorkerRequest(
      makeRequest("/api/telegram/setup", { method: "POST" }),
      env,
      clock,
      { telegramApi: api },
    );
    expect(unauth.status).toBe(401);

    const setupRes = await handleWorkerRequest(
      makeRequest("/api/telegram/setup", { method: "POST", token: TEST_TOKEN }),
      env,
      clock,
      { telegramApi: api },
    );
    expect(setupRes.status).toBe(200);
    const setupText = await setupRes.text();
    expect(setupText).not.toContain(TEST_BOT_TOKEN);
    expect(setupText).not.toContain(TEST_WEBHOOK_SECRET);
    expect(setupText).not.toContain('"exit"');
    expect(api.setWebhookCalls[0]).toEqual({
      url: "https://worker.example/telegram/webhook",
      secretToken: TEST_WEBHOOK_SECRET,
      allowedUpdates: ["message", "callback_query"],
    });
    expect(api.setMyCommandsCalls).toHaveLength(3);

    const statusRes = await handleWorkerRequest(
      makeRequest("/api/telegram/status", { token: TEST_TOKEN }),
      env,
      clock,
      { telegramApi: api },
    );
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      ok: true,
      data: {
        url: "https://worker.example/telegram/webhook",
        hasCustomCertificate: false,
        pendingUpdateCount: 2,
      },
    });
  });

  it("returns 502 err.unexpected without leaking secrets when /api/telegram/setup or /status throws", async () => {
    const db = new FakeD1Database();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    const failingApi = new RecordingTelegramApi();
    failingApi.setWebhook = () =>
      Promise.reject(new Error(`boom bot=${TEST_BOT_TOKEN} sec=${TEST_WEBHOOK_SECRET}`));
    failingApi.getWebhookInfo = () =>
      Promise.reject(new Error(`status fail bot=${TEST_BOT_TOKEN} api=${TEST_TOKEN}`));

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const setupRes = await handleWorkerRequest(
        makeRequest("/api/telegram/setup", { method: "POST", token: TEST_TOKEN }),
        env,
        clock,
        { telegramApi: failingApi },
      );
      expect(setupRes.status).toBe(502);
      const setupText = await setupRes.text();
      expect(JSON.parse(setupText)).toEqual({ ok: false, code: "err.unexpected" });
      expect(setupText).not.toContain(TEST_BOT_TOKEN);
      expect(setupText).not.toContain(TEST_WEBHOOK_SECRET);

      const statusRes = await handleWorkerRequest(
        makeRequest("/api/telegram/status", { token: TEST_TOKEN }),
        env,
        clock,
        { telegramApi: failingApi },
      );
      expect(statusRes.status).toBe(502);
      const statusText = await statusRes.text();
      expect(JSON.parse(statusText)).toEqual({ ok: false, code: "err.unexpected" });
      expect(statusText).not.toContain(TEST_BOT_TOKEN);
      expect(statusText).not.toContain(TEST_TOKEN);

      const logged = errorSpy.mock.calls.map((call) => call.join(" ")).join("\n");
      expect(logged).not.toContain(TEST_BOT_TOKEN);
      expect(logged).not.toContain(TEST_WEBHOOK_SECRET);
      expect(logged).not.toContain(TEST_TOKEN);
      expect(logged).toContain("[REDACTED]");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("returns 200 on webhook update errors, logs sanitized errors, and ignores message-not-modified", async () => {
    const db = new FakeD1Database();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const notModifiedApi = new RecordingTelegramApi();
      notModifiedApi.editMessageText = () =>
        Promise.reject(
          new Error(
            "Telegram API editMessageText failed with status 400: Bad Request: message is not modified",
          ),
        );

      const notModRes = await handleWorkerRequest(
        makeWebhookRequest(
          {
            update_id: 30,
            callback_query: {
              id: "cb-30",
              from: { id: Number(TEST_OWNER_ID), is_bot: false, first_name: "Owner" },
              data: "cfg:menu",
              message: {
                message_id: 10,
                date: 1700000000,
                chat: { id: Number(TEST_OWNER_ID), type: "private" },
              },
            },
          },
          TEST_WEBHOOK_SECRET,
        ),
        env,
        clock,
        { telegramApi: notModifiedApi },
      );
      expect(notModRes.status).toBe(200);
      expect(errorSpy).not.toHaveBeenCalled();

      const failingApi = new RecordingTelegramApi();
      failingApi.sendMessage = () =>
        Promise.reject(new Error(`send failure with ${TEST_BOT_TOKEN}`));

      const failRes = await handleWorkerRequest(
        makeWebhookRequest(
          {
            update_id: 31,
            message: {
              message_id: 11,
              date: 1700000000,
              chat: { id: Number(TEST_OWNER_ID), type: "private" },
              from: { id: Number(TEST_OWNER_ID), is_bot: false, first_name: "Owner" },
              text: "/list",
            },
          },
          TEST_WEBHOOK_SECRET,
        ),
        env,
        clock,
        { telegramApi: failingApi },
      );
      expect(failRes.status).toBe(200);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = errorSpy.mock.calls.map((call) => call.join(" ")).join("\n");
      expect(logged).toContain("[REDACTED]");
      expect(logged).not.toContain(TEST_BOT_TOKEN);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("Cron Trigger, /api/due, and /api/ack", () => {
  it("sends pre + due Telegram messages once for a 2-min-ahead reminder and handles >24h missed", async () => {
    const db = new FakeD1Database();
    const api = new RecordingTelegramApi();
    let currentIso = "2026-12-10T09:00:00.000Z";
    const clock: Clock = { now: () => new Date(currentIso) };
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    // Create a reminder 2 minutes ahead (09:02 UTC = 12:32 Asia/Tehran) with lead = 1m.
    await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "Tea", dueAt: "2026-12-10T09:02:00.000Z", leadMin: 1 },
      }),
      env,
      clock,
    );

    // At 09:00 -> nothing due yet.
    const t0 = await handleWorkerScheduled(env, clock, { api });
    expect(t0).toEqual({ skipped: false, checked: 0, sent: 0, failed: 0 });

    // At 09:01 -> pre fires once in Persian with Persian digits.
    currentIso = "2026-12-10T09:01:00.000Z";
    const t1 = await handleWorkerScheduled(env, clock, { api });
    expect(t1).toEqual({ skipped: false, checked: 1, sent: 1, failed: 0 });
    expect(api.sent[0]?.text).toContain("Tea");
    expect(api.sent[0]?.text).toContain("۱۲:۳۲");
    expect(api.sent[0]?.text).toContain("۱ دقیقه دیگه");

    // Re-running at 09:01:30 must NOT duplicate pre.
    currentIso = "2026-12-10T09:01:30.000Z";
    expect(await handleWorkerScheduled(env, clock, { api })).toEqual({
      skipped: false,
      checked: 0,
      sent: 0,
      failed: 0,
    });

    // At 09:02 -> due fires once; GET /api/reminders hides past reminder #1.
    currentIso = "2026-12-10T09:02:00.000Z";
    const t2 = await handleWorkerScheduled(env, clock, { api });
    expect(t2).toEqual({ skipped: false, checked: 1, sent: 1, failed: 0 });
    expect(api.sent).toHaveLength(2);
    expect(api.sent[1]?.text).toBe("⏰ یادآوری: Tea — ۱۲:۳۲");

    const listAfterDue = await handleWorkerRequest(
      makeRequest("/api/reminders", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(await listAfterDue.json()).toEqual({ ok: true, data: [] });

    // Re-running at 09:03 must NOT duplicate due.
    currentIso = "2026-12-10T09:03:00.000Z";
    expect(await handleWorkerScheduled(env, clock, { api })).toEqual({
      skipped: false,
      checked: 0,
      sent: 0,
      failed: 0,
    });

    // Reminder created at 09:03 for 10:00 (pre = 09:30), then cron fires >24h later -> missed wording.
    await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "Missed task", dueAt: "2026-12-10T10:00:00.000Z", leadMin: 0 },
      }),
      env,
      clock,
    );
    currentIso = "2026-12-11T12:00:00.000Z";
    const missedRun = await handleWorkerScheduled(env, clock, { api });
    expect(missedRun).toEqual({ skipped: false, checked: 1, sent: 1, failed: 0 });
    expect(api.sent[2]?.text).toContain("یادآوری از دست رفته: Missed task");
  });

  it("redacts secrets if cron sendMessage fails and respects /api/due + /api/ack + edit reset", async () => {
    const db = new FakeD1Database();
    let currentIso = "2026-12-10T09:00:00.000Z";
    const clock: Clock = { now: () => new Date(currentIso) };
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    await handleWorkerRequest(
      makeRequest("/api/reminders", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "Windows task", dueAt: "2026-12-10T09:02:00.000Z", leadMin: 1 },
      }),
      env,
      clock,
    );

    // Unauthenticated /api/due and /api/ack reject with 401.
    expect(
      (await handleWorkerRequest(makeRequest("/api/due?channel=windows"), env, clock)).status,
    ).toBe(401);
    expect(
      (
        await handleWorkerRequest(
          makeRequest("/api/ack", { method: "POST", body: { items: [] } }),
          env,
          clock,
        )
      ).status,
    ).toBe(401);

    // At 09:01, windows pre is due; ack marks it delivered.
    currentIso = "2026-12-10T09:01:00.000Z";
    const dueRes1 = await handleWorkerRequest(
      makeRequest("/api/due?channel=windows", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(dueRes1.status).toBe(200);
    const dueJson1 = (await dueRes1.json()) as Result<DueNotification[]>;
    expect(dueJson1.ok && dueJson1.data.map((item) => item.kind)).toEqual(["pre"]);

    const ackRes = await handleWorkerRequest(
      makeRequest("/api/ack", {
        method: "POST",
        token: TEST_TOKEN,
        body: { items: [{ reminderId: 1, kind: "pre", channel: "windows" }] },
      }),
      env,
      clock,
    );
    expect(ackRes.status).toBe(200);
    expect(await ackRes.json()).toEqual({ ok: true, data: { acknowledged: 1 } });

    // Polling again immediately returns empty.
    const dueRes2 = await handleWorkerRequest(
      makeRequest("/api/due?channel=windows", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(await dueRes2.json()).toEqual({ ok: true, data: [] });

    // Editing leadMin resets delivery state so pre fires again at new schedule.
    await handleWorkerRequest(
      makeRequest("/api/reminders/1", {
        method: "PATCH",
        token: TEST_TOKEN,
        body: { leadMin: 1 },
      }),
      env,
      clock,
    );
    const dueResAfterEdit = await handleWorkerRequest(
      makeRequest("/api/due?channel=windows", { token: TEST_TOKEN }),
      env,
      clock,
    );
    const dueJsonAfterEdit = (await dueResAfterEdit.json()) as Result<DueNotification[]>;
    expect(dueJsonAfterEdit.ok && dueJsonAfterEdit.data).toHaveLength(1);

    // Failed Telegram cron send does not record delivery and redacts BOT_TOKEN in logs.
    const failingApi = new RecordingTelegramApi();
    failingApi.sendMessage = () => Promise.reject(new Error(`tg error token=${TEST_BOT_TOKEN}`));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const failedCron = await handleWorkerScheduled(env, clock, { api: failingApi });
      expect(failedCron).toEqual({ skipped: false, checked: 1, sent: 0, failed: 1 });
      const logged = errorSpy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(logged).toContain("[REDACTED]");
      expect(logged).not.toContain(TEST_BOT_TOKEN);
      expect(await new D1Storage(db).hasDelivery(1, "pre", "telegram")).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("uses a constant number of D1 queries in cron and /api/due even with 100 past reminders", async () => {
    const db = new FakeD1Database();
    const storage = new D1Storage(db);
    const createdIso = "2026-12-01T08:00:00.000Z";
    const pastDueIso = "2026-12-05T10:00:00.000Z";
    const nowIso = "2026-12-10T09:00:00.000Z";
    const clock: Clock = { now: () => new Date(nowIso) };
    const env: WorkerEnv = {
      DB: db,
      API_TOKEN: TEST_TOKEN,
      BOT_TOKEN: TEST_BOT_TOKEN,
      WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      OWNER_TELEGRAM_ID: TEST_OWNER_ID,
    };

    // Seed 100 past reminders with pre + due deliveries already recorded on both channels.
    for (let i = 0; i < 100; i += 1) {
      const created = await storage.createReminder(
        { name: `Past ${String(i + 1)}`, dueAt: pastDueIso, leadMin: 15 },
        createdIso,
      );
      await storage.recordDelivery({
        reminderId: created.id,
        kind: "pre",
        channel: "telegram",
        deliveredAt: "2026-12-05T09:45:00.000Z",
      });
      await storage.recordDelivery({
        reminderId: created.id,
        kind: "due",
        channel: "telegram",
        deliveredAt: pastDueIso,
      });
      await storage.recordDelivery({
        reminderId: created.id,
        kind: "pre",
        channel: "windows",
        deliveredAt: "2026-12-05T09:45:00.000Z",
      });
      await storage.recordDelivery({
        reminderId: created.id,
        kind: "due",
        channel: "windows",
        deliveredAt: pastDueIso,
      });
    }

    // 1) Cron with 100 past reminders -> constant 3 queries (settings, reminders, deliveries).
    const api = new RecordingTelegramApi();
    db.prepareCalls = 0;
    const cronEmpty = await handleWorkerScheduled(env, clock, { api });
    expect(cronEmpty).toEqual({ skipped: false, checked: 0, sent: 0, failed: 0 });
    expect(db.prepareCalls).toBe(3);

    // 2) /api/due with 100 delivered past reminders -> constant 3 queries.
    db.prepareCalls = 0;
    const dueDeliveredRes = await handleWorkerRequest(
      makeRequest("/api/due?channel=windows", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(dueDeliveredRes.status).toBe(200);
    expect(await dueDeliveredRes.json()).toEqual({ ok: true, data: [] });
    expect(db.prepareCalls).toBe(3);

    // 3) Add 1 newly due reminder alongside the 100 past reminders -> constant 3 queries on /api/due, 4 on cron.
    await storage.createReminder(
      { name: "Due now", dueAt: nowIso, leadMin: 0 },
      "2026-12-10T08:00:00.000Z",
    );

    db.prepareCalls = 0;
    const dueOneRes = await handleWorkerRequest(
      makeRequest("/api/due?channel=windows", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(dueOneRes.status).toBe(200);
    const dueOneJson = (await dueOneRes.json()) as Result<DueNotification[]>;
    expect(dueOneJson.ok && dueOneJson.data.map((item) => item.name)).toEqual(["Due now"]);
    expect(db.prepareCalls).toBe(3);

    db.prepareCalls = 0;
    const cronOne = await handleWorkerScheduled(env, clock, { api });
    expect(cronOne).toEqual({ skipped: false, checked: 1, sent: 1, failed: 0 });
    expect(db.prepareCalls).toBe(4);
    expect(db.prepareCalls).toBeLessThan(50);
  });

  it("serves /api/todos CRUD and keeps list query count constant across many lists", async () => {
    const db = new FakeD1Database();
    const env: WorkerEnv = { DB: db, API_TOKEN: TEST_TOKEN };
    const clock = new FakeClock("2026-12-20T09:00:00.000Z");

    // Unauthorized access is blocked before touching D1.
    const unauth = await handleWorkerRequest(makeRequest("/api/todos"), env, clock);
    expect(unauth.status).toBe(401);
    expect(db.prepareCalls).toBe(0);

    // POST /api/todos
    const createRes = await handleWorkerRequest(
      makeRequest("/api/todos", {
        method: "POST",
        token: TEST_TOKEN,
        body: { name: "kharid", dueDate: "2026-12-26", tasks: ["berenj", "rob"] },
      }),
      env,
      clock,
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as Result<{
      id: number;
      items: { id: number; done: boolean }[];
      completedAt: string | null;
    }>;
    expect(created.ok && created.data.id).toBe(1);
    expect(created.ok && created.data.items.map((item) => item.id)).toEqual([1, 2]);

    // GET /api/todos/:id and 404
    const getOk = await handleWorkerRequest(
      makeRequest("/api/todos/1", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(getOk.status).toBe(200);
    const getMissing = await handleWorkerRequest(
      makeRequest("/api/todos/99", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(getMissing.status).toBe(404);
    expect(await getMissing.json()).toEqual({
      ok: false,
      code: "err.todo_not_found",
      params: { id: 99 },
    });

    // PATCH /api/todos/:id (remove task #2, add task -> must get #3, not #2)
    const patchRes = await handleWorkerRequest(
      makeRequest("/api/todos/1", {
        method: "PATCH",
        token: TEST_TOKEN,
        body: { name: "kharid-2", dueDate: null, removeItemIds: [2], addTasks: ["nokhod"] },
      }),
      env,
      clock,
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as Result<{
      name: string;
      dueDate: string | null;
      items: { id: number; text: string }[];
    }>;
    expect(patched.ok && patched.data.name).toBe("kharid-2");
    expect(patched.ok && patched.data.dueDate).toBeNull();
    expect(patched.ok && patched.data.items.map((i) => i.id)).toEqual([1, 3]);

    // PATCH /api/todos/:id/items/:itemId
    const done1 = await handleWorkerRequest(
      makeRequest("/api/todos/1/items/1", {
        method: "PATCH",
        token: TEST_TOKEN,
        body: { done: true },
      }),
      env,
      clock,
    );
    expect(done1.status).toBe(200);
    const done3 = await handleWorkerRequest(
      makeRequest("/api/todos/1/items/3", {
        method: "PATCH",
        token: TEST_TOKEN,
        body: { done: true },
      }),
      env,
      clock,
    );
    const doneJson = (await done3.json()) as Result<{ completedAt: string | null }>;
    expect(doneJson.ok && doneJson.data.completedAt).toBe("2026-12-20T09:00:00.000Z");

    // Seed 25 more lists and verify GET /api/todos uses strictly 2 D1 queries.
    const storage = new D1Storage(db);
    for (let i = 0; i < 25; i += 1) {
      await storage.createTodoList(
        { name: `list-${String(i)}`, tasks: ["a", "b"] },
        "2026-12-20T09:00:00.000Z",
      );
    }
    db.prepareCalls = 0;
    const listRes = await handleWorkerRequest(
      makeRequest("/api/todos", { token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(listRes.status).toBe(200);
    expect(db.prepareCalls).toBe(2);

    // DELETE /api/todos/:id and DELETE /api/todos
    const delOne = await handleWorkerRequest(
      makeRequest("/api/todos/1", { method: "DELETE", token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(delOne.status).toBe(200);
    const delAll = await handleWorkerRequest(
      makeRequest("/api/todos", { method: "DELETE", token: TEST_TOKEN }),
      env,
      clock,
    );
    expect(delAll.status).toBe(200);
    expect(await delAll.json()).toEqual({ ok: true, data: 25 });
  });
});
