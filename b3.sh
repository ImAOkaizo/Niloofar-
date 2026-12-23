#!/usr/bin/env bash
set -euo pipefail

cat <<'EOF' > packages/cli/src/todoCli.ts
import {
  formatDisplayDate,
  isoDateToCalendarDate,
  normalizeDigits,
  resolveTodoDueDate,
  splitTodoTasksInput,
  t,
  validateName,
  validateReminderId,
  type CliLocale,
  type DeleteTarget,
  type MessageParams,
  type ParsedFlags,
  type Storage,
  type TodoList,
  type TodoService,
  type UpdateTodoListPatch,
} from "@niloofar/core";
import type { CliIo, CliSymbols } from "./io.js";
import { loadCliSettings } from "./settings.js";

/** Dependencies injected into the terminal todo command handlers. */
export interface TodoCliContext {
  todoService: TodoService;
  storage: Storage;
  io: CliIo;
  symbols: CliSymbols;
  getLocale: () => CliLocale;
  printError: (code: string, params?: MessageParams) => void;
  isAscii: () => boolean;
}

function progressCounts(list: TodoList): { done: number; total: number } {
  const total = list.items.length;
  const done = list.items.filter((item) => item.done).length;
  return { done, total };
}

function printTodoCard(ctx: TodoCliContext, list: TodoList, calendar: "jalali" | "gregorian"): void {
  const locale = ctx.getLocale();
  const { done, total } = progressCounts(list);
  const header = t(locale, "todo.item_line", { id: list.id, name: list.name, done, total });
  const dateSuffix =
    list.dueDate !== null
      ? `  [${formatDisplayDate(isoDateToCalendarDate(list.dueDate, calendar), locale)}]`
      : "";
  ctx.io.print(`  ${header}${dateSuffix}`);
  for (const item of list.items) {
    const box = item.done ? ctx.symbols.checked : ctx.symbols.unchecked;
    ctx.io.print(`    ${String(item.id)}. ${box} ${item.text}`);
  }
}

function parseTodoEditField(raw: string): "name" | "date" | "add" | "rm" | "cancel" | null {
  const norm = normalizeDigits(raw).trim().toLowerCase();
  if (norm === "0" || norm === "/cancel") {
    return "cancel";
  }
  if (norm === "1" || norm === "name") {
    return "name";
  }
  if (norm === "2" || norm === "date") {
    return "date";
  }
  if (norm === "3" || norm === "add") {
    return "add";
  }
  if (norm === "4" || norm === "rm") {
    return "rm";
  }
  return null;
}

/** Handle `/set todo` with flag mode and guided prompts for missing fields. */
export async function handleSetTodoCli(ctx: TodoCliContext, flags: ParsedFlags): Promise<void> {
  const locale = ctx.getLocale();
  const settings = await loadCliSettings(ctx.storage, locale);
  const formatHint = settings.calendar === "jalali" ? "YYYY MM DD" : "YYYY-MM-DD";

  let name = flags.name;
  if (name === undefined) {
    ctx.io.print(`  ${t(locale, "todo.ask_name")}`);
    const answer = await ctx.io.ask("> ");
    if (answer === null) {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    name = answer;
  }
  const nameRes = validateName(name);
  if (!nameRes.ok) {
    ctx.printError(nameRes.code, nameRes.params);
    return;
  }

  let dueDate: string | null = null;
  let rawDate = flags.date;
  if (rawDate === undefined) {
    ctx.io.print(`  ${t(locale, "todo.ask_date", { format: formatHint })}`);
    const answer = await ctx.io.ask("> ");
    if (answer === null) {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    rawDate = answer;
  }
  const dueRes = resolveTodoDueDate(rawDate, settings.calendar);
  if (!dueRes.ok) {
    ctx.printError(dueRes.code, dueRes.params);
    return;
  }
  dueDate = dueRes.data;

  let rawTasks = flags.tasks;
  if (rawTasks === undefined && flags.name === undefined) {
    ctx.io.print(`  ${t(locale, "todo.ask_tasks")}`);
    const answer = await ctx.io.ask("> ");
    if (answer === null) {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    rawTasks = answer;
  }
  const tasks = rawTasks !== undefined ? splitTodoTasksInput(rawTasks) : [];

  const created = await ctx.todoService.create({ name: nameRes.data, dueDate, tasks });
  if (!created.ok) {
    ctx.printError(created.code, created.params);
    return;
  }
  ctx.io.print(`  ${ctx.symbols.ok} ${t(locale, "todo.created")}`);
  printTodoCard(ctx, created.data, settings.calendar);
}

/** Handle `/list todo` inside the shared terminal frame. */
export async function handleListTodoCli(ctx: TodoCliContext): Promise<void> {
  const locale = ctx.getLocale();
  ctx.io.beginScreen?.({
    title: t(locale, "cli.screen_todo"),
    hint: ctx.isAscii()
      ? "/set todo | /done todo | /del todo"
      : "/set todo · /done todo · /del todo",
  });
  try {
    const res = await ctx.todoService.list();
    if (!res.ok) {
      ctx.printError(res.code, res.params);
      return;
    }
    if (res.data.length === 0) {
      ctx.io.print(`  ${t(locale, "todo.list_empty")}`);
      return;
    }
    const settings = await loadCliSettings(ctx.storage, locale);
    for (const list of res.data) {
      printTodoCard(ctx, list, settings.calendar);
    }
  } finally {
    ctx.io.endScreen?.();
  }
}

/** Handle `/done todo <list> <task>` and `/undone todo <list> <task>`. */
export async function handleSetTodoDoneCli(
  ctx: TodoCliContext,
  listId: number,
  taskId: number,
  done: boolean,
): Promise<void> {
  const res = await ctx.todoService.setItemDone(listId, taskId, done);
  if (!res.ok) {
    ctx.printError(res.code, res.params);
    return;
  }
  const locale = ctx.getLocale();
  const key = done ? "todo.task_done" : "todo.task_undone";
  ctx.io.print(`  ${ctx.symbols.ok} ${t(locale, key, { listId, taskId })}`);
}

/** Handle `/edit todo <list> [flags]` with guided field picker when no flags are given. */
export async function handleEditTodoCli(
  ctx: TodoCliContext,
  id: number,
  flags: ParsedFlags,
): Promise<void> {
  const locale = ctx.getLocale();
  const settings = await loadCliSettings(ctx.storage, locale);
  const formatHint = settings.calendar === "jalali" ? "YYYY MM DD" : "YYYY-MM-DD";

  const hasFlags = Object.keys(flags).length > 0;
  let effectiveFlags: ParsedFlags = { ...flags };

  if (!hasFlags) {
    ctx.io.print(`  ${t(locale, "todo.which_field")}`);
    ctx.io.print(`  1) ${t(locale, "todo.field.name")}`);
    ctx.io.print(`  2) ${t(locale, "todo.field.date")}`);
    ctx.io.print(`  3) ${t(locale, "todo.field.add")}`);
    ctx.io.print(`  4) ${t(locale, "todo.field.rm")}`);
    ctx.io.print(`  ${t(locale, "cli.field_prompt")}`);
    const choiceRaw = await ctx.io.ask("> ");
    const choice = choiceRaw === null ? "cancel" : parseTodoEditField(choiceRaw);
    if (choice === null) {
      ctx.io.print(`  ${t(locale, "cli.invalid_choice")}`);
      return;
    }
    if (choice === "cancel") {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    const promptKey =
      choice === "name"
        ? t(locale, "todo.ask_name")
        : choice === "date"
          ? t(locale, "todo.ask_date", { format: formatHint })
          : choice === "add"
            ? t(locale, "todo.ask_add")
            : t(locale, "todo.ask_rm");
    ctx.io.print(`  ${promptKey}`);
    const val = await ctx.io.ask("> ");
    if (val === null) {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    effectiveFlags = { [choice]: val };
  }

  const patch: UpdateTodoListPatch = {};
  if (effectiveFlags.name !== undefined) {
    patch.name = effectiveFlags.name;
  }
  if (effectiveFlags.date !== undefined) {
    const dueRes = resolveTodoDueDate(effectiveFlags.date, settings.calendar);
    if (!dueRes.ok) {
      ctx.printError(dueRes.code, dueRes.params);
      return;
    }
    patch.dueDate = dueRes.data;
  }
  if (effectiveFlags.add !== undefined) {
    const addTasks = splitTodoTasksInput(effectiveFlags.add);
    if (addTasks.length > 0) {
      patch.addTasks = addTasks;
    }
  }
  if (effectiveFlags.rm !== undefined) {
    const idRes = validateReminderId(effectiveFlags.rm);
    if (!idRes.ok) {
      ctx.printError(idRes.code, idRes.params);
      return;
    }
    patch.removeItemIds = [idRes.data];
  }

  const updated = await ctx.todoService.update(id, patch);
  if (!updated.ok) {
    ctx.printError(updated.code, updated.params);
    return;
  }
  ctx.io.print(`  ${ctx.symbols.ok} ${t(locale, "todo.updated", { id })}`);
  printTodoCard(ctx, updated.data, settings.calendar);
}

/** Handle `/del todo [id|all]` with confirmation for single deletes and strong word for all. */
export async function handleDeleteTodoCli(
  ctx: TodoCliContext,
  target: DeleteTarget,
): Promise<void> {
  const locale = ctx.getLocale();

  if (target.mode === "all") {
    const word = t(locale, "cli.confirm_delete_all_word");
    ctx.io.print(`  ${t(locale, "cli.confirm_delete_all_todo", { word })}`);
    const answer = await ctx.io.ask("> ");
    if (answer === null || answer.trim().toUpperCase() !== word.toUpperCase()) {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    const res = await ctx.todoService.deleteAll();
    if (!res.ok) {
      ctx.printError(res.code, res.params);
      return;
    }
    ctx.io.print(`  ${ctx.symbols.ok} ${t(locale, "todo.deleted_all", { count: res.data })}`);
    return;
  }

  let listId: number;
  if (target.mode === "prompt") {
    await handleListTodoCli(ctx);
    ctx.io.print(`  ${t(locale, "cli.ask_delete_todo_id")}`);
    const rawId = await ctx.io.ask("> ");
    const norm = rawId === null ? "" : normalizeDigits(rawId).trim();
    if (norm.length === 0 || norm === "0" || norm === "/cancel") {
      ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
      return;
    }
    const idRes = validateReminderId(norm);
    if (!idRes.ok) {
      ctx.printError(idRes.code, idRes.params);
      return;
    }
    listId = idRes.data;
  } else {
    listId = target.id;
  }

  const found = await ctx.todoService.get(listId);
  if (!found.ok) {
    ctx.printError(found.code, found.params);
    return;
  }
  const prompt = t(locale, "todo.confirm_delete", { id: found.data.id, name: found.data.name });
  ctx.io.print(`  ${prompt} ${t(locale, "cli.confirm_yn")}`);
  const confirm = await ctx.io.ask("> ");
  const normalized = confirm?.trim().toLowerCase() ?? "";
  if (normalized !== "y" && normalized !== "yes") {
    ctx.io.print(`  ${t(locale, "todo.cancelled")}`);
    return;
  }

  const deleted = await ctx.todoService.delete(listId);
  if (!deleted.ok) {
    ctx.printError(deleted.code, deleted.params);
    return;
  }
  ctx.io.print(`  ${ctx.symbols.ok} ${t(locale, "todo.deleted", { id: listId })}`);
}
EOF
echo "Created packages/cli/src/todoCli.ts"

node --input-type=module <<'EOF'
import fs from "node:fs";

function loadAndPatch(filePath, replacements) {
  const original = fs.readFileSync(filePath, "utf8");
  let next = original;
  for (const { label, expected, replacement } of replacements) {
    const count = next.split(expected).length - 1;
    if (count !== 1) {
      throw new Error(
        `Aborting: expected exactly 1 match for [${label}] in ${filePath}, found ${count}.`,
      );
    }
    next = next.replace(expected, replacement);
  }
  return { filePath, next };
}

const patches = [
  loadAndPatch("packages/cli/src/io.ts", [
    {
      label: "CliSymbols checkboxes",
      expected: `export interface CliSymbols {
  ok: string;
  rule: string;
}`,
      replacement: `export interface CliSymbols {
  ok: string;
  rule: string;
  checked: string;
  unchecked: string;
}`,
    },
    {
      label: "createCliSymbols checkboxes",
      expected: `export function createCliSymbols(ascii: boolean): CliSymbols {
  return ascii ? { ok: "[ok]", rule: "-" } : { ok: "✔", rule: "─" };
}`,
      replacement: `export function createCliSymbols(ascii: boolean): CliSymbols {
  return ascii
    ? { ok: "[ok]", rule: "-", checked: "[x]", unchecked: "[ ]" }
    : { ok: "✔", rule: "─", checked: "☑", unchecked: "☐" };
}`,
    },
  ]),
  loadAndPatch("packages/cli/src/app.ts", [
    {
      label: "app imports",
      expected: `  formatDisplayTime,
  getHelpEntries,
  normalizeDigits,`,
      replacement: `  formatDisplayTime,
  getHelpEntries,
  LocalTodoService,
  normalizeDigits,`,
    },
    {
      label: "app todo types and todoCli import",
      expected: `  type ReminderService,
  type Storage,
} from "@niloofar/core";
import type { ConfigStore } from "./config.js";
import { createCliSymbols, type CliIo, type CliSymbols } from "./io.js";
import { buildHomeScreenLines, collectHomeInfo, screenHint } from "./ui/home.js";`,
      replacement: `  type ReminderService,
  type Storage,
  type TodoService,
} from "@niloofar/core";
import type { ConfigStore } from "./config.js";
import { createCliSymbols, type CliIo, type CliSymbols } from "./io.js";
import {
  handleDeleteTodoCli,
  handleEditTodoCli,
  handleListTodoCli,
  handleSetTodoCli,
  handleSetTodoDoneCli,
  type TodoCliContext,
} from "./todoCli.js";
import { buildHomeScreenLines, collectHomeInfo, screenHint } from "./ui/home.js";`,
    },
    {
      label: "app todoService option",
      expected: `export interface CliAppOptions {
  service: ReminderService;
  storage: Storage;`,
      replacement: `export interface CliAppOptions {
  service: ReminderService;
  todoService?: TodoService;
  storage: Storage;`,
    },
    {
      label: "app todoService field",
      expected: `  private readonly service: ReminderService;
  private readonly storage: Storage;`,
      replacement: `  private readonly service: ReminderService;
  private readonly todoService: TodoService;
  private readonly storage: Storage;`,
    },
    {
      label: "app todoService ctor",
      expected: `    this.service = options.service;
    this.storage = options.storage;`,
      replacement: `    this.service = options.service;
    this.todoService = options.todoService ?? new LocalTodoService(options.storage, options.clock);
    this.storage = options.storage;`,
    },
    {
      label: "app command switch dispatch",
      expected: `      case "set":
        await this.handleSetReminder(cmd.flags);
        return false;
      case "list":
        await this.handleListReminders();
        return false;
      case "edit":
        await this.handleEditReminder(cmd.id, cmd.flags);
        return false;
      case "del":
        await this.handleDeleteReminder(cmd.target);
        return false;`,
      replacement: `      case "set":
        if (cmd.itemType === "todo") {
          await handleSetTodoCli(this.todoCtx(), cmd.flags);
        } else {
          await this.handleSetReminder(cmd.flags);
        }
        return false;
      case "list":
        if (cmd.itemType === "todo") {
          await handleListTodoCli(this.todoCtx());
        } else {
          await this.handleListReminders();
        }
        return false;
      case "edit":
        if (cmd.itemType === "todo") {
          await handleEditTodoCli(this.todoCtx(), cmd.id, cmd.flags);
        } else {
          await this.handleEditReminder(cmd.id, cmd.flags);
        }
        return false;
      case "del":
        if (cmd.itemType === "todo") {
          await handleDeleteTodoCli(this.todoCtx(), cmd.target);
        } else {
          await this.handleDeleteReminder(cmd.target);
        }
        return false;
      case "done":
        await handleSetTodoDoneCli(this.todoCtx(), cmd.listId, cmd.taskId, true);
        return false;
      case "undone":
        await handleSetTodoDoneCli(this.todoCtx(), cmd.listId, cmd.taskId, false);
        return false;`,
    },
    {
      label: "app todoCtx helper",
      expected: `  private printError(code: string, params?: MessageParams): void {
    this.io.print(\`  \${t(this.locale, code, params)}\`);
  }`,
      replacement: `  private todoCtx(): TodoCliContext {
    return {
      todoService: this.todoService,
      storage: this.storage,
      io: this.io,
      symbols: this.symbols,
      getLocale: () => this.locale,
      printError: (code, params) => {
        this.printError(code, params);
      },
      isAscii: () => this.isAscii(),
    };
  }

  private printError(code: string, params?: MessageParams): void {
    this.io.print(\`  \${t(this.locale, code, params)}\`);
  }`,
    },
  ]),
  loadAndPatch("packages/cli/src/cliRunner.ts", [
    {
      label: "cliRunner imports",
      expected: `import { LocalReminderService, t, type Clock, type CliLocale } from "@niloofar/core";`,
      replacement: `import {
  LocalReminderService,
  LocalTodoService,
  t,
  type Clock,
  type CliLocale,
} from "@niloofar/core";`,
    },
    {
      label: "cliRunner RemoteTodoService import",
      expected: `  RemoteReminderService,
  RemoteStorage,`,
      replacement: `  RemoteReminderService,
  RemoteTodoService,
  RemoteStorage,`,
    },
    {
      label: "cliRunner local mode todoService",
      expected: `    const service = new LocalReminderService(storage, clock);
    const io = deps.ioFactory ? deps.ioFactory() : createTerminalIo(ascii, env);
    const app = new CliApp({ service, storage, clock, configStore, io, ascii });`,
      replacement: `    const service = new LocalReminderService(storage, clock);
    const todoService = new LocalTodoService(storage, clock);
    const io = deps.ioFactory ? deps.ioFactory() : createTerminalIo(ascii, env);
    const app = new CliApp({ service, todoService, storage, clock, configStore, io, ascii });`,
    },
    {
      label: "cliRunner remote mode todoService",
      expected: `  const service = new RemoteReminderService(client);
  const io = deps.ioFactory ? deps.ioFactory() : createTerminalIo(ascii, env);
  const app = new CliApp({ service, storage, clock, configStore, io, ascii });`,
      replacement: `  const service = new RemoteReminderService(client);
  const todoService = new RemoteTodoService(client);
  const io = deps.ioFactory ? deps.ioFactory() : createTerminalIo(ascii, env);
  const app = new CliApp({ service, todoService, storage, clock, configStore, io, ascii });`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF

cat <<'EOF' > packages/cli/src/todo.test.ts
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
EOF
echo "Created packages/cli/src/todo.test.ts"