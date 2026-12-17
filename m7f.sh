mkdir -p packages/cli/src/daemon docs

cat > packages/cli/src/daemon/daemon.test.ts <<'EOF'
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
import type { ToastNotifier } from "./notifier.js";
import { NotificationDaemon, type DaemonApiClient } from "./runner.js";
import { buildDaemonTaskCommand, installDaemonTask, uninstallDaemonTask } from "./scheduler.js";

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
    async ackDeliveries(items: readonly DeliveryAckItem[]): Promise<Result<{ acknowledged: number }>> {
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
  it("builds task commands without secrets and runs schtasks only on win32", async () => {
    expect(buildDaemonTaskCommand("C:\\node.exe", "C:\\app\\dist\\main.js")).toBe(
      '"C:\\node.exe" "C:\\app\\dist\\main.js" daemon run',
    );
    expect(buildDaemonTaskCommand("C:\\node.exe", "C:\\app\\src\\main.ts")).toBe(
      '"C:\\node.exe" --import tsx "C:\\app\\src\\main.ts" daemon run',
    );

    const calls: { file: string; args: readonly string[] }[] = [];
    const installRes = await installDaemonTask({
      platform: "win32",
      nodeExecPath: "C:\\node.exe",
      entryScriptPath: "C:\\app\\dist\\main.js",
      execCmd: (file, args) => {
        calls.push({ file, args });
        return Promise.resolve();
      },
    });
    expect(installRes).toEqual({ ok: true, data: { taskName: "NiloofarDaemon" } });
    expect(calls[0]).toEqual({
      file: "schtasks.exe",
      args: [
        "/Create",
        "/TN",
        "NiloofarDaemon",
        "/TR",
        '"C:\\node.exe" "C:\\app\\dist\\main.js" daemon run',
        "/SC",
        "ONLOGON",
        "/RL",
        "LIMITED",
        "/F",
      ],
    });

    const uninstallRes = await uninstallDaemonTask({
      platform: "win32",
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

    expect(await installDaemonTask({ platform: "linux" })).toEqual(err("err.unexpected"));
    expect(await uninstallDaemonTask({ platform: "linux" })).toEqual(err("err.unexpected"));
  });

  it("handles daemon install, uninstall, run, and usage errors in runCli", async () => {
    const emptyOut: string[] = [];
    const emptyErr: string[] = [];
    expect(
      await runCli(["daemon", "install"], {
        configStore: new InMemoryConfigStore({ langCli: "en" }),
        env: {},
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
        env: {},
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

    const uninstalledOut: string[] = [];
    expect(
      await runCli(["daemon", "uninstall"], {
        configStore: configured,
        env: {},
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
      env: {},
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
            new Response(JSON.stringify({ ok: true, data: { acknowledged: 1 } }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
      },
    });
    expect(runCode).toBe(0);
    expect(runErr).toEqual([]);
    expect(runOut.join("\n")).toContain("Daemon started (polling every 60s)");
    expect(notifier.calls).toHaveLength(1);
    expect(notifier.calls[0]?.message).toContain("Missed reminder: Stretch");
    expect(ackedBody).toContain('"reminderId":5');

    const badErr: string[] = [];
    expect(
      await runCli(["daemon", "unknown"], {
        configStore: configured,
        env: {},
        stderr: (l) => badErr.push(l),
      }),
    ).toBe(1);
    expect(badErr.join("\n")).toContain("Usage: daemon run | daemon install | daemon uninstall");
  });
});
EOF

cat > docs/decisions.md <<'EOF'
# Architecture & Implementation Decisions

- **Static JSON imports for i18n (`core/src/i18n/index.ts`):** Import locale JSON files statically with `with { type: "json" }` instead of `node:fs` so `@niloofar/core` remains 100% pure and runs identically in Node.js and Cloudflare Workers.
- **Scoped i18n key-parity rule:** Shared keys live in all three locales (`en`, `fgl`, `fa`), `cli.*` keys live in `en` + `fgl`, and `tg.*` keys live in `en` + `fa`. This matches `PLAN.md` §6 without forcing CLI-only prompts into Telegram or vice versa.
- **Workspace source exports in M1:** `@niloofar/core` exposes `./src/index.ts` directly in `exports` so `tsc --noEmit`, `eslint`, and `vitest` work across workspace packages without requiring a pre-build step.
- **TypeScript `^5.9.3`:** Pinned TypeScript 5.9 instead of 7.0 preview because `typescript-eslint@8.x` supports `>=4.8.4 <6.1.0`.
- **Keep AI Studio root template intact:** Kept `src/`, `index.html`, `vite.config.ts`, and existing root dependencies untouched while adding pnpm workspace configs and scripts so the workspace builds cleanly in both environments.
- **Unquoted 3-token dates for `-date`/`-d`:** `parseFlags` joins up to 3 consecutive unquoted numeric tokens after `-date`/`-d` so `/set rem -date 1405 09 24` works verbatim alongside quoted or slash/dash dates without relaxing single-value semantics for other flags.
- **Timezone conversion with `Intl.DateTimeFormat`:** Used two-pass `Intl.DateTimeFormat` (`hourCycle: "h23"`) offset refinement for local↔UTC conversion so `core` stays free of extra timezone dependencies and handles historical DST transitions cleanly.
- **Command surface filtering in registry:** `CommandDefinition.surfaces` separates `cli` vs `telegram` visibility (e.g. `/start` is Telegram-only) while sharing one registry for parser, `/help`, and Telegram menu generation.
- **Pending reminders in `list()`:** In M1 `reminders` has no completion status column (`PLAN.md` §8); reminders remain active until deleted, so `list()` returns all stored reminders sorted ascending by `dueAt` (with `id` as tie-breaker).
- **Shared `validateDueAtIso` + local flag resolvers:** Extracted `validateDueAtIso` from `resolveDueAt` so both `LocalReminderService` and `resolveCreateReminderInput`/`resolveEditReminderPatch` share one past-time and ISO validation rule without duplicating logic.
- **Injectable `CliIo` boundary in `@niloofar/cli`:** Separated `ReadlineCliIo` (`node:readline`) from `CliApp` behind `{ print, ask }` so unit tests run deterministic command flows without spawning TTY subprocesses.
- **Per-user config & DEV-ONLY local file storage (`~/.niloofar`):** Stored `config.json` and M4-only `dev-data.json` outside the repo (`NILOOFAR_HOME` or `~/.niloofar`); `DevFileStorage` preserves monotonic IDs across restarts and will be swapped for `RemoteReminderService` in M5.
- **Standalone `/exit` command in registry & digit preservation in names:** Registered `/exit` on the `cli` surface so `/help` stays registry-driven, removed usage duplication from `help.cmd.*` descriptions, and limited digit normalization to dates/times/numbers so reminder names keep exact user-typed digits.
- **Structural D1 interfaces (`worker/src/d1Types.ts`):** Defined lightweight structural D1 and Workers contracts instead of adding `@cloudflare/workers-types` so strict typecheck and CI run without extra dependencies while matching Cloudflare runtime bindings.
- **SHA-256 constant-time Bearer auth (`worker/src/auth.ts`):** Compared `crypto.subtle.digest("SHA-256", ...)` bytewise with XOR instead of `node:crypto` so Bearer token comparison needs no `nodejs_compat` flag and never leaks token length.
- **CLI remote default with `--local` dev flag:** Defaulted the CLI to `RemoteReminderService` + `RemoteStorage` (with `NILOOFAR_API_URL`/`NILOOFAR_API_TOKEN` or `~/.niloofar/config.json`) and kept `DevFileStorage` behind `--local`.
- **Pre-populated `botInfo` + pre-grammY secret verification (`worker/src/telegram/webhook.ts`):** Verify `BOT_TOKEN`/`WEBHOOK_SECRET`/`OWNER_TELEGRAM_ID` and `X-Telegram-Bot-Api-Secret-Token` with constant-time comparison before invoking `D1Storage` or `grammy`, and pass static `botInfo` to `new Bot()` so `webhookCallback(..., "cloudflare-mod")` never calls `getMe()` on cold start or in tests.
- **Worker-side `/api/telegram/setup` & token-redacting `FetchTelegramApi`:** Added Bearer-protected `POST /api/telegram/setup` and `GET /api/telegram/status` routes so Cloudflare Worker registers `setWebhook` and `setMyCommands` directly with Telegram even when the owner's PC cannot reach `api.telegram.org`, while stripping `BOT_TOKEN` from all error strings.
- **Filter past reminders in `LocalReminderService.list()` (`core/src/services/reminder.ts`):** Filter `dueAt > now` at the service boundary so `/list rem` hides past reminders across CLI and Telegram while `storage.listReminders()` keeps all rows so cron and `/api/due` still catch missed notifications.
- **Skip already-past pre-reminders on creation (`core/src/services/notifications.ts`):** Skip generating a `pre` notification when `preAt <= createdAt`, while delivering `pre` and `due` without duplicates via `(reminder_id, kind, channel)` records and clearing deliveries only when `dueAt` or `leadMin` changes.
- **Worker `/api/due` + `/api/ack` & startup grouped toast (`cli/src/daemon`):** Added Bearer-protected `GET /api/due` and `POST /api/ack` routes for the 30s Windows daemon (`node-notifier` + `@types/node-notifier`), grouping 2+ missed reminders on startup into a single `notify.missed_group` toast and registering Windows logon autostart via `schtasks.exe` with no embedded secrets.
EOF

cat > docs/progress.md <<'EOF'
# Niloofar 2.0 Progress

- **Current milestone:** Milestone 7 (Notifications) — complete
- **Done:**
  - M1: Monorepo, strict TS, ESLint/Prettier, CI workflow, `@niloofar/core` skeleton, `en`/`fgl`/`fa` i18n with parity tests
  - M2: Digit normalization, Jalali/Gregorian date & 24h time validation, `Intl`-based timezone ↔ UTC conversion, tokenizer, `CommandRegistry` + `ItemTypeRegistry`, parser, and unit tests
  - M3: `InMemoryStorage`, `LocalReminderService` (`create`, `list`, `get`, `update`, `delete`, `deleteAll`), `resolveCreateReminderInput` / `resolveEditReminderPatch`, shared `validateDueAtIso`, and `FakeClock` unit tests
  - M4: `@niloofar/cli` REPL (`node:readline`), first-run language prompt + `~/.niloofar/config.json`, DEV-ONLY `DevFileStorage`, `/help`, `/exit`, `/setting`, `/set|list|edit|del rem`, `--ascii` support, and welcome on every launch
  - M5: `packages/worker` (`wrangler.toml`, `migrations/0001_init.sql`, `D1Storage`, constant-time Bearer auth, REST API router, `scheduled` skeleton, `.dev.vars.example`, Vitest suite) and `packages/cli` (`RemoteApiClient`, `RemoteReminderService`, `RemoteStorage`, `config` subcommands, default remote mode + `--local` dev flag, Vitest suite)
  - M6: Telegram bot (`grammy` `cloudflare-mod` webhook at `POST /telegram/webhook`, constant-time `WEBHOOK_SECRET` & owner-only checks, pure `TelegramBotHandler`, D1 15-min sessions, button flows for `/start`, `/help`, `/set`, `/list`, `/edit`, `/del`, `/del all`, `/setting`, Persian digits + Jalali defaults, protected `POST /api/telegram/setup` & `GET /api/telegram/status` routes, Vitest suite)
  - M7: Scheduled notifications (pure notification selector/formatter + hiding past reminders from `/list rem`, Worker Cron `* * * * *` Telegram sender + `GET /api/due` & `POST /api/ack`, Windows daemon polling via `node-notifier` + startup missed grouping + `schtasks.exe` `install`/`uninstall`, Vitest suites)
- **Next:** Milestone 8 — Polish, bilingual READMEs (EN + FA), architecture doc, command reference, MIT license, and final checks.
- **Known issues / manual steps:** Run `pnpm --filter @niloofar/worker deploy` after updating `wrangler.toml` so Cloudflare enables the `* * * * *` Cron Trigger, build CLI (`pnpm --filter @niloofar/cli build`), and run `daemon install` on Windows for logon autostart.
EOF