import { describe, expect, it } from "vitest";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
  WorkerEnv,
} from "./d1Types.js";
import worker, { handleDailyCleanup } from "./index.js";
import { D1Storage } from "./storage/d1.js";

const RESET_SQL =
  "DELETE FROM sqlite_sequence WHERE name = 'reminders' AND NOT EXISTS (SELECT 1 FROM reminders)";

interface RecordedStatement {
  sql: string;
  params: unknown[];
}

class RecordingD1 implements D1DatabaseLike {
  readonly statements: RecordedStatement[] = [];

  constructor(private readonly changesFor: (sql: string) => number = () => 0) {}

  prepare(query: string): D1PreparedStatementLike {
    const record: RecordedStatement = { sql: query.replace(/\s+/g, " ").trim(), params: [] };
    this.statements.push(record);
    const stmt: D1PreparedStatementLike = {
      bind: (...values: unknown[]): D1PreparedStatementLike => {
        record.params.push(...values);
        return stmt;
      },
      first: <T = Record<string, unknown>>(): Promise<T | null> => Promise.resolve(null),
      all: <T = Record<string, unknown>>(): Promise<D1ResultLike<T>> =>
        Promise.resolve({ results: [], success: true, meta: {} }),
      run: (): Promise<D1ResultLike> =>
        Promise.resolve({
          results: [],
          success: true,
          meta: { changes: this.changesFor(record.sql) },
        }),
    };
    return stmt;
  }
}

const clockAt = (iso: string) => ({ now: () => new Date(iso) });

describe("D1 numbering reset and daily cleanup", () => {
  it("restarts numbering after deleteAllReminders", async () => {
    const db = new RecordingD1((sql) => (sql.startsWith("DELETE FROM reminders") ? 2 : 0));
    expect(await new D1Storage(db).deleteAllReminders()).toBe(2);
    expect(db.statements.map((item) => item.sql)).toEqual([
      "DELETE FROM reminders",
      "DELETE FROM deliveries",
      RESET_SQL,
    ]);
  });

  it("resets numbering only when a reminder was actually deleted", async () => {
    const deletedDb = new RecordingD1((sql) => (sql.startsWith("DELETE FROM reminders") ? 1 : 0));
    expect(await new D1Storage(deletedDb).deleteReminder(5)).toBe(true);
    expect(deletedDb.statements.map((item) => item.sql)).toEqual([
      "DELETE FROM reminders WHERE id = ?",
      "DELETE FROM deliveries WHERE reminder_id = ?",
      RESET_SQL,
    ]);

    const missingDb = new RecordingD1();
    expect(await new D1Storage(missingDb).deleteReminder(5)).toBe(false);
    expect(missingDb.statements.map((item) => item.sql)).toEqual([
      "DELETE FROM reminders WHERE id = ?",
    ]);
  });

  it("deletes reminders older than 7 days with a constant number of queries", async () => {
    const db = new RecordingD1((sql) =>
      sql.startsWith("DELETE FROM reminders WHERE due_at < ?") ? 3 : 0,
    );
    const removed = await handleDailyCleanup(
      { DB: db, API_TOKEN: "t" },
      clockAt("2026-12-20T09:00:00.000Z"),
    );
    expect(removed).toBe(3);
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
          const sql = query.replace(/\s+/g, " ").trim();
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
  });

  it("runs the cleanup only for the daily cron expression", async () => {
    const ctx = { waitUntil: () => undefined };

    const dailyDb = new RecordingD1();
    const dailyEnv: WorkerEnv = { DB: dailyDb, API_TOKEN: "t" };
    await worker.scheduled(
      { scheduledTime: Date.parse("2026-12-20T03:00:00.000Z"), cron: "0 3 * * *" },
      dailyEnv,
      ctx,
    );
    expect(
      dailyDb.statements.some((item) =>
        item.sql.startsWith("DELETE FROM reminders WHERE due_at < ?"),
      ),
    ).toBe(true);

    const minuteDb = new RecordingD1();
    const minuteEnv: WorkerEnv = { DB: minuteDb, API_TOKEN: "t" };
    await worker.scheduled(
      { scheduledTime: Date.parse("2026-12-20T03:01:00.000Z"), cron: "* * * * *" },
      minuteEnv,
      ctx,
    );
    expect(minuteDb.statements).toHaveLength(0);
  });
});
