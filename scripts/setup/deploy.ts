import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUFFIX_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;

function parseNameArg(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--name") {
      const value = argv[i + 1];
      if (value === undefined || !SUFFIX_RE.test(value) || value.endsWith("-")) {
        throw new Error("Invalid --name suffix. Use lowercase letters, digits, and hyphens.");
      }
      return value;
    }
    if (arg !== undefined && arg.startsWith("--name=")) {
      const value = arg.slice("--name=".length);
      if (!SUFFIX_RE.test(value) || value.endsWith("-")) {
        throw new Error("Invalid --name suffix. Use lowercase letters, digits, and hyphens.");
      }
      return value;
    }
  }
  return null;
}

function resolveWorkerDir(): string {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(scriptDir, "..", "..", "packages", "worker");
}

function runWranglerDeploy(workerDir: string, configFile: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "wrangler", "deploy", "--config", configFile], {
      cwd: workerDir,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve(code ?? 1);
    });
  });
}

async function main(): Promise<void> {
  const suffix = parseNameArg(process.argv.slice(2));
  const workerDir = resolveWorkerDir();
  const localConfig = suffix !== null ? `wrangler.local.${suffix}.toml` : "wrangler.local.toml";
  const localPath = path.join(workerDir, localConfig);

  let selectedConfig = localConfig;
  if (!existsSync(localPath)) {
    if (suffix !== null) {
      throw new Error(`Missing ${localConfig}. Run "pnpm setup:niloofar --name ${suffix}" first.`);
    }
    console.warn(
      `Warning: packages/worker/${localConfig} not found; falling back to wrangler.toml. Run "pnpm setup:niloofar" to generate it.`,
    );
    selectedConfig = "wrangler.toml";
  }

  const exitCode = await runWranglerDeploy(workerDir, selectedConfig);
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
