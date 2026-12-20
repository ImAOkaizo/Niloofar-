import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  acknowledgeDeliveries,
  findDueNotifications,
  InMemoryStorage,
  type Clock,
  type DeliveryAckItem,
  type DueNotification,
  err,
  ok,
  type Result,
} from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { runCli } from "../cliRunner.js";
import { InMemoryConfigStore } from "../config.js";
import { RemoteApiClient, type FetchLike } from "../remote/client.js";
import { FileDaemonLogger, sanitizeDaemonLogText } from "./logger.js";
import type { ToastNotifier } from "./notifier.js";
import { NotificationDaemon, type DaemonApiClient } from "./runner.js";
import {
  buildDaemonTaskCommand,
  buildDaemonTaskXml,
  buildHiddenLauncherScript,
  installDaemonTask,
  isAccessDeniedError,
  resolveTsxImportUrl,
  uninstallDaemonTask,
} from "./scheduler.js";

class MutableClock implements Clock {
  constructor(private currentMs: number) {}

  now(): Date {
    return new Date(this.currentMs);
  }

  advanceMs(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}

class FakeToastNotifier implements ToastNotifier {
  readonly calls: { title: string; message: string }[] = [];
  failNext = false;

  notify(title: string, message: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("toast failed"));
    }
    this.calls.push({ title, message });
    return Promise.resolve();
  }
}

function createCoreBackedDaemonApi(storage: InMemoryStorage, clock: Clock): DaemonApiClient {
  return {
    async fetchDue(channel): Promise<Result<DueNotification[]>> {
      const items = await findDueNotifications(storage, clock, channel);
      return ok(items);
    },
    async ackDeliveries(
      items: readonly DeliveryAckItem[],
    ): Promise<Result<{ acknowledged: number }>> {
      const acknowledged = await acknowledgeDeliveries(storage, clock, items);
      return ok({ acknowledged });
    },
  };
}

describe("NotificationDaemon", () => {
  it("delivers pre then due on 30s ticks for a 2-minute-ahead reminder without duplicates", async () => {
    const t0 = Date.parse("2026-12-10T09:00:00.000Z");
    const clock = new MutableClock(t0);
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.cli", "en");
    await storage.setSetting("calendar", "gregorian");
    await storage.setSetting("tz", "UTC");
    await storage.setSetting("channels", "windows");
    await storage.createReminder(
      {
        name: "Standup",
        dueAt: new Date(t0 + 2 * 60_000).toISOString(),
        leadMin: 1,
      },
      clock.now().toISOString(),
    );

    const notifier = new FakeToastNotifier();
    const daemon = new NotificationDaemon({
      apiClient: createCoreBackedDaemonApi(storage, clock),
      storage,
      configStore: new InMemoryConfigStore({ langCli: "en" }),
      notifier,
      clock,
    });

    expect(await daemon.pollOnce(false)).toEqual({ fetched: 0, toasted: 0, acked: 0 });
    expect(notifier.calls).toHaveLength(0);

    clock.advanceMs(60_000);
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 1, toasted: 1, acked: 1 });
    expect(notifier.calls[0]?.message).toContain('Reminder "Standup" in 1 minutes');

    clock.advanceMs(15_000);
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 0, toasted: 0, acked: 0 });
    expect(notifier.calls).toHaveLength(1);

    clock.advanceMs(45_000);
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 1, toasted: 1, acked: 1 });
    expect(notifier.calls[1]?.message).toContain("Reminder: Standup");

    clock.advanceMs(30_000);
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 0, toasted: 0, acked: 0 });
    expect(notifier.calls).toHaveLength(2);
  });

  it("shows single missed toast on startup when 1 reminder is overdue and acks both pre and due", async () => {
    const tCreated = Date.parse("2026-12-10T08:00:00.000Z");
    const clock = new MutableClock(tCreated);
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.cli", "en");
    await storage.setSetting("calendar", "gregorian");
    await storage.setSetting("tz", "UTC");
    await storage.setSetting("channels", "windows");
    await storage.createReminder(
      {
        name: "Pay bills",
        dueAt: new Date(tCreated + 30 * 60_000).toISOString(),
        leadMin: 10,
      },
      clock.now().toISOString(),
    );

    clock.advanceMs(40 * 60_000);
    const notifier = new FakeToastNotifier();
    const daemon = new NotificationDaemon({
      apiClient: createCoreBackedDaemonApi(storage, clock),
      storage,
      configStore: new InMemoryConfigStore({ langCli: "en" }),
      notifier,
      clock,
    });

    const summary = await daemon.pollOnce(true);
    expect(summary).toEqual({ fetched: 2, toasted: 1, acked: 2 });
    expect(notifier.calls).toHaveLength(1);
    expect(notifier.calls[0]?.message).toContain("Missed reminder: Pay bills");
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 0, toasted: 0, acked: 0 });
  });

  it("groups multiple overdue reminders into one startup toast and acks all items", async () => {
    const tCreated = Date.parse("2026-12-10T08:00:00.000Z");
    const clock = new MutableClock(tCreated);
    const storage = new InMemoryStorage();
    await storage.setSetting("lang.cli", "en");
    await storage.setSetting("calendar", "gregorian");
    await storage.setSetting("tz", "UTC");
    await storage.setSetting("channels", "both");

    await storage.createReminder(
      {
        name: "Dentist",
        dueAt: new Date(tCreated + 20 * 60_000).toISOString(),
        leadMin: 10,
      },
      clock.now().toISOString(),
    );
    await storage.createReminder(
      {
        name: "Call mom",
        dueAt: new Date(tCreated + 30 * 60_000).toISOString(),
        leadMin: 0,
      },
      clock.now().toISOString(),
    );

    clock.advanceMs(45 * 60_000);
    const notifier = new FakeToastNotifier();
    const daemon = new NotificationDaemon({
      apiClient: createCoreBackedDaemonApi(storage, clock),
      storage,
      configStore: new InMemoryConfigStore({ langCli: "en" }),
      notifier,
      clock,
    });

    const summary = await daemon.pollOnce(true);
    expect(summary).toEqual({ fetched: 3, toasted: 1, acked: 3 });
    expect(notifier.calls).toHaveLength(1);
    expect(notifier.calls[0]?.message).toContain("You have 2 missed reminders.");
    expect(notifier.calls[0]?.message).toContain("Dentist");
    expect(notifier.calls[0]?.message).toContain("Call mom");
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 0, toasted: 0, acked: 0 });
  });

  it("skips polling when windows channel is disabled and retries unacked items if toast fails", async () => {
    const t0 = Date.parse("2026-12-10T09:00:00.000Z");
    const clock = new MutableClock(t0);
    const storage = new InMemoryStorage();
    await storage.setSetting("channels", "telegram");

    let fetchCalls = 0;
    const apiClient: DaemonApiClient = {
      async fetchDue(channel): Promise<Result<DueNotification[]>> {
        fetchCalls += 1;
        return ok(await findDueNotifications(storage, clock, channel));
      },
      async ackDeliveries(items): Promise<Result<{ acknowledged: number }>> {
        return ok({ acknowledged: await acknowledgeDeliveries(storage, clock, items) });
      },
    };

    const notifier = new FakeToastNotifier();
    const errors: string[] = [];
    const daemon = new NotificationDaemon({
      apiClient,
      storage,
      configStore: new InMemoryConfigStore({ langCli: "en" }),
      notifier,
      clock,
      onError: (msg) => errors.push(msg),
    });

    expect(await daemon.pollOnce(false)).toEqual({ fetched: 0, toasted: 0, acked: 0 });
    expect(fetchCalls).toBe(0);

    await storage.setSetting("channels", "windows");
    await storage.createReminder(
      {
        name: "Retry me",
        dueAt: new Date(t0 + 60_000).toISOString(),
        leadMin: 0,
      },
      clock.now().toISOString(),
    );
    clock.advanceMs(60_000);

    notifier.failNext = true;
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 1, toasted: 0, acked: 0 });
    expect(errors).toHaveLength(1);
    expect(await daemon.pollOnce(false)).toEqual({ fetched: 1, toasted: 1, acked: 1 });
  });

  it("reports sanitized error code when fetchDue fails without leaking secrets", async () => {
    const clock = new MutableClock(Date.parse("2026-12-10T09:00:00.000Z"));
    const storage = new InMemoryStorage();
    const errors: string[] = [];

    const daemon = new NotificationDaemon({
      apiClient: {
        fetchDue: () => Promise.resolve(err("err.unauthorized")),
        ackDeliveries: () => Promise.resolve(ok({ acknowledged: 0 })),
      },
      storage,
      configStore: new InMemoryConfigStore({ langCli: "en", apiToken: "top-secret-token" }),
      notifier: new FakeToastNotifier(),
      clock,
      onError: (msg) => errors.push(msg),
    });

    await daemon.pollOnce(false);
    expect(errors).toEqual(["Daemon poll error (err.unauthorized); retrying on next tick."]);
    expect(errors.join("\n")).not.toContain("top-secret-token");
  });
});

describe("RemoteApiClient due/ack endpoints", () => {
  it("calls GET /api/due and POST /api/ack with Bearer auth", async () => {
    const requests: { url: string; method: string; auth: string | null; body?: string }[] = [];
    const sampleDue: DueNotification = {
      reminderId: 1,
      name: "Tea",
      dueAt: "2026-12-10T10:00:00.000Z",
      scheduledAt: "2026-12-10T09:55:00.000Z",
      kind: "pre",
      channel: "windows",
      leadMin: 5,
      missed24h: false,
    };

    const fetchMock: FetchLike = (url, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("authorization"),
        ...(typeof init?.body === "string" ? { body: init.body } : {}),
      });
      if (url.endsWith("/api/due?channel=windows")) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: [sampleDue] }), { status: 200 }),
        );
      }
      if (url.endsWith("/api/ack")) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: { acknowledged: 1 } }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
    };

    const client = new RemoteApiClient({
      baseUrl: "https://worker.example",
      token: "tok-123",
      fetchImpl: fetchMock,
    });

    expect(await client.fetchDue("windows")).toEqual({ ok: true, data: [sampleDue] });
    expect(
      await client.ackDeliveries([{ reminderId: 1, kind: "pre", channel: "windows" }]),
    ).toEqual({
      ok: true,
      data: { acknowledged: 1 },
    });
    expect(requests.every((req) => req.auth === "Bearer tok-123")).toBe(true);
    expect(requests[1]?.method).toBe("POST");
  });
});

describe("Windows scheduler & CLI daemon subcommands", () => {
  it("builds hidden battery-safe XML tasks without secrets and detects access denied", async () => {
    expect(buildDaemonTaskCommand("C:\\node.exe", "C:\\app\\dist\\main.js")).toBe(
      '"C:\\node.exe" "C:\\app\\dist\\main.js" daemon run',
    );
    const tsxUrl = resolveTsxImportUrl();
    expect(tsxUrl.startsWith("file://")).toBe(true);
    expect(buildDaemonTaskCommand("C:\\node.exe", "C:\\app\\src\\main.ts")).toBe(
      `"C:\\node.exe" --conditions=development --import "${tsxUrl}" "C:\\app\\src\\main.ts" daemon run`,
    );

    const vbs = buildHiddenLauncherScript('"C:\\node.exe" "C:\\app\\dist\\main.js" daemon run');
    expect(vbs).toContain('CreateObject("WScript.Shell")');
    expect(vbs).toContain(", 0, True");

    const xml = buildDaemonTaskXml("C:\\Users\\owner\\.niloofar\\daemon-launch.vbs");
    expect(xml).toContain("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>");
    expect(xml).toContain("<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>");
    expect(xml).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
    expect(xml).toContain("<Hidden>true</Hidden>");
    expect(xml).toContain("<Command>wscript.exe</Command>");

    const tempDir = await mkdtemp(path.join(os.tmpdir(), "niloofar-sched-"));
    try {
      const launcherPath = path.join(tempDir, "daemon-launch.vbs");
      const xmlPath = path.join(tempDir, "task.xml");
      const calls: { file: string; args: readonly string[]; xmlBody?: string }[] = [];

      const installRes = await installDaemonTask({
        platform: "win32",
        nodeExecPath: "C:\\node.exe",
        entryScriptPath: "C:\\app\\dist\\main.js",
        launcherPath,
        xmlPath,
        execCmd: async (file, args) => {
          const capturedXml =
            args.includes("/XML") && args[4] !== undefined
              ? await readFile(args[4]).then((buf) =>
                  buf[0] === 0xff && buf[1] === 0xfe
                    ? buf.subarray(2).toString("utf16le")
                    : "NOT-UTF16LE-BOM",
                )
              : undefined;
          calls.push({
            file,
            args,
            ...(capturedXml !== undefined ? { xmlBody: capturedXml } : {}),
          });
        },
      });
      expect(installRes).toEqual({ ok: true, data: { taskName: "NiloofarDaemon" } });
      expect(calls[0]?.file).toBe("schtasks.exe");
      expect(calls[0]?.args).toEqual(["/Create", "/TN", "NiloofarDaemon", "/XML", xmlPath, "/F"]);
      expect(calls[0]?.xmlBody).toContain(
        "<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
      );
      expect(calls[0]?.xmlBody).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
      expect(await readFile(launcherPath, "utf8")).toContain("daemon run");

      const uninstallRes = await uninstallDaemonTask({
        platform: "win32",
        launcherPath,
        execCmd: (file, args) => {
          calls.push({ file, args });
          return Promise.resolve();
        },
      });
      expect(uninstallRes).toEqual({ ok: true, data: { taskName: "NiloofarDaemon" } });
      expect(calls[1]).toEqual({
        file: "schtasks.exe",
        args: ["/Delete", "/TN", "NiloofarDaemon", "/F"],
      });

      expect(isAccessDeniedError(new Error("ERROR: Access is denied."))).toBe(true);
      expect(isAccessDeniedError({ code: "EACCES", message: "permission denied" })).toBe(true);

      const deniedInstall = await installDaemonTask({
        platform: "win32",
        nodeExecPath: "C:\\node.exe",
        entryScriptPath: "C:\\app\\dist\\main.js",
        launcherPath,
        xmlPath,
        execCmd: () => Promise.reject(new Error("ERROR: Access is denied.")),
      });
      expect(deniedInstall).toEqual(err("cli.daemon_access_denied"));

      const deniedUninstall = await uninstallDaemonTask({
        platform: "win32",
        launcherPath,
        execCmd: () =>
          Promise.reject(
            Object.assign(new Error("Command failed"), { code: 5, stderr: "Access is denied." }),
          ),
      });
      expect(deniedUninstall).toEqual(err("cli.daemon_access_denied"));
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }

    expect(await installDaemonTask({ platform: "linux" })).toEqual(err("err.unexpected"));
    expect(await uninstallDaemonTask({ platform: "linux" })).toEqual(err("err.unexpected"));
  });

  it("handles daemon install, access-denied error, uninstall, run with secret-free log, and usage errors in runCli", async () => {
    const tempHome = await mkdtemp(path.join(os.tmpdir(), "niloofar-cli-home-"));
    try {
      const emptyOut: string[] = [];
      const emptyErr: string[] = [];
      expect(
        await runCli(["daemon", "install"], {
          configStore: new InMemoryConfigStore({ langCli: "en" }),
          env: { NILOOFAR_HOME: tempHome },
          stdout: (l) => emptyOut.push(l),
          stderr: (l) => emptyErr.push(l),
        }),
      ).toBe(1);
      expect(emptyErr.join("\n")).toContain("Remote API is not configured");

      const installedOut: string[] = [];
      const schCalls: string[] = [];
      const configured = new InMemoryConfigStore({
        langCli: "en",
        apiUrl: "https://worker.example",
        apiToken: "secret-tok",
      });

      expect(
        await runCli(["daemon", "install"], {
          configStore: configured,
          env: { NILOOFAR_HOME: tempHome },
          stdout: (l) => installedOut.push(l),
          stderr: (l) => emptyErr.push(l),
          scheduler: {
            platform: "win32",
            nodeExecPath: "C:\\node.exe",
            entryScriptPath: "C:\\app\\dist\\main.js",
            execCmd: (file, args) => {
              schCalls.push(`${file} ${args.join(" ")}`);
              return Promise.resolve();
            },
          },
        }),
      ).toBe(0);
      expect(installedOut.join("\n")).toContain('Windows startup task "NiloofarDaemon" installed.');
      expect(schCalls.join("\n")).not.toContain("secret-tok");

      const deniedErr: string[] = [];
      expect(
        await runCli(["daemon", "install"], {
          configStore: configured,
          env: { NILOOFAR_HOME: tempHome },
          stdout: () => undefined,
          stderr: (l) => deniedErr.push(l),
          scheduler: {
            platform: "win32",
            nodeExecPath: "C:\\node.exe",
            entryScriptPath: "C:\\app\\dist\\main.js",
            execCmd: () => Promise.reject(new Error("ERROR: Access is denied.")),
          },
        }),
      ).toBe(1);
      expect(deniedErr.join("\n")).toContain("Run as Administrator");

      const uninstalledOut: string[] = [];
      expect(
        await runCli(["daemon", "uninstall"], {
          configStore: configured,
          env: { NILOOFAR_HOME: tempHome },
          stdout: (l) => uninstalledOut.push(l),
          stderr: (l) => emptyErr.push(l),
          scheduler: {
            platform: "win32",
            execCmd: () => Promise.resolve(),
          },
        }),
      ).toBe(0);
      expect(uninstalledOut.join("\n")).toContain('Windows startup task "NiloofarDaemon" removed.');

      const runOut: string[] = [];
      const runErr: string[] = [];
      const notifier = new FakeToastNotifier();
      let ackedBody = "";
      const dueItem: DueNotification = {
        reminderId: 5,
        name: "Stretch",
        dueAt: "2026-12-10T09:00:00.000Z",
        scheduledAt: "2026-12-10T09:00:00.000Z",
        kind: "due",
        channel: "windows",
        leadMin: 0,
        missed24h: false,
      };

      const runCode = await runCli(["daemon", "run"], {
        configStore: configured,
        env: { NILOOFAR_HOME: tempHome },
        clock: new MutableClock(Date.parse("2026-12-10T09:05:00.000Z")),
        notifier,
        pollIntervalMs: 60_000,
        stdout: (l) => runOut.push(l),
        stderr: (l) => runErr.push(l),
        waitForStopSignal: () => Promise.resolve(),
        fetchImpl: (url, init) => {
          if (url.endsWith("/api/settings")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  ok: true,
                  data: { calendar: "gregorian", tz: "UTC", channels: "windows" },
                }),
                { status: 200 },
              ),
            );
          }
          if (url.endsWith("/api/due?channel=windows")) {
            return Promise.resolve(
              new Response(JSON.stringify({ ok: true, data: [dueItem] }), { status: 200 }),
            );
          }
          if (url.endsWith("/api/ack")) {
            ackedBody = typeof init?.body === "string" ? init.body : "";
            return Promise.resolve(
              new Response(JSON.stringify({ ok: true, data: { acknowledged: 1 } }), {
                status: 200,
              }),
            );
          }
          return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
        },
      });
      expect(runCode).toBe(0);
      expect(runErr).toEqual([]);
      expect(runOut.join("\n")).toContain("Daemon started (polling every 60s)");
      expect(runOut.join("\n")).toContain("daemon.log");
      expect(notifier.calls).toHaveLength(1);
      expect(notifier.calls[0]?.message).toContain("Missed reminder: Stretch");
      expect(ackedBody).toContain('"reminderId":5');

      const logContent = await readFile(path.join(tempHome, "daemon.log"), "utf8");
      expect(logContent).toContain("Daemon started (polling every 60s).");
      expect(logContent).toContain("Startup poll delivered 1 toast");
      expect(logContent).toContain("Daemon stopped.");
      expect(logContent).not.toContain("secret-tok");

      expect(
        sanitizeDaemonLogText("Auth Bearer my-tok with token=secret-tok", ["secret-tok"]),
      ).toBe("Auth Bearer [REDACTED] with token=[REDACTED]");

      const extraLogger = new FileDaemonLogger({
        filePath: path.join(tempHome, "redacted.log"),
        secrets: ["secret-tok"],
      });
      extraLogger.error("Failed using Bearer abc.def and secret-tok");
      await extraLogger.flush();
      const redactedLog = await readFile(extraLogger.filePath, "utf8");
      expect(redactedLog).not.toContain("secret-tok");
      expect(redactedLog).not.toContain("abc.def");
      expect(redactedLog).toContain("[REDACTED]");

      const badErr: string[] = [];
      expect(
        await runCli(["daemon", "unknown"], {
          configStore: configured,
          env: { NILOOFAR_HOME: tempHome },
          stderr: (l) => badErr.push(l),
        }),
      ).toBe(1);
      expect(badErr.join("\n")).toContain("Usage: daemon run | daemon install | daemon uninstall");
    } finally {
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
