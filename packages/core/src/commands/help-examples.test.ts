import { describe, expect, it } from "vitest";
import { parseCommand } from "../parser/parse.js";
import {
  createDefaultCommandRegistry,
  createDefaultItemTypeRegistry,
  getHelpEntries,
} from "./registry.js";

describe("help examples", () => {
  const commands = createDefaultCommandRegistry();
  const itemTypes = createDefaultItemTypeRegistry();

  it("gives the main commands an example that the real parser accepts", () => {
    const entries = getHelpEntries(commands, "cli", "en");
    const withExamples = entries.filter((entry) => entry.example !== undefined);
    expect(withExamples.map((entry) => entry.name)).toEqual([
      "set",
      "list",
      "edit",
      "del",
      "done",
      "undone",
      "setting",
    ]);
    for (const entry of withExamples) {
      const parsed = parseCommand(entry.example ?? "", { commands, itemTypes });
      expect(parsed.ok, entry.name + ": " + String(entry.example)).toBe(true);
    }
  });

  it("describes every Telegram command in a specific way for each locale", () => {
    for (const locale of ["en", "fa"] as const) {
      for (const entry of getHelpEntries(commands, "telegram", locale)) {
        expect(entry.description.length, entry.name + " (" + locale + ")").toBeGreaterThan(8);
      }
    }
  });
});
