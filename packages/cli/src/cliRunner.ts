import { LocalReminderService, t, type Clock, type CliLocale } from "@niloofar/core";
import { CliApp } from "./app.js";
import {
  FileConfigStore,
  normalizeApiUrl,
  resolveRemoteConnection,
  type ConfigStore,
} from "./config.js";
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
}

const systemClock: Clock = {
  now: () => new Date(),
};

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

/** Run CLI configuration subcommands or launch the REPL in remote (default) or `--local` dev mode. */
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
