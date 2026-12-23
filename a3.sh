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
  loadAndPatch("packages/worker/src/telegram/telegram.test.ts", [
    {
      label: "spiedStorage todo methods",
      expected: `      deleteRemindersDueBefore: (cutoffIso) => storage.deleteRemindersDueBefore(cutoffIso),
      getSetting: (key) => storage.getSetting(key),`,
      replacement: `      deleteRemindersDueBefore: (cutoffIso) => storage.deleteRemindersDueBefore(cutoffIso),
      createTodoList: (input, nowIso) => storage.createTodoList(input, nowIso),
      listTodoLists: () => storage.listTodoLists(),
      getTodoList: (id) => storage.getTodoList(id),
      updateTodoList: (id, patch, nowIso) => storage.updateTodoList(id, patch, nowIso),
      setTodoItemDone: (listId, itemId, done, completedAt, nowIso) =>
        storage.setTodoItemDone(listId, itemId, done, completedAt, nowIso),
      deleteTodoList: (id) => storage.deleteTodoList(id),
      deleteAllTodoLists: () => storage.deleteAllTodoLists(),
      deleteCompletedTodoListsBefore: (cutoffIso) =>
        storage.deleteCompletedTodoListsBefore(cutoffIso),
      getSetting: (key) => storage.getSetting(key),`,
    },
  ]),
  loadAndPatch("packages/worker/src/cleanup.test.ts", [
    {
      label: "update daily cleanup expectations for todo cleanup",
      expected: `    expect(removed).toBe(3);
    expect(db.statements).toHaveLength(3);
    expect(db.statements[0]?.params).toEqual(["2026-12-13T09:00:00.000Z"]);
    expect(db.statements[1]?.params).toEqual(["2026-12-13T09:00:00.000Z"]);
    expect(db.statements[2]?.sql).toBe(RESET_SQL);
  });

  it("does not reset numbering when the cleanup deleted nothing", async () => {
    const db = new RecordingD1();
    const removed = await handleDailyCleanup(
      { DB: db, API_TOKEN: "t" },
      clockAt("2026-12-20T09:00:00.000Z"),
    );
    expect(removed).toBe(0);
    expect(db.statements).toHaveLength(2);
  });`,
      replacement: `    expect(removed).toBe(3);
    expect(db.statements).toHaveLength(5);
    expect(db.statements[0]?.params).toEqual(["2026-12-13T09:00:00.000Z"]);
    expect(db.statements[1]?.params).toEqual(["2026-12-13T09:00:00.000Z"]);
    expect(db.statements[2]?.sql).toBe(RESET_SQL);
    expect(db.statements[3]?.params).toEqual(["2026-12-13T09:00:00.000Z"]);
    expect(db.statements[4]?.params).toEqual(["2026-12-13T09:00:00.000Z"]);
  });

  it("does not reset numbering when the cleanup deleted nothing", async () => {
    const db = new RecordingD1();
    const removed = await handleDailyCleanup(
      { DB: db, API_TOKEN: "t" },
      clockAt("2026-12-20T09:00:00.000Z"),
    );
    expect(removed).toBe(0);
    expect(db.statements).toHaveLength(4);
  });

  it("resets todo list numbering only when todo cleanup deletes rows", async () => {
    const db = new RecordingD1((sql) =>
      sql.startsWith("DELETE FROM todo_lists WHERE completed_at IS NOT NULL") ? 2 : 0,
    );
    expect(await new D1Storage(db).deleteCompletedTodoListsBefore("2026-12-13T09:00:00.000Z")).toBe(
      2,
    );
    expect(db.statements.map((item) => item.sql)).toEqual([
      "DELETE FROM todo_items WHERE list_id IN (SELECT id FROM todo_lists WHERE completed_at IS NOT NULL AND completed_at < ?)",
      "DELETE FROM todo_lists WHERE completed_at IS NOT NULL AND completed_at < ?",
      "DELETE FROM sqlite_sequence WHERE name = 'todo_lists' AND NOT EXISTS (SELECT 1 FROM todo_lists)",
    ]);
  });

  it("isolates reminder cleanup and todo cleanup failures from each other", async () => {
    const errSpy = { messages: [] as string[] };
    const origError = console.error;
    console.error = (msg: unknown) => {
      errSpy.messages.push(String(msg));
    };
    try {
      const failReminderDb: D1DatabaseLike = {
        prepare(query: string): D1PreparedStatementLike {
          const sql = query.replace(/\\s+/g, " ").trim();
          const stmt: D1PreparedStatementLike = {
            bind: () => stmt,
            first: () => Promise.resolve(null),
            all: () => Promise.resolve({ results: [], success: true, meta: {} }),
            run: () => {
              if (sql.includes("deliveries")) {
                return Promise.reject(new Error("reminder boom"));
              }
              return Promise.resolve({
                results: [],
                success: true,
                meta: {
                  changes: sql.startsWith("DELETE FROM todo_lists WHERE completed_at") ? 1 : 0,
                },
              });
            },
          };
          return stmt;
        },
      };
      const removed = await handleDailyCleanup(
        { DB: failReminderDb, API_TOKEN: "t" },
        clockAt("2026-12-20T09:00:00.000Z"),
      );
      expect(removed).toBe(1);
      expect(errSpy.messages.some((m) => m.includes("Daily reminder cleanup failed"))).toBe(true);
    } finally {
      console.error = origError;
    }
  });`,
    },
  ]),
  loadAndPatch("packages/worker/src/worker.test.ts", [
    {
      label: "FakeD1Database todo state",
      expected: `class FakeD1Database implements D1DatabaseLike {
  prepareCalls = 0;
  private nextId = 1;
  private readonly reminders = new Map<number, ReminderRow>();
  private readonly settings = new Map<string, string>();
  private readonly deliveries = new Map<string, DeliveryRow>();
  private readonly sessions = new Map<string, SessionRow>();`,
      replacement: `interface FakeTodoListRow {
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
  private readonly sessions = new Map<string, SessionRow>();`,
    },
    {
      label: "FakeD1Database executeFirst todo queries",
      expected: `    if (normalized === "SELECT chat_id, state, expires_at FROM sessions WHERE chat_id = ?") {
      const found = this.sessions.get(String(params[0]));
      return found === undefined ? null : { ...found };
    }`,
      replacement: `    if (normalized.startsWith("INSERT INTO todo_lists")) {
      const id = this.nextTodoListId++;
      const row: FakeTodoListRow = {
        id,
        name: String(params[0]),
        due_date: params[1] === null || params[1] === undefined ? null : String(params[1]),
        next_item_id: Number(params[2]),
        completed_at: params[3] === null || params[3] === undefined ? null : String(params[3]),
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
      const match = /^UPDATE todo_lists SET (.+) WHERE id = \\? RETURNING/.exec(normalized);
      if (match === null || match[1] === undefined) {
        throw new Error(\`Unsupported UPDATE todo_lists query: \${normalized}\`);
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
            updated.due_date = val === null || val === undefined ? null : String(val);
          } else if (assignment === "completed_at = ?") {
            updated.completed_at = val === null || val === undefined ? null : String(val);
          } else if (assignment === "next_item_id = next_item_id + ?") {
            updated.next_item_id += Number(val);
          } else if (assignment === "updated_at = ?") {
            updated.updated_at = String(val);
          } else {
            throw new Error(\`Unsupported todo_lists column: \${assignment}\`);
          }
        });
      this.todoLists.set(id, updated);
      return { ...updated };
    }

    if (normalized === "SELECT chat_id, state, expires_at FROM sessions WHERE chat_id = ?") {
      const found = this.sessions.get(String(params[0]));
      return found === undefined ? null : { ...found };
    }`,
    },
    {
      label: "FakeD1Database executeAll todo queries",
      expected: `    if (normalized === "SELECT reminder_id, kind, channel, delivered_at FROM deliveries") {
      const results = [...this.deliveries.values()].map((row) => ({ ...row }) as unknown as T);
      return { results, success: true, meta: {} };
    }`,
      replacement: `    if (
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
    }`,
    },
    {
      label: "FakeD1Database executeRun todo queries",
      expected: `    if (
      normalized ===
      "DELETE FROM sqlite_sequence WHERE name = 'reminders' AND NOT EXISTS (SELECT 1 FROM reminders)"
    ) {
      if (this.reminders.size === 0) {
        this.nextId = 1;
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }`,
      replacement: `    if (
      normalized.startsWith(
        "INSERT INTO todo_items (list_id, id, text, done, created_at, updated_at) VALUES ",
      )
    ) {
      for (let i = 0; i < params.length; i += 6) {
        const listId = Number(params[i]);
        const id = Number(params[i + 1]);
        this.todoItems.set(\`\${String(listId)}:\${String(id)}\`, {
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
        if (this.todoItems.delete(\`\${String(listId)}:\${String(Number(rawId))}\`)) {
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
      normalized ===
      "UPDATE todo_items SET done = ?, updated_at = ? WHERE list_id = ? AND id = ?"
    ) {
      const key = \`\${String(Number(params[2]))}:\${String(Number(params[3]))}\`;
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
      existing.completed_at = params[0] === null || params[0] === undefined ? null : String(params[0]);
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
    }`,
    },
    {
      label: "/api/todos route and constant-query tests",
      expected: `    expect(db.prepareCalls).toBe(4);
    expect(db.prepareCalls).toBeLessThan(50);
  });
});`,
      replacement: `    expect(db.prepareCalls).toBe(4);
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
    const getOk = await handleWorkerRequest(makeRequest("/api/todos/1", { token: TEST_TOKEN }), env, clock);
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
      await storage.createTodoList({ name: \`list-\${String(i)}\`, tasks: ["a", "b"] }, "2026-12-20T09:00:00.000Z");
    }
    db.prepareCalls = 0;
    const listRes = await handleWorkerRequest(makeRequest("/api/todos", { token: TEST_TOKEN }), env, clock);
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
});`,
    },
  ]),
  loadAndPatch("packages/cli/src/remote/client.test.ts", [
    {
      label: "import RemoteTodoService",
      expected: `  RemoteReminderService,
  RemoteStorage,`,
      replacement: `  RemoteReminderService,
  RemoteTodoService,
  RemoteStorage,`,
    },
    {
      label: "RemoteTodoService and server-only rejection tests",
      expected: `    const serviceOffline = new RemoteReminderService(offlineClient);
    expect(await serviceOffline.list()).toEqual({ ok: false, code: "err.network" });
  });
});`,
      replacement: `    const serviceOffline = new RemoteReminderService(offlineClient);
    expect(await serviceOffline.list()).toEqual({ ok: false, code: "err.network" });
  });

  it("calls /api/todos routes and rejects server-only todo cleanup in RemoteStorage", async () => {
    const sampleList = {
      id: 1,
      name: "kharid",
      dueDate: "2026-12-26",
      completedAt: null,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
      items: [
        {
          id: 1,
          listId: 1,
          text: "berenj",
          done: false,
          createdAt: "2026-12-20T09:00:00.000Z",
          updatedAt: "2026-12-20T09:00:00.000Z",
        },
      ],
    };
    const seen: string[] = [];
    const client = new RemoteApiClient({
      baseUrl: "https://worker.example",
      token: "tok",
      fetchImpl: (url, init) => {
        seen.push(\`\${init?.method ?? "GET"} \${url}\`);
        if (url.endsWith("/api/todos/1/items/1") && init?.method === "PATCH") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: sampleList }), { status: 200 }),
          );
        }
        if (url.endsWith("/api/todos") && init?.method === "GET") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: [sampleList] }), { status: 200 }),
          );
        }
        if (url.endsWith("/api/todos") && init?.method === "POST") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: sampleList }), { status: 201 }),
          );
        }
        if (url.endsWith("/api/todos/1") && init?.method === "PATCH") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: sampleList }), { status: 200 }),
          );
        }
        if (url.endsWith("/api/todos/1") && init?.method === "DELETE") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: null }), { status: 200 }),
          );
        }
        if (url.endsWith("/api/todos") && init?.method === "DELETE") {
          return Promise.resolve(new Response(JSON.stringify({ ok: true, data: 1 }), { status: 200 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: false, code: "err.todo_not_found", params: { id: 9 } }), {
            status: 404,
          }),
        );
      },
    });

    const todoService = new RemoteTodoService(client);
    const storage = new RemoteStorage(client);
    expect(await todoService.create({ name: "kharid", tasks: ["berenj"] })).toEqual({
      ok: true,
      data: sampleList,
    });
    expect(await todoService.list()).toEqual({ ok: true, data: [sampleList] });
    expect(await todoService.update(1, { name: "kharid" })).toEqual({ ok: true, data: sampleList });
    expect(await todoService.setItemDone(1, 1, true)).toEqual({ ok: true, data: sampleList });
    expect(await todoService.get(9)).toEqual({
      ok: false,
      code: "err.todo_not_found",
      params: { id: 9 },
    });
    expect(await todoService.delete(1)).toEqual({ ok: true, data: undefined });
    expect(await todoService.deleteAll()).toEqual({ ok: true, data: 1 });
    await expect(
      storage.deleteCompletedTodoListsBefore("2026-12-13T09:00:00.000Z"),
    ).rejects.toThrow("deleteCompletedTodoListsBefore");
    expect(seen).toContain("PATCH https://worker.example/api/todos/1/items/1");
  });
});`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF