#!/usr/bin/env bash
set -euo pipefail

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
  loadAndPatch("packages/core/src/commands/registry.ts", [
    {
      label: "extend supportedVerbs",
      expected: `  supportedVerbs: readonly ("set" | "list" | "edit" | "del")[];`,
      replacement: `  supportedVerbs: readonly ("set" | "list" | "edit" | "del" | "done" | "undone")[];`,
    },
    {
      label: "add todoItemType",
      expected: `/** Built-in M1 commands registered for CLI and Telegram. */
export const DEFAULT_COMMANDS: readonly CommandDefinition[] = [`,
      replacement: `/** Todo list (\`todo\`) item type definition for Milestone 10. */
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
export const DEFAULT_COMMANDS: readonly CommandDefinition[] = [`,
    },
    {
      label: "update DEFAULT_COMMANDS usage and add done/undone",
      expected: `  {
    name: "set",
    kind: "typed",
    usage: "/set rem [-name <name>] [-date <date>] [-time <time>] [-pre <min>]",
    example: '/set rem -name "azmon fizik" -date 1405 12 25 -time 18:00 -pre 15',
    descriptionKey: "help.cmd.set",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "list",
    kind: "typed",
    usage: "/list rem",
    example: "/list rem",
    descriptionKey: "help.cmd.list",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "edit",
    kind: "typed",
    usage: "/edit rem <id> [-name <name>] [-date <date>] [-time <time>] [-pre <min>]",
    example: "/edit rem 3 -time 19:00",
    descriptionKey: "help.cmd.edit",
    surfaces: ["cli", "telegram"],
  },
  {
    name: "del",
    kind: "typed",
    usage: "/del rem [<id>|all]",
    example: "/del rem 3",
    descriptionKey: "help.cmd.del",
    surfaces: ["cli", "telegram"],
  },`,
      replacement: `  {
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
  },`,
    },
    {
      label: "register todoItemType in default registry",
      expected: `/** Create an ItemTypeRegistry populated with \`rem\`. */
export function createDefaultItemTypeRegistry(): ItemTypeRegistry {
  return new ItemTypeRegistry().register(remItemType);
}`,
      replacement: `/** Create an ItemTypeRegistry populated with \`rem\` and \`todo\`. */
export function createDefaultItemTypeRegistry(): ItemTypeRegistry {
  return new ItemTypeRegistry().register(remItemType).register(todoItemType);
}`,
    },
  ]),
  loadAndPatch("packages/core/src/parser/parse.ts", [
    {
      label: "ParsedCommand add done and undone",
      expected: `  | { kind: "del"; itemType: string; target: DeleteTarget };`,
      replacement: `  | { kind: "del"; itemType: string; target: DeleteTarget }
  | { kind: "done"; itemType: string; listId: number; taskId: number }
  | { kind: "undone"; itemType: string; listId: number; taskId: number };`,
    },
    {
      label: "preserve Persian digits in name, tasks, and add flags",
      expected: `    // Preserve exact typed characters (including Persian digits) in reminder names.
    flags[resolved.def.key] = resolved.def.key === "name" ? valueToken.value : normalizedVal;`,
      replacement: `    // Preserve exact typed characters (including Persian digits) in names and task text.
    const preserveDigits =
      resolved.def.key === "name" || resolved.def.key === "tasks" || resolved.def.key === "add";
    flags[resolved.def.key] = preserveDigits ? valueToken.value : normalizedVal;`,
    },
    {
      label: "supportedVerbs check and done/undone parsing",
      expected: `  if (verb === "list") {`,
      replacement: `  if (
    !itemTypeDef.supportedVerbs.includes(
      verb as "set" | "list" | "edit" | "del" | "done" | "undone",
    )
  ) {
    return err("err.unknown_command", { command: \`/\${verb}\` });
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
      return err("err.missing_id");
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

  if (verb === "list") {`,
    },
  ]),
  loadAndPatch("packages/core/src/commands/help-examples.test.ts", [
    {
      label: "expect done and undone examples",
      expected: `    expect(withExamples.map((entry) => entry.name)).toEqual([
      "set",
      "list",
      "edit",
      "del",
      "setting",
    ]);`,
      replacement: `    expect(withExamples.map((entry) => entry.name)).toEqual([
      "set",
      "list",
      "edit",
      "del",
      "done",
      "undone",
      "setting",
    ]);`,
    },
  ]),
  loadAndPatch("packages/core/src/parser/parse.test.ts", [
    {
      label: "add todo parser tests and update help menu text expectation",
      expected: `    expect(cliSet?.description).toBe("Sakht-e yaadavar (esm, tarikh, saat)");
    expect(cliSet?.description.startsWith("/set")).toBe(false);
    expect(tgSet?.description).toBe("ساخت یادآور (نام، تاریخ، ساعت)");
  });
});`,
      replacement: `    expect(cliSet?.description).toBe("Sakht-e yaadavar ya list-e kar");
    expect(cliSet?.description.startsWith("/set")).toBe(false);
    expect(tgSet?.description).toBe("ساخت یادآور یا لیست کار");
  });

  it("parses todo commands, flags, separators, and two-number done/undone", () => {
    expect(parseCommand('/set todo -name "خرید ۲" -date 1405 10 05 -tasks "berenj # ۲ نان"')).toEqual(
      {
        ok: true,
        data: {
          kind: "set",
          itemType: "todo",
          flags: { name: "خرید ۲", date: "1405 10 05", tasks: "berenj # ۲ نان" },
        },
      },
    );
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
});`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF