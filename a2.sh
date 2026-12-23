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
  loadAndPatch("packages/worker/src/router.ts", [
    {
      label: "router imports",
      expected: `  LocalReminderService,
  normalizeDigits,
  ok,
  validatePreMinutes,
  validateReminderId,
  type Clock,
  type CreateReminderInput,
  type DeliveryAckItem,
  type ErrorCode,
  type MessageParams,
  type NotificationChannel,
  type NotificationKind,
  type Result,
  type SettingKey,
  type UpdateReminderPatch,
} from "@niloofar/core";`,
      replacement: `  LocalReminderService,
  LocalTodoService,
  normalizeDigits,
  ok,
  validatePreMinutes,
  validateReminderId,
  type Clock,
  type CreateReminderInput,
  type CreateTodoListInput,
  type DeliveryAckItem,
  type ErrorCode,
  type MessageParams,
  type NotificationChannel,
  type NotificationKind,
  type Result,
  type SettingKey,
  type UpdateReminderPatch,
  type UpdateTodoListPatch,
} from "@niloofar/core";`,
    },
    {
      label: "router todo body parsers and 404 mapping",
      expected: `function statusForServiceError(code: ErrorCode): number {
  return code === "err.not_found" ? 404 : 400;
}`,
      replacement: `function isStringArray(raw: unknown): raw is string[] {
  return Array.isArray(raw) && raw.every((item) => typeof item === "string");
}

function isPositiveIntArray(raw: unknown): raw is number[] {
  return (
    Array.isArray(raw) &&
    raw.every((item) => typeof item === "number" && Number.isSafeInteger(item) && item >= 1)
  );
}

function parseCreateTodoBody(body: Record<string, unknown>): Result<CreateTodoListInput> {
  if (typeof body.name !== "string") {
    return err("err.invalid_name");
  }
  if (body.dueDate !== undefined && body.dueDate !== null && typeof body.dueDate !== "string") {
    return err("err.invalid_date", { format: "YYYY-MM-DD" });
  }
  if (body.tasks !== undefined && !isStringArray(body.tasks)) {
    return err("err.invalid_task");
  }
  const input: CreateTodoListInput = { name: body.name };
  if (body.dueDate !== undefined) {
    input.dueDate = body.dueDate;
  }
  if (body.tasks !== undefined) {
    input.tasks = body.tasks;
  }
  return ok(input);
}

function parsePatchTodoBody(body: Record<string, unknown>): Result<UpdateTodoListPatch> {
  const patch: UpdateTodoListPatch = {};
  if (Object.hasOwn(body, "name") && body.name !== undefined) {
    if (typeof body.name !== "string") {
      return err("err.invalid_name");
    }
    patch.name = body.name;
  }
  if (Object.hasOwn(body, "dueDate") && body.dueDate !== undefined) {
    if (body.dueDate !== null && typeof body.dueDate !== "string") {
      return err("err.invalid_date", { format: "YYYY-MM-DD" });
    }
    patch.dueDate = body.dueDate;
  }
  if (Object.hasOwn(body, "addTasks") && body.addTasks !== undefined) {
    if (!isStringArray(body.addTasks)) {
      return err("err.invalid_task");
    }
    patch.addTasks = body.addTasks;
  }
  if (Object.hasOwn(body, "removeItemIds") && body.removeItemIds !== undefined) {
    if (!isPositiveIntArray(body.removeItemIds)) {
      return err("err.invalid_id", { id: String(body.removeItemIds) });
    }
    patch.removeItemIds = body.removeItemIds;
  }
  return ok(patch);
}

function statusForServiceError(code: ErrorCode): number {
  if (code === "err.not_found" || code === "err.todo_not_found" || code === "err.task_not_found") {
    return 404;
  }
  return 400;
}`,
    },
    {
      label: "router instantiate todoService",
      expected: `  const storage = new D1Storage(env.DB);
  const service = new LocalReminderService(storage, clock);`,
      replacement: `  const storage = new D1Storage(env.DB);
  const service = new LocalReminderService(storage, clock);
  const todoService = new LocalTodoService(storage, clock);`,
    },
    {
      label: "router /api/todos routes",
      expected: `  if (path === "/api/settings") {`,
      replacement: `  if (path === "/api/todos") {
    if (method === "GET") {
      const res = await todoService.list();
      return jsonResponse(res, res.ok ? 200 : 500);
    }
    if (method === "POST") {
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }
      const inputRes = parseCreateTodoBody(parsedBody.body);
      if (!inputRes.ok) {
        return jsonResponse(inputRes, 400);
      }
      const created = await todoService.create(inputRes.data);
      return jsonResponse(created, created.ok ? 201 : statusForServiceError(created.code));
    }
    if (method === "DELETE") {
      const deleted = await todoService.deleteAll();
      return jsonResponse(deleted, deleted.ok ? 200 : 500);
    }
    return errorResponse("err.unexpected", 405);
  }

  const todoPrefix = "/api/todos/";
  if (path.startsWith(todoPrefix)) {
    const rest = decodeURIComponent(path.slice(todoPrefix.length));
    const segments = rest.split("/");
    if (segments.length === 3 && segments[1] === "items") {
      const listIdRes = validateReminderId(segments[0] ?? "");
      if (!listIdRes.ok) {
        return jsonResponse(listIdRes, 400);
      }
      const itemIdRes = validateReminderId(segments[2] ?? "");
      if (!itemIdRes.ok) {
        return jsonResponse(itemIdRes, 400);
      }
      if (method !== "PATCH") {
        return errorResponse("err.unexpected", 405);
      }
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }
      if (typeof parsedBody.body.done !== "boolean") {
        return errorResponse("err.unexpected", 400);
      }
      const updated = await todoService.setItemDone(
        listIdRes.data,
        itemIdRes.data,
        parsedBody.body.done,
      );
      return jsonResponse(updated, updated.ok ? 200 : statusForServiceError(updated.code));
    }

    if (segments.length !== 1) {
      return errorResponse("err.not_found", 404, { id: path });
    }
    const idRes = validateReminderId(segments[0] ?? "");
    if (!idRes.ok) {
      return jsonResponse(idRes, 400);
    }
    const id = idRes.data;

    if (method === "GET") {
      const res = await todoService.get(id);
      return jsonResponse(res, res.ok ? 200 : statusForServiceError(res.code));
    }
    if (method === "PATCH") {
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }
      const patchRes = parsePatchTodoBody(parsedBody.body);
      if (!patchRes.ok) {
        return jsonResponse(patchRes, 400);
      }
      const updated = await todoService.update(id, patchRes.data);
      return jsonResponse(updated, updated.ok ? 200 : statusForServiceError(updated.code));
    }
    if (method === "DELETE") {
      const deleted = await todoService.delete(id);
      if (!deleted.ok) {
        return jsonResponse(deleted, statusForServiceError(deleted.code));
      }
      return jsonResponse(ok(null), 200);
    }
    return errorResponse("err.unexpected", 405);
  }

  if (path === "/api/settings") {`,
    },
  ]),
  loadAndPatch("packages/worker/src/cron.ts", [
    {
      label: "cron isolated todo cleanup",
      expected: `/** Delete reminders that finished more than a week ago (constant number of D1 queries). */
export async function handleDailyCleanup(
  env: WorkerEnv,
  clock: Clock = systemClock,
): Promise<number> {
  const storage = new D1Storage(env.DB);
  const cutoffMs = clock.now().getTime() - FINISHED_REMINDER_RETENTION_DAYS * 24 * 60 * 60_000;
  return storage.deleteRemindersDueBefore(new Date(cutoffMs).toISOString());
}`,
      replacement: `/** Delete reminders and completed todo lists finished over a week ago (isolated errors). */
export async function handleDailyCleanup(
  env: WorkerEnv,
  clock: Clock = systemClock,
): Promise<number> {
  const storage = new D1Storage(env.DB);
  const cutoffIso = new Date(
    clock.now().getTime() - FINISHED_REMINDER_RETENTION_DAYS * 24 * 60 * 60_000,
  ).toISOString();
  const secrets = [env.BOT_TOKEN, env.WEBHOOK_SECRET, env.API_TOKEN];

  let removedReminders = 0;
  try {
    removedReminders = await storage.deleteRemindersDueBefore(cutoffIso);
  } catch (error) {
    console.error(\`Daily reminder cleanup failed: \${sanitizeCronError(error, secrets)}\`);
  }

  let removedTodoLists = 0;
  try {
    removedTodoLists = await storage.deleteCompletedTodoListsBefore(cutoffIso);
  } catch (error) {
    console.error(\`Daily todo cleanup failed: \${sanitizeCronError(error, secrets)}\`);
  }

  return removedReminders + removedTodoLists;
}`,
    },
  ]),
];

for (const { filePath, next } of patches) {
  fs.writeFileSync(filePath, next, "utf8");
  console.log(`Updated ${filePath}`);
}
EOF