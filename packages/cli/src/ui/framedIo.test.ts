import { describe, expect, it } from "vitest";
import type { CliIo } from "../io.js";
import { FramedIo } from "./framedIo.js";

class RecordingIo implements CliIo {
  readonly events: string[] = [];

  print(line: string): void {
    this.events.push("print:" + line);
  }

  ask(prompt: string): Promise<string | null> {
    this.events.push("ask:" + prompt);
    return Promise.resolve("answer");
  }
}

function makeIo(): { inner: RecordingIo; io: FramedIo } {
  const inner = new RecordingIo();
  return { inner, io: new FramedIo(inner, { ascii: false, color: false }) };
}

describe("FramedIo", () => {
  it("prints directly outside a screen", () => {
    const { inner, io } = makeIo();
    io.print("  plain line");
    expect(inner.events).toEqual(["print:  plain line"]);
  });

  it("draws the buffered lines in a frame when the screen ends", () => {
    const { inner, io } = makeIo();
    io.beginScreen({ title: "Help", hint: "/help" });
    io.print("  hello");
    expect(inner.events).toEqual([]);
    io.endScreen();
    expect(inner.events[0]?.startsWith("print:╭")).toBe(true);
    expect(inner.events.some((event) => event.includes("hello"))).toBe(true);
    expect(inner.events[inner.events.length - 1]?.startsWith("print:╰")).toBe(true);
  });

  it("draws the frame before a prompt is shown", async () => {
    const { inner, io } = makeIo();
    io.beginScreen({ title: "Menu" });
    io.print("  1) Language");
    const answer = await io.ask("> ");
    expect(answer).toBe("answer");
    expect(inner.events[inner.events.length - 1]).toBe("ask:> ");
    expect(inner.events.some((event) => event.includes("1) Language"))).toBe(true);
    io.print("  after the prompt");
    expect(inner.events[inner.events.length - 1]).toBe("print:  after the prompt");
  });

  it("drops a redundant leading rule header and prints nothing for an empty screen", () => {
    const { inner, io } = makeIo();
    io.beginScreen({ title: "Menu" });
    io.print("  ── Settings ──────────");
    io.print("  1) Language");
    io.endScreen();
    expect(inner.events.join("\n")).not.toContain("Settings");

    const empty = makeIo();
    empty.io.beginScreen({ title: "Menu" });
    empty.io.endScreen();
    expect(empty.inner.events).toEqual([]);
  });
});
