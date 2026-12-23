import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Clock } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { runCli } from "../cliRunner.js";
import {
  FileConfigStore,
  InMemoryConfigStore,
  normalizeApiUrl,
  resolveRemoteConnection,
} from "../config.js";
import type { CliIo } from "../io.js";
import {
  RemoteApiClient,
  RemoteApiError,
  RemoteReminderService,
  RemoteTodoService,
  RemoteStorage,
  type FetchLike,
} from "./client.js";

class FakeClock implements Clock {
  constructor(private readonly iso = "2026-12-10T09:00:00.000Z") {}

  now(): Date {
    return new Date(this.iso);
  }
}

class FakeCliIo implements CliIo {
  readonly lines: string[] = [];
  private readonly inputs: (string | null)[];

  constructor(inputs: readonly (string | null)[]) {
    this.inputs = [...inputs];
  }

  print(line: string): void {
    this.lines.push(line);
  }

  ask(_prompt: string): Promise<string | null> {
    const next = this.inputs.shift();
    return Promise.resolve(next === undefined ? null : next);
  }
}

describe("CLI remote config & URL helpers", () => {
  it("normalizes HTTP/HTTPS URLs and rejects invalid schemes", () => {
    expect(normalizeApiUrl("https://niloofar.example.workers.dev/")).toBe(
      "https://niloofar.example.workers.dev",
    );
    expect(normalizeApiUrl("http://127.0.0.1:8787///")).toBe("http://127.0.0.1:8787");
    expect(normalizeApiUrl("ftp://example.com")).toBeNull();
    expect(normalizeApiUrl("not-a-url")).toBeNull();
  });

  it("prefers environment overrides over saved config and persists apiUrl/apiToken", async () => {
    const resolved = resolveRemoteConnection(
      { langCli: "fgl", apiUrl: "https://saved.example", apiToken: "saved-token" },
      { NILOOFAR_API_URL: "http://127.0.0.1:8787/", NILOOFAR_API_TOKEN: "env-token" },
    );
    expect(resolved).toEqual({
      apiUrl: "http://127.0.0.1:8787",
      apiToken: "env-token",
    });

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "niloofar-cfg-"));
    try {
      const store = new FileConfigStore(path.join(tmpDir, "config.json"));
      await store.save({
        langCli: "fgl",
        apiUrl: "https://niloofar.example.workers.dev",
        apiToken: "secret-tok",
      });
      expect(await store.load()).toEqual({
        langCli: "fgl",
        apiUrl: "https://niloofar.example.workers.dev",
        apiToken: "secret-tok",
      });
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("RemoteReminderService & RemoteStorage", () => {
  it("sends Bearer token, maps CRUD payloads, and propagates API errors", async () => {
    const calls: { url: string; method: string; auth: string | null; body?: string }[] = [];
    const sampleReminder = {
      id: 1,
      name: "azmon fizik",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 15,
      createdAt: "2026-12-10T09:00:00.000Z",
      updatedAt: "2026-12-10T09:00:00.000Z",
    };

    const fetchMock: FetchLike = (url, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("authorization"),
        ...(typeof init?.body === "string" ? { body: init.body } : {}),
      });

      if (url.endsWith("/api/reminders") && init?.method === "POST") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: sampleReminder }), { status: 201 }),
        );
      }
      if (url.endsWith("/api/reminders") && init?.method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: [sampleReminder] }), { status: 200 }),
        );
      }
      if (url.endsWith("/api/reminders/1") && init?.method === "PATCH") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: { ...sampleReminder, name: "renamed" } }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith("/api/reminders/99") && init?.method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: false, code: "err.not_found", params: { id: 99 } }), {
            status: 404,
          }),
        );
      }
      if (url.endsWith("/api/reminders/1") && init?.method === "DELETE") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: null }), { status: 200 }),
        );
      }
      if (url.endsWith("/api/reminders") && init?.method === "DELETE") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: 2 }), { status: 200 }),
        );
      }
      if (url.endsWith("/api/settings") && init?.method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: { pre: "15" } }), { status: 200 }),
        );
      }
      if (url.endsWith("/api/settings/pre") && init?.method === "PUT") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: { key: "pre", value: "20" } }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: false, code: "err.unexpected" }), { status: 500 }),
      );
    };

    const client = new RemoteApiClient({
      baseUrl: "https://worker.example/",
      token: "my-secret",
      fetchImpl: fetchMock,
    });
    const service = new RemoteReminderService(client);
    const storage = new RemoteStorage(client);

    const created = await service.create({
      name: "azmon fizik",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 15,
    });
    expect(created).toEqual({ ok: true, data: sampleReminder });
    expect(await service.list()).toEqual({ ok: true, data: [sampleReminder] });
    expect(await service.update(1, { name: "renamed" })).toEqual({
      ok: true,
      data: { ...sampleReminder, name: "renamed" },
    });
    expect(await service.get(99)).toEqual({
      ok: false,
      code: "err.not_found",
      params: { id: 99 },
    });
    expect(await service.delete(1)).toEqual({ ok: true, data: undefined });
    expect(await service.deleteAll()).toEqual({ ok: true, data: 2 });

    expect(await storage.getAllSettings()).toEqual({ pre: "15" });
    await storage.setSetting("pre", "20");

    expect(calls.every((call) => call.auth === "Bearer my-secret")).toBe(true);
    expect(calls[0]?.url).toBe("https://worker.example/api/reminders");
  });

  it("maps 401 and network exceptions cleanly", async () => {
    const unauthorizedClient = new RemoteApiClient({
      baseUrl: "https://worker.example",
      token: "bad",
      fetchImpl: () =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: false, code: "err.unauthorized" }), { status: 401 }),
        ),
    });
    const service401 = new RemoteReminderService(unauthorizedClient);
    expect(await service401.list()).toEqual({ ok: false, code: "err.unauthorized" });

    const storage401 = new RemoteStorage(unauthorizedClient);
    await expect(storage401.getAllSettings()).rejects.toBeInstanceOf(RemoteApiError);

    const offlineClient = new RemoteApiClient({
      baseUrl: "https://worker.example",
      token: "tok",
      fetchImpl: () => Promise.reject(new Error("connect ECONNREFUSED")),
    });
    const serviceOffline = new RemoteReminderService(offlineClient);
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
        seen.push(`${init?.method ?? "GET"} ${url}`);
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
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: 1 }), { status: 200 }),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ ok: false, code: "err.todo_not_found", params: { id: 9 } }),
            {
              status: 404,
            },
          ),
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
});

describe("runCli config and remote mode", () => {
  it("handles config set/show without leaking raw apiToken", async () => {
    const store = new InMemoryConfigStore({ langCli: "en" });
    const out: string[] = [];
    const errOut: string[] = [];

    const code1 = await runCli(["config", "set", "api-url", "http://127.0.0.1:8787/"], {
      configStore: store,
      env: {},
      stdout: (l) => out.push(l),
      stderr: (l) => errOut.push(l),
    });
    expect(code1).toBe(0);

    const code2 = await runCli(["config", "set", "api-token", "top-secret-value"], {
      configStore: store,
      env: {},
      stdout: (l) => out.push(l),
      stderr: (l) => errOut.push(l),
    });
    expect(code2).toBe(0);

    const code3 = await runCli(["config", "show"], {
      configStore: store,
      env: {},
      stdout: (l) => out.push(l),
      stderr: (l) => errOut.push(l),
    });
    expect(code3).toBe(0);
    expect(errOut).toEqual([]);
    const combined = out.join("\n");
    expect(combined).toContain("http://127.0.0.1:8787");
    expect(combined).toContain("(set, hidden)");
    expect(combined).not.toContain("top-secret-value");
  });

  it("fails cleanly when remote config is missing and runs REPL against remote fetch when configured", async () => {
    const emptyStore = new InMemoryConfigStore({ langCli: "fgl" });
    const errLines: string[] = [];
    const missingCode = await runCli([], {
      configStore: emptyStore,
      env: {},
      stderr: (l) => errLines.push(l),
    });
    expect(missingCode).toBe(1);
    expect(errLines.join("\n")).toContain("Server-e remote tanzim nashode");

    const configuredStore = new InMemoryConfigStore({
      langCli: "fgl",
      apiUrl: "http://127.0.0.1:8787",
      apiToken: "dev-token",
    });
    const io = new FakeCliIo(["/list rem", "/exit"]);
    const remoteCode = await runCli([], {
      configStore: configuredStore,
      env: {},
      clock: new FakeClock(),
      ioFactory: () => io,
      fetchImpl: (url, init) => {
        if (url.endsWith("/api/settings/lang.cli") && init?.method === "GET") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: "fgl" }), { status: 200 }),
          );
        }
        if (url.endsWith("/api/reminders") && init?.method === "GET") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }),
        );
      },
    });
    expect(remoteCode).toBe(0);
    expect(io.lines.join("\n")).toContain("Salam! Man Niloofar hastam.");
    expect(io.lines.join("\n")).toContain("Hich yaadavar-e baz-i nist.");
  });
});
