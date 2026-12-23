import { InMemoryStorage, LocalReminderService, type Clock } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { CliApp } from "./app.js";
import { InMemoryConfigStore } from "./config.js";
import type { CliIo } from "./io.js";

class ScriptedIo implements CliIo {
  readonly out: string[] = [];

  constructor(private readonly inputs: (string | null)[]) {}

  print(line: string): void {
    this.out.push(line);
  }

  ask(): Promise<string | null> {
    return Promise.resolve(this.inputs.shift() ?? null);
  }
}

const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };

describe("CLI todo commands", () => {
  it("supports set, list (unicode & ascii), done, undone, edit, and del with confirmations", async () => {
    const storage = new InMemoryStorage();
    const service = new LocalReminderService(storage, clock);
    const configStore = new InMemoryConfigStore({ langCli: "en" });
    const io = new ScriptedIo([
      '/set todo -name "kharid" -date 1405 10 05 -tasks "berenj # rob # nokhod"',
      "/list todo",
      "/done todo 1 1",
      "/done todo 1 2",
      "/list todo",
      "/undone todo 1 2",
      '/edit todo 1 -date none -add "noon" -rm 3',
      "/del todo 1",
      "y",
      "/del todo all",
      "wrong",
      "/del todo all",
      "DELETE",
      "/exit",
    ]);

    await new CliApp({ service, storage, clock, configStore, io, ascii: false }).run();
    const text = io.out.join("\n");
    expect(text).toContain("Todo list created:");
    expect(text).toContain("(0/3)");
    expect(text).toContain("☐ berenj");
    expect(text).toContain("(2/3)");
    expect(text).toContain("☑ berenj");
    expect(text).toContain("Todo list #1 updated.");
    expect(text).toContain("Todo list #1 deleted.");

    const asciiIo = new ScriptedIo([
      '/set todo -name "test" -date none -tasks "one"',
      "/done todo 1 1",
      "/list todo",
      "/exit",
    ]);
    await new CliApp({ service, storage, clock, configStore, io: asciiIo, ascii: true }).run();
    expect(asciiIo.out.join("\n")).toContain("[x] one");
  });

  it("supports guided /set todo prompts", async () => {
    const storage = new InMemoryStorage();
    const service = new LocalReminderService(storage, clock);
    const configStore = new InMemoryConfigStore({ langCli: "en" });
    const io = new ScriptedIo(["/set todo", "My List", "none", "alpha # beta", "/exit"]);
    await new CliApp({ service, storage, clock, configStore, io, ascii: true }).run();
    expect(io.out.join("\n")).toContain("My List (0/2)");
  });
});
