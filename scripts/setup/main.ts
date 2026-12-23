import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTerminalWizardIo } from "./io.js";
import { createNodeCommandRunner } from "./runner.js";
import { SecretRedactor, WizardStepError, formatFailure, parseWizardArgs } from "./types.js";
import { runSetupWizard } from "./wizard.js";

function printHelp(): void {
  process.stdout.write(
    [
      "Usage: pnpm setup:niloofar [--name <suffix>] [--dry-run]",
      "",
      "Options:",
      "  --name <suffix>  Create/use separate Worker, D1 DB, wrangler config, and CLI config",
      "  --dry-run        Preview every step without changing anything",
      "  -h, --help       Show this help message",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const parsed = parseWizardArgs(process.argv.slice(2));
  if (!parsed.ok) {
    process.stderr.write(`${parsed.error}\n`);
    printHelp();
    process.exitCode = 1;
    return;
  }
  if (parsed.data.help) {
    printHelp();
    return;
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..", "..");
  const io = createTerminalWizardIo();

  try {
    await runSetupWizard({
      repoRoot,
      args: parsed.data,
      io,
      runner: createNodeCommandRunner(),
      fetchImpl: fetch,
      platform: process.platform,
      nodeVersion: process.versions.node,
    });
  } catch (error: unknown) {
    const redactor = new SecretRedactor();
    if (error instanceof WizardStepError) {
      io.print(formatFailure(error, redactor));
    } else {
      io.print(
        formatFailure(
          new WizardStepError(
            "Setup wizard",
            error instanceof Error ? error.message : String(error),
            "Fix the issue above and re-run pnpm setup:niloofar.",
          ),
          redactor,
        ),
      );
    }
    process.exitCode = 1;
  }
}

void main();
