import { t, type MessageKey } from "../i18n/index.js";
import type { ItemType, Locale } from "../types.js";

/** Front-end surfaces where commands can be exposed. */
export type CommandSurface = "cli" | "telegram";

/** Command grammatical category. */
export type CommandKind = "typed" | "standalone";

/** Registered command metadata used by parser, `/help`, Telegram menu, and docs. */
export interface CommandDefinition {
  name: string;
  kind: CommandKind;
  usage: string;
  example?: string;
  descriptionKey: MessageKey;
  surfaces: readonly CommandSurface[];
}

/** Flag definition belonging to a registered item type (e.g. `rem`). */
export interface FlagDefinition {
  key: string;
  aliases: readonly string[];
  multiTokenDate?: boolean;
}

/** Registered item type definition so parser stays generic for future types (`note`, `todo`). */
export interface ItemTypeDefinition {
  type: ItemType | (string & {});
  supportedVerbs: readonly ("set" | "list" | "edit" | "del" | "done" | "undone")[];
  flags: readonly FlagDefinition[];
}

/** Localized help entry derived directly from CommandRegistry. */
export interface HelpEntry {
  name: string;
  usage: string;
  example?: string;
  description: string;
}

/** Registry of all supported top-level commands. */
export class CommandRegistry {
  private readonly commands = new Map<string, CommandDefinition>();

  /** Register a command definition. */
  register(command: CommandDefinition): this {
    this.commands.set(command.name.toLowerCase(), command);
    return this;
  }

  /** Look up a command definition by name (case-insensitive). */
  get(name: string): CommandDefinition | undefined {
    return this.commands.get(name.toLowerCase());
  }

  /** List all commands available on a given surface (`cli` or `telegram`). */
  listForSurface(surface?: CommandSurface): CommandDefinition[] {
    const all = [...this.commands.values()];
    if (surface === undefined) {
      return all;
    }
    return all.filter((cmd) => cmd.surfaces.includes(surface));
  }
}

/** Registry of item types (`rem`, and future `note`/`todo`) and their accepted flags. */
export class ItemTypeRegistry {
  private readonly itemTypes = new Map<string, ItemTypeDefinition>();

  /** Register an item type and its flag schema. */
  register(itemType: ItemTypeDefinition): this {
    this.itemTypes.set(itemType.type.toLowerCase(), itemType);
    return this;
  }

  /** Look up an item type definition (case-insensitive). */
  get(type: string): ItemTypeDefinition | undefined {
    return this.itemTypes.get(type.toLowerCase());
  }

  /** List all registered item type names. */
  listTypes(): string[] {
    return [...this.itemTypes.keys()];
  }
}

/** Reminder (`rem`) item type definition for Milestone 1. */
export const remItemType: ItemTypeDefinition = {
  type: "rem",
  supportedVerbs: ["set", "list", "edit", "del"],
  flags: [
    { key: "name", aliases: ["-name", "-n"] },
    { key: "date", aliases: ["-date", "-d"], multiTokenDate: true },
    { key: "time", aliases: ["-time", "-t"] },
    { key: "pre", aliases: ["-pre"] },
  ],
};

/** Todo list (`todo`) item type definition for Milestone 10. */
export const todoItemType: ItemTypeDefinition = {
  type: "todo",
  supportedVerbs: ["set", "list", "edit", "del", "done", "undone"],
  flags: [
    { key: "name", aliases: ["-name", "-n"] },
    { key: "date", aliases: ["-date", "-d"], multiTokenDate: true },
    { key: "tasks", aliases: ["-tasks"] },
    { key: "add", aliases: ["-add"] },
    { key: "rm", aliases: ["-rm"] },
  ],
};

/** Built-in commands registered for CLI and Telegram. */
export const DEFAULT_COMMANDS: readonly CommandDefinition[] = [
  {
    name: "set",
    kind: "typed",
    usage: "/set <rem|todo> [-name <name>] [-date <date>] ...",
    example: '/set rem -name "azmon fizik" -date 1405 12 25 -time 18:00 -pre 15',
    descriptionKey: "help.cmd.set",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "list",
    kind: "typed",
    usage: "/list <rem|todo>",
    example: "/list rem",
    descriptionKey: "help.cmd.list",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "edit",
    kind: "typed",
    usage: "/edit <rem|todo> <id> [flags]",
    example: "/edit rem 3 -time 19:00",
    descriptionKey: "help.cmd.edit",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "del",
    kind: "typed",
    usage: "/del <rem|todo> [<id>|all]",
    example: "/del rem 3",
    descriptionKey: "help.cmd.del",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "done",
    kind: "typed",
    usage: "/done todo <list> <task>",
    example: "/done todo 1 2",
    descriptionKey: "help.cmd.done",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "undone",
    kind: "typed",
    usage: "/undone todo <list> <task>",
    example: "/undone todo 1 2",
    descriptionKey: "help.cmd.undone",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "setting",
    kind: "standalone",
    usage: "/setting [<key> <value>]",
    example: "/setting pre 15",
    descriptionKey: "help.cmd.setting",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "help",
    kind: "standalone",
    usage: "/help",
    descriptionKey: "help.cmd.help",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "home",
    kind: "standalone",
    usage: "/home",
    descriptionKey: "help.cmd.home",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "start",
    kind: "standalone",
    usage: "/start",
    descriptionKey: "help.cmd.start",
    surfaces: ["telegram"],
  },
  {
    name: "exit",
    kind: "standalone",
    usage: "/exit",
    descriptionKey: "cli.help.cmd.exit",
    surfaces: ["cli"],
  },
];

/** Create a CommandRegistry populated with all built-in M1 commands. */
export function createDefaultCommandRegistry(): CommandRegistry {
  const registry = new CommandRegistry();
  for (const command of DEFAULT_COMMANDS) {
    registry.register(command);
  }
  return registry;
}

/** Create an ItemTypeRegistry populated with `rem` and `todo`. */
export function createDefaultItemTypeRegistry(): ItemTypeRegistry {
  return new ItemTypeRegistry().register(remItemType).register(todoItemType);
}

/** Generate localized `/help` entries directly from the command registry. */
export function getHelpEntries(
  registry: CommandRegistry,
  surface: CommandSurface,
  locale: Locale,
): HelpEntry[] {
  return registry.listForSurface(surface).map((cmd) => ({
    name: cmd.name,
    usage: cmd.usage,
    description: t(locale, cmd.descriptionKey),
    ...(cmd.example !== undefined ? { example: cmd.example } : {}),
  }));
}
