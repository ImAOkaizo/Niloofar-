#!/usr/bin/env bash
set -euo pipefail

cat <<'EOF' > packages/worker/src/telegram/todoFlow.ts
import {
  LocalTodoService,
  resolveTodoDueDate,
  splitTodoTasksInput,
  t,
  validateName,
  validateReminderId,
  type Clock,
  type DeleteTarget,
  type ParsedFlags,
  type Storage,
  type TgLocale,
} from "@niloofar/core";
import { computeDayOption, formatTgError, formatTgNumber, type TgRuntimeSettings } from "./render.js";
import {
  buildTodoCardKeyboard,
  buildTodoConfirmDeleteKeyboard,
  buildTodoDateKeyboard,
  buildTodoDeleteAllStep1Keyboard,
  buildTodoDeleteAllStep2Keyboard,
  buildTodoListKeyboard,
  formatTodoCard,
} from "./todoRender.js";
import type { TelegramApi, TelegramSessionState } from "./types.js";

/** Dependencies passed from `TelegramBotHandler` into the modular todo flow controller. */
export interface TodoFlowContext {
  storage: Storage;
  clock: Clock;
  api: TelegramApi;
  saveSession: (chatId: string, state: TelegramSessionState) => Promise<void>;
  sendOrEdit: (
    chatId: string,
    text: string,
    editMessageId?: number,
    options?: Parameters<TelegramApi["sendMessage"]>[2],
  ) => Promise<void>;
}

function customDateExample(settings: TgRuntimeSettings): string {
  const raw = settings.calendar === "jalali" ? "1405 10 05" : "2026-12-26";
  return formatTgNumber(raw, settings.lang);
}

function isoDateForDayOffset(offset: number, now: Date, settings: TgRuntimeSettings): string | null {
  const option = computeDayOption(now, offset, settings);
  const res = resolveTodoDueDate(option.asciiDate, settings.calendar);
  return res.ok ? res.data : null;
}

/** Modular Telegram todo-list flows (button-driven + typed command parity). */
export class TelegramTodoFlow {
  private readonly service: LocalTodoService;

  constructor(private readonly ctx: TodoFlowContext) {
    this.service = new LocalTodoService(ctx.storage, ctx.clock);
  }

  /** Start creating a todo list by asking for its name. */
  async startCreate(
    chatId: string,
    settings: TgRuntimeSettings,
    editMessageId?: number,
  ): Promise<void> {
    await this.ctx.saveSession(chatId, { flow: "todo_set", step: "name" });
    await this.ctx.sendOrEdit(chatId, t(settings.lang, "todo.ask_name"), editMessageId);
  }

  /** Handle typed `/set todo` flags, falling back to guided prompts when fields are missing. */
  async handleSetCommand(
    chatId: string,
    flags: ParsedFlags,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    let validName: string | undefined;
    if (flags.name !== undefined) {
      const nameRes = validateName(flags.name);
      if (!nameRes.ok) {
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, nameRes.code, nameRes.params),
        );
        return;
      }
      validName = nameRes.data;
    }

    let dueDate: string | null | undefined;
    if (flags.date !== undefined) {
      const dueRes = resolveTodoDueDate(flags.date, settings.calendar);
      if (!dueRes.ok) {
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, dueRes.code, dueRes.params),
        );
        return;
      }
      dueDate = dueRes.data;
    }

    if (validName === undefined) {
      await this.ctx.saveSession(chatId, {
        flow: "todo_set",
        step: "name",
        ...(dueDate !== undefined ? { dueDate } : {}),
      });
      await this.ctx.api.sendMessage(chatId, t(settings.lang, "todo.ask_name"));
      return;
    }

    if (dueDate === undefined && flags.tasks === undefined) {
      await this.ctx.saveSession(chatId, { flow: "todo_set", step: "date", name: validName });
      await this.ctx.api.sendMessage(chatId, t(settings.lang, "tg.todo_ask_date"), {
        replyMarkup: buildTodoDateKeyboard(settings.lang, this.ctx.clock.now(), settings, "sd"),
      });
      return;
    }

    const tasks = flags.tasks !== undefined ? splitTodoTasksInput(flags.tasks) : [];
    const created = await this.service.create({ name: validName, dueDate: dueDate ?? null, tasks });
    if (!created.ok) {
      await this.ctx.api.sendMessage(
        chatId,
        formatTgError(settings.lang, created.code, created.params),
      );
      return;
    }
    const header = t(settings.lang, "todo.created");
    const card = formatTodoCard(created.data, settings);
    await this.ctx.api.sendMessage(chatId, `${header}\n${card}`, {
      replyMarkup: buildTodoCardKeyboard(created.data, 0, settings.lang),
    });
  }

  /** Send the `/list todo` overview keyboard. */
  async sendList(
    chatId: string,
    settings: TgRuntimeSettings,
    editMessageId?: number,
  ): Promise<void> {
    const res = await this.service.list();
    if (!res.ok) {
      await this.ctx.sendOrEdit(
        chatId,
        formatTgError(settings.lang, res.code, res.params),
        editMessageId,
      );
      return;
    }
    if (res.data.length === 0) {
      await this.ctx.sendOrEdit(chatId, t(settings.lang, "todo.list_empty"), editMessageId);
      return;
    }
    await this.ctx.sendOrEdit(chatId, t(settings.lang, "tg.todo_list_title"), editMessageId, {
      replyMarkup: buildTodoListKeyboard(res.data, settings.lang),
    });
  }

  /** Handle typed `/done todo <list> <task>` or `/undone todo <list> <task>`. */
  async handleSetDoneCommand(
    chatId: string,
    listId: number,
    taskId: number,
    done: boolean,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const res = await this.service.setItemDone(listId, taskId, done);
    if (!res.ok) {
      await this.ctx.api.sendMessage(chatId, formatTgError(settings.lang, res.code, res.params));
      return;
    }
    await this.ctx.api.sendMessage(chatId, formatTodoCard(res.data, settings), {
      replyMarkup: buildTodoCardKeyboard(res.data, 0, settings.lang),
    });
  }

  /** Handle typed `/edit todo <list> [flags]`. */
  async handleEditCommand(
    chatId: string,
    listId: number,
    flags: ParsedFlags,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const patch: {
      name?: string;
      dueDate?: string | null;
      addTasks?: string[];
      removeItemIds?: number[];
    } = {};
    if (flags.name !== undefined) {
      patch.name = flags.name;
    }
    if (flags.date !== undefined) {
      const dueRes = resolveTodoDueDate(flags.date, settings.calendar);
      if (!dueRes.ok) {
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, dueRes.code, dueRes.params),
        );
        return;
      }
      patch.dueDate = dueRes.data;
    }
    if (flags.add !== undefined) {
      const addTasks = splitTodoTasksInput(flags.add);
      if (addTasks.length > 0) {
        patch.addTasks = addTasks;
      }
    }
    if (flags.rm !== undefined) {
      const idRes = validateReminderId(flags.rm);
      if (!idRes.ok) {
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, idRes.code, idRes.params),
        );
        return;
      }
      patch.removeItemIds = [idRes.data];
    }
    const updated = await this.service.update(listId, patch);
    if (!updated.ok) {
      await this.ctx.api.sendMessage(
        chatId,
        formatTgError(settings.lang, updated.code, updated.params),
      );
      return;
    }
    await this.ctx.api.sendMessage(chatId, formatTodoCard(updated.data, settings), {
      replyMarkup: buildTodoCardKeyboard(updated.data, 0, settings.lang),
    });
  }

  /** Handle typed `/del todo [id|all]`. */
  async handleDeleteCommand(
    chatId: string,
    target: DeleteTarget,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (target.mode === "prompt") {
      await this.sendList(chatId, settings);
      return;
    }
    if (target.mode === "all") {
      await this.ctx.saveSession(chatId, { flow: "todo_del_all", step: "confirm1" });
      await this.ctx.api.sendMessage(chatId, t(settings.lang, "tg.todo_confirm_delete_all_step1"), {
        replyMarkup: buildTodoDeleteAllStep1Keyboard(settings.lang),
      });
      return;
    }
    const found = await this.service.get(target.id);
    if (!found.ok) {
      await this.ctx.api.sendMessage(
        chatId,
        formatTgError(settings.lang, found.code, found.params),
      );
      return;
    }
    await this.ctx.api.sendMessage(
      chatId,
      t(settings.lang, "todo.confirm_delete", {
        id: formatTgNumber(found.data.id, settings.lang),
        name: found.data.name,
      }),
      { replyMarkup: buildTodoConfirmDeleteKeyboard(found.data.id, settings.lang) },
    );
  }

  /** Handle text input for active `todo_*` session states. */
  async handleSessionText(
    chatId: string,
    rawText: string,
    state: Extract<TelegramSessionState, { flow: "todo_set" | "todo_edit" }>,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (state.flow === "todo_set") {
      await this.handleCreateSessionText(chatId, rawText, state, settings);
      return;
    }
    await this.handleEditSessionText(chatId, rawText, state, settings);
  }

  private async handleCreateSessionText(
    chatId: string,
    rawText: string,
    state: Extract<TelegramSessionState, { flow: "todo_set" }>,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (state.step === "name") {
      const nameRes = validateName(rawText);
      if (!nameRes.ok) {
        await this.ctx.saveSession(chatId, state);
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, nameRes.code, nameRes.params),
        );
        return;
      }
      if (state.dueDate !== undefined) {
        await this.ctx.saveSession(chatId, {
          flow: "todo_set",
          step: "tasks",
          name: nameRes.data,
          dueDate: state.dueDate,
        });
        await this.ctx.api.sendMessage(chatId, t(settings.lang, "todo.ask_tasks"));
        return;
      }
      await this.ctx.saveSession(chatId, { flow: "todo_set", step: "date", name: nameRes.data });
      await this.ctx.api.sendMessage(chatId, t(settings.lang, "tg.todo_ask_date"), {
        replyMarkup: buildTodoDateKeyboard(settings.lang, this.ctx.clock.now(), settings, "sd"),
      });
      return;
    }

    if (state.step === "date" || state.step === "date_custom") {
      const dueRes = resolveTodoDueDate(rawText, settings.calendar);
      if (!dueRes.ok) {
        await this.ctx.saveSession(chatId, state);
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, dueRes.code, dueRes.params),
        );
        return;
      }
      await this.ctx.saveSession(chatId, {
        flow: "todo_set",
        step: "tasks",
        ...(state.name !== undefined ? { name: state.name } : {}),
        dueDate: dueRes.data,
      });
      await this.ctx.api.sendMessage(chatId, t(settings.lang, "todo.ask_tasks"));
      return;
    }

    const tasks = splitTodoTasksInput(rawText);
    const created = await this.service.create({
      name: state.name ?? "",
      dueDate: state.dueDate ?? null,
      tasks,
    });
    if (!created.ok) {
      await this.ctx.saveSession(chatId, state);
      await this.ctx.api.sendMessage(
        chatId,
        formatTgError(settings.lang, created.code, created.params),
      );
      return;
    }
    await this.ctx.storage.deleteSession(chatId);
    const header = t(settings.lang, "todo.created");
    const card = formatTodoCard(created.data, settings);
    await this.ctx.api.sendMessage(chatId, `${header}\n${card}`, {
      replyMarkup: buildTodoCardKeyboard(created.data, 0, settings.lang),
    });
  }

  private async handleEditSessionText(
    chatId: string,
    rawText: string,
    state: Extract<TelegramSessionState, { flow: "todo_edit" }>,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    let updatedRes;
    if (state.step === "add") {
      const addTasks = splitTodoTasksInput(rawText);
      updatedRes = await this.service.update(state.listId, { addTasks });
    } else if (state.step === "rename") {
      updatedRes = await this.service.update(state.listId, { name: rawText });
    } else {
      const dueRes = resolveTodoDueDate(rawText, settings.calendar);
      if (!dueRes.ok) {
        await this.ctx.saveSession(chatId, state);
        await this.ctx.api.sendMessage(
          chatId,
          formatTgError(settings.lang, dueRes.code, dueRes.params),
        );
        return;
      }
      updatedRes = await this.service.update(state.listId, { dueDate: dueRes.data });
    }

    if (!updatedRes.ok) {
      await this.ctx.saveSession(chatId, state);
      await this.ctx.api.sendMessage(
        chatId,
        formatTgError(settings.lang, updatedRes.code, updatedRes.params),
      );
      return;
    }
    await this.ctx.storage.deleteSession(chatId);
    await this.ctx.api.sendMessage(chatId, formatTodoCard(updatedRes.data, settings), {
      replyMarkup: buildTodoCardKeyboard(updatedRes.data, 0, settings.lang),
    });
  }

  /** Dispatch all `td:*` inline keyboard callbacks. */
  async handleCallback(
    chatId: string,
    messageId: number,
    data: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const locale: TgLocale = settings.lang;
    const parts = data.split(":");
    const action = parts[1];

    if (action === "c") {
      await this.ctx.storage.deleteSession(chatId);
      await this.ctx.api.editMessageText(chatId, messageId, t(locale, "todo.cancelled"));
      return;
    }
    if (action === "ls") {
      await this.ctx.storage.deleteSession(chatId);
      await this.sendList(chatId, settings, messageId);
      return;
    }
    if (action === "sd") {
      const choice = parts[2];
      const existing = await this.ctx.storage.getSession(chatId);
      const parsedState =
        existing !== null ? (JSON.parse(existing.state) as TelegramSessionState) : null;
      const draftName = parsedState?.flow === "todo_set" ? parsedState.name : undefined;
      if (draftName === undefined) {
        await this.ctx.api.editMessageText(chatId, messageId, t(locale, "tg.session_expired"));
        return;
      }
      if (choice === "c") {
        await this.ctx.saveSession(chatId, {
          flow: "todo_set",
          step: "date_custom",
          name: draftName,
        });
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          t(locale, "tg.todo_enter_custom_date", {
            calendar: t(locale, `calendar.${settings.calendar}`),
            example: customDateExample(settings),
          }),
        );
        return;
      }
      const dueDate =
        choice === "0"
          ? isoDateForDayOffset(0, this.ctx.clock.now(), settings)
          : choice === "1"
            ? isoDateForDayOffset(1, this.ctx.clock.now(), settings)
            : null;
      await this.ctx.saveSession(chatId, {
        flow: "todo_set",
        step: "tasks",
        name: draftName,
        dueDate,
      });
      await this.ctx.api.editMessageText(chatId, messageId, t(locale, "todo.ask_tasks"));
      return;
    }
    if (action === "o" || action === "pg") {
      const listId = Number(parts[2]);
      const page = Number(parts[3] ?? "0");
      const found = await this.service.get(listId);
      if (!found.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, found.code, found.params),
        );
        return;
      }
      await this.ctx.api.editMessageText(chatId, messageId, formatTodoCard(found.data, settings), {
        replyMarkup: buildTodoCardKeyboard(found.data, page, locale),
      });
      return;
    }
    if (action === "tg") {
      const listId = Number(parts[2]);
      const itemId = Number(parts[3]);
      const page = Number(parts[4] ?? "0");
      const found = await this.service.get(listId);
      if (!found.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, found.code, found.params),
        );
        return;
      }
      const item = found.data.items.find((candidate) => candidate.id === itemId);
      if (item === undefined) {
        return;
      }
      const updated = await this.service.setItemDone(listId, itemId, !item.done);
      if (!updated.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, updated.code, updated.params),
        );
        return;
      }
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        formatTodoCard(updated.data, settings),
        { replyMarkup: buildTodoCardKeyboard(updated.data, page, locale) },
      );
      return;
    }
    if (action === "a" || action === "rn") {
      const listId = Number(parts[2]);
      const step = action === "a" ? "add" : "rename";
      await this.ctx.saveSession(chatId, { flow: "todo_edit", step, listId });
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        t(locale, step === "add" ? "todo.ask_add" : "todo.ask_name"),
      );
      return;
    }
    if (action === "dt") {
      const listId = Number(parts[2]);
      await this.ctx.api.editMessageText(chatId, messageId, t(locale, "tg.todo_ask_date"), {
        replyMarkup: buildTodoDateKeyboard(locale, this.ctx.clock.now(), settings, listId),
      });
      return;
    }
    if (action === "d0" || action === "d1" || action === "dn" || action === "dc") {
      const listId = Number(parts[2]);
      if (action === "dc") {
        await this.ctx.saveSession(chatId, { flow: "todo_edit", step: "date_custom", listId });
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          t(locale, "tg.todo_enter_custom_date", {
            calendar: t(locale, `calendar.${settings.calendar}`),
            example: customDateExample(settings),
          }),
        );
        return;
      }
      const dueDate =
        action === "d0"
          ? isoDateForDayOffset(0, this.ctx.clock.now(), settings)
          : action === "d1"
            ? isoDateForDayOffset(1, this.ctx.clock.now(), settings)
            : null;
      const updated = await this.service.update(listId, { dueDate });
      if (!updated.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, updated.code, updated.params),
        );
        return;
      }
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        formatTodoCard(updated.data, settings),
        { replyMarkup: buildTodoCardKeyboard(updated.data, 0, locale) },
      );
      return;
    }
    if (action === "del") {
      const listId = Number(parts[2]);
      const found = await this.service.get(listId);
      if (!found.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, found.code, found.params),
        );
        return;
      }
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        t(locale, "todo.confirm_delete", {
          id: formatTgNumber(found.data.id, locale),
          name: found.data.name,
        }),
        { replyMarkup: buildTodoConfirmDeleteKeyboard(listId, locale) },
      );
      return;
    }
    if (action === "dy") {
      const listId = Number(parts[2]);
      const res = await this.service.delete(listId);
      if (!res.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, res.code, res.params),
        );
        return;
      }
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        t(locale, "todo.deleted", { id: formatTgNumber(listId, locale) }),
      );
      return;
    }
    if (action === "da1") {
      await this.ctx.saveSession(chatId, { flow: "todo_del_all", step: "confirm1" });
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        t(locale, "tg.todo_confirm_delete_all_step1"),
        { replyMarkup: buildTodoDeleteAllStep1Keyboard(locale) },
      );
      return;
    }
    if (action === "da2") {
      await this.ctx.saveSession(chatId, { flow: "todo_del_all", step: "confirm2" });
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        t(locale, "tg.todo_confirm_delete_all"),
        { replyMarkup: buildTodoDeleteAllStep2Keyboard(locale) },
      );
      return;
    }
    if (action === "day") {
      await this.ctx.storage.deleteSession(chatId);
      const res = await this.service.deleteAll();
      if (!res.ok) {
        await this.ctx.api.editMessageText(
          chatId,
          messageId,
          formatTgError(locale, res.code, res.params),
        );
        return;
      }
      await this.ctx.api.editMessageText(
        chatId,
        messageId,
        t(locale, "todo.deleted_all", { count: formatTgNumber(res.data, locale) }),
      );
    }
  }
}
EOF
echo "Created packages/worker/src/telegram/todoFlow.ts"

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
  loadAndPatch("packages/worker/src/telegram/render.ts", [
    {
      label: "add Todo button to type choice menu",
      expected: `export function buildTypeChoiceKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [{ text: t(locale, "tg.btn.reminder"), callback_data: "set:type:rem" }],
      [{ text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" }],
    ],
  };
}`,
      replacement: `export function buildTypeChoiceKeyboard(locale: TgLocale): TelegramInlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t(locale, "tg.btn.reminder"), callback_data: "set:type:rem" },
        { text: t(locale, "tg.btn.todo"), callback_data: "set:type:todo" },
      ],
      [{ text: t(locale, "tg.btn.cancel"), callback_data: "rem:cancel" }],
    ],
  };
}`,
    },
  ]),
  loadAndPatch("packages/worker/src/telegram/handler.ts", [
    {
      label: "import TelegramTodoFlow",
      expected: `import { formatTelegramHome } from "./home.js";`,
      replacement: `import { formatTelegramHome } from "./home.js";
import { TelegramTodoFlow } from "./todoFlow.js";`,
    },
    {
      label: "todoFlow field",
      expected: `  private readonly service: LocalReminderService;`,
      replacement: `  private readonly service: LocalReminderService;
  private readonly todoFlow: TelegramTodoFlow;`,
    },
    {
      label: "todoFlow init",
      expected: `    this.service = new LocalReminderService(this.storage, this.clock);`,
      replacement: `    this.service = new LocalReminderService(this.storage, this.clock);
    this.todoFlow = new TelegramTodoFlow({
      storage: this.storage,
      clock: this.clock,
      api: this.api,
      saveSession: (chatId, state) => this.saveSession(chatId, state),
      sendOrEdit: (chatId, text, editMessageId, options) =>
        this.sendOrEdit(chatId, text, editMessageId, options),
    });`,
    },
    {
      label: "slash command todo dispatch",
      expected: `      case "set":
        await this.handleSetCommand(chatId, cmd.flags, settings);
        return;
      case "list":
        await this.sendReminderList(chatId, settings);
        return;
      case "edit":
        await this.handleEditCommand(chatId, cmd.id, cmd.flags, settings);
        return;
      case "del":
        await this.handleDeleteCommand(chatId, cmd.target, settings);
        return;`,
      replacement: `      case "set":
        if (cmd.itemType === "todo") {
          await this.todoFlow.handleSetCommand(chatId, cmd.flags, settings);
        } else {
          await this.handleSetCommand(chatId, cmd.flags, settings);
        }
        return;
      case "list":
        if (cmd.itemType === "todo") {
          await this.todoFlow.sendList(chatId, settings);
        } else {
          await this.sendReminderList(chatId, settings);
        }
        return;
      case "edit":
        if (cmd.itemType === "todo") {
          await this.todoFlow.handleEditCommand(chatId, cmd.id, cmd.flags, settings);
        } else {
          await this.handleEditCommand(chatId, cmd.id, cmd.flags, settings);
        }
        return;
      case "del":
        if (cmd.itemType === "todo") {
          await this.todoFlow.handleDeleteCommand(chatId, cmd.target, settings);
        } else {
          await this.handleDeleteCommand(chatId, cmd.target, settings);
        }
        return;
      case "done":
        await this.todoFlow.handleSetDoneCommand(chatId, cmd.listId, cmd.taskId, true, settings);
        return;
      case "undone":
        await this.todoFlow.handleSetDoneCommand(chatId, cmd.listId, cmd.taskId, false, settings);
        return;`,
    },
    {
      label: "session text todo hook",
      expected: `    if (state.flow === "set") {
      await this.handleSetSessionText(chatId, rawText, state, settings);
      return;
    }`,
      replacement: `    if (state.flow === "todo_set" || state.flow === "todo_edit") {
      await this.todoFlow.handleSessionText(chatId, rawText, state, settings);
      return;
    }

    if (state.flow === "set") {
      await this.handleSetSessionText(chatId, rawText, state, settings);
      return;
    }`,
    },
    {
      label: "callback todo hooks",
      expected: `    if (data === "set:type:rem") {
      await this.saveSession(chatId, { flow: "set", step: "name", itemType: "rem" });
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "rem.ask_name"));
      return;
    }`,
      replacement: `    if (data === "set:type:rem") {
      await this.saveSession(chatId, { flow: "set", step: "name", itemType: "rem" });
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "rem.ask_name"));
      return;
    }
    if (data === "set:type:todo") {
      await this.todoFlow.startCreate(chatId, settings, messageId);
      return;
    }
    if (data.startsWith("td:")) {
      await this.todoFlow.handleCallback(chatId, messageId, data, settings);
      return;
    }`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF