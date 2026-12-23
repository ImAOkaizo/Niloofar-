import {
  createDefaultCommandRegistry,
  createDefaultItemTypeRegistry,
  type CommandRegistry,
  type FlagDefinition,
  type ItemTypeDefinition,
  type ItemTypeRegistry,
} from "../commands/registry.js";
import { err, ok, type Result } from "../types.js";
import { normalizeDigits } from "../utils/digits.js";
import { validateReminderId } from "../utils/time.js";
import { tokenize, type Token } from "./tokenizer.js";

/** Raw flag map extracted from `/set` or `/edit` commands. */
export type ParsedFlags = Record<string, string>;

/** Target selection for `/del`. */
export type DeleteTarget = { mode: "prompt" } | { mode: "all" } | { mode: "one"; id: number };

/** Discriminated AST produced by `parseCommand`. */
export type ParsedCommand =
  | { kind: "help" }
  | { kind: "start" }
  | { kind: "home" }
  | { kind: "exit" }
  | { kind: "setting"; mode: "menu" }
  | { kind: "setting"; mode: "set"; key: string; value: string }
  | { kind: "set"; itemType: string; flags: ParsedFlags }
  | { kind: "list"; itemType: string }
  | { kind: "edit"; itemType: string; id: number; flags: ParsedFlags }
  | { kind: "del"; itemType: string; target: DeleteTarget }
  | { kind: "done"; itemType: string; listId: number; taskId: number }
  | { kind: "undone"; itemType: string; listId: number; taskId: number };

/** Optional registries injected into `parseCommand` (defaults to built-in M1 registries). */
export interface ParserRegistries {
  commands?: CommandRegistry;
  itemTypes?: ItemTypeRegistry;
}

function isFlagToken(token: Token): boolean {
  return !token.quoted && token.value.startsWith("-");
}

function isNextFlagStart(token: Token | undefined): boolean {
  return token !== undefined && !token.quoted && /^-[a-zA-Z]/.test(token.value);
}

function resolveFlag(
  rawFlag: string,
  itemType: ItemTypeDefinition,
): { def: FlagDefinition; validList: string } | { def: null; validList: string } {
  const normalized = rawFlag.toLowerCase();
  const validList = itemType.flags.flatMap((f) => f.aliases).join(", ");
  for (const def of itemType.flags) {
    if (def.aliases.includes(normalized)) {
      return { def, validList };
    }
  }
  return { def: null, validList };
}

function parseFlags(
  tokens: readonly Token[],
  startIndex: number,
  itemType: ItemTypeDefinition,
): Result<ParsedFlags> {
  const flags: ParsedFlags = {};
  let i = startIndex;

  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) {
      break;
    }

    if (!isFlagToken(token)) {
      return err("err.unexpected_arg", { arg: token.value });
    }

    const resolved = resolveFlag(token.value, itemType);
    if (resolved.def === null) {
      return err("err.unknown_flag", { flag: token.value, valid: resolved.validList });
    }

    const valueToken = tokens[i + 1];
    if (valueToken === undefined || isNextFlagStart(valueToken)) {
      return err("err.missing_flag_value", { flag: token.value });
    }

    // Allow unquoted `YYYY MM DD` after `-date`/`-d` (e.g. `-date 1405 09 24`).
    const normalizedVal = normalizeDigits(valueToken.value);
    if (resolved.def.multiTokenDate && !valueToken.quoted && /^\d{2,4}$/.test(normalizedVal)) {
      const parts = [normalizedVal];
      let offset = 2;
      while (parts.length < 3) {
        const nextPart = tokens[i + offset];
        const normalizedNext = nextPart === undefined ? "" : normalizeDigits(nextPart.value);
        if (nextPart === undefined || nextPart.quoted || !/^\d{1,2}$/.test(normalizedNext)) {
          break;
        }
        parts.push(normalizedNext);
        offset++;
      }
      flags[resolved.def.key] = parts.join(" ");
      i += offset;
      continue;
    }

    // Preserve exact typed characters (including Persian digits) in names and task text.
    const preserveDigits =
      resolved.def.key === "name" || resolved.def.key === "tasks" || resolved.def.key === "add";
    flags[resolved.def.key] = preserveDigits ? valueToken.value : normalizedVal;
    i += 2;
  }

  return ok(flags);
}

function parseSettingCommand(tokens: readonly Token[]): Result<ParsedCommand> {
  if (tokens.length === 1) {
    return ok({ kind: "setting", mode: "menu" });
  }
  const keyToken = tokens[1];
  const valueToken = tokens[2];
  if (keyToken === undefined) {
    return ok({ kind: "setting", mode: "menu" });
  }
  const key = normalizeDigits(keyToken.value).toLowerCase();
  if (valueToken === undefined) {
    return err("err.invalid_setting_value", { key, value: "" });
  }

  if (key === "channels") {
    if (tokens.length > 4) {
      return err("err.unexpected_arg", { arg: tokens[4]?.value ?? "" });
    }
    const joined = tokens
      .slice(2)
      .map((t) => normalizeDigits(t.value))
      .join(" ");
    return ok({ kind: "setting", mode: "set", key, value: joined });
  }

  if (tokens.length > 3) {
    const extra = tokens[3];
    return err("err.unexpected_arg", { arg: extra?.value ?? "" });
  }
  return ok({
    kind: "setting",
    mode: "set",
    key,
    value: normalizeDigits(valueToken.value),
  });
}

function parseTypedCommand(
  verb: string,
  tokens: readonly Token[],
  itemTypes: ItemTypeRegistry,
): Result<ParsedCommand> {
  const typeToken = tokens[1];
  if (typeToken === undefined || isFlagToken(typeToken)) {
    return err("err.missing_type");
  }

  const itemTypeDef = itemTypes.get(typeToken.value);
  if (itemTypeDef === undefined) {
    return err("err.unknown_type", { type: typeToken.value });
  }

  if (
    !itemTypeDef.supportedVerbs.includes(
      verb as "set" | "list" | "edit" | "del" | "done" | "undone",
    )
  ) {
    return err("err.unknown_command", { command: `/${verb}` });
  }

  if (verb === "done" || verb === "undone") {
    const listToken = tokens[2];
    if (listToken === undefined || isFlagToken(listToken)) {
      return err("err.missing_id");
    }
    const listIdRes = validateReminderId(listToken.value);
    if (!listIdRes.ok) {
      return listIdRes;
    }
    const taskToken = tokens[3];
    if (taskToken === undefined || isFlagToken(taskToken)) {
      return err("err.missing_task_id", { cmd: verb });
    }
    const taskIdRes = validateReminderId(taskToken.value);
    if (!taskIdRes.ok) {
      return taskIdRes;
    }
    if (tokens.length > 4) {
      return err("err.unexpected_arg", { arg: tokens[4]?.value ?? "" });
    }
    return ok({
      kind: verb,
      itemType: itemTypeDef.type,
      listId: listIdRes.data,
      taskId: taskIdRes.data,
    });
  }

  if (verb === "list") {
    if (tokens.length > 2) {
      return err("err.unexpected_arg", { arg: tokens[2]?.value ?? "" });
    }
    return ok({ kind: "list", itemType: itemTypeDef.type });
  }

  if (verb === "del") {
    const targetToken = tokens[2];
    if (targetToken === undefined) {
      return ok({ kind: "del", itemType: itemTypeDef.type, target: { mode: "prompt" } });
    }
    if (tokens.length > 3) {
      return err("err.unexpected_arg", { arg: tokens[3]?.value ?? "" });
    }
    if (!targetToken.quoted && targetToken.value.toLowerCase() === "all") {
      return ok({ kind: "del", itemType: itemTypeDef.type, target: { mode: "all" } });
    }
    const idResult = validateReminderId(targetToken.value);
    if (!idResult.ok) {
      return idResult;
    }
    return ok({
      kind: "del",
      itemType: itemTypeDef.type,
      target: { mode: "one", id: idResult.data },
    });
  }

  if (verb === "edit") {
    const idToken = tokens[2];
    if (idToken === undefined || isFlagToken(idToken)) {
      return err("err.missing_id");
    }
    const idResult = validateReminderId(idToken.value);
    if (!idResult.ok) {
      return idResult;
    }
    const flagsResult = parseFlags(tokens, 3, itemTypeDef);
    if (!flagsResult.ok) {
      return flagsResult;
    }
    return ok({
      kind: "edit",
      itemType: itemTypeDef.type,
      id: idResult.data,
      flags: flagsResult.data,
    });
  }

  if (verb === "set") {
    const flagsResult = parseFlags(tokens, 2, itemTypeDef);
    if (!flagsResult.ok) {
      return flagsResult;
    }
    return ok({ kind: "set", itemType: itemTypeDef.type, flags: flagsResult.data });
  }

  return err("err.unknown_command", { command: `/${verb}` });
}

/** Parse raw command text into a typed `ParsedCommand` structure. */
export function parseCommand(
  rawInput: string,
  registries: ParserRegistries = {},
): Result<ParsedCommand> {
  const tokenResult = tokenize(rawInput);
  if (!tokenResult.ok) {
    return tokenResult;
  }

  const tokens = tokenResult.data;
  const first = tokens[0];
  if (first === undefined) {
    return err("err.unknown_command", { command: "" });
  }

  if (first.quoted || !first.value.startsWith("/")) {
    return err("err.unknown_command", { command: first.value });
  }

  const commands = registries.commands ?? createDefaultCommandRegistry();
  const itemTypes = registries.itemTypes ?? createDefaultItemTypeRegistry();
  const cmdName = first.value.slice(1).toLowerCase();
  const cmdDef = commands.get(cmdName);

  if (cmdDef === undefined) {
    return err("err.unknown_command", { command: first.value });
  }

  if (cmdName === "help" || cmdName === "start" || cmdName === "home" || cmdName === "exit") {
    if (tokens.length > 1) {
      return err("err.unexpected_arg", { arg: tokens[1]?.value ?? "" });
    }
    return ok({ kind: cmdName });
  }

  if (cmdName === "setting") {
    return parseSettingCommand(tokens);
  }

  return parseTypedCommand(cmdName, tokens, itemTypes);
}
