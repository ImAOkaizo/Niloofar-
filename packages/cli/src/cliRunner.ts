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
