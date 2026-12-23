import os from "node:os";
import path from "node:path";

/** Parsed command-line options for the Niloofar setup wizard. */
export interface WizardArgs {
  name: string | null;
  dryRun: boolean;
  help: boolean;
}

/** Resolved resource names and paths derived from the optional `--name` suffix. */
export interface WizardNames {
  suffix: string | null;
  workerName: string;
  dbName: string;
  wranglerConfigFile: string;
  wranglerConfigPath: string;
  niloofarHome: string;
  cliConfigPath: string;
  daemonTaskName: string;
}

/** Result returned by the injectable `CommandRunner`. */
export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Options passed to `CommandRunner.run`. */
export interface CommandRunOptions {
  cwd?: string;
  stdin?: string;
  inheritStdio?: boolean;
}

/** Subprocess runner abstraction mocked in unit tests. */
export interface CommandRunner {
  run(cmd: string, args: readonly string[], options?: CommandRunOptions): Promise<CommandResult>;
}

/** Interactive terminal I/O abstraction mocked in unit tests. */
export interface WizardIo {
  print(line: string): void;
  ask(prompt: string): Promise<string>;
  askHidden(prompt: string): Promise<string>;
  confirm(prompt: string, defaultValue?: boolean): Promise<boolean>;
}

/** Persisted shape matching `~/.niloofar/config.json`. */
export interface WizardCliConfig {
  langCli?: "en" | "fgl";
  apiUrl?: string;
  apiToken?: string;
}

/** Structured error raised by a failing wizard step with recovery guidance. */
export class WizardStepError extends Error {
  constructor(
    readonly step: string,
    readonly causeText: string,
    readonly recovery: string,
  ) {
    super(causeText);
    this.name = "WizardStepError";
  }
}

/** Tracks sensitive values and replaces them with `[REDACTED]` in any text. */
export class SecretRedactor {
  private readonly secrets = new Set<string>();

  /** Register a secret value to be scrubbed from all logs and error messages. */
  add(secret: string | undefined | null): void {
    if (secret !== undefined && secret !== null) {
      const trimmed = secret.trim();
      if (trimmed.length >= 4) {
        this.secrets.add(trimmed);
      }
    }
  }

  /** Return `text` with every registered secret replaced by `[REDACTED]`. */
  redact(text: string): string {
    let out = text;
    for (const secret of this.secrets) {
      if (out.includes(secret)) {
        out = out.split(secret).join("[REDACTED]");
      }
    }
    return out;
  }
}

const SUFFIX_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const DB_ID_KV_RE =
  /database_id["']?\s*[:=]\s*["']?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})["']?/i;
const WORKERS_DEV_URL_RE = /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i;
const ANY_HTTPS_URL_RE = /https:\/\/[a-z0-9.-]+(?::\d+)?/i;
const BOT_TOKEN_RE = /^\d{5,20}:[A-Za-z0-9_-]{20,}$/;
const DIGITS_ONLY_RE = /^[1-9]\d{4,19}$/;

/** Validate an optional `--name <suffix>` value. */
export function validateSuffix(raw: string): string | null {
  const trimmed = raw.trim();
  if (!SUFFIX_RE.test(trimmed) || trimmed.endsWith("-")) {
    return null;
  }
  return trimmed;
}

/** Parse CLI flags accepted by `pnpm setup:niloofar`. */
export function parseWizardArgs(
  argv: readonly string[],
): { ok: true; data: WizardArgs } | { ok: false; error: string } {
  let name: string | null = null;
  let dryRun = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--name") {
      const next = argv[i + 1];
      if (next === undefined) {
        return { ok: false, error: "Missing value for --name." };
      }
      const valid = validateSuffix(next);
      if (valid === null) {
        return {
          ok: false,
          error:
            "Invalid --name value. Use 1-31 lowercase letters, digits, or hyphens (not ending in '-').",
        };
      }
      name = valid;
      i += 1;
      continue;
    }
    if (arg.startsWith("--name=")) {
      const valid = validateSuffix(arg.slice("--name=".length));
      if (valid === null) {
        return {
          ok: false,
          error:
            "Invalid --name value. Use 1-31 lowercase letters, digits, or hyphens (not ending in '-').",
        };
      }
      name = valid;
      continue;
    }
    return { ok: false, error: `Unknown option: ${arg}` };
  }

  return { ok: true, data: { name, dryRun, help } };
}

/** Derive Worker name, D1 DB name, wrangler config path, and CLI config path from suffix. */
export function resolveWizardNames(
  repoRoot: string,
  suffix: string | null,
  homeDir: string = os.homedir(),
): WizardNames {
  const workerName = suffix !== null ? `niloofar-worker-${suffix}` : "niloofar-worker";
  const dbName = suffix !== null ? `niloofar-db-${suffix}` : "niloofar-db";
  const wranglerConfigFile =
    suffix !== null ? `wrangler.local.${suffix}.toml` : "wrangler.local.toml";
  const niloofarHome =
    suffix !== null ? path.join(homeDir, `.niloofar-${suffix}`) : path.join(homeDir, ".niloofar");
  const daemonTaskName = suffix !== null ? `NiloofarDaemon-${suffix}` : "NiloofarDaemon";

  return {
    suffix,
    workerName,
    dbName,
    wranglerConfigFile,
    wranglerConfigPath: path.join(repoRoot, "packages", "worker", wranglerConfigFile),
    niloofarHome,
    cliConfigPath: path.join(niloofarHome, "config.json"),
    daemonTaskName,
  };
}

/** Validate a Telegram BotFather token format without printing it. */
export function isValidBotToken(raw: string): boolean {
  return BOT_TOKEN_RE.test(raw.trim());
}

/** Validate a numeric Telegram owner ID (digits only). */
export function isValidOwnerId(raw: string): boolean {
  return DIGITS_ONLY_RE.test(raw.trim());
}

/** Check minimum Node.js major version (>= 20). */
export function parseMajorVersion(raw: string): number | null {
  const match = /(\d+)\./.exec(raw.trim());
  if (match === null || match[1] === undefined) {
    return null;
  }
  const major = Number(match[1]);
  return Number.isSafeInteger(major) ? major : null;
}

/** Extract the first JSON array from noisy CLI output (such as Wrangler banners). */
export function extractJsonArray(raw: string): unknown[] | null {
  const end = raw.lastIndexOf("]");
  for (let i = raw.indexOf("["); i !== -1 && i < end; i = raw.indexOf("[", i + 1)) {
    try {
      const parsed: unknown = JSON.parse(raw.slice(i, end + 1));
      if (Array.isArray(parsed)) return parsed as unknown[];
    } catch {
      // Not JSON here (for example "[WARNING]"); try the next bracket.
    }
  }
  return null;
}

/** Extract a D1 database UUID from `wrangler d1 create` output. */
export function extractDatabaseId(raw: string): string | null {
  const kv = DB_ID_KV_RE.exec(raw);
  if (kv !== null && kv[1] !== undefined) {
    return kv[1];
  }
  const fallback = UUID_RE.exec(raw);
  return fallback !== null ? fallback[0] : null;
}

/** Extract the deployed Worker URL from `wrangler deploy` output. */
export function extractWorkerUrl(raw: string): string | null {
  const workersDev = WORKERS_DEV_URL_RE.exec(raw);
  if (workersDev !== null) {
    return workersDev[0].replace(/\/+$/, "");
  }
  const anyHttps = ANY_HTTPS_URL_RE.exec(raw);
  if (anyHttps !== null && !anyHttps[0].includes("cloudflare.com")) {
    return anyHttps[0].replace(/\/+$/, "");
  }
  return null;
}

/** Detect missing `workers.dev` subdomain errors from Wrangler deploy output. */
export function isWorkersDevSubdomainError(raw: string): boolean {
  return /workers\.dev\s+subdomain|register\s+a\s+.*subdomain|need\s+to\s+register\s+a\s+workers\.dev/i.test(
    raw,
  );
}

/** Render the git-ignored generated wrangler config containing the real D1 database_id. */
export function buildWranglerLocalToml(names: WizardNames, databaseId: string): string {
  return [
    "# Auto-generated by pnpm setup:niloofar - DO NOT COMMIT (git-ignored).",
    `name = "${names.workerName}"`,
    'main = "src/index.ts"',
    'compatibility_date = "2025-12-01"',
    "",
    "[[d1_databases]]",
    'binding = "DB"',
    `database_name = "${names.dbName}"`,
    `database_id = "${databaseId}"`,
    "",
    "# Cron triggers: every minute sends Telegram reminders; 03:00 UTC daily cleans up old items.",
    "[triggers]",
    'crons = ["* * * * *", "0 3 * * *"]',
    "",
  ].join("\n");
}

/** Check whether `wrangler whoami` output indicates an authenticated Cloudflare session. */
export function isWranglerAuthenticated(result: CommandResult): boolean {
  const combined = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode !== 0) {
    return false;
  }
  return !/not authenticated|please run .*wrangler login|you are not logged in/i.test(combined);
}

/** Format a step failure with cause and recovery guidance (always redacted). */
export function formatFailure(err: WizardStepError, redactor: SecretRedactor): string {
  return [
    "",
    `[FAILED] Step: ${err.step}`,
    `Cause: ${redactor.redact(err.causeText)}`,
    `How to continue: ${redactor.redact(err.recovery)}`,
    "",
  ].join("\n");
}
