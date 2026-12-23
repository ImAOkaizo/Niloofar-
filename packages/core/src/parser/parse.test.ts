import { describe, expect, it } from "vitest";
import {
  createDefaultCommandRegistry,
  createDefaultItemTypeRegistry,
  getHelpEntries,
} from "../commands/registry.js";
import { parseCommand } from "./parse.js";
import { tokenize } from "./tokenizer.js";

describe("tokenizer", () => {
  it("splits by whitespace, groups double quotes, and preserves typed characters", () => {
    const res = tokenize('/set rem -date ۱۴۰۵ ۰۹ ۲۴ -name "azmon fizik ۱"');
    expect(res).toEqual({
      ok: true,
      data: [
        { value: "/set", quoted: false },
        { value: "rem", quoted: false },
        { value: "-date", quoted: false },
        { value: "۱۴۰۵", quoted: false },
        { value: "۰۹", quoted: false },
        { value: "۲۴", quoted: false },
        { value: "-name", quoted: false },
        { value: "azmon fizik ۱", quoted: true },
      ],
    });
  });

  it("supports escaped quotes and empty quoted strings", () => {
    const res = tokenize('-name "say \\"hi\\"" -n ""');
    expect(res).toEqual({
      ok: true,
      data: [
        { value: "-name", quoted: false },
        { value: 'say "hi"', quoted: true },
        { value: "-n", quoted: false },
        { value: "", quoted: true },
      ],
    });
  });

  it("returns err.unclosed_quote when quote is not closed", () => {
    expect(tokenize('/set rem -name "azmon')).toEqual({
      ok: false,
      code: "err.unclosed_quote",
    });
  });
});

describe("parseCommand", () => {
  it("parses the reference /set rem command with unquoted 3-part date and quotes", () => {
    const res = parseCommand('/set rem -date 1405 09 24 -time 18:00 -name "azmon fizik"');
    expect(res).toEqual({
      ok: true,
      data: {
        kind: "set",
        itemType: "rem",
        flags: {
          date: "1405 09 24",
          time: "18:00",
          name: "azmon fizik",
        },
      },
    });
  });

  it("normalizes date/time/pre/id digits while preserving Persian digits in reminder names", () => {
    expect(parseCommand('/set rem -d ۰۵/۰۹/۲۴ -t ۸:۰۵ -n "آزمون ۱" -pre ۱۵')).toEqual({
      ok: true,
      data: {
        kind: "set",
        itemType: "rem",
        flags: {
          date: "05/09/24",
          time: "8:05",
          name: "آزمون ۱",
          pre: "15",
        },
      },
    });

    expect(parseCommand('/set rem -date ۱۴۰۵ ۰۹ ۲۴ -n "فصل ۲"')).toEqual({
      ok: true,
      data: {
        kind: "set",
        itemType: "rem",
        flags: {
          date: "1405 09 24",
          name: "فصل ۲",
        },
      },
    });

    expect(parseCommand("/set rem")).toEqual({
      ok: true,
      data: { kind: "set", itemType: "rem", flags: {} },
    });
  });

  it("captures negative integer flag values instead of treating them as flags", () => {
    expect(parseCommand("/set rem -pre -5")).toEqual({
      ok: true,
      data: { kind: "set", itemType: "rem", flags: { pre: "-5" } },
    });
  });

  it("parses /list, /edit, and /del variants", () => {
    expect(parseCommand("/list rem")).toEqual({
      ok: true,
      data: { kind: "list", itemType: "rem" },
    });

    expect(parseCommand("/edit rem ۳ -time 19:30")).toEqual({
      ok: true,
      data: { kind: "edit", itemType: "rem", id: 3, flags: { time: "19:30" } },
    });

    expect(parseCommand("/edit rem 3")).toEqual({
      ok: true,
      data: { kind: "edit", itemType: "rem", id: 3, flags: {} },
    });

    expect(parseCommand("/del rem")).toEqual({
      ok: true,
      data: { kind: "del", itemType: "rem", target: { mode: "prompt" } },
    });

    expect(parseCommand("/del rem 2")).toEqual({
      ok: true,
      data: { kind: "del", itemType: "rem", target: { mode: "one", id: 2 } },
    });

    expect(parseCommand("/del rem all")).toEqual({
      ok: true,
      data: { kind: "del", itemType: "rem", target: { mode: "all" } },
    });
  });

  it("parses standalone /help, /start, /exit, and /setting commands", () => {
    expect(parseCommand("/help")).toEqual({ ok: true, data: { kind: "help" } });
    expect(parseCommand("/start")).toEqual({ ok: true, data: { kind: "start" } });
    expect(parseCommand("/exit")).toEqual({ ok: true, data: { kind: "exit" } });
    expect(parseCommand("/setting")).toEqual({
      ok: true,
      data: { kind: "setting", mode: "menu" },
    });
    expect(parseCommand("/setting pre ۱۵")).toEqual({
      ok: true,
      data: { kind: "setting", mode: "set", key: "pre", value: "15" },
    });
    expect(parseCommand("/setting channels telegram windows")).toEqual({
      ok: true,
      data: { kind: "setting", mode: "set", key: "channels", value: "telegram windows" },
    });
  });

  it("returns localized error codes for invalid commands, types, flags, and IDs", () => {
    expect(parseCommand("/foo rem")).toEqual({
      ok: false,
      code: "err.unknown_command",
      params: { command: "/foo" },
    });
    expect(parseCommand("/set")).toEqual({ ok: false, code: "err.missing_type" });
    expect(parseCommand("/set note")).toEqual({
      ok: false,
      code: "err.unknown_type",
      params: { type: "note" },
    });
    expect(parseCommand("/set rem -foo bar")).toEqual({
      ok: false,
      code: "err.unknown_flag",
      params: { flag: "-foo", valid: "-name, -n, -date, -d, -time, -t, -pre" },
    });
    expect(parseCommand("/set rem -name")).toEqual({
      ok: false,
      code: "err.missing_flag_value",
      params: { flag: "-name" },
    });
    expect(parseCommand("/set rem -name -time 18:00")).toEqual({
      ok: false,
      code: "err.missing_flag_value",
      params: { flag: "-name" },
    });
    expect(parseCommand("/edit rem")).toEqual({ ok: false, code: "err.missing_id" });
    expect(parseCommand("/done todo 1")).toEqual({
      ok: false,
      code: "err.missing_task_id",
      params: { cmd: "done" },
    });
    expect(parseCommand("/undone todo 1")).toEqual({
      ok: false,
      code: "err.missing_task_id",
      params: { cmd: "undone" },
    });
    expect(parseCommand("/edit rem abc")).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "abc" },
    });
    expect(parseCommand("/del rem 0")).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "0" },
    });
    expect(parseCommand("/list rem extra")).toEqual({
      ok: false,
      code: "err.unexpected_arg",
      params: { arg: "extra" },
    });
  });

  it("supports registering new item types generically without changing parser logic", () => {
    const itemTypes = createDefaultItemTypeRegistry().register({
      type: "note",
      supportedVerbs: ["set", "list", "edit", "del"],
      flags: [{ key: "title", aliases: ["-title", "-t"] }],
    });

    const res = parseCommand('/set note -title "ideas"', { itemTypes });
    expect(res).toEqual({
      ok: true,
      data: { kind: "set", itemType: "note", flags: { title: "ideas" } },
    });
  });
});

describe("command registry & auto-generated /help", () => {
  it("derives surface-specific /help entries with descriptions separate from usage", () => {
    const registry = createDefaultCommandRegistry();
    const cliHelp = getHelpEntries(registry, "cli", "fgl");
    const tgHelp = getHelpEntries(registry, "telegram", "fa");

    expect(cliHelp.some((entry) => entry.name === "start")).toBe(false);
    expect(cliHelp.some((entry) => entry.name === "exit")).toBe(true);
    expect(tgHelp.some((entry) => entry.name === "start")).toBe(true);
    expect(tgHelp.some((entry) => entry.name === "exit")).toBe(false);

    const cliSet = cliHelp.find((entry) => entry.name === "set");
    const tgSet = tgHelp.find((entry) => entry.name === "set");
    expect(cliSet?.description).toBe("Sakht-e yaadavar ya list-e kar");
    expect(cliSet?.description.startsWith("/set")).toBe(false);
    expect(tgSet?.description).toBe("ساخت یادآور یا لیست کار");
  });

  it("parses todo commands, flags, separators, and two-number done/undone", () => {
    expect(
      parseCommand('/set todo -name "خرید ۲" -date 1405 10 05 -tasks "berenj # ۲ نان"'),
    ).toEqual({
      ok: true,
      data: {
        kind: "set",
        itemType: "todo",
        flags: { name: "خرید ۲", date: "1405 10 05", tasks: "berenj # ۲ نان" },
      },
    });
    expect(parseCommand('/edit todo 2 -date none -add "۳ سیب" -rm 1')).toEqual({
      ok: true,
      data: {
        kind: "edit",
        itemType: "todo",
        id: 2,
        flags: { date: "none", add: "۳ سیب", rm: "1" },
      },
    });
    expect(parseCommand("/done todo ۲ ۳")).toEqual({
      ok: true,
      data: { kind: "done", itemType: "todo", listId: 2, taskId: 3 },
    });
    expect(parseCommand("/undone todo 2 3")).toEqual({
      ok: true,
      data: { kind: "undone", itemType: "todo", listId: 2, taskId: 3 },
    });
    expect(parseCommand("/done rem 1 2").ok).toBe(false);
  });
});
