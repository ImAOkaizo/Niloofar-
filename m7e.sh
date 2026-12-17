mkdir -p packages/cli/src/remote packages/cli/src/daemon

cat > packages/cli/src/remote/client.ts <<'EOF'
import {
  err,
  ok,
  type CreateReminderInput,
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
  type UpdateReminderPatch,
} from "@niloofar/core";

/** Minimal fetch function signature for HTTP client injection in tests. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Structured remote error thrown across the `Storage` boundary when HTTP/network fails. */
export class RemoteApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly params?: MessageParams,
  ) {
    super(code);
    this.name = "RemoteApiError";
  }
}

/** Options for constructing `RemoteApiClient`. */
export interface RemoteApiClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: FetchLike;
}

function isApiErrorPayload(
  raw: unknown,
): raw is { ok: false; code: ErrorCode; params?: MessageParams } {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return obj.ok === false && typeof obj.code === "string";
}

function isApiSuccessPayload(raw: unknown): raw is { ok: true; data: unknown } {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return obj.ok === true && Object.hasOwn(obj, "data");
}

/** HTTP client speaking the Niloofar Worker REST API with Bearer auth. */
export class RemoteApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: RemoteApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  /** Execute an authenticated JSON API request and return a core `Result`. */
  async request<T>(method: string, path: string, body?: unknown): Promise<Result<T>> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      accept: "application/json",
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    } catch {
      return err("err.network");
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      return response.status === 401 ? err("err.unauthorized") : err("err.unexpected");
    }

    if (isApiSuccessPayload(parsed)) {
      return ok(parsed.data as T);
    }
    if (isApiErrorPayload(parsed)) {
      return parsed.params !== undefined
        ? err(parsed.code, parsed.params)
        : err(parsed.code);
    }
    return response.status === 401 ? err("err.unauthorized") : err("err.unexpected");
  }

  /** Fetch undelivered due notifications for `channel` via `GET /api/due`. */
  fetchDue(channel: NotificationChannel = "windows"): Promise<Result<DueNotification[]>> {
    return this.request<DueNotification[]>(
      "GET",
      `/api/due?channel=${encodeURIComponent(channel)}`,
    );
  }

  /** Acknowledge delivered notifications via `POST /api/ack`. */
  ackDeliveries(items: readonly DeliveryAckItem[]): Promise<Result<{ acknowledged: number }>> {
    return this.request<{ acknowledged: number }>("POST", "/api/ack", { items });
  }
}

function isValidPositiveId(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1;
}

/** `ReminderService` implementation backed by the remote Worker REST API. */
export class RemoteReminderService implements ReminderService {
  constructor(private readonly client: RemoteApiClient) {}

  /** Create a new reminder via `POST /api/reminders`. */
  create(input: CreateReminderInput): Promise<Result<Reminder>> {
    return this.client.request<Reminder>("POST", "/api/reminders", input);
  }

  /** List pending reminders sorted by due time via `GET /api/reminders`. */
  list(): Promise<Result<Reminder[]>> {
    return this.client.request<Reminder[]>("GET", "/api/reminders");
  }

  /** Fetch one reminder by ID via `GET /api/reminders/:id`. */
  get(id: number): Promise<Result<Reminder>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<Reminder>("GET", `/api/reminders/${String(id)}`);
  }

  /** Update only fields present in `patch` via `PATCH /api/reminders/:id`. */
  update(id: number, patch: UpdateReminderPatch): Promise<Result<Reminder>> {
    if (!isValidPositiveId(id)) {
      return Promise.resolve(err("err.invalid_id", { id: String(id) }));
    }
    return this.client.request<Reminder>("PATCH", `/api/reminders/${String(id)}`, patch);
  }

  /** Delete one reminder via `DELETE /api/reminders/:id`. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const res = await this.client.request<null>("DELETE", `/api/reminders/${String(id)}`);
    if (!res.ok) {
      return res;
    }
    return ok(undefined);
  }

  /** Delete all reminders via `DELETE /api/reminders`. */
  deleteAll(): Promise<Result<number>> {
    return this.client.request<number>("DELETE", "/api/reminders");
  }
}

function unwrapOrThrow<T>(res: Result<T>): T {
  if (!res.ok) {
    throw new RemoteApiError(res.code, res.params);
  }
  return res.data;
}

/** Remote `Storage` adapter delegating settings and reminder queries to `RemoteApiClient`. */
export class RemoteStorage implements Storage {
  constructor(private readonly client: RemoteApiClient) {}

  /** Create a reminder through the remote API. */
  async createReminder(input: CreateReminderInput, _nowIso: string): Promise<Reminder> {
    return unwrapOrThrow(await this.client.request<Reminder>("POST", "/api/reminders", input));
  }

  /** List reminders through the remote API. */
  async listReminders(): Promise<Reminder[]> {
    return unwrapOrThrow(await this.client.request<Reminder[]>("GET", "/api/reminders"));
  }

  /** Get one reminder through the remote API, returning null on `err.not_found`. */
  async getReminder(id: number): Promise<Reminder | null> {
    const res = await this.client.request<Reminder>("GET", `/api/reminders/${String(id)}`);
    if (!res.ok) {
      if (res.code === "err.not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Update a reminder through the remote API, returning null on `err.not_found`. */
  async updateReminder(
    id: number,
    patch: UpdateReminderPatch,
    _nowIso: string,
  ): Promise<Reminder | null> {
    const res = await this.client.request<Reminder>("PATCH", `/api/reminders/${String(id)}`, patch);
    if (!res.ok) {
      if (res.code === "err.not_found") {
        return null;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return res.data;
  }

  /** Delete one reminder through the remote API. */
  async deleteReminder(id: number): Promise<boolean> {
    const res = await this.client.request<null>("DELETE", `/api/reminders/${String(id)}`);
    if (!res.ok) {
      if (res.code === "err.not_found") {
        return false;
      }
      throw new RemoteApiError(res.code, res.params);
    }
    return true;
  }

  /** Delete all reminders through the remote API. */
  async deleteAllReminders(): Promise<number> {
    return unwrapOrThrow(await this.client.request<number>("DELETE", "/api/reminders"));
  }

  /** Fetch one shared setting from `/api/settings/:key`. */
  async getSetting(key: SettingKey): Promise<string | null> {
    return unwrapOrThrow(
      await this.client.request<string | null>("GET", `/api/settings/${encodeURIComponent(key)}`),
    );
  }

  /** Persist one shared setting via `/api/settings/:key`. */
  async setSetting(key: SettingKey, value: string): Promise<void> {
    unwrapOrThrow(
      await this.client.request<{ key: SettingKey; value: string }>(
        "PUT",
        `/api/settings/${encodeURIComponent(key)}`,
        { value },
      ),
    );
  }

  /** Fetch all shared settings from `/api/settings`. */
  async getAllSettings(): Promise<Partial<Record<SettingKey, string>>> {
    return unwrapOrThrow(
      await this.client.request<Partial<Record<SettingKey, string>>>("GET", "/api/settings"),
    );
  }

  /** Deliveries are managed server-side on D1 (used starting Milestone 7). */
  recordDelivery(_record: DeliveryRecord): Promise<void> {
    return Promise.reject(new Error("recordDelivery is not supported by the remote CLI client."));
  }

  /** Deliveries are managed server-side on D1 (used starting Milestone 7). */
  hasDelivery(
    _reminderId: number,
    _kind: NotificationKind,
    _channel: NotificationChannel,
  ): Promise<boolean> {
    return Promise.reject(new Error("hasDelivery is not supported by the remote CLI client."));
  }

  /** Delivery clearing on schedule edits is handled server-side. */
  clearDeliveriesForReminder(_reminderId: number): Promise<void> {
    return Promise.resolve();
  }

  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  getSession(_chatId: string): Promise<SessionRecord | null> {
    return Promise.reject(new Error("getSession is not supported by the remote CLI client."));
  }

  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  setSession(_session: SessionRecord): Promise<void> {
    return Promise.reject(new Error("setSession is not supported by the remote CLI client."));
  }

  /** Telegram sessions are managed server-side on D1 (Milestone 6). */
  deleteSession(_chatId: string): Promise<void> {
    return Promise.reject(new Error("deleteSession is not supported by the remote CLI client."));
  }
}
EOF

cat > packages/cli/src/daemon/notifier.ts <<'EOF'
import notifier from "node-notifier";

/** Abstract desktop toast sender so daemon tests run without OS GUI popups. */
export interface ToastNotifier {
  notify(title: string, message: string): Promise<void>;
}

/** Windows/desktop toast notifier powered by `node-notifier`. */
export class NodeNotifierToastNotifier implements ToastNotifier {
  /** Display a desktop toast notification and resolve once dispatched. */
  notify(title: string, message: string): Promise<void> {
    return new Promise((resolve, reject) => {
      notifier.notify({ title, message, wait: false }, (error) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}
EOF

cat > packages/cli/src/daemon/scheduler.ts <<'EOF'
import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { err, ok, type Result } from "@niloofar/core";

const execFileAsync = promisify(execFile);

/** Default Windows Task Scheduler name for background toast polling. */
export const DEFAULT_DAEMON_TASK_NAME = "NiloofarDaemon";

/** Command runner abstraction for Task Scheduler calls (`schtasks.exe`). */
export type CommandExecFn = (file: string, args: readonly string[]) => Promise<void>;

/** Options for installing or uninstalling the Windows Task Scheduler entry. */
export interface DaemonSchedulerOptions {
  taskName?: string;
  platform?: NodeJS.Platform;
  nodeExecPath?: string;
  entryScriptPath?: string;
  execCmd?: CommandExecFn;
}

function defaultExecCmd(file: string, args: readonly string[]): Promise<void> {
  return execFileAsync(file, [...args], { windowsHide: true }).then(() => undefined);
}

/** Resolve the runnable CLI entrypoint path (preferring built `dist/main.js` when present). */
export async function resolveDaemonEntryPath(
  argvEntry: string | undefined = process.argv[1],
): Promise<string> {
  const candidate = argvEntry !== undefined && argvEntry.length > 0 ? path.resolve(argvEntry) : "";
  if (candidate.endsWith(".ts")) {
    const distCandidate = candidate
      .replace(/([/\\])src([/\\])/, "$1dist$2")
      .replace(/\.ts$/, ".js");
    try {
      await access(distCandidate);
      return distCandidate;
    } catch {
      return candidate;
    }
  }
  return candidate;
}

/** Build the Windows Task Scheduler `/TR` command string (never embeds secrets). */
export function buildDaemonTaskCommand(nodeExecPath: string, entryScriptPath: string): string {
  if (entryScriptPath.endsWith(".ts")) {
    return `"${nodeExecPath}" --import tsx "${entryScriptPath}" daemon run`;
  }
  return `"${nodeExecPath}" "${entryScriptPath}" daemon run`;
}

/** Register Windows logon autostart for `niloofar daemon run` via `schtasks`. */
export async function installDaemonTask(
  options: DaemonSchedulerOptions = {},
): Promise<Result<{ taskName: string }>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("err.unexpected");
  }

  const taskName = options.taskName ?? DEFAULT_DAEMON_TASK_NAME;
  const nodeExecPath = options.nodeExecPath ?? process.execPath;
  const entryScriptPath = options.entryScriptPath ?? (await resolveDaemonEntryPath());
  if (entryScriptPath.length === 0) {
    return err("err.unexpected");
  }

  const taskCommand = buildDaemonTaskCommand(nodeExecPath, entryScriptPath);
  const execCmd = options.execCmd ?? defaultExecCmd;

  await execCmd("schtasks.exe", [
    "/Create",
    "/TN",
    taskName,
    "/TR",
    taskCommand,
    "/SC",
    "ONLOGON",
    "/RL",
    "LIMITED",
    "/F",
  ]);
  return ok({ taskName });
}

/** Remove the Windows logon autostart task via `schtasks`. */
export async function uninstallDaemonTask(
  options: DaemonSchedulerOptions = {},
): Promise<Result<{ taskName: string }>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("err.unexpected");
  }

  const taskName = options.taskName ?? DEFAULT_DAEMON_TASK_NAME;
  const execCmd = options.execCmd ?? defaultExecCmd;

  await execCmd("schtasks.exe", ["/Delete", "/TN", taskName, "/F"]);
  return ok({ taskName });
}
EOF

cat > packages/cli/src/daemon/runner.ts <<'EOF'
import {
  formatDisplayTime,
  formatDueNotificationText,
  formatMissedGroupText,
  t,
  utcIsoToLocalDateTime,
  type CliLocale,
  type Clock,
  type DeliveryAckItem,
  type DueNotification,
  type Result,
  type Storage,
} from "@niloofar/core";
import type { ConfigStore } from "../config.js";
import { loadCliSettings, type ResolvedCliSettings } from "../settings.js";
import type { ToastNotifier } from "./notifier.js";

/** Default daemon polling interval in milliseconds (30 seconds per PLAN.md §7). */
export const DEFAULT_DAEMON_POLL_INTERVAL_MS = 30_000;

const STARTUP_MISSED_GRACE_MS = 60_000;
const MAX_GROUPED_LINES = 4;

/** Remote API surface consumed by `NotificationDaemon`. */
export interface DaemonApiClient {
  fetchDue(channel: "windows"): Promise<Result<DueNotification[]>>;
  ackDeliveries(items: readonly DeliveryAckItem[]): Promise<Result<{ acknowledged: number }>>;
}

/** Summary of a single daemon poll tick. */
export interface DaemonPollResult {
  fetched: number;
  toasted: number;
  acked: number;
}

/** Construction options for `NotificationDaemon`. */
export interface NotificationDaemonOptions {
  apiClient: DaemonApiClient;
  storage: Storage;
  configStore: ConfigStore;
  notifier: ToastNotifier;
  clock: Clock;
  pollIntervalMs?: number;
  onError?: (message: string) => void;
}

function toAckItems(items: readonly DueNotification[]): DeliveryAckItem[] {
  return items.map((item) => ({
    reminderId: item.reminderId,
    kind: item.kind,
    channel: item.channel,
  }));
}

function buildGroupedStartupMessage(
  items: readonly DueNotification[],
  locale: CliLocale,
  settings: ResolvedCliSettings,
): string {
  const byReminder = new Map<number, DueNotification>();
  for (const item of items) {
    const existing = byReminder.get(item.reminderId);
    if (existing === undefined || item.kind === "due") {
      byReminder.set(item.reminderId, item);
    }
  }

  const header = formatMissedGroupText(byReminder.size, locale);
  const summaries = [...byReminder.values()].slice(0, MAX_GROUPED_LINES).map((item) => {
    const local = utcIsoToLocalDateTime(item.dueAt, settings.calendar, settings.tz);
    const timeStr = formatDisplayTime({ hour: local.hour, minute: local.minute }, locale);
    return `- ${item.name} (${timeStr})`;
  });

  return [header, ...summaries].join("\n");
}

function pickRepresentativeNotification(items: readonly DueNotification[]): DueNotification | undefined {
  return items.find((item) => item.kind === "due") ?? items[0];
}

/** Background Windows toast notification poller backed by `/api/due` and `/api/ack`. */
export class NotificationDaemon {
  private readonly apiClient: DaemonApiClient;
  private readonly storage: Storage;
  private readonly configStore: ConfigStore;
  private readonly notifier: ToastNotifier;
  private readonly clock: Clock;
  readonly pollIntervalMs: number;
  private readonly onError: (message: string) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(options: NotificationDaemonOptions) {
    this.apiClient = options.apiClient;
    this.storage = options.storage;
    this.configStore = options.configStore;
    this.notifier = options.notifier;
    this.clock = options.clock;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_DAEMON_POLL_INTERVAL_MS;
    this.onError = options.onError ?? (() => undefined);
  }

  /** Run a single poll cycle; startup ticks group multiple missed reminders into one toast. */
  async pollOnce(isStartup = false): Promise<DaemonPollResult> {
    const config = await this.configStore.load();
    let settings: ResolvedCliSettings;
    try {
      settings = await loadCliSettings(this.storage, config.langCli);
    } catch {
      const locale: CliLocale = config.langCli ?? "en";
      this.onError(t(locale, "cli.daemon_poll_error", { code: "err.network" }));
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const locale: CliLocale = settings.langCli ?? config.langCli ?? "en";
    if (!settings.channels.includes("windows")) {
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const dueRes = await this.apiClient.fetchDue("windows");
    if (!dueRes.ok) {
      this.onError(t(locale, "cli.daemon_poll_error", { code: dueRes.code }));
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const items = dueRes.data;
    if (items.length === 0) {
      return { fetched: 0, toasted: 0, acked: 0 };
    }

    const title = t(locale, "cli.daemon_toast_title");

    if (isStartup) {
      const uniqueIds = new Set(items.map((item) => item.reminderId));
      let message: string | null = null;
      if (uniqueIds.size > 1) {
        message = buildGroupedStartupMessage(items, locale, settings);
      } else {
        const rep = pickRepresentativeNotification(items);
        if (rep !== undefined) {
          const isOverdueOnStart =
            this.clock.now().getTime() - Date.parse(rep.scheduledAt) > STARTUP_MISSED_GRACE_MS;
          message = formatDueNotificationText(rep, {
            locale,
            calendar: settings.calendar,
            tz: settings.tz,
            forceMissed: isOverdueOnStart,
          });
        }
      }

      if (message === null) {
        return { fetched: items.length, toasted: 0, acked: 0 };
      }

      try {
        await this.notifier.notify(title, message);
      } catch {
        this.onError(t(locale, "cli.daemon_poll_error", { code: "err.unexpected" }));
        return { fetched: items.length, toasted: 0, acked: 0 };
      }

      const ackRes = await this.apiClient.ackDeliveries(toAckItems(items));
      if (!ackRes.ok) {
        this.onError(t(locale, "cli.daemon_poll_error", { code: ackRes.code }));
        return { fetched: items.length, toasted: 1, acked: 0 };
      }
      return { fetched: items.length, toasted: 1, acked: ackRes.data.acknowledged };
    }

    const delivered: DeliveryAckItem[] = [];
    let toasted = 0;

    for (const item of items) {
      const text = formatDueNotificationText(item, {
        locale,
        calendar: settings.calendar,
        tz: settings.tz,
      });
      try {
        await this.notifier.notify(title, text);
        toasted += 1;
        delivered.push({
          reminderId: item.reminderId,
          kind: item.kind,
          channel: item.channel,
        });
      } catch {
        this.onError(t(locale, "cli.daemon_poll_error", { code: "err.unexpected" }));
      }
    }

    if (delivered.length === 0) {
      return { fetched: items.length, toasted: 0, acked: 0 };
    }

    const ackRes = await this.apiClient.ackDeliveries(delivered);
    if (!ackRes.ok) {
      this.onError(t(locale, "cli.daemon_poll_error", { code: ackRes.code }));
      return { fetched: items.length, toasted, acked: 0 };
    }

    return {
      fetched: items.length,
      toasted,
      acked: ackRes.data.acknowledged,
    };
  }

  /** Run the startup poll immediately and start periodic 30s polling until `stop()` is called. */
  async start(): Promise<void> {
    if (this.timer !== null) {
      return;
    }

    await this.pollOnce(true);

    this.timer = setInterval(() => {
      if (this.polling) {
        return;
      }
      this.polling = true;
      void this.pollOnce(false).finally(() => {
        this.polling = false;
      });
    }, this.pollIntervalMs);
  }

  /** Stop the background polling timer. */
  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
EOF

cat > packages/cli/src/cliRunner.ts <<'EOF'
import { LocalReminderService, t, type Clock, type CliLocale } from "@niloofar/core";
import { CliApp } from "./app.js";
import {
  FileConfigStore,
  normalizeApiUrl,
  resolveRemoteConnection,
  type ConfigStore,
} from "./config.js";
import { NodeNotifierToastNotifier, type ToastNotifier } from "./daemon/notifier.js";
import { DEFAULT_DAEMON_POLL_INTERVAL_MS, NotificationDaemon } from "./daemon/runner.js";
import {
  installDaemonTask,
  uninstallDaemonTask,
  type DaemonSchedulerOptions,
} from "./daemon/scheduler.js";
import { ReadlineCliIo, shouldUseAscii, type CliIo } from "./io.js";
import {
  RemoteApiClient,
  RemoteApiError,
  RemoteReminderService,
  RemoteStorage,
  type FetchLike,
} from "./remote/client.js";
import { DevFileStorage } from "./storage/devFile.js";

/** Dependencies injectable into `runCli` for deterministic testing. */
export interface CliRunnerDeps {
  configStore?: ConfigStore;
  ioFactory?: () => CliIo & { close?: () => void };
  clock?: Clock;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  notifier?: ToastNotifier;
  scheduler?: DaemonSchedulerOptions;
  pollIntervalMs?: number;
  waitForStopSignal?: () => Promise<void>;
}

const systemClock: Clock = {
  now: () => new Date(),
};

function defaultWaitForStopSignal(): Promise<void> {
  return new Promise((resolve) => {
    const onStop = (): void => {
      process.off("SIGINT", onStop);
      process.off("SIGTERM", onStop);
      resolve();
    };
    process.on("SIGINT", onStop);
    process.on("SIGTERM", onStop);
  });
}

async function handleConfigSubcommand(
  args: readonly string[],
  configStore: ConfigStore,
  env: NodeJS.ProcessEnv,
  stdout: (line: string) => void,
  stderr: (line: string) => void,
): Promise<number> {
  const existing = await configStore.load();
  const locale: CliLocale = existing.langCli ?? "en";
  const sub = args[0];

  if (sub === "show" && args.length === 1) {
    const resolved = resolveRemoteConnection(existing, env);
    const urlText = resolved.apiUrl ?? t(locale, "cli.config_not_set");
    const tokenText =
      resolved.apiToken !== undefined
        ? t(locale, "cli.config_token_set")
        : t(locale, "cli.config_not_set");
    stdout(`  ${t(locale, "cli.config_summary", { url: urlText, token: tokenText })}`);
    return 0;
  }

  if (sub === "set" && args.length === 3) {
    const field = args[1];
    const value = args[2] ?? "";
    if (field === "api-url") {
      const normalized = normalizeApiUrl(value);
      if (normalized === null) {
        stderr(`  ${t(locale, "cli.config_invalid_url")}`);
        return 1;
      }
      await configStore.save({ ...existing, apiUrl: normalized });
      stdout(`  ${t(locale, "cli.config_saved", { key: "apiUrl" })}`);
      return 0;
    }
    if (field === "api-token") {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        stderr(`  ${t(locale, "cli.config_invalid_token")}`);
        return 1;
      }
      await configStore.save({ ...existing, apiToken: trimmed });
      stdout(`  ${t(locale, "cli.config_saved", { key: "apiToken" })}`);
      return 0;
    }
  }

  stderr(`  ${t(locale, "cli.config_usage")}`);
  return 1;
}

async function handleDaemonSubcommand(
  args: readonly string[],
  deps: {
    configStore: ConfigStore;
    env: NodeJS.ProcessEnv;
    clock: Clock;
    fetchImpl?: FetchLike;
    stdout: (line: string) => void;
    stderr: (line: string) => void;
    notifier?: ToastNotifier;
    scheduler?: DaemonSchedulerOptions;
    pollIntervalMs?: number;
    waitForStopSignal?: () => Promise<void>;
  },
): Promise<number> {
  const sub = args[0] ?? "run";
  const config = await deps.configStore.load();
  const locale: CliLocale = config.langCli ?? "en";

  if (args.length > 1) {
    deps.stderr(`  ${t(locale, "cli.daemon_usage")}`);
    return 1;
  }

  if (sub === "install") {
    const remote = resolveRemoteConnection(config, deps.env);
    if (remote.apiUrl === undefined || remote.apiToken === undefined) {
      deps.stderr(`  ${t(locale, "cli.remote_not_configured")}`);
      return 1;
    }
    try {
      const res = await installDaemonTask(deps.scheduler);
      if (!res.ok) {
        deps.stderr(`  ${t(locale, "cli.daemon_windows_only")}`);
        return 1;
      }
      deps.stdout(`  ${t(locale, "cli.daemon_installed", { taskName: res.data.taskName })}`);
      return 0;
    } catch {
      deps.stderr(`  ${t(locale, "err.unexpected")}`);
      return 1;
    }
  }

  if (sub === "uninstall") {
    try {
      const res = await uninstallDaemonTask(deps.scheduler);
      if (!res.ok) {
        deps.stderr(`  ${t(locale, "cli.daemon_windows_only")}`);
        return 1;
      }
      deps.stdout(`  ${t(locale, "cli.daemon_uninstalled", { taskName: res.data.taskName })}`);
      return 0;
    } catch {
      deps.stderr(`  ${t(locale, "err.unexpected")}`);
      return 1;
    }
  }

  if (sub !== "run") {
    deps.stderr(`  ${t(locale, "cli.daemon_usage")}`);
    return 1;
  }

  const remote = resolveRemoteConnection(config, deps.env);
  if (remote.apiUrl === undefined || remote.apiToken === undefined) {
    deps.stderr(`  ${t(locale, "cli.remote_not_configured")}`);
    return 1;
  }

  const client = new RemoteApiClient({
    baseUrl: remote.apiUrl,
    token: remote.apiToken,
    ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
  });
  const storage = new RemoteStorage(client);
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_DAEMON_POLL_INTERVAL_MS;
  const daemon = new NotificationDaemon({
    apiClient: client,
    storage,
    configStore: deps.configStore,
    notifier: deps.notifier ?? new NodeNotifierToastNotifier(),
    clock: deps.clock,
    pollIntervalMs,
    onError: (msg) => {
      deps.stderr(`  ${msg}`);
    },
  });

  deps.stdout(
    `  ${t(locale, "cli.daemon_started", { seconds: Math.max(1, Math.round(pollIntervalMs / 1000)) })}`,
  );
  await daemon.start();
  try {
    await (deps.waitForStopSignal ?? defaultWaitForStopSignal)();
  } finally {
    daemon.stop();
  }
  return 0;
}

/** Run CLI configuration/daemon subcommands or launch the REPL in remote (default) or `--local` dev mode. */
export async function runCli(
  argv: readonly string[] = [],
  deps: CliRunnerDeps = {},
): Promise<number> {
  const configStore = deps.configStore ?? new FileConfigStore();
  const env = deps.env ?? process.env;
  const clock = deps.clock ?? systemClock;
  const stdout = deps.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const stderr = deps.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));

  if (argv[0] === "config") {
    return handleConfigSubcommand(argv.slice(1), configStore, env, stdout, stderr);
  }

  if (argv[0] === "daemon") {
    return handleDaemonSubcommand(argv.slice(1), {
      configStore,
      env,
      clock,
      stdout,
      stderr,
      ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.notifier !== undefined ? { notifier: deps.notifier } : {}),
      ...(deps.scheduler !== undefined ? { scheduler: deps.scheduler } : {}),
      ...(deps.pollIntervalMs !== undefined ? { pollIntervalMs: deps.pollIntervalMs } : {}),
      ...(deps.waitForStopSignal !== undefined
        ? { waitForStopSignal: deps.waitForStopSignal }
        : {}),
    });
  }

  const ascii = shouldUseAscii(argv);
  const useLocal = argv.includes("--local");
  const config = await configStore.load();
  const locale: CliLocale = config.langCli ?? "en";

  if (useLocal) {
    // DEV-ONLY local file storage for offline testing when `--local` is explicitly passed.
    const storage = new DevFileStorage();
    const service = new LocalReminderService(storage, clock);
    const io = deps.ioFactory ? deps.ioFactory() : new ReadlineCliIo();
    const app = new CliApp({ service, storage, clock, configStore, io, ascii });
    try {
      await app.run();
      return 0;
    } finally {
      io.close?.();
    }
  }

  const remote = resolveRemoteConnection(config, env);
  if (remote.apiUrl === undefined || remote.apiToken === undefined) {
    stderr(`  ${t(locale, "cli.remote_not_configured")}`);
    return 1;
  }

  const client = new RemoteApiClient({
    baseUrl: remote.apiUrl,
    token: remote.apiToken,
    ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
  });
  const storage = new RemoteStorage(client);
  const service = new RemoteReminderService(client);
  const io = deps.ioFactory ? deps.ioFactory() : new ReadlineCliIo();
  const app = new CliApp({ service, storage, clock, configStore, io, ascii });

  try {
    await app.run();
    return 0;
  } catch (error: unknown) {
    if (error instanceof RemoteApiError) {
      stderr(`  ${t(locale, error.code, error.params)}`);
      return 1;
    }
    throw error;
  } finally {
    io.close?.();
  }
}
EOF