import { LocalReminderService, type Clock } from "@niloofar/core";
import { CliApp } from "./app.js";
import { FileConfigStore } from "./config.js";
import { ReadlineCliIo, shouldUseAscii } from "./io.js";
import { DevFileStorage } from "./storage/devFile.js";

const systemClock: Clock = {
  now: () => new Date(),
};

/** Start the interactive terminal REPL using DEV-ONLY local JSON storage (replaced in M5). */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const ascii = shouldUseAscii(argv);
  const configStore = new FileConfigStore();
  // DEV-ONLY storage for Milestone 4 local testing; Milestone 5 replaces this with RemoteReminderService.
  const storage = new DevFileStorage();
  const service = new LocalReminderService(storage, systemClock);
  const io = new ReadlineCliIo();

  const app = new CliApp({
    service,
    storage,
    clock: systemClock,
    configStore,
    io,
    ascii,
  });

  try {
    await app.run();
  } finally {
    io.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal error: ${message}\n`);
  process.exitCode = 1;
});
