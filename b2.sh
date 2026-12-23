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
  loadAndPatch("packages/core/src/i18n/en.json", [
    {
      label: "en help descriptions",
      expected: `  "help.cmd.set": "Create a reminder (name, date, time)",
  "help.cmd.list": "Pending reminders, soonest first",
  "help.cmd.edit": "Edit a reminder by its number",
  "help.cmd.del": "Delete one reminder or all",`,
      replacement: `  "help.cmd.set": "Create a reminder or todo list",
  "help.cmd.list": "Show pending reminders or todo lists",
  "help.cmd.edit": "Edit a reminder or todo list",
  "help.cmd.del": "Delete one item or all of a type",
  "help.cmd.done": "Mark a task in a todo list done",
  "help.cmd.undone": "Mark a task in a todo list undone",`,
    },
    {
      label: "en todo errors",
      expected: `  "err.not_found": "Reminder #{id} not found.",`,
      replacement: `  "err.invalid_task": "Task text must be between 1 and 100 characters.",
  "err.too_many_tasks": "A todo list can have at most {max} tasks.",
  "err.todo_not_found": "Todo list #{id} not found.",
  "err.task_not_found": "Task #{taskId} in todo list #{listId} not found.",
  "err.not_found": "Reminder #{id} not found.",`,
    },
    {
      label: "en todo shared and cli strings",
      expected: `  "cli.home_none": "nothing scheduled",`,
      replacement: `  "todo.created": "Todo list created:",
  "todo.item_line": "#{id}  {name} ({done}/{total})",
  "todo.list_empty": "No todo lists yet.",
  "todo.updated": "Todo list #{id} updated.",
  "todo.deleted": "Todo list #{id} deleted.",
  "todo.deleted_all": "Deleted {count} todo list(s).",
  "todo.cancelled": "Cancelled.",
  "todo.confirm_delete": "Delete todo list #{id} ({name})?",
  "todo.which_delete": "Which todo list do you want to delete?",
  "todo.ask_name": "Todo list name:",
  "todo.ask_date": "Optional date ({format}, or \"none\"):",
  "todo.ask_tasks": "Tasks separated by # or newline (empty for none):",
  "todo.which_field": "What do you want to edit?",
  "todo.field.name": "Name",
  "todo.field.date": "Date",
  "todo.field.add": "Add tasks",
  "todo.field.rm": "Remove task",
  "todo.ask_add": "New task(s) separated by # or newline:",
  "todo.ask_rm": "Task number to remove:",
  "todo.task_done": "Task #{taskId} in list #{listId} marked done.",
  "todo.task_undone": "Task #{taskId} in list #{listId} marked undone.",
  "todo.home_summary": "{lists} open · {done}/{total} done",

  "cli.screen_todo": "Todo",
  "cli.ask_delete_todo_id": "Enter todo list ID to delete (or 0 to cancel):",
  "cli.confirm_delete_all_todo": "Type {word} to delete ALL todo lists:",
  "cli.home_todo_line": "todo: {lists} open lists - {done}/{total} done",
  "cli.home_none": "nothing scheduled",`,
    },
  ]),
  loadAndPatch("packages/core/src/i18n/fgl.json", [
    {
      label: "fgl help descriptions",
      expected: `  "help.cmd.set": "Sakht-e yaadavar (esm, tarikh, saat)",
  "help.cmd.list": "Yaadavar-haye dar entezar, nazdik-tarin aval",
  "help.cmd.edit": "Virayesh-e yaadavar ba shomare",
  "help.cmd.del": "Hazf-e yek yaadavar ya hame",`,
      replacement: `  "help.cmd.set": "Sakht-e yaadavar ya list-e kar",
  "help.cmd.list": "Namayesh-e yaadavar-ha ya list-haye kar",
  "help.cmd.edit": "Virayesh-e yaadavar ya list-e kar",
  "help.cmd.del": "Hazf-e yek mord ya hame",
  "help.cmd.done": "Tik zadan-e yek kar dar list",
  "help.cmd.undone": "Bardashtan-e tik-e yek kar",`,
    },
    {
      label: "fgl todo errors",
      expected: `  "err.not_found": "Yaadavar #{id} peyda nashod.",`,
      replacement: `  "err.invalid_task": "Matn-e kar bayad bein-e 1 ta 100 harf bashe.",
  "err.too_many_tasks": "Har list hadaksar {max} kar mitoonad dashte bashe.",
  "err.todo_not_found": "List-e #{id} peyda nashod.",
  "err.task_not_found": "Kar-e #{taskId} dar list-e #{listId} peyda nashod.",
  "err.not_found": "Yaadavar #{id} peyda nashod.",`,
    },
    {
      label: "fgl todo shared and cli strings",
      expected: `  "cli.home_none": "chizi barname-rizi nashode",`,
      replacement: `  "todo.created": "List-e kar sakhte shod:",
  "todo.item_line": "#{id}  {name} ({done}/{total})",
  "todo.list_empty": "Hich list-e kari nist.",
  "todo.updated": "List-e #{id} virayesh shod.",
  "todo.deleted": "List-e #{id} hazf shod.",
  "todo.deleted_all": "{count} list hazf shod.",
  "todo.cancelled": "Laghv shod.",
  "todo.confirm_delete": "List-e #{id} ({name}) hazf shavad?",
  "todo.which_delete": "Kodoom list hazf shavad?",
  "todo.ask_name": "Esm-e list:",
  "todo.ask_date": "Tarikh-e ekhtiyari ({format}, ya \"none\"):",
  "todo.ask_tasks": "Kar-ha ba # ya khat-e jadid joda shavand (khali baraye hich):",
  "todo.which_field": "Kodoom bakhsh virayesh shavad?",
  "todo.field.name": "Esm",
  "todo.field.date": "Tarikh",
  "todo.field.add": "Afzoodan-e kar",
  "todo.field.rm": "Hazf-e kar",
  "todo.ask_add": "Kar-haye jadid ba # ya khat-e jadid:",
  "todo.ask_rm": "Shomare-ye kar baraye hazf:",
  "todo.task_done": "Kar-e #{taskId} az list-e #{listId} anjam shod.",
  "todo.task_undone": "Kar-e #{taskId} az list-e #{listId} baz shod.",
  "todo.home_summary": "{lists} baz | {done}/{total} anjam shode",

  "cli.screen_todo": "Kar-ha",
  "cli.ask_delete_todo_id": "Shenase-ye list baraye hazf ra bezan (ya 0 baraye laghv):",
  "cli.confirm_delete_all_todo": "Baraye hazf-e HAME-ye list-ha kalame-ye {word} ra benevis:",
  "cli.home_todo_line": "todo: {lists} list-e baz - {done}/{total} anjam shode",
  "cli.home_none": "chizi barname-rizi nashode",`,
    },
  ]),
  loadAndPatch("packages/core/src/i18n/fa.json", [
    {
      label: "fa help descriptions",
      expected: `  "help.cmd.set": "ساخت یادآور (نام، تاریخ، ساعت)",
  "help.cmd.list": "یادآورهای در انتظار، نزدیک‌ترین اول",
  "help.cmd.edit": "ویرایش یادآور با شماره",
  "help.cmd.del": "حذف یک یادآور یا همه",`,
      replacement: `  "help.cmd.set": "ساخت یادآور یا لیست کار",
  "help.cmd.list": "نمایش یادآورها یا لیست‌های کار",
  "help.cmd.edit": "ویرایش یادآور یا لیست کار",
  "help.cmd.del": "حذف یک مورد یا همه",
  "help.cmd.done": "تیک زدن یک کار در لیست",
  "help.cmd.undone": "برداشتن تیک یک کار در لیست",`,
    },
    {
      label: "fa todo errors",
      expected: `  "err.not_found": "یادآور #{id} پیدا نشد.",`,
      replacement: `  "err.invalid_task": "متن کار باید بین ۱ تا ۱۰۰ کاراکتر باشد.",
  "err.too_many_tasks": "هر لیست حداکثر {max} کار می‌تواند داشته باشد.",
  "err.todo_not_found": "لیست #{id} پیدا نشد.",
  "err.task_not_found": "کار #{taskId} در لیست #{listId} پیدا نشد.",
  "err.not_found": "یادآور #{id} پیدا نشد.",`,
    },
    {
      label: "fa todo shared strings",
      expected: `  "rem.field.pre": "پیش‌یادآوری",`,
      replacement: `  "rem.field.pre": "پیش‌یادآوری",

  "todo.created": "لیست کار ساخته شد:",
  "todo.item_line": "#{id}  {name} ({done}/{total})",
  "todo.list_empty": "هنوز لیست کاری وجود ندارد.",
  "todo.updated": "لیست #{id} ویرایش شد.",
  "todo.deleted": "لیست #{id} حذف شد.",
  "todo.deleted_all": "{count} لیست کار حذف شد.",
  "todo.cancelled": "لغو شد.",
  "todo.confirm_delete": "لیست #{id} ({name}) حذف شود؟",
  "todo.which_delete": "کدام لیست کار را می‌خواهید حذف کنید؟",
  "todo.ask_name": "نام لیست کار:",
  "todo.ask_date": "تاریخ اختیاری ({format}، یا \"none\"):",
  "todo.ask_tasks": "کارها را با # یا خط جدید جدا کنید (خالی برای بدون کار):",
  "todo.which_field": "کدام بخش را می‌خواهید ویرایش کنید؟",
  "todo.field.name": "نام",
  "todo.field.date": "تاریخ",
  "todo.field.add": "افزودن کار",
  "todo.field.rm": "حذف کار",
  "todo.ask_add": "کارهای جدید (جدا شده با # یا خط جدید):",
  "todo.ask_rm": "شماره کاری که باید حذف شود:",
  "todo.task_done": "کار #{taskId} از لیست #{listId} انجام شد.",
  "todo.task_undone": "تیک کار #{taskId} از لیست #{listId} برداشته شد.",
  "todo.home_summary": "{lists} باز · {done}/{total} انجام شده",`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF