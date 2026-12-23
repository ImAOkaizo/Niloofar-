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

function printTodoCard(
  ctx: TodoCliContext,
  list: TodoList,
  calendar: "jalali" | "gregorian",
): void {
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
  const dueDate = dueRes.data;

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
