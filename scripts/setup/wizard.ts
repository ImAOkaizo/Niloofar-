import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  SecretRedactor,
  WizardStepError,
  buildWranglerLocalToml,
  extractDatabaseId,
  extractJsonArray,
  extractWorkerUrl,
  isValidBotToken,
  isValidOwnerId,
  isWorkersDevSubdomainError,
  isWranglerAuthenticated,
  parseMajorVersion,
  resolveWizardNames,
  type CommandRunner,
  type WizardArgs,
  type WizardCliConfig,
  type WizardIo,
  type WizardNames,
} from "./types.js";

/** Dependencies injected into `runSetupWizard` for deterministic testing. */
export interface SetupWizardDeps {
  repoRoot: string;
  args: WizardArgs;
  io: WizardIo;
  runner: CommandRunner;
  fetchImpl: typeof fetch;
  platform: NodeJS.Platform;
  nodeVersion: string;
  homeDir?: string;
  generateSecret?: () => string;
}

/** Summary returned by `runSetupWizard`. */
export interface SetupWizardSummary {
  dryRun: boolean;
  names: WizardNames;
  databaseId: string;
  workerUrl: string | null;
  secretsUpdated: string[];
  cliConfigWritten: boolean;
  daemonInstalled: boolean;
}

function defaultGenerateSecret(): string {
  return randomBytes(32).toString("hex");
}

function parseSemver(raw: string): { major: number; minor: number; patch: number } | null {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(raw.trim());
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: match[3] !== undefined ? Number(match[3]) : 0,
  };
}

/** Require Node.js >= 22.19.0 (major and minor check). */
export function isNodeVersionSupported(raw: string): boolean {
  const parsed = parseSemver(raw);
  if (parsed === null) {
    return false;
  }
  if (parsed.major !== 22) {
    return parsed.major > 22;
  }
  return parsed.minor >= 19;
}

/** Detect Wrangler errors that specifically mean the Worker does not exist yet. */
export function isWorkerNotFoundError(raw: string): boolean {
  return /does\s+not\s+exist|worker\s+not\s+found|could\s+not\s+find|code["']?\s*[:=]\s*10007|\b10007\b/i.test(
    raw,
  );
}

function parseExistingCliConfig(raw: string): WizardCliConfig {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    const obj = parsed as Record<string, unknown>;
    const config: WizardCliConfig = {};
    if (obj.langCli === "en" || obj.langCli === "fgl") {
      config.langCli = obj.langCli;
    }
    if (typeof obj.apiUrl === "string" && obj.apiUrl.trim().length > 0) {
      config.apiUrl = obj.apiUrl.trim().replace(/\/+$/, "");
    }
    if (typeof obj.apiToken === "string" && obj.apiToken.trim().length > 0) {
      config.apiToken = obj.apiToken.trim();
    }
    return config;
  } catch {
    return {};
  }
}

async function loadExistingCliConfig(filePath: string): Promise<WizardCliConfig | null> {
  try {
    const raw = await readFile(filePath, "utf8");
    return parseExistingCliConfig(raw);
  } catch {
    return null;
  }
}

async function writeFileAtomic(filePath: string, content: string, mode: number): Promise<void> {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.tmp`;
  await writeFile(tempPath, content, { encoding: "utf8", mode });
  await rename(tempPath, filePath);
  try {
    await chmod(filePath, mode);
  } catch {
    // Windows NTFS ignores POSIX chmod; owner-only mode is best-effort.
  }
}

async function checkPrerequisitesAndAuth(deps: SetupWizardDeps): Promise<void> {
  const step = "1/8 Check Node, pnpm, and Cloudflare login";
  deps.io.print(`\n[${step}]`);

  if (!isNodeVersionSupported(deps.nodeVersion)) {
    throw new WizardStepError(
      step,
      `Node.js 22.19.0+ is required (found ${deps.nodeVersion}).`,
      "Install Node.js 22.19.0 or newer, reopen your terminal, and run pnpm setup:niloofar again.",
    );
  }

  const pnpmRes = await deps.runner.run("pnpm", ["--version"], { cwd: deps.repoRoot });
  const pnpmMajor = parseMajorVersion(pnpmRes.stdout);
  if (pnpmRes.exitCode !== 0 || pnpmMajor === null || pnpmMajor < 10) {
    throw new WizardStepError(
      step,
      `pnpm 10+ is required (found "${pnpmRes.stdout.trim() || pnpmRes.stderr.trim()}").`,
      "Install pnpm 10+ (e.g. corepack enable or npm i -g pnpm) and run pnpm setup:niloofar again.",
    );
  }
  deps.io.print(`  Node ${deps.nodeVersion}, pnpm ${pnpmRes.stdout.trim()}`);

  const whoami = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/worker", "exec", "wrangler", "whoami"],
    { cwd: deps.repoRoot },
  );
  if (isWranglerAuthenticated(whoami)) {
    deps.io.print("  Cloudflare login: OK");
    return;
  }

  if (deps.args.dryRun) {
    deps.io.print("  [dry-run] Would run: wrangler login");
    return;
  }

  deps.io.print("  Not logged in to Cloudflare. Running wrangler login...");
  const loginRes = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/worker", "exec", "wrangler", "login"],
    { cwd: deps.repoRoot, inheritStdio: true },
  );
  if (loginRes.exitCode !== 0) {
    throw new WizardStepError(
      step,
      "wrangler login did not complete.",
      "Run pnpm --filter @niloofar/worker exec wrangler login, then re-run pnpm setup:niloofar.",
    );
  }

  const verify = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/worker", "exec", "wrangler", "whoami"],
    { cwd: deps.repoRoot },
  );
  if (!isWranglerAuthenticated(verify)) {
    throw new WizardStepError(
      step,
      "Cloudflare authentication could not be verified after login.",
      "Confirm login with pnpm --filter @niloofar/worker exec wrangler whoami and re-run setup.",
    );
  }
  deps.io.print("  Cloudflare login: OK");
}

function findDatabaseUuid(stdout: string, targetName: string): string | null {
  const arr = extractJsonArray(stdout);
  if (arr === null) {
    return null;
  }
  for (const item of arr) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const row = item as Record<string, unknown>;
    if (row.name === targetName && typeof row.uuid === "string" && row.uuid.trim().length > 0) {
      return row.uuid.trim();
    }
  }
  return null;
}

async function ensureD1Database(deps: SetupWizardDeps, names: WizardNames): Promise<string> {
  const step = "2/8 Create or reuse D1 database";
  deps.io.print(`\n[${step}]`);

  const listRes = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/worker", "exec", "wrangler", "d1", "list", "--json"],
    { cwd: deps.repoRoot },
  );
  const existing = findDatabaseUuid(listRes.stdout, names.dbName);
  if (existing !== null) {
    deps.io.print(`  Reusing existing D1 database "${names.dbName}" (no data modified).`);
    return existing;
  }

  if (deps.args.dryRun) {
    deps.io.print(`  [dry-run] Would create D1 database "${names.dbName}".`);
    return "00000000-0000-0000-0000-000000000000";
  }

  deps.io.print(`  Creating D1 database "${names.dbName}"...`);
  const createRes = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/worker", "exec", "wrangler", "d1", "create", names.dbName],
    { cwd: deps.repoRoot },
  );
  if (createRes.exitCode !== 0) {
    throw new WizardStepError(
      step,
      createRes.stderr.trim() || createRes.stdout.trim() || "wrangler d1 create failed.",
      "Verify your Cloudflare account D1 quota and login, then re-run pnpm setup:niloofar.",
    );
  }

  const parsedId = extractDatabaseId(`${createRes.stdout}\n${createRes.stderr}`);
  if (parsedId !== null) {
    deps.io.print(`  Created D1 database "${names.dbName}".`);
    return parsedId;
  }

  const recheck = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/worker", "exec", "wrangler", "d1", "list", "--json"],
    { cwd: deps.repoRoot },
  );
  const recheckedId = findDatabaseUuid(recheck.stdout, names.dbName);
  if (recheckedId !== null) {
    return recheckedId;
  }

  throw new WizardStepError(
    step,
    `Created database "${names.dbName}" but could not parse its database_id.`,
    "Run wrangler d1 list, confirm the database exists, and re-run pnpm setup:niloofar.",
  );
}

async function writeGeneratedWranglerConfig(
  deps: SetupWizardDeps,
  names: WizardNames,
  databaseId: string,
): Promise<void> {
  const step = "3/8 Write git-ignored wrangler config";
  deps.io.print(`\n[${step}]`);

  const toml = buildWranglerLocalToml(names, databaseId);
  if (deps.args.dryRun) {
    deps.io.print(`  [dry-run] Would write packages/worker/${names.wranglerConfigFile}`);
    return;
  }
  await writeFileAtomic(names.wranglerConfigPath, toml, 0o600);
  deps.io.print(`  Wrote packages/worker/${names.wranglerConfigFile} (git-ignored).`);
}

async function checkWorkerExists(
  deps: SetupWizardDeps,
  names: WizardNames,
  step: string,
  redactor: SecretRedactor,
): Promise<boolean> {
  const res = await deps.runner.run(
    "pnpm",
    [
      "--filter",
      "@niloofar/worker",
      "exec",
      "wrangler",
      "deployments",
      "list",
      "--config",
      names.wranglerConfigFile,
      "--json",
    ],
    { cwd: deps.repoRoot },
  );
  const combined = `${res.stdout}\n${res.stderr}`;
  if (res.exitCode !== 0) {
    if (isWorkerNotFoundError(combined)) {
      return false;
    }
    throw new WizardStepError(
      step,
      redactor.redact(
        `Could not check existing deployments for "${names.workerName}": ${res.stderr.trim() || res.stdout.trim() || "unknown error"}`,
      ),
      "Check your network/Cloudflare login with wrangler whoami, then re-run pnpm setup:niloofar.",
    );
  }
  const arr = extractJsonArray(res.stdout);
  if (arr === null) {
    throw new WizardStepError(
      step,
      `Could not parse wrangler deployments list output for "${names.workerName}".`,
      "Confirm your Wrangler version is up to date and re-run pnpm setup:niloofar.",
    );
  }
  return arr.length > 0;
}

async function buildMigrateAndDeploy(
  deps: SetupWizardDeps,
  names: WizardNames,
  redactor: SecretRedactor,
): Promise<{ workerUrl: string | null; workerExisted: boolean }> {
  const step = "4/8 Build, migrate D1, and deploy Worker";
  deps.io.print(`\n[${step}]`);

  if (deps.args.dryRun) {
    deps.io.print("  [dry-run] Would build @niloofar/core.");
    deps.io.print(
      `  [dry-run] Would run D1 remote migrations on "${names.dbName}" using ${names.wranglerConfigFile}.`,
    );
    deps.io.print(`  [dry-run] Would deploy Worker "${names.workerName}".`);
    return {
      workerUrl: `https://${names.workerName}.example.workers.dev`,
      workerExisted: false,
    };
  }

  const workerExisted = await checkWorkerExists(deps, names, step, redactor);
  if (workerExisted) {
    const ok = await deps.io.confirm(
      `Worker "${names.workerName}" already exists. Deploy over it?`,
      false,
    );
    if (!ok) {
      throw new WizardStepError(
        step,
        "Deployment cancelled by user.",
        "Re-run with --name <suffix> to create a separate Worker, or confirm when prompted.",
      );
    }
  }

  const coreBuild = await deps.runner.run("pnpm", ["--filter", "@niloofar/core", "build"], {
    cwd: deps.repoRoot,
  });
  if (coreBuild.exitCode !== 0) {
    throw new WizardStepError(
      step,
      redactor.redact(coreBuild.stderr.trim() || coreBuild.stdout.trim() || "Core build failed."),
      "Fix the build error above and re-run pnpm setup:niloofar.",
    );
  }

  deps.io.print(`  Applying remote migrations to "${names.dbName}"...`);
  const migrate = await deps.runner.run(
    "pnpm",
    [
      "--filter",
      "@niloofar/worker",
      "exec",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      names.dbName,
      "--remote",
      "--config",
      names.wranglerConfigFile,
    ],
    { cwd: deps.repoRoot, inheritStdio: true },
  );
  if (migrate.exitCode !== 0) {
    throw new WizardStepError(
      step,
      "Remote D1 migration failed.",
      "Inspect the Wrangler output above, ensure your login is valid, and re-run pnpm setup:niloofar.",
    );
  }

  deps.io.print(`  Deploying Worker "${names.workerName}"...`);
  const deploy = await deps.runner.run(
    "pnpm",
    [
      "--filter",
      "@niloofar/worker",
      "exec",
      "wrangler",
      "deploy",
      "--config",
      names.wranglerConfigFile,
    ],
    { cwd: deps.repoRoot },
  );
  const combined = `${deploy.stdout}\n${deploy.stderr}`;
  if (deploy.exitCode !== 0) {
    if (isWorkersDevSubdomainError(combined)) {
      throw new WizardStepError(
        step,
        "Your Cloudflare account does not have a workers.dev subdomain registered yet.",
        "Open Cloudflare Dashboard -> Workers & Pages -> Overview, register your free workers.dev subdomain, then re-run pnpm setup:niloofar.",
      );
    }
    throw new WizardStepError(
      step,
      redactor.redact(deploy.stderr.trim() || deploy.stdout.trim() || "wrangler deploy failed."),
      "Resolve the Wrangler deploy error above and re-run pnpm setup:niloofar.",
    );
  }

  const workerUrl = extractWorkerUrl(combined);
  if (workerUrl === null) {
    if (isWorkersDevSubdomainError(combined)) {
      throw new WizardStepError(
        step,
        "Could not obtain a workers.dev URL because no subdomain is registered.",
        "Register a free workers.dev subdomain in Cloudflare Dashboard -> Workers & Pages, then re-run pnpm setup:niloofar.",
      );
    }
    throw new WizardStepError(
      step,
      "Deploy succeeded, but no Worker URL was found in Wrangler output.",
      "Copy your Worker URL from Cloudflare Dashboard and re-run pnpm setup:niloofar.",
    );
  }

  deps.io.print(`  Worker URL: ${workerUrl}`);
  return { workerUrl, workerExisted };
}

async function listExistingSecrets(
  deps: SetupWizardDeps,
  names: WizardNames,
  workerExisted: boolean,
  redactor: SecretRedactor,
): Promise<Set<string>> {
  const step = "5/8 Collect secrets";
  const res = await deps.runner.run(
    "pnpm",
    [
      "--filter",
      "@niloofar/worker",
      "exec",
      "wrangler",
      "secret",
      "list",
      "--config",
      names.wranglerConfigFile,
    ],
    { cwd: deps.repoRoot },
  );
  const combined = `${res.stdout}\n${res.stderr}`;
  if (res.exitCode !== 0) {
    if (!workerExisted && isWorkerNotFoundError(combined)) {
      return new Set<string>();
    }
    throw new WizardStepError(
      step,
      redactor.redact(
        `Could not list existing Worker secrets: ${res.stderr.trim() || res.stdout.trim() || "unknown error"}`,
      ),
      "Stopping to avoid overwriting existing secrets without confirmation. Check your Cloudflare login and re-run pnpm setup:niloofar.",
    );
  }
  const arr = extractJsonArray(res.stdout);
  if (arr === null) {
    throw new WizardStepError(
      step,
      "Could not parse wrangler secret list output.",
      "Stopping to avoid overwriting existing secrets without confirmation. Check your Wrangler version and re-run pnpm setup:niloofar.",
    );
  }
  const result = new Set<string>();
  for (const item of arr) {
    if (typeof item !== "object" || item === null) {
      throw new WizardStepError(
        step,
        "Unexpected entry in wrangler secret list output.",
        "Stopping to avoid overwriting existing secrets without confirmation. Re-run after inspecting wrangler secret list.",
      );
    }
    const name = (item as Record<string, unknown>).name;
    if (typeof name !== "string" || name.length === 0) {
      throw new WizardStepError(
        step,
        "Secret entry missing name in wrangler secret list output.",
        "Stopping to avoid overwriting existing secrets without confirmation. Re-run after inspecting wrangler secret list.",
      );
    }
    result.add(name);
  }
  return result;
}

async function putSecret(
  deps: SetupWizardDeps,
  names: WizardNames,
  key: string,
  value: string,
  redactor: SecretRedactor,
): Promise<void> {
  redactor.add(value);
  const res = await deps.runner.run(
    "pnpm",
    [
      "--filter",
      "@niloofar/worker",
      "exec",
      "wrangler",
      "secret",
      "put",
      key,
      "--config",
      names.wranglerConfigFile,
    ],
    { cwd: deps.repoRoot, stdin: `${value}\n` },
  );
  if (res.exitCode !== 0) {
    throw new WizardStepError(
      "6/8 Store Worker secrets",
      redactor.redact(`Failed to store secret ${key}: ${res.stderr.trim() || res.stdout.trim()}`),
      "Check your Cloudflare login and re-run pnpm setup:niloofar (completed steps are safe to skip).",
    );
  }
}

async function promptBotToken(deps: SetupWizardDeps, redactor: SecretRedactor): Promise<string> {
  deps.io.print("  Create a bot with @BotFather in Telegram and copy the token.");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const raw = (await deps.io.askHidden("  BOT_TOKEN (hidden): ")).trim();
    redactor.add(raw);
    if (isValidBotToken(raw)) {
      return raw;
    }
    deps.io.print("  That does not look like a BotFather token. Please try again.");
  }
  throw new WizardStepError(
    "5/8 Collect secrets",
    "Invalid BOT_TOKEN entered 3 times.",
    "Copy the token from @BotFather (format: 123456789:ABC...) and re-run pnpm setup:niloofar.",
  );
}

async function promptOwnerId(deps: SetupWizardDeps): Promise<string> {
  deps.io.print(
    "  Find your numeric Telegram ID by messaging @userinfobot (digits only, e.g. 123456789).",
  );
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const raw = (await deps.io.ask("  OWNER_TELEGRAM_ID: ")).trim();
    if (isValidOwnerId(raw)) {
      return raw;
    }
    deps.io.print("  OWNER_TELEGRAM_ID must contain digits only.");
  }
  throw new WizardStepError(
    "5/8 Collect secrets",
    "Invalid OWNER_TELEGRAM_ID entered 3 times.",
    "Find your numeric user ID via @userinfobot and re-run pnpm setup:niloofar.",
  );
}

async function configureSecrets(
  deps: SetupWizardDeps,
  names: WizardNames,
  existingCliConfig: WizardCliConfig | null,
  workerExisted: boolean,
  redactor: SecretRedactor,
): Promise<{ apiToken: string | null; apiTokenChanged: boolean; updated: string[] }> {
  deps.io.print("\n[5/8 Collect secrets]");
  const generate = deps.generateSecret ?? defaultGenerateSecret;

  if (deps.args.dryRun) {
    if (names.suffix !== null) {
      deps.io.print(
        "  [dry-run] Warning: reusing the same bot token with --name moves the webhook away from the existing bot.",
      );
    }
    deps.io.print("  [dry-run] Would check existing Worker secrets.");
    deps.io.print("  [dry-run] Would prompt for BOT_TOKEN (hidden) and OWNER_TELEGRAM_ID.");
    deps.io.print("  [dry-run] Would generate API_TOKEN and WEBHOOK_SECRET if missing.");
    deps.io.print("\n[6/8 Store Worker secrets]");
    deps.io.print("  [dry-run] Would run wrangler secret put via stdin (no secrets in argv).");
    return { apiToken: null, apiTokenChanged: false, updated: [] };
  }

  const existing = await listExistingSecrets(deps, names, workerExisted, redactor);
  const toStore = new Map<string, string>();
  let apiTokenForClient: string | null = existingCliConfig?.apiToken ?? null;
  let apiTokenChanged = false;
  if (apiTokenForClient !== null) {
    redactor.add(apiTokenForClient);
  }

  const shouldSetBotToken =
    !existing.has("BOT_TOKEN") || (await deps.io.confirm("Replace existing BOT_TOKEN?", false));
  if (shouldSetBotToken) {
    if (names.suffix !== null) {
      deps.io.print(
        `  WARNING: Using the same Telegram bot token for "--name ${names.suffix}" will move its webhook away from your existing bot and stop updates there.`,
      );
      const confirmed = await deps.io.confirm(
        "Continue (using a separate bot token or intentionally moving the webhook)?",
        false,
      );
      if (!confirmed) {
        throw new WizardStepError(
          "5/8 Collect secrets",
          "Cancelled to avoid moving the webhook away from your existing bot.",
          `Create a separate bot with @BotFather, then re-run pnpm setup:niloofar --name ${names.suffix}.`,
        );
      }
    }
    toStore.set("BOT_TOKEN", await promptBotToken(deps, redactor));
  } else {
    deps.io.print("  Keeping existing BOT_TOKEN.");
  }

  if (
    !existing.has("OWNER_TELEGRAM_ID") ||
    (await deps.io.confirm("Replace existing OWNER_TELEGRAM_ID?", false))
  ) {
    toStore.set("OWNER_TELEGRAM_ID", await promptOwnerId(deps));
  } else {
    deps.io.print("  Keeping existing OWNER_TELEGRAM_ID.");
  }

  if (!existing.has("API_TOKEN")) {
    const token = generate();
    redactor.add(token);
    toStore.set("API_TOKEN", token);
    apiTokenForClient = token;
    apiTokenChanged = true;
    deps.io.print("  Generated new random API_TOKEN.");
  } else if (await deps.io.confirm("Replace existing API_TOKEN with a new random value?", false)) {
    const token = generate();
    redactor.add(token);
    toStore.set("API_TOKEN", token);
    apiTokenForClient = token;
    apiTokenChanged = true;
    deps.io.print("  Regenerated random API_TOKEN.");
  } else if (apiTokenForClient === null) {
    const pasted = (
      await deps.io.askHidden(
        "  Existing API_TOKEN not found locally. Paste it (hidden) or leave blank to skip: ",
      )
    ).trim();
    if (pasted.length > 0) {
      redactor.add(pasted);
      apiTokenForClient = pasted;
    }
  } else {
    deps.io.print("  Keeping existing API_TOKEN.");
  }

  if (
    !existing.has("WEBHOOK_SECRET") ||
    (await deps.io.confirm("Replace existing WEBHOOK_SECRET with a new random value?", false))
  ) {
    const secret = generate();
    redactor.add(secret);
    toStore.set("WEBHOOK_SECRET", secret);
    deps.io.print("  Generated random WEBHOOK_SECRET.");
  } else {
    deps.io.print("  Keeping existing WEBHOOK_SECRET.");
  }

  deps.io.print("\n[6/8 Store Worker secrets]");
  const updated: string[] = [];
  for (const [key, value] of toStore.entries()) {
    await putSecret(deps, names, key, value, redactor);
    deps.io.print(`  Stored ${key} via stdin.`);
    updated.push(key);
  }
  if (updated.length === 0) {
    deps.io.print("  No secrets changed.");
  }
  return { apiToken: apiTokenForClient, apiTokenChanged, updated };
}

async function setupTelegramAndCli(
  deps: SetupWizardDeps,
  names: WizardNames,
  workerUrl: string | null,
  apiToken: string | null,
  apiTokenChanged: boolean,
  existingCliConfig: WizardCliConfig | null,
  redactor: SecretRedactor,
): Promise<boolean> {
  const step = "7/8 Register Telegram webhook, write CLI config, and build CLI";
  deps.io.print(`\n[${step}]`);

  if (deps.args.dryRun) {
    deps.io.print("  [dry-run] Would call POST /api/telegram/setup and GET /api/telegram/status.");
    deps.io.print(`  [dry-run] Would write ${names.cliConfigPath} (mode 0600).`);
    deps.io.print("  [dry-run] Would build @niloofar/cli.");
    return false;
  }

  if (workerUrl === null || apiToken === null) {
    deps.io.print("  Skipped Telegram setup & CLI config (missing API_TOKEN locally).");
  } else {
    const headers = { Authorization: `Bearer ${apiToken}` };
    const setupRes = await deps.fetchImpl(`${workerUrl}/api/telegram/setup`, {
      method: "POST",
      headers,
    });
    if (!setupRes.ok) {
      throw new WizardStepError(
        step,
        redactor.redact(`POST /api/telegram/setup returned HTTP ${String(setupRes.status)}.`),
        "Verify BOT_TOKEN and API_TOKEN on the Worker, then re-run pnpm setup:niloofar.",
      );
    }

    const statusRes = await deps.fetchImpl(`${workerUrl}/api/telegram/status`, {
      method: "GET",
      headers,
    });
    if (!statusRes.ok) {
      throw new WizardStepError(
        step,
        redactor.redact(`GET /api/telegram/status returned HTTP ${String(statusRes.status)}.`),
        "Check Worker logs with wrangler tail and re-run pnpm setup:niloofar.",
      );
    }
    const statusJson = (await statusRes.json().catch(() => null)) as {
      ok?: boolean;
      data?: { url?: string; last_error_message?: string };
    } | null;
    const webhookUrl = statusJson?.data?.url ?? "";
    deps.io.print(`  Telegram webhook verified: ${redactor.redact(webhookUrl || "ok")}`);
  }

  let cliConfigWritten = false;
  if (workerUrl !== null && apiToken !== null) {
    const hasExisting =
      existingCliConfig?.apiUrl !== undefined && existingCliConfig.apiToken !== undefined;
    const shouldWrite =
      apiTokenChanged ||
      !hasExisting ||
      (await deps.io.confirm(`Replace existing CLI config at ${names.cliConfigPath}?`, false));
    if (shouldWrite) {
      const nextConfig: WizardCliConfig = {
        ...(existingCliConfig?.langCli !== undefined ? { langCli: existingCliConfig.langCli } : {}),
        apiUrl: workerUrl,
        apiToken,
      };
      await writeFileAtomic(names.cliConfigPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 0o600);
      deps.io.print(
        apiTokenChanged
          ? `  Updated ${names.cliConfigPath} with new API_TOKEN (mode 0600, langCli preserved).`
          : `  Wrote ${names.cliConfigPath} (mode 0600).`,
      );
      cliConfigWritten = true;
    } else {
      deps.io.print(`  Keeping existing ${names.cliConfigPath}.`);
    }
  }

  const cliBuild = await deps.runner.run("pnpm", ["--filter", "@niloofar/cli", "build"], {
    cwd: deps.repoRoot,
  });
  if (cliBuild.exitCode !== 0) {
    throw new WizardStepError(
      step,
      redactor.redact(cliBuild.stderr.trim() || cliBuild.stdout.trim() || "CLI build failed."),
      "Fix the CLI build error above and run pnpm --filter @niloofar/cli build.",
    );
  }
  deps.io.print("  Built @niloofar/cli.");
  return cliConfigWritten;
}

async function maybeInstallDaemon(deps: SetupWizardDeps, names: WizardNames): Promise<boolean> {
  const step = "8/8 Windows notification daemon";
  deps.io.print(`\n[${step}]`);

  if (deps.platform !== "win32") {
    deps.io.print("  Skipping Windows daemon (non-Windows OS).");
    return false;
  }

  if (names.suffix !== null) {
    deps.io.print(
      `  Named install detected. Set NILOOFAR_HOME=${names.niloofarHome} if you want a separate daemon.`,
    );
    return false;
  }

  if (deps.args.dryRun) {
    deps.io.print("  [dry-run] Would ask whether to install the Windows daemon.");
    return false;
  }

  const query = await deps.runner.run("schtasks", ["/Query", "/TN", names.daemonTaskName], {
    cwd: deps.repoRoot,
  });
  const alreadyInstalled = query.exitCode === 0;
  const prompt = alreadyInstalled
    ? "Windows notification daemon is already installed. Reinstall it?"
    : "Install the background Windows notification daemon?";
  const defaultAnswer = !alreadyInstalled;

  if (!(await deps.io.confirm(prompt, defaultAnswer))) {
    deps.io.print("  Skipped Windows daemon installation.");
    return false;
  }

  const installRes = await deps.runner.run(
    "pnpm",
    ["--filter", "@niloofar/cli", "start", "daemon", "install"],
    { cwd: deps.repoRoot, inheritStdio: true },
  );
  if (installRes.exitCode !== 0) {
    throw new WizardStepError(
      step,
      "Failed to install the Windows notification daemon.",
      "Open an elevated terminal and run: pnpm --filter @niloofar/cli start daemon install",
    );
  }
  deps.io.print("  Windows daemon installed.");
  return true;
}

/** Run the complete 8-step Niloofar setup wizard. */
export async function runSetupWizard(deps: SetupWizardDeps): Promise<SetupWizardSummary> {
  const redactor = new SecretRedactor();
  const names = resolveWizardNames(deps.repoRoot, deps.args.name, deps.homeDir);
  const modeLabel = deps.args.dryRun ? " (DRY RUN - no changes will be made)" : "";
  deps.io.print(`Niloofar Setup Wizard${modeLabel}`);
  if (names.suffix !== null) {
    deps.io.print(`  Named install: ${names.workerName} / ${names.dbName}`);
  }

  await checkPrerequisitesAndAuth(deps);
  const databaseId = await ensureD1Database(deps, names);
  await writeGeneratedWranglerConfig(deps, names, databaseId);
  const { workerUrl, workerExisted } = await buildMigrateAndDeploy(deps, names, redactor);
  const existingCliConfig = await loadExistingCliConfig(names.cliConfigPath);
  const { apiToken, apiTokenChanged, updated } = await configureSecrets(
    deps,
    names,
    existingCliConfig,
    workerExisted,
    redactor,
  );
  const cliConfigWritten = await setupTelegramAndCli(
    deps,
    names,
    workerUrl,
    apiToken,
    apiTokenChanged,
    existingCliConfig,
    redactor,
  );
  const daemonInstalled = await maybeInstallDaemon(deps, names);

  deps.io.print("\nSetup complete!");
  if (workerUrl !== null) {
    deps.io.print(`  Worker URL: ${workerUrl}`);
  }
  deps.io.print(`  CLI config: ${names.cliConfigPath}`);
  deps.io.print(
    "  Next: open your Telegram bot and send /start, or run: pnpm --filter @niloofar/cli start",
  );

  return {
    dryRun: deps.args.dryRun,
    names,
    databaseId,
    workerUrl,
    secretsUpdated: updated,
    cliConfigWritten,
    daemonInstalled,
  };
}
