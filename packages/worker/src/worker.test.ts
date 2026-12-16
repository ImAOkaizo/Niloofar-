import type { Clock, Reminder, Result } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { authorizeBearerRequest, constantTimeEqual } from "./auth.js";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
  WorkerEnv,
} from "./d1Types.js";
import worker, { handleWorkerRequest } from "./index.js";
import { D1Storage } from "./storage/d1.js";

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
class FakeD1Database implements D1DatabaseLike {
  prepareCalls = 0;
  private nextId = 1;
  private readonly reminders = new Map<number, ReminderRow>();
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

    if (normalized === "SELECT chat_id, state, expires_at FROM sessions WHERE chat_id = ?") {
      const found = this.sessions.get(String(params[0]));
      return found === undefined ? null : { ...found };
    }

    throw new Error(`Unsupported first() SQL: ${normalized}`);
  }

  private executeAll<T>(sql: string, _params: readonly unknown[]): D1ResultLike<T> {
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
    expect(third.id).toBe(3);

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

    // Next created reminder receives ID 2 (IDs are never reused).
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
      expect(afterAllJson.data.id).toBe(2);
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
      worker.scheduled(
        { scheduledTime: Date.now(), cron: "* * * * *" },
        env,
        { waitUntil: () => undefined },
      ),
    ).resolves.toBeUndefined();
  });
});
