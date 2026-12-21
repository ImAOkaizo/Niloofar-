import { InMemoryStorage, LocalReminderService, type Clock } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { CliApp } from "../app.js";
import { InMemoryConfigStore } from "../config.js";
import type { CliIo } from "../io.js";
import { FramedIo } from "./framedIo.js";

class ScriptedIo implements CliIo {
  readonly out: string[] = [];

  constructor(private readonly inputs: string[]) {}

  print(line: string): void {
    this.out.push(line);
  }

  ask(): Promise<string | null> {
    return Promise.resolve(this.inputs.shift() ?? null);
  }
}

const clock: Clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };

function build(io: CliIo) {
  const storage = new InMemoryStorage();
  const service = new LocalReminderService(storage, clock);
  const configStore = new InMemoryConfigStore({ langCli: "en" });
  return new CliApp({ service, storage, clock, configStore, io, ascii: true });
}

describe("/home in the terminal", () => {
  it("prints the plain welcome again when the screen is not framed", async () => {
    const io = new ScriptedIo(["/home", "/exit"]);
    await build(io).run();
    expect(io.out.filter((line) => line.includes("Hello! I am Niloofar.")).length).toBe(2);
  });

  it("draws the lotus home screen in a frame on a real terminal", async () => {
    const inner = new ScriptedIo(["/home", "/exit"]);
    const io = new FramedIo(inner, { ascii: true, color: false });
    await build(io).run();
    const wordmarks = inner.out.filter((line) => line.includes("N I L O O F A R"));
    expect(wordmarks.length).toBe(2);
    expect(inner.out.some((line) => line.startsWith("+"))).toBe(true);
    expect(inner.out.join("\n")).toContain("pending");
  });
});
