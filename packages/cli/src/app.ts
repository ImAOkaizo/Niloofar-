import {
  createDefaultCommandRegistry,
  createDefaultItemTypeRegistry,
  formatDisplayDate,
  formatDisplayTime,
  getHelpEntries,
  LocalTodoService,
  normalizeDigits,
  parseCommand,
  parseDateInput,
  parseTimeInput,
  resolveCreateReminderInput,
  resolveEditReminderPatch,
  t,
  utcIsoToLocalDateTime,
  validateName,
  validateReminderId,
  type Clock,
  type CliLocale,
  type CommandRegistry,
  type ItemTypeRegistry,
  type LocalReminderEditFlags,
  type MessageParams,
  type ParsedFlags,
  type Reminder,
  type ReminderService,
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
import { buildHomeScreenLines, collectHomeInfo, screenHint } from "./ui/home.js";
import {
  applySettingValue,
  formatChannelsLabel,
  loadCliSettings,
  parseCliLocaleInput,
  type ResolvedCliSettings,
} from "./settings.js";

/** Construction options for `CliApp`. */
export interface CliAppOptions {
  service: ReminderService;
  todoService?: TodoService;
  storage: Storage;
  clock: Clock;
  configStore: ConfigStore;
  io: CliIo;
  ascii?: boolean;
  commands?: CommandRegistry;
  itemTypes?: ItemTypeRegistry;
}

type EditableField = "name" | "date" | "time" | "pre";

function parseEditableFieldChoice(raw: string): EditableField | "cancel" | null {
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
  if (norm === "3" || norm === "time") {
    return "time";
  }
  if (norm === "4" || norm === "pre") {
    return "pre";
  }
  return null;
}

function formatDotRow(num: number, label: string, value: string, labelColWidth: number): string {
  const gap = labelColWidth - label.length;
  const padding = gap >= 4 ? ` ${".".repeat(gap - 2)} ` : " ".repeat(Math.max(2, gap));
  return `  ${String(num)}) ${label}${padding}${value}`;
}

/** Interactive REPL application controller shared by terminal entrypoint and unit tests. */
export class CliApp {
  private readonly service: ReminderService;
  private readonly todoService: TodoService;
  private readonly storage: Storage;
  private readonly clock: Clock;
  private readonly configStore: ConfigStore;
  private readonly io: CliIo;
  private readonly symbols: CliSymbols;
  private readonly commands: CommandRegistry;
  private readonly itemTypes: ItemTypeRegistry;
  private locale: CliLocale = "en";

  constructor(options: CliAppOptions) {
    this.service = options.service;
    this.todoService = options.todoService ?? new LocalTodoService(options.storage, options.clock);
    this.storage = options.storage;
    this.clock = options.clock;
    this.configStore = options.configStore;
    this.io = options.io;
    this.symbols = createCliSymbols(options.ascii ?? false);
    this.commands = options.commands ?? createDefaultCommandRegistry();
    this.itemTypes = options.itemTypes ?? createDefaultItemTypeRegistry();
  }

  /** Run first-time setup (if needed) and the main REPL command loop. */
  async run(): Promise<void> {
    const initialized = await this.ensureLanguageConfigured();
    if (!initialized) {
      return;
    }

    let running = true;
    while (running) {
      const line = await this.io.ask("> ");
      if (line === null) {
        this.io.print(`  ${t(this.locale, "cli.goodbye")}`);
        return;
      }
      if (line.trim().length === 0) {
        continue;
      }
      const shouldExit = await this.handleLine(line);
      if (shouldExit) {
        running = false;
      }
    }
  }

  private async ensureLanguageConfigured(): Promise<boolean> {
    const config = await this.configStore.load();
    if (config.langCli !== undefined) {
      this.locale = config.langCli;
      const stored = await this.storage.getSetting("lang.cli");
      if (stored !== config.langCli) {
        await this.storage.setSetting("lang.cli", config.langCli);
      }
      await this.printWelcome();
      return true;
    }

    this.io.print(`  ${t("en", "cli.first_run_lang")}`);
    let chosen: CliLocale | null = null;
    while (chosen === null) {
      const answer = await this.io.ask("> ");
      if (answer === null) {
        return false;
      }
      const candidate = parseCliLocaleInput(answer);
      if (candidate === null) {
        this.io.print(`  ${t("en", "cli.invalid_lang_choice")}`);
        continue;
      }
      chosen = candidate;
    }
    this.locale = chosen;
    await this.configStore.save({ ...config, langCli: chosen });
    await this.storage.setSetting("lang.cli", chosen);
    await this.printWelcome();
    return true;
  }

  private async handleLine(line: string): Promise<boolean> {
    const parsed = parseCommand(line, {
      commands: this.commands,
      itemTypes: this.itemTypes,
    });
    if (!parsed.ok) {
      this.printError(parsed.code, parsed.params);
      return false;
    }

    const cmd = parsed.data;
    switch (cmd.kind) {
      case "exit":
        this.io.print(`  ${t(this.locale, "cli.goodbye")}`);
        return true;
      case "help":
        this.handleHelp();
        return false;
      case "home":
      case "start":
        await this.printWelcome();
        return false;
      case "setting":
        if (cmd.mode === "menu") {
          await this.handleSettingMenu();
        } else {
          await this.handleSettingQuick(cmd.key, cmd.value);
        }
        return false;
      case "set":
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
        return false;
    }
  }

  private handleHelp(): void {
    this.io.beginScreen?.({
      title: t(this.locale, "cli.screen_help"),
      hint: screenHint("help", this.isAscii()),
    });
    try {
      this.helpBody();
    } finally {
      this.io.endScreen?.();
    }
  }

  private helpBody(): void {
    const entries = getHelpEntries(this.commands, "cli", this.locale);
    this.io.print(`  ${t(this.locale, "help.title")}`);
    for (const entry of entries) {
      this.io.print(`  ${entry.usage}`);
      this.io.print(`      ${entry.description}`);
      if (entry.example !== undefined) {
        this.io.print(`      ${t(this.locale, "help.example_label")}: ${entry.example}`);
      }
    }
  }

  private isAscii(): boolean {
    return this.symbols.rule === "-";
  }

  /** Plain two-line welcome in tests/pipes; the framed lotus home screen in a real terminal. */
  private async printWelcome(): Promise<void> {
    if (this.io.framed !== true) {
      this.io.print(`  ${t(this.locale, "cli.welcome")}`);
      this.io.print(`  ${t(this.locale, "cli.help_hint")}`);
      return;
    }
    const ascii = this.isAscii();
    const info = await collectHomeInfo({
      service: this.service,
      todoService: this.todoService,
      storage: this.storage,
      locale: this.locale,
      now: this.clock.now(),
    });
    this.io.beginScreen?.({
      title: t(this.locale, "cli.screen_home"),
      hint: screenHint("home", ascii),
    });
    for (const line of buildHomeScreenLines(info, ascii)) {
      this.io.print(line);
    }
    this.io.endScreen?.();
  }

  private async handleSettingQuick(key: string, value: string): Promise<void> {
    const res = await applySettingValue(key, value, {
      storage: this.storage,
      configStore: this.configStore,
      currentLocale: this.locale,
    });
    if (!res.ok) {
      this.printError(res.code, res.params);
      return;
    }
    this.locale = res.data.nextLocale;
    this.io.print(`  ${this.symbols.ok} ${res.data.message}`);
  }

  private async handleSettingMenu(): Promise<void> {
    this.io.beginScreen?.({
      title: t(this.locale, "setting.title"),
      hint: screenHint("settings", this.isAscii()),
    });
    try {
      await this.settingMenuBody();
    } finally {
      this.io.endScreen?.();
    }
  }

  private async settingMenuBody(): Promise<void> {
    const settings = await loadCliSettings(this.storage, this.locale);
    const title = t(this.locale, "setting.title");
    const headerPrefix = `  ${this.symbols.rule}${this.symbols.rule} ${title} `;
    const fillCount = Math.max(4, 40 - headerPrefix.length);
    this.io.print(`${headerPrefix}${this.symbols.rule.repeat(fillCount)}`);

    const rows: readonly { num: number; label: string; value: string }[] = [
      { num: 1, label: t(this.locale, "setting.lang"), value: this.locale },
      {
        num: 2,
        label: t(this.locale, "setting.pre"),
        value: t(this.locale, "setting.pre_value", { minutes: settings.pre }),
      },
      {
        num: 3,
        label: t(this.locale, "setting.calendar"),
        value: t(this.locale, `calendar.${settings.calendar}`),
      },
      { num: 4, label: t(this.locale, "setting.tz"), value: settings.tz },
      {
        num: 5,
        label: t(this.locale, "setting.channels"),
        value: formatChannelsLabel(settings.channels, this.locale),
      },
    ];

    const colWidth = Math.max(19, ...rows.map((r) => r.label.length + 1));
    for (const row of rows) {
      this.io.print(formatDotRow(row.num, row.label, row.value, colWidth));
    }
    this.io.print(`  ${t(this.locale, "cli.menu_prompt")}`);

    let selected: string | null = null;
    while (selected === null) {
      const choiceRaw = await this.io.ask("> ");
      if (choiceRaw === null) {
        return;
      }
      const norm = normalizeDigits(choiceRaw).trim();
      if (norm === "0" || norm === "/cancel") {
        return;
      }
      if (norm === "1" || norm === "2" || norm === "3" || norm === "4" || norm === "5") {
        selected = norm;
      } else {
        this.io.print(`  ${t(this.locale, "cli.invalid_choice")}`);
      }
    }

    const keyMap: Record<string, { key: string; prompt: string }> = {
      "1": { key: "lang", prompt: t(this.locale, "cli.setting_ask_lang") },
      "2": { key: "pre", prompt: t(this.locale, "setting.ask_pre", { current: settings.pre }) },
      "3": { key: "calendar", prompt: t(this.locale, "cli.setting_ask_calendar") },
      "4": { key: "tz", prompt: t(this.locale, "setting.ask_tz") },
      "5": { key: "channels", prompt: t(this.locale, "cli.setting_ask_channels") },
    };

    const target = keyMap[selected];
    if (target === undefined) {
      return;
    }

    this.io.print(`  ${target.prompt}`);
    const newValue = await this.io.ask("> ");
    if (newValue === null || newValue.trim() === "/cancel") {
      this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
      return;
    }
    await this.handleSettingQuick(target.key, newValue);
  }

  private async askGuidedValue(
    promptText: string,
    validate: (
      raw: string,
    ) => { ok: true; value: string } | { ok: false; code: string; params?: MessageParams },
  ): Promise<string | null> {
    this.io.print(`  ${promptText}`);
    let resolvedValue: string | null = null;
    while (resolvedValue === null) {
      const raw = await this.io.ask("> ");
      if (raw === null || raw.trim() === "/cancel") {
        this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
        return null;
      }
      const checked = validate(raw);
      if (checked.ok) {
        resolvedValue = checked.value;
      } else {
        this.printError(checked.code, checked.params);
      }
    }
    return resolvedValue;
  }

  private async handleSetReminder(flags: ParsedFlags): Promise<void> {
    const settings = await loadCliSettings(this.storage, this.locale);

    let name = flags.name;
    if (name === undefined) {
      const entered = await this.askGuidedValue(t(this.locale, "rem.ask_name"), (raw) => {
        const res = validateName(raw);
        return res.ok ? { ok: true, value: res.data } : res;
      });
      if (entered === null) {
        return;
      }
      name = entered;
    }

    let date = flags.date;
    if (date === undefined) {
      const calLabel = t(this.locale, `calendar.${settings.calendar}`);
      const entered = await this.askGuidedValue(
        t(this.locale, "rem.ask_date", { calendar: calLabel }),
        (raw) => {
          const res = parseDateInput(raw, settings.calendar);
          return res.ok ? { ok: true, value: raw.trim() } : res;
        },
      );
      if (entered === null) {
        return;
      }
      date = entered;
    }

    let time = flags.time;
    if (time === undefined) {
      const entered = await this.askGuidedValue(t(this.locale, "rem.ask_time"), (raw) => {
        const res = parseTimeInput(raw);
        return res.ok ? { ok: true, value: raw.trim() } : res;
      });
      if (entered === null) {
        return;
      }
      time = entered;
    }

    const now = this.clock.now();
    const resolved = resolveCreateReminderInput(
      flags.pre !== undefined ? { name, date, time, pre: flags.pre } : { name, date, time },
      { calendar: settings.calendar, tz: settings.tz, now },
    );
    if (!resolved.ok) {
      this.printError(resolved.code, resolved.params);
      return;
    }

    const createdRes = await this.service.create(resolved.data);
    if (!createdRes.ok) {
      this.printError(createdRes.code, createdRes.params);
      return;
    }

    this.printCreatedReminder(createdRes.data, settings, now);
  }

  private printCreatedReminder(reminder: Reminder, settings: ResolvedCliSettings, now: Date): void {
    const dueLocal = utcIsoToLocalDateTime(reminder.dueAt, settings.calendar, settings.tz);
    const dueDateStr = formatDisplayDate(dueLocal, this.locale);
    const dueTimeStr = formatDisplayTime(
      { hour: dueLocal.hour, minute: dueLocal.minute },
      this.locale,
    );

    const leadMin = reminder.leadMin ?? settings.pre;
    let timesStr = dueTimeStr;
    if (leadMin > 0) {
      const preMs = Date.parse(reminder.dueAt) - leadMin * 60_000;
      if (preMs > now.getTime()) {
        const preLocal = utcIsoToLocalDateTime(
          new Date(preMs).toISOString(),
          settings.calendar,
          settings.tz,
        );
        const preTimeStr = formatDisplayTime(
          { hour: preLocal.hour, minute: preLocal.minute },
          this.locale,
        );
        timesStr = t(this.locale, "rem.notify_pair", { pre: preTimeStr, due: dueTimeStr });
      }
    }

    this.io.print(`  ${this.symbols.ok} ${t(this.locale, "rem.created")}`);
    this.io.print(
      `    ${t(this.locale, "rem.item_line", { id: reminder.id, name: reminder.name })}`,
    );
    this.io.print(`        ${dueDateStr} - ${dueTimeStr}`);
    this.io.print(`        ${t(this.locale, "rem.schedule_line", { times: timesStr })}`);
  }

  private async handleListReminders(): Promise<void> {
    this.io.beginScreen?.({
      title: t(this.locale, "cli.screen_list"),
      hint: screenHint("list", this.isAscii()),
    });
    try {
      await this.listRemindersBody();
    } finally {
      this.io.endScreen?.();
    }
  }

  private async listRemindersBody(): Promise<void> {
    const res = await this.service.list();
    if (!res.ok) {
      this.printError(res.code, res.params);
      return;
    }
    if (res.data.length === 0) {
      this.io.print(`  ${t(this.locale, "rem.list_empty")}`);
      return;
    }

    const settings = await loadCliSettings(this.storage, this.locale);
    this.printReminderTable(res.data, settings);
  }

  private printReminderTable(reminders: readonly Reminder[], settings: ResolvedCliSettings): void {
    const hId = t(this.locale, "cli.list_header_id");
    const hName = t(this.locale, "cli.list_header_name");
    const hDate = t(this.locale, "cli.list_header_date");
    const hTime = t(this.locale, "cli.list_header_time");

    const rows = reminders.map((rem) => {
      const local = utcIsoToLocalDateTime(rem.dueAt, settings.calendar, settings.tz);
      return {
        id: String(rem.id),
        name: rem.name,
        date: formatDisplayDate(local, this.locale),
        time: formatDisplayTime({ hour: local.hour, minute: local.minute }, this.locale),
      };
    });

    const idWidth = rows.reduce((max, r) => Math.max(max, r.id.length), hId.length) + 2;
    const nameWidth = rows.reduce((max, r) => Math.max(max, r.name.length), hName.length) + 4;
    const dateWidth = rows.reduce((max, r) => Math.max(max, r.date.length), hDate.length) + 4;

    this.io.print(
      `  ${hId.padEnd(idWidth)}${hName.padEnd(nameWidth)}${hDate.padEnd(dateWidth)}${hTime}`,
    );
    for (const row of rows) {
      this.io.print(
        `  ${row.id.padEnd(idWidth)}${row.name.padEnd(nameWidth)}${row.date.padEnd(dateWidth)}${row.time}`,
      );
    }
  }

  private async handleEditReminder(id: number, flags: ParsedFlags): Promise<void> {
    const existingRes = await this.service.get(id);
    if (!existingRes.ok) {
      this.printError(existingRes.code, existingRes.params);
      return;
    }

    const settings = await loadCliSettings(this.storage, this.locale);
    const editFlags: LocalReminderEditFlags = {};

    if (Object.keys(flags).length > 0) {
      if (flags.name !== undefined) {
        editFlags.name = flags.name;
      }
      if (flags.date !== undefined) {
        editFlags.date = flags.date;
      }
      if (flags.time !== undefined) {
        editFlags.time = flags.time;
      }
      if (flags.pre !== undefined) {
        editFlags.pre = flags.pre;
      }
    } else {
      const selected = await this.askEditField();
      if (selected === null) {
        return;
      }
      const value = await this.askEditFieldValue(selected, settings);
      if (value === null) {
        return;
      }
      editFlags[selected] = value;
    }

    const patchRes = resolveEditReminderPatch(existingRes.data, editFlags, {
      calendar: settings.calendar,
      tz: settings.tz,
      now: this.clock.now(),
    });
    if (!patchRes.ok) {
      this.printError(patchRes.code, patchRes.params);
      return;
    }

    const updatedRes = await this.service.update(id, patchRes.data);
    if (!updatedRes.ok) {
      this.printError(updatedRes.code, updatedRes.params);
      return;
    }
    this.io.print(`  ${this.symbols.ok} ${t(this.locale, "rem.updated", { id })}`);
  }

  private async askEditField(): Promise<EditableField | null> {
    this.io.print(`  ${t(this.locale, "rem.which_field")}`);
    this.io.print(`  1) ${t(this.locale, "rem.field.name")}`);
    this.io.print(`  2) ${t(this.locale, "rem.field.date")}`);
    this.io.print(`  3) ${t(this.locale, "rem.field.time")}`);
    this.io.print(`  4) ${t(this.locale, "rem.field.pre")}`);
    this.io.print(`  ${t(this.locale, "cli.field_prompt")}`);

    let field: EditableField | null = null;
    while (field === null) {
      const raw = await this.io.ask("> ");
      if (raw === null) {
        this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
        return null;
      }
      const parsed = parseEditableFieldChoice(raw);
      if (parsed === "cancel") {
        this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
        return null;
      }
      if (parsed !== null) {
        field = parsed;
      } else {
        this.io.print(`  ${t(this.locale, "cli.invalid_choice")}`);
      }
    }
    return field;
  }

  private async askEditFieldValue(
    field: EditableField,
    settings: ResolvedCliSettings,
  ): Promise<string | null> {
    if (field === "name") {
      this.io.print(`  ${t(this.locale, "rem.ask_name")}`);
    } else if (field === "date") {
      const calLabel = t(this.locale, `calendar.${settings.calendar}`);
      this.io.print(`  ${t(this.locale, "rem.ask_date", { calendar: calLabel })}`);
    } else if (field === "time") {
      this.io.print(`  ${t(this.locale, "rem.ask_time")}`);
    } else {
      this.io.print(`  ${t(this.locale, "rem.ask_pre")}`);
    }

    const answer = await this.io.ask("> ");
    if (answer === null || answer.trim() === "/cancel") {
      this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
      return null;
    }
    return answer;
  }

  private async handleDeleteReminder(
    target: { mode: "prompt" } | { mode: "all" } | { mode: "one"; id: number },
  ): Promise<void> {
    if (target.mode === "all") {
      const word = t(this.locale, "cli.confirm_delete_all_word");
      this.io.print(`  ${t(this.locale, "cli.confirm_delete_all", { word })}`);
      const answer = await this.io.ask("> ");
      if (answer === null || answer.trim() !== word) {
        this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
        return;
      }
      const delRes = await this.service.deleteAll();
      if (!delRes.ok) {
        this.printError(delRes.code, delRes.params);
        return;
      }
      this.io.print(
        `  ${this.symbols.ok} ${t(this.locale, "rem.deleted_all", { count: delRes.data })}`,
      );
      return;
    }

    if (target.mode === "one") {
      await this.confirmAndDeleteOne(target.id);
      return;
    }

    // `/del rem` without ID never deletes directly: list reminders and ask which ID.
    const listRes = await this.service.list();
    if (!listRes.ok) {
      this.printError(listRes.code, listRes.params);
      return;
    }
    if (listRes.data.length === 0) {
      this.io.print(`  ${t(this.locale, "rem.list_empty")}`);
      return;
    }

    const settings = await loadCliSettings(this.storage, this.locale);
    this.io.print(`  ${t(this.locale, "rem.which_delete")}`);
    this.printReminderTable(listRes.data, settings);
    this.io.print(`  ${t(this.locale, "cli.ask_delete_id")}`);

    const rawId = await this.io.ask("> ");
    if (rawId === null) {
      this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
      return;
    }
    const normalizedId = normalizeDigits(rawId).trim();
    if (normalizedId.length === 0 || normalizedId === "0" || normalizedId === "/cancel") {
      this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
      return;
    }
    const idRes = validateReminderId(normalizedId);
    if (!idRes.ok) {
      this.printError(idRes.code, idRes.params);
      return;
    }
    await this.confirmAndDeleteOne(idRes.data);
  }

  private async confirmAndDeleteOne(id: number): Promise<void> {
    const existingRes = await this.service.get(id);
    if (!existingRes.ok) {
      this.printError(existingRes.code, existingRes.params);
      return;
    }

    const prompt = t(this.locale, "rem.confirm_delete", {
      id: existingRes.data.id,
      name: existingRes.data.name,
    });
    const yn = t(this.locale, "cli.confirm_yn");
    this.io.print(`  ${prompt} ${yn}`);
    const answer = await this.io.ask("> ");
    if (answer === null) {
      this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
      return;
    }
    const normalized = answer.trim().toLowerCase();
    if (normalized !== "y" && normalized !== "yes") {
      this.io.print(`  ${t(this.locale, "rem.cancelled")}`);
      return;
    }

    const delRes = await this.service.delete(id);
    if (!delRes.ok) {
      this.printError(delRes.code, delRes.params);
      return;
    }
    this.io.print(`  ${this.symbols.ok} ${t(this.locale, "rem.deleted", { id })}`);
  }

  private todoCtx(): TodoCliContext {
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
    this.io.print(`  ${t(this.locale, code, params)}`);
  }
}
