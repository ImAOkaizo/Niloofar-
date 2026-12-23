import {
  createDefaultItemTypeRegistry,
  err,
  isValidTimeZone,
  LocalReminderService,
  normalizeDigits,
  ok,
  parseCommand,
  parseDateInput,
  parseTimeInput,
  resolveCreateReminderInput,
  resolveEditReminderPatch,
  t,
  validateName,
  validatePreMinutes,
  validateReminderId,
  type CalendarType,
  type Clock,
  type CommandRegistry,
  type DeleteTarget,
  type ItemTypeRegistry,
  type NotificationChannel,
  type ParsedFlags,
  type Result,
  type SettingKey,
  type Storage,
  type TgLocale,
} from "@niloofar/core";
import {
  buildCalendarKeyboard,
  buildChannelsKeyboard,
  buildConfirmDeleteKeyboard,
  buildDateChoiceKeyboard,
  buildDeleteAllStep1Keyboard,
  buildDeleteAllStep2Keyboard,
  buildEditFieldKeyboard,
  buildLangKeyboard,
  buildListKeyboard,
  buildPreKeyboard,
  buildReminderActionKeyboard,
  buildSettingsMenuKeyboard,
  buildTimeChoiceKeyboard,
  buildTypeChoiceKeyboard,
  buildWelcomeKeyboard,
  computeDayOption,
  formatReminderDetailCard,
  formatSettingSummary,
  formatTelegramHelp,
  formatTgError,
  formatTgNumber,
  type TgRuntimeSettings,
} from "./render.js";
import { formatTelegramHome } from "./home.js";
import { TelegramTodoFlow } from "./todoFlow.js";
import { createTelegramCommandRegistry } from "./setup.js";
import type {
  TelegramApi,
  TelegramCallbackQueryLike,
  TelegramHandleResult,
  TelegramMessageLike,
  TelegramSessionState,
  TelegramUpdateLike,
} from "./types.js";

const SESSION_TTL_MS = 15 * 60 * 1000;

const TIME_PRESET_MAP: Readonly<Record<string, string>> = {
  "0800": "08:00",
  "1200": "12:00",
  "1800": "18:00",
};

const EDIT_FIELD_MAP: Readonly<Record<string, "name" | "date" | "time" | "pre">> = {
  n: "name",
  d: "date",
  t: "time",
  p: "pre",
};

/** Dependencies injected into `TelegramBotHandler` so tests need no network or real DB. */
export interface TelegramBotHandlerDeps {
  storage: Storage;
  clock: Clock;
  api: TelegramApi;
  ownerTelegramId: string;
  commands?: CommandRegistry;
  itemTypes?: ItemTypeRegistry;
}

type SessionLoadResult =
  { status: "none" } | { status: "expired" } | { status: "active"; state: TelegramSessionState };

function normalizeTelegramSlashInput(rawText: string): string {
  return rawText.trim().replace(/^(\/[a-zA-Z0-9_]+)@[a-zA-Z0-9_]+(?=\s|$)/, "$1");
}

function parseChannelsValue(raw: string): NotificationChannel[] | null {
  const normalized = normalizeDigits(raw).trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (normalized === "none") {
    return [];
  }
  if (normalized === "both") {
    return ["telegram", "windows"];
  }
  const parts = normalized.split(/[\s,+]+/).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.length > 2) {
    return null;
  }
  const set = new Set<NotificationChannel>();
  for (const part of parts) {
    if (part === "telegram" || part === "windows") {
      set.add(part);
    } else {
      return null;
    }
  }
  const ordered: NotificationChannel[] = [];
  if (set.has("telegram")) {
    ordered.push("telegram");
  }
  if (set.has("windows")) {
    ordered.push("windows");
  }
  return ordered;
}

function formatCustomDateExample(calendar: CalendarType, locale: TgLocale): string {
  const example = calendar === "jalali" ? "1405 09 24" : "2026-12-15";
  return formatTgNumber(example, locale);
}

/** Pure, storage-backed Telegram bot handler enforcing owner-only access and button flows. */
export class TelegramBotHandler {
  private readonly storage: Storage;
  private readonly clock: Clock;
  private readonly api: TelegramApi;
  private readonly ownerTelegramId: string;
  private readonly commands: CommandRegistry;
  private readonly itemTypes: ItemTypeRegistry;
  private readonly service: LocalReminderService;
  private readonly todoFlow: TelegramTodoFlow;

  constructor(deps: TelegramBotHandlerDeps) {
    this.storage = deps.storage;
    this.clock = deps.clock;
    this.api = deps.api;
    this.ownerTelegramId = deps.ownerTelegramId;
    this.commands = deps.commands ?? createTelegramCommandRegistry();
    this.itemTypes = deps.itemTypes ?? createDefaultItemTypeRegistry();
    this.service = new LocalReminderService(this.storage, this.clock);
    this.todoFlow = new TelegramTodoFlow({
      storage: this.storage,
      clock: this.clock,
      api: this.api,
      saveSession: (chatId, state) => this.saveSession(chatId, state),
      sendOrEdit: (chatId, text, editMessageId, options) =>
        this.sendOrEdit(chatId, text, editMessageId, options),
    });
  }

  /** Process one Telegram update; ignores any non-owner update before reading storage. */
  async handleUpdate(update: TelegramUpdateLike): Promise<TelegramHandleResult> {
    const msg = update.message;
    const cb = update.callback_query;
    const fromId = msg?.from?.id ?? cb?.from.id;

    if (fromId === undefined || String(fromId) !== this.ownerTelegramId) {
      return { handled: false, ignored: true };
    }

    if (cb !== undefined) {
      await this.handleCallback(cb);
      return { handled: true };
    }

    if (msg !== undefined) {
      await this.handleMessage(msg);
      return { handled: true };
    }

    return { handled: false };
  }

  private async loadSettings(): Promise<TgRuntimeSettings> {
    const all = await this.storage.getAllSettings();
    const lang: TgLocale = all["lang.tg"] === "en" ? "en" : "fa";
    const calendar: CalendarType = all.calendar === "gregorian" ? "gregorian" : "jalali";
    const rawTz = all.tz;
    const tz = rawTz !== undefined && isValidTimeZone(rawTz) ? rawTz : "Asia/Tehran";

    let pre = 30;
    if (all.pre !== undefined) {
      const preRes = validatePreMinutes(all.pre);
      if (preRes.ok) {
        pre = preRes.data;
      }
    }

    let channels: NotificationChannel[] = ["telegram", "windows"];
    if (all.channels !== undefined) {
      const parsedChannels = parseChannelsValue(all.channels);
      if (parsedChannels !== null) {
        channels = parsedChannels;
      }
    }

    return { lang, pre, calendar, tz, channels };
  }

  private async loadSession(chatId: string): Promise<SessionLoadResult> {
    const record = await this.storage.getSession(chatId);
    if (record === null) {
      return { status: "none" };
    }
    const expiresMs = Date.parse(record.expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= this.clock.now().getTime()) {
      await this.storage.deleteSession(chatId);
      return { status: "expired" };
    }
    try {
      const parsed = JSON.parse(record.state) as TelegramSessionState;
      return { status: "active", state: parsed };
    } catch {
      await this.storage.deleteSession(chatId);
      return { status: "none" };
    }
  }

  private async saveSession(chatId: string, state: TelegramSessionState): Promise<void> {
    const expiresAt = new Date(this.clock.now().getTime() + SESSION_TTL_MS).toISOString();
    await this.storage.setSession({
      chatId,
      state: JSON.stringify(state),
      expiresAt,
    });
  }

  private async handleMessage(msg: TelegramMessageLike): Promise<void> {
    const chatId = String(msg.chat.id);
    const settings = await this.loadSettings();

    if (msg.text === undefined || msg.text.trim().length === 0) {
      await this.api.sendMessage(chatId, t(settings.lang, "tg.unsupported_input"));
      return;
    }

    const rawText = msg.text.trim();
    if (rawText.startsWith("/")) {
      await this.storage.deleteSession(chatId);
      await this.handleSlashCommand(chatId, rawText, settings);
      return;
    }

    const session = await this.loadSession(chatId);
    if (session.status === "expired") {
      await this.api.sendMessage(chatId, t(settings.lang, "tg.session_expired"));
      return;
    }
    if (session.status === "none") {
      await this.api.sendMessage(chatId, t(settings.lang, "tg.unsupported_input"));
      return;
    }

    await this.handleSessionText(chatId, rawText, session.state, settings);
  }

  private async handleSlashCommand(
    chatId: string,
    rawText: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const normalized = normalizeTelegramSlashInput(rawText);
    const lowered = normalized.toLowerCase();

    if (lowered === "/set") {
      await this.api.sendMessage(chatId, t(settings.lang, "tg.choose_type"), {
        replyMarkup: buildTypeChoiceKeyboard(settings.lang),
      });
      return;
    }

    const commandText =
      lowered === "/list" ? "/list rem" : lowered === "/del" ? "/del rem" : normalized;

    const parsed = parseCommand(commandText, {
      commands: this.commands,
      itemTypes: this.itemTypes,
    });
    if (!parsed.ok) {
      await this.api.sendMessage(chatId, formatTgError(settings.lang, parsed.code, parsed.params));
      return;
    }

    const cmd = parsed.data;
    switch (cmd.kind) {
      case "home":
      case "start":
        await this.sendHome(chatId, settings);
        return;
      case "help":
        await this.api.sendMessage(chatId, formatTelegramHelp(this.commands, settings.lang));
        return;
      case "setting":
        if (cmd.mode === "menu") {
          await this.sendSettingsMenu(chatId, settings);
        } else {
          await this.applyQuickSetting(chatId, cmd.key, cmd.value, settings);
        }
        return;
      case "set":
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
        return;
      case "exit":
        // `/exit` is CLI-only and excluded from `this.commands`, kept for exhaustiveness.
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, "err.unknown_command", { command: "/exit" }),
        );
        return;
    }
  }

  private async handleSetCommand(
    chatId: string,
    flags: ParsedFlags,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    let pre: number | null | undefined;
    if (flags.pre !== undefined) {
      const preRes = validatePreMinutes(flags.pre);
      if (!preRes.ok) {
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, preRes.code, preRes.params),
        );
        return;
      }
      pre = preRes.data;
    }

    let validName: string | undefined;
    if (flags.name !== undefined) {
      const nameRes = validateName(flags.name);
      if (!nameRes.ok) {
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, nameRes.code, nameRes.params),
        );
        return;
      }
      validName = nameRes.data;
    }

    let asciiDate: string | undefined;
    if (flags.date !== undefined) {
      const dateRes = parseDateInput(flags.date, settings.calendar);
      if (!dateRes.ok) {
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, dateRes.code, dateRes.params),
        );
        return;
      }
      asciiDate = `${String(dateRes.data.year)} ${String(dateRes.data.month).padStart(2, "0")} ${String(dateRes.data.day).padStart(2, "0")}`;
    }

    let asciiTime: string | undefined;
    if (flags.time !== undefined) {
      const timeRes = parseTimeInput(flags.time);
      if (!timeRes.ok) {
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, timeRes.code, timeRes.params),
        );
        return;
      }
      asciiTime = `${String(timeRes.data.hour).padStart(2, "0")}:${String(timeRes.data.minute).padStart(2, "0")}`;
    }

    if (validName !== undefined && asciiDate !== undefined && asciiTime !== undefined) {
      await this.finalizeSetReminder(
        chatId,
        validName,
        asciiDate,
        asciiTime,
        pre ?? null,
        settings,
      );
      return;
    }

    if (validName === undefined) {
      await this.saveSession(chatId, {
        flow: "set",
        step: "name",
        itemType: "rem",
        ...(asciiDate !== undefined ? { date: asciiDate } : {}),
        ...(asciiTime !== undefined ? { time: asciiTime } : {}),
        ...(pre !== undefined ? { pre } : {}),
      });
      await this.api.sendMessage(chatId, t(settings.lang, "rem.ask_name"));
      return;
    }

    if (asciiDate === undefined) {
      await this.saveSession(chatId, {
        flow: "set",
        step: "date",
        itemType: "rem",
        name: validName,
        ...(asciiTime !== undefined ? { time: asciiTime } : {}),
        ...(pre !== undefined ? { pre } : {}),
      });
      await this.api.sendMessage(chatId, t(settings.lang, "tg.ask_date_btn"), {
        replyMarkup: buildDateChoiceKeyboard(settings.lang, this.clock.now(), settings),
      });
      return;
    }

    await this.saveSession(chatId, {
      flow: "set",
      step: "time",
      itemType: "rem",
      name: validName,
      date: asciiDate,
      ...(pre !== undefined ? { pre } : {}),
    });
    await this.api.sendMessage(chatId, t(settings.lang, "tg.ask_time_btn"), {
      replyMarkup: buildTimeChoiceKeyboard(settings.lang),
    });
  }

  private async finalizeSetReminder(
    chatId: string,
    name: string,
    date: string,
    time: string,
    pre: number | null,
    settings: TgRuntimeSettings,
    editMessageId?: number,
  ): Promise<boolean> {
    const now = this.clock.now();
    const resolved = resolveCreateReminderInput(
      pre !== null ? { name, date, time, pre } : { name, date, time },
      { calendar: settings.calendar, tz: settings.tz, now },
    );
    if (!resolved.ok) {
      await this.sendOrEdit(
        chatId,
        formatTgError(settings.lang, resolved.code, resolved.params),
        editMessageId,
      );
      return false;
    }

    const created = await this.service.create(resolved.data);
    if (!created.ok) {
      await this.sendOrEdit(
        chatId,
        formatTgError(settings.lang, created.code, created.params),
        editMessageId,
      );
      return false;
    }

    await this.storage.deleteSession(chatId);
    const text = `${t(settings.lang, "rem.created")}\n${formatReminderDetailCard(
      created.data,
      settings,
      now,
    )}`;
    await this.sendOrEdit(chatId, text, editMessageId, {
      replyMarkup: buildReminderActionKeyboard(created.data.id, settings.lang, false),
    });
    return true;
  }

  private async sendReminderList(
    chatId: string,
    settings: TgRuntimeSettings,
    editMessageId?: number,
  ): Promise<void> {
    const res = await this.service.list();
    if (!res.ok) {
      await this.sendOrEdit(
        chatId,
        formatTgError(settings.lang, res.code, res.params),
        editMessageId,
      );
      return;
    }
    if (res.data.length === 0) {
      await this.sendOrEdit(chatId, t(settings.lang, "rem.list_empty"), editMessageId);
      return;
    }
    await this.sendOrEdit(chatId, t(settings.lang, "tg.list_title"), editMessageId, {
      replyMarkup: buildListKeyboard(res.data, settings),
    });
  }

  private async handleEditCommand(
    chatId: string,
    id: number,
    flags: ParsedFlags,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const existingRes = await this.service.get(id);
    if (!existingRes.ok) {
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, existingRes.code, existingRes.params),
      );
      return;
    }
    if (
      flags.name === undefined &&
      flags.date === undefined &&
      flags.time === undefined &&
      flags.pre === undefined
    ) {
      await this.api.sendMessage(chatId, t(settings.lang, "rem.which_field"), {
        replyMarkup: buildEditFieldKeyboard(id, settings.lang),
      });
      return;
    }

    const patchRes = resolveEditReminderPatch(
      existingRes.data,
      {
        ...(flags.name !== undefined ? { name: flags.name } : {}),
        ...(flags.date !== undefined ? { date: flags.date } : {}),
        ...(flags.time !== undefined ? { time: flags.time } : {}),
        ...(flags.pre !== undefined ? { pre: flags.pre } : {}),
      },
      { calendar: settings.calendar, tz: settings.tz, now: this.clock.now() },
    );
    if (!patchRes.ok) {
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, patchRes.code, patchRes.params),
      );
      return;
    }

    const updatedRes = await this.service.update(id, patchRes.data);
    if (!updatedRes.ok) {
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, updatedRes.code, updatedRes.params),
      );
      return;
    }

    const header = t(settings.lang, "rem.updated", {
      id: formatTgNumber(id, settings.lang),
    });
    const card = formatReminderDetailCard(updatedRes.data, settings, this.clock.now());
    await this.api.sendMessage(chatId, `${header}\n${card}`, {
      replyMarkup: buildReminderActionKeyboard(id, settings.lang, true),
    });
  }

  private async handleDeleteCommand(
    chatId: string,
    target: DeleteTarget,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (target.mode === "prompt") {
      const listRes = await this.service.list();
      if (!listRes.ok) {
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, listRes.code, listRes.params),
        );
        return;
      }
      if (listRes.data.length === 0) {
        await this.api.sendMessage(chatId, t(settings.lang, "rem.list_empty"));
        return;
      }
      await this.api.sendMessage(chatId, t(settings.lang, "rem.which_delete"), {
        replyMarkup: buildListKeyboard(listRes.data, settings),
      });
      return;
    }

    if (target.mode === "all") {
      await this.saveSession(chatId, { flow: "del_all", step: "confirm1" });
      await this.api.sendMessage(chatId, t(settings.lang, "tg.confirm_delete_all_step1"), {
        replyMarkup: buildDeleteAllStep1Keyboard(settings.lang),
      });
      return;
    }

    const found = await this.service.get(target.id);
    if (!found.ok) {
      await this.api.sendMessage(chatId, formatTgError(settings.lang, found.code, found.params));
      return;
    }
    await this.api.sendMessage(
      chatId,
      t(settings.lang, "rem.confirm_delete", {
        id: formatTgNumber(found.data.id, settings.lang),
        name: found.data.name,
      }),
      {
        replyMarkup: buildConfirmDeleteKeyboard(found.data.id, settings.lang),
      },
    );
  }

  private async sendHome(chatId: string | number, settings: TgRuntimeSettings): Promise<void> {
    const now = this.clock.now();
    const nowMs = now.getTime();
    const pending = (await this.storage.listReminders()).filter(
      (item) => Date.parse(item.dueAt) > nowMs,
    );
    const todoLists = await this.storage.listTodoLists();
    await this.api.sendMessage(
      chatId,
      formatTelegramHome({ settings, now, reminders: pending, todoLists }),
      { replyMarkup: buildWelcomeKeyboard(settings.lang) },
    );
  }

  private async sendSettingsMenu(
    chatId: string,
    settings: TgRuntimeSettings,
    editMessageId?: number,
  ): Promise<void> {
    await this.sendOrEdit(chatId, formatSettingSummary(settings), editMessageId, {
      replyMarkup: buildSettingsMenuKeyboard(settings.lang),
    });
  }

  private async applyQuickSetting(
    chatId: string,
    rawKey: string,
    rawValue: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const validated = this.validateSettingPair(rawKey, rawValue);
    if (!validated.ok) {
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, validated.code, validated.params),
      );
      return;
    }

    const { key, storedValue, labelKey, displayValue, nextLang } = validated.data;
    await this.storage.setSetting(key, storedValue);
    const activeLang = nextLang ?? settings.lang;
    const msg = t(activeLang, "setting.updated", {
      label: t(activeLang, labelKey),
      value: displayValue(activeLang),
    });
    await this.api.sendMessage(chatId, msg);
  }

  private validateSettingPair(
    rawKey: string,
    rawValue: string,
  ): Result<{
    key: SettingKey;
    storedValue: string;
    labelKey: string;
    displayValue: (locale: TgLocale) => string;
    nextLang?: TgLocale;
  }> {
    const key = rawKey.trim().toLowerCase();
    const val = rawValue.trim();

    switch (key) {
      case "lang.tg":
      case "lang":
        if (val !== "fa" && val !== "en") {
          return err("err.invalid_setting_value", { key: "lang.tg", value: rawValue });
        }
        return ok({
          key: "lang.tg",
          storedValue: val,
          labelKey: "setting.lang",
          displayValue: (loc) => t(loc, `tg.lang.${val}`),
          nextLang: val,
        });
      case "lang.cli":
        if (val !== "en" && val !== "fgl") {
          return err("err.invalid_setting_value", { key: "lang.cli", value: rawValue });
        }
        return ok({
          key: "lang.cli",
          storedValue: val,
          labelKey: "setting.lang",
          displayValue: () => val,
        });
      case "pre": {
        const preRes = validatePreMinutes(val);
        if (!preRes.ok) {
          return preRes;
        }
        return ok({
          key: "pre",
          storedValue: String(preRes.data),
          labelKey: "setting.pre",
          displayValue: (loc) =>
            t(loc, "setting.pre_value", { minutes: formatTgNumber(preRes.data, loc) }),
        });
      }
      case "calendar":
        if (val !== "jalali" && val !== "gregorian") {
          return err("err.invalid_setting_value", { key: "calendar", value: rawValue });
        }
        return ok({
          key: "calendar",
          storedValue: val,
          labelKey: "setting.calendar",
          displayValue: (loc) => t(loc, `calendar.${val}`),
        });
      case "tz":
        if (!isValidTimeZone(val)) {
          return err("err.invalid_setting_value", { key: "tz", value: rawValue });
        }
        return ok({
          key: "tz",
          storedValue: val,
          labelKey: "setting.tz",
          displayValue: () => val,
        });
      case "channels": {
        const channels = parseChannelsValue(val);
        if (channels === null) {
          return err("err.invalid_setting_value", { key: "channels", value: rawValue });
        }
        const storedValue = channels.length === 0 ? "none" : channels.join(",");
        return ok({
          key: "channels",
          storedValue,
          labelKey: "setting.channels",
          displayValue: (loc) => {
            if (channels.length === 0) {
              return t(loc, "channel.none");
            }
            if (channels.length === 2) {
              return t(loc, "channel.both");
            }
            return t(loc, `channel.${channels[0] ?? "telegram"}`);
          },
        });
      }
      default:
        return err("err.invalid_setting_key", { key: rawKey });
    }
  }

  private async handleSessionText(
    chatId: string,
    rawText: string,
    state: TelegramSessionState,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (state.flow === "todo_set" || state.flow === "todo_edit") {
      await this.todoFlow.handleSessionText(chatId, rawText, state, settings);
      return;
    }

    if (state.flow === "set") {
      await this.handleSetSessionText(chatId, rawText, state, settings);
      return;
    }

    if (state.flow === "edit") {
      await this.handleEditSessionText(chatId, rawText, state, settings);
      return;
    }

    if (state.flow === "setting_pre") {
      const preRes = validatePreMinutes(rawText);
      if (!preRes.ok) {
        await this.saveSession(chatId, state);
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, preRes.code, preRes.params),
        );
        return;
      }
      await this.storage.setSetting("pre", String(preRes.data));
      await this.storage.deleteSession(chatId);
      const updatedSettings = await this.loadSettings();
      await this.api.sendMessage(
        chatId,
        t(updatedSettings.lang, "setting.pre_updated", {
          minutes: formatTgNumber(preRes.data, updatedSettings.lang),
        }),
      );
      await this.sendSettingsMenu(chatId, updatedSettings);
      return;
    }

    // Active del_all session expects button tap; keep state intact and re-show confirmation.
    const kb =
      state.step === "confirm1"
        ? buildDeleteAllStep1Keyboard(settings.lang)
        : buildDeleteAllStep2Keyboard(settings.lang);
    const key = state.step === "confirm1" ? "tg.confirm_delete_all_step1" : "tg.confirm_delete_all";
    await this.api.sendMessage(chatId, t(settings.lang, key), { replyMarkup: kb });
  }

  private async handleSetSessionText(
    chatId: string,
    rawText: string,
    state: Extract<TelegramSessionState, { flow: "set" }>,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (state.step === "name") {
      const nameRes = validateName(rawText);
      if (!nameRes.ok) {
        await this.saveSession(chatId, state);
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, nameRes.code, nameRes.params),
        );
        return;
      }
      if (state.date !== undefined && state.time !== undefined) {
        const okCreated = await this.finalizeSetReminder(
          chatId,
          nameRes.data,
          state.date,
          state.time,
          state.pre ?? null,
          settings,
        );
        if (!okCreated) {
          await this.saveSession(chatId, { ...state, name: nameRes.data });
        }
        return;
      }
      if (state.date === undefined) {
        await this.saveSession(chatId, {
          ...state,
          step: "date",
          name: nameRes.data,
        });
        await this.api.sendMessage(chatId, t(settings.lang, "tg.ask_date_btn"), {
          replyMarkup: buildDateChoiceKeyboard(settings.lang, this.clock.now(), settings),
        });
        return;
      }
      await this.saveSession(chatId, {
        ...state,
        step: "time",
        name: nameRes.data,
      });
      await this.api.sendMessage(chatId, t(settings.lang, "tg.ask_time_btn"), {
        replyMarkup: buildTimeChoiceKeyboard(settings.lang),
      });
      return;
    }

    if (state.step === "date" || state.step === "date_custom") {
      const dateRes = parseDateInput(rawText, settings.calendar);
      if (!dateRes.ok) {
        await this.saveSession(chatId, state);
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, dateRes.code, dateRes.params),
        );
        return;
      }
      const asciiDate = `${String(dateRes.data.year)} ${String(dateRes.data.month).padStart(2, "0")} ${String(dateRes.data.day).padStart(2, "0")}`;
      if (state.name !== undefined && state.time !== undefined) {
        const okCreated = await this.finalizeSetReminder(
          chatId,
          state.name,
          asciiDate,
          state.time,
          state.pre ?? null,
          settings,
        );
        if (!okCreated) {
          await this.saveSession(chatId, { ...state, date: asciiDate });
        }
        return;
      }
      await this.saveSession(chatId, {
        ...state,
        step: "time",
        date: asciiDate,
      });
      await this.api.sendMessage(chatId, t(settings.lang, "tg.ask_time_btn"), {
        replyMarkup: buildTimeChoiceKeyboard(settings.lang),
      });
      return;
    }

    if (state.step === "time" || state.step === "time_custom") {
      const timeRes = parseTimeInput(rawText);
      if (!timeRes.ok) {
        await this.saveSession(chatId, state);
        await this.api.sendMessage(
          chatId,
          formatTgError(settings.lang, timeRes.code, timeRes.params),
        );
        return;
      }
      if (state.name === undefined || state.date === undefined) {
        await this.storage.deleteSession(chatId);
        await this.api.sendMessage(chatId, t(settings.lang, "tg.session_expired"));
        return;
      }
      const asciiTime = `${String(timeRes.data.hour).padStart(2, "0")}:${String(timeRes.data.minute).padStart(2, "0")}`;
      const okCreated = await this.finalizeSetReminder(
        chatId,
        state.name,
        state.date,
        asciiTime,
        state.pre ?? null,
        settings,
      );
      if (!okCreated) {
        // Keep session alive so the user can enter a future time (or restart with /set).
        await this.saveSession(chatId, state);
      }
      return;
    }

    await this.api.sendMessage(chatId, t(settings.lang, "tg.choose_type"), {
      replyMarkup: buildTypeChoiceKeyboard(settings.lang),
    });
  }

  private async handleEditSessionText(
    chatId: string,
    rawText: string,
    state: Extract<TelegramSessionState, { flow: "edit" }>,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const existingRes = await this.service.get(state.reminderId);
    if (!existingRes.ok) {
      await this.storage.deleteSession(chatId);
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, existingRes.code, existingRes.params),
      );
      return;
    }

    const editFlags =
      state.step === "name"
        ? { name: rawText }
        : state.step === "date"
          ? { date: rawText }
          : state.step === "time"
            ? { time: rawText }
            : { pre: rawText };

    const patchRes = resolveEditReminderPatch(existingRes.data, editFlags, {
      calendar: settings.calendar,
      tz: settings.tz,
      now: this.clock.now(),
    });
    if (!patchRes.ok) {
      await this.saveSession(chatId, state);
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, patchRes.code, patchRes.params),
      );
      return;
    }

    const updatedRes = await this.service.update(state.reminderId, patchRes.data);
    if (!updatedRes.ok) {
      await this.storage.deleteSession(chatId);
      await this.api.sendMessage(
        chatId,
        formatTgError(settings.lang, updatedRes.code, updatedRes.params),
      );
      return;
    }

    await this.storage.deleteSession(chatId);
    const header = t(settings.lang, "rem.updated", {
      id: formatTgNumber(state.reminderId, settings.lang),
    });
    const card = formatReminderDetailCard(updatedRes.data, settings, this.clock.now());
    await this.api.sendMessage(chatId, `${header}\n${card}`, {
      replyMarkup: buildReminderActionKeyboard(state.reminderId, settings.lang, true),
    });
  }

  private async handleCallback(cb: TelegramCallbackQueryLike): Promise<void> {
    const message = cb.message;
    if (message === undefined) {
      await this.api.answerCallbackQuery(cb.id);
      return;
    }

    const chatId = String(message.chat.id);
    const messageId = message.message_id;
    const settings = await this.loadSettings();
    const data = cb.data ?? "";

    try {
      await this.dispatchCallback(chatId, messageId, data, settings);
    } finally {
      await this.api.answerCallbackQuery(cb.id);
    }
  }

  private async dispatchCallback(
    chatId: string,
    messageId: number,
    data: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (data === "set:type:rem") {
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
    }

    if (data.startsWith("set:date:")) {
      await this.handleSetDateCallback(chatId, messageId, data.slice("set:date:".length), settings);
      return;
    }
    if (data.startsWith("set:time:")) {
      await this.handleSetTimeCallback(chatId, messageId, data.slice("set:time:".length), settings);
      return;
    }

    if (data === "rem:list") {
      await this.storage.deleteSession(chatId);
      await this.sendReminderList(chatId, settings, messageId);
      return;
    }

    if (data === "rem:cancel") {
      await this.storage.deleteSession(chatId);
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "rem.cancelled"));
      return;
    }

    if (data.startsWith("rem:det:")) {
      await this.handleDetailCallback(chatId, messageId, data.slice("rem:det:".length), settings);
      return;
    }

    if (data.startsWith("rem:ed:")) {
      await this.handleEditMenuCallback(chatId, messageId, data.slice("rem:ed:".length), settings);
      return;
    }

    if (data.startsWith("rem:ef:")) {
      await this.handleEditFieldCallback(chatId, messageId, data.slice("rem:ef:".length), settings);
      return;
    }

    if (data.startsWith("rem:delc:")) {
      await this.handleConfirmDeleteCallback(
        chatId,
        messageId,
        data.slice("rem:delc:".length),
        settings,
      );
      return;
    }

    if (data.startsWith("rem:del:")) {
      await this.handleDeletePromptCallback(
        chatId,
        messageId,
        data.slice("rem:del:".length),
        settings,
      );
      return;
    }

    if (data.startsWith("rem:delall:")) {
      await this.handleDeleteAllCallback(
        chatId,
        messageId,
        data.slice("rem:delall:".length),
        settings,
      );
      return;
    }

    if (data.startsWith("cfg:")) {
      await this.handleConfigCallback(chatId, messageId, data, settings);
      return;
    }

    await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.unsupported_input"));
  }

  private async handleSetDateCallback(
    chatId: string,
    messageId: number,
    choice: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const session = await this.loadSession(chatId);
    if (session.status !== "active" || session.state.flow !== "set") {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.session_expired"));
      return;
    }

    if (choice === "other") {
      await this.saveSession(chatId, { ...session.state, step: "date_custom" });
      await this.api.editMessageText(
        chatId,
        messageId,
        t(settings.lang, "tg.enter_custom_date", {
          calendar: t(settings.lang, `calendar.${settings.calendar}`),
          example: formatCustomDateExample(settings.calendar, settings.lang),
        }),
      );
      return;
    }

    const offset = choice === "0" ? 0 : choice === "1" ? 1 : choice === "2" ? 2 : null;
    if (offset === null) {
      return;
    }
    const option = computeDayOption(this.clock.now(), offset, settings);
    if (session.state.name !== undefined && session.state.time !== undefined) {
      await this.finalizeSetReminder(
        chatId,
        session.state.name,
        option.asciiDate,
        session.state.time,
        session.state.pre ?? null,
        settings,
        messageId,
      );
      return;
    }

    await this.saveSession(chatId, {
      ...session.state,
      step: "time",
      date: option.asciiDate,
    });
    await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.ask_time_btn"), {
      replyMarkup: buildTimeChoiceKeyboard(settings.lang),
    });
  }

  private async handleSetTimeCallback(
    chatId: string,
    messageId: number,
    choice: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const session = await this.loadSession(chatId);
    if (
      session.status !== "active" ||
      session.state.flow !== "set" ||
      session.state.name === undefined ||
      session.state.date === undefined
    ) {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.session_expired"));
      return;
    }

    if (choice === "other") {
      await this.saveSession(chatId, { ...session.state, step: "time_custom" });
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.enter_custom_time"));
      return;
    }

    const time = TIME_PRESET_MAP[choice];
    if (time === undefined) {
      return;
    }
    const createdOk = await this.finalizeSetReminder(
      chatId,
      session.state.name,
      session.state.date,
      time,
      session.state.pre ?? null,
      settings,
      messageId,
    );
    if (!createdOk) {
      await this.saveSession(chatId, session.state);
    }
  }

  private async handleDetailCallback(
    chatId: string,
    messageId: number,
    rawId: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const idRes = validateReminderId(rawId);
    if (!idRes.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, idRes.code, idRes.params),
      );
      return;
    }
    const found = await this.service.get(idRes.data);
    if (!found.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, found.code, found.params),
      );
      return;
    }
    await this.api.editMessageText(
      chatId,
      messageId,
      formatReminderDetailCard(found.data, settings, this.clock.now()),
      {
        replyMarkup: buildReminderActionKeyboard(found.data.id, settings.lang, true),
      },
    );
  }

  private async handleEditMenuCallback(
    chatId: string,
    messageId: number,
    rawId: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const idRes = validateReminderId(rawId);
    if (!idRes.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, idRes.code, idRes.params),
      );
      return;
    }
    const found = await this.service.get(idRes.data);
    if (!found.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, found.code, found.params),
      );
      return;
    }
    await this.api.editMessageText(chatId, messageId, t(settings.lang, "rem.which_field"), {
      replyMarkup: buildEditFieldKeyboard(found.data.id, settings.lang),
    });
  }

  private async handleEditFieldCallback(
    chatId: string,
    messageId: number,
    payload: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const [rawId = "", shortField = ""] = payload.split(":");
    const idRes = validateReminderId(rawId);
    const field = EDIT_FIELD_MAP[shortField];
    if (!idRes.ok || field === undefined) {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.unsupported_input"));
      return;
    }

    const found = await this.service.get(idRes.data);
    if (!found.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, found.code, found.params),
      );
      return;
    }

    await this.saveSession(chatId, { flow: "edit", step: field, reminderId: idRes.data });
    const prompt =
      field === "name"
        ? t(settings.lang, "rem.ask_name")
        : field === "date"
          ? t(settings.lang, "rem.ask_date", {
              calendar: t(settings.lang, `calendar.${settings.calendar}`),
            })
          : field === "time"
            ? t(settings.lang, "rem.ask_time")
            : t(settings.lang, "rem.ask_pre");
    await this.api.editMessageText(chatId, messageId, prompt);
  }

  private async handleDeletePromptCallback(
    chatId: string,
    messageId: number,
    rawId: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const idRes = validateReminderId(rawId);
    if (!idRes.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, idRes.code, idRes.params),
      );
      return;
    }
    const found = await this.service.get(idRes.data);
    if (!found.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, found.code, found.params),
      );
      return;
    }
    await this.api.editMessageText(
      chatId,
      messageId,
      t(settings.lang, "rem.confirm_delete", {
        id: formatTgNumber(found.data.id, settings.lang),
        name: found.data.name,
      }),
      {
        replyMarkup: buildConfirmDeleteKeyboard(found.data.id, settings.lang),
      },
    );
  }

  private async handleConfirmDeleteCallback(
    chatId: string,
    messageId: number,
    rawId: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    const idRes = validateReminderId(rawId);
    if (!idRes.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, idRes.code, idRes.params),
      );
      return;
    }
    const deleted = await this.service.delete(idRes.data);
    if (!deleted.ok) {
      await this.api.editMessageText(
        chatId,
        messageId,
        formatTgError(settings.lang, deleted.code, deleted.params),
      );
      return;
    }
    await this.api.editMessageText(
      chatId,
      messageId,
      t(settings.lang, "rem.deleted", { id: formatTgNumber(idRes.data, settings.lang) }),
    );
  }

  private async handleDeleteAllCallback(
    chatId: string,
    messageId: number,
    step: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (step === "1") {
      await this.saveSession(chatId, { flow: "del_all", step: "confirm1" });
      await this.api.editMessageText(
        chatId,
        messageId,
        t(settings.lang, "tg.confirm_delete_all_step1"),
        {
          replyMarkup: buildDeleteAllStep1Keyboard(settings.lang),
        },
      );
      return;
    }

    const session = await this.loadSession(chatId);
    if (session.status !== "active" || session.state.flow !== "del_all") {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.session_expired"));
      return;
    }

    if (step === "2" && session.state.step === "confirm1") {
      await this.saveSession(chatId, { flow: "del_all", step: "confirm2" });
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.confirm_delete_all"), {
        replyMarkup: buildDeleteAllStep2Keyboard(settings.lang),
      });
      return;
    }

    if (step === "go" && session.state.step === "confirm2") {
      const res = await this.service.deleteAll();
      await this.storage.deleteSession(chatId);
      if (!res.ok) {
        await this.api.editMessageText(
          chatId,
          messageId,
          formatTgError(settings.lang, res.code, res.params),
        );
        return;
      }
      await this.api.editMessageText(
        chatId,
        messageId,
        t(settings.lang, "rem.deleted_all", {
          count: formatTgNumber(res.data, settings.lang),
        }),
      );
      return;
    }

    await this.storage.deleteSession(chatId);
    await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.session_expired"));
  }

  private async handleConfigCallback(
    chatId: string,
    messageId: number,
    data: string,
    settings: TgRuntimeSettings,
  ): Promise<void> {
    if (data === "cfg:menu") {
      await this.storage.deleteSession(chatId);
      await this.sendSettingsMenu(chatId, settings, messageId);
      return;
    }

    if (data === "cfg:lang") {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.ask_lang"), {
        replyMarkup: buildLangKeyboard(settings.lang),
      });
      return;
    }

    if (data === "cfg:lang:fa" || data === "cfg:lang:en") {
      const nextLang: TgLocale = data === "cfg:lang:en" ? "en" : "fa";
      await this.storage.setSetting("lang.tg", nextLang);
      const refreshed = await this.loadSettings();
      await this.sendSettingsMenu(chatId, refreshed, messageId);
      return;
    }

    if (data === "cfg:pre") {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.ask_pre_btn"), {
        replyMarkup: buildPreKeyboard(settings.lang),
      });
      return;
    }

    if (data === "cfg:pre:other") {
      await this.saveSession(chatId, { flow: "setting_pre", step: "custom" });
      await this.api.editMessageText(
        chatId,
        messageId,
        t(settings.lang, "setting.ask_pre", {
          current: formatTgNumber(settings.pre, settings.lang),
        }),
      );
      return;
    }

    if (data.startsWith("cfg:pre:")) {
      const rawPre = data.slice("cfg:pre:".length);
      const preRes = validatePreMinutes(rawPre);
      if (!preRes.ok) {
        return;
      }
      await this.storage.setSetting("pre", String(preRes.data));
      const refreshed = await this.loadSettings();
      await this.sendSettingsMenu(chatId, refreshed, messageId);
      return;
    }

    if (data === "cfg:cal") {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.ask_calendar"), {
        replyMarkup: buildCalendarKeyboard(settings.lang),
      });
      return;
    }

    if (data === "cfg:cal:jalali" || data === "cfg:cal:gregorian") {
      const nextCal: CalendarType = data === "cfg:cal:gregorian" ? "gregorian" : "jalali";
      await this.storage.setSetting("calendar", nextCal);
      const refreshed = await this.loadSettings();
      await this.sendSettingsMenu(chatId, refreshed, messageId);
      return;
    }

    if (data === "cfg:chan") {
      await this.api.editMessageText(chatId, messageId, t(settings.lang, "tg.ask_channels"), {
        replyMarkup: buildChannelsKeyboard(settings.lang),
      });
      return;
    }

    if (data.startsWith("cfg:chan:")) {
      const val = data.slice("cfg:chan:".length);
      const parsed = parseChannelsValue(val);
      if (parsed === null) {
        return;
      }
      await this.storage.setSetting("channels", parsed.length === 0 ? "none" : parsed.join(","));
      const refreshed = await this.loadSettings();
      await this.sendSettingsMenu(chatId, refreshed, messageId);
    }
  }

  private async sendOrEdit(
    chatId: string,
    text: string,
    editMessageId?: number,
    options?: Parameters<TelegramApi["sendMessage"]>[2],
  ): Promise<void> {
    if (editMessageId !== undefined) {
      await this.api.editMessageText(chatId, editMessageId, text, options);
    } else {
      await this.api.sendMessage(chatId, text, options);
    }
  }
}
