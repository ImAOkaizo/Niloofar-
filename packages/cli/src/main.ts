#!/usr/bin/env node
import { runCli } from "./cliRunner.js";

/** Start the Niloofar CLI (remote API by default, or `--local` for DEV-ONLY JSON storage). */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const exitCode = await runCli(argv);
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal error: ${message}\n`);
  process.exitCode = 1;
});
