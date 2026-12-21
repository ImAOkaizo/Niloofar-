import { describe, expect, it } from "vitest";
import { renderFrame, visibleLength } from "./frame.js";

const ESC = String.fromCharCode(27);
const stripAnsi = (text: string): string =>
  text
    .split(ESC)
    .map((part, i) => (i === 0 ? part : part.replace(/^\[[0-9;]*m/, "")))
    .join("");

describe("renderFrame", () => {
  const base = {
    title: "Help",
    lines: ["short", "a somewhat longer line of text"],
    hint: "/set rem · /help",
  };

  it("draws a rounded frame whose lines all have the same width", () => {
    const rows = renderFrame({ ...base, ascii: false, color: false });
    const widths = new Set(rows.map(visibleLength));
    expect(widths.size).toBe(1);
    expect(rows[0]?.startsWith("╭")).toBe(true);
    expect(rows[rows.length - 1]?.endsWith("╯")).toBe(true);
    expect(rows[0]).toContain("Niloofar ─ Help");
    expect(rows[rows.length - 1]).toContain("/set rem · /help");
    expect(visibleLength(rows[0] ?? "")).toBeGreaterThanOrEqual(46);
  });

  it("falls back to a pure ASCII box", () => {
    const rows = renderFrame({ ...base, hint: "/set rem | /help", ascii: true, color: false });
    for (const row of rows) {
      expect(/^[\x20-\x7e]+$/.test(row), row).toBe(true);
    }
    expect(new Set(rows.map(visibleLength)).size).toBe(1);
  });

  it("adds color only on request and keeps the same visible layout", () => {
    const plain = renderFrame({ ...base, ascii: false, color: false });
    const colored = renderFrame({ ...base, ascii: false, color: true });
    expect(colored.join("\n")).toContain(ESC);
    expect(colored.map(stripAnsi)).toEqual(plain);
  });

  it("truncates long lines so the frame fits the terminal width", () => {
    const rows = renderFrame({
      title: "List",
      lines: ["x".repeat(200)],
      ascii: false,
      color: false,
      maxWidth: 60,
    });
    expect(rows.every((row) => visibleLength(row) <= 62)).toBe(true);
    expect(rows[1]).toContain("…");
    expect(new Set(rows.map(visibleLength)).size).toBe(1);
  });
});
