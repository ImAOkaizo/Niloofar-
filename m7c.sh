mkdir -p packages/worker/src

cat > packages/worker/wrangler.toml <<'EOF'
name = "niloofar-worker"
main = "src/index.ts"
compatibility_date = "2025-12-01"

[[d1_databases]]
binding = "DB"
database_name = "niloofar-db"
database_id = "d9de0b20-5bd1-4ff4-8a00-05c1e8a68f86"

# Cron trigger (every minute) sends scheduled Telegram reminder notifications (Milestone 7):
[triggers]
crons = ["* * * * *"]
EOF

cat > packages/worker/src/cron.ts <<'EOF'
import {
  findDueNotifications,
  formatDueNotificationText,
  isValidTimeZone,
  type CalendarType,
  type Clock,
  type TgLocale,
} from "@niloofar/core";
import type { WorkerEnv } from "./d1Types.js";
import { D1Storage } from "./storage/d1.js";
import { FetchTelegramApi } from "./telegram/api.js";
import type { TelegramApi } from "./telegram/types.js";

/** Result summary of a scheduled cron notification pass. */
export interface CronRunSummary {
  skipped: boolean;
  checked: number;
  sent: number;
  failed: number;
}

/** Optional overrides for testing `handleWorkerScheduled`. */
export interface WorkerScheduledDeps {
  api?: TelegramApi;
}

const systemClock: Clock = {
  now: () => new Date(),
};

function isValidOwnerId(raw: string | undefined): raw is string {
  return raw !== undefined && /^[1-9]\d*$/.test(raw.trim());
}

function sanitizeCronError(error: unknown, secrets: readonly (string | undefined)[]): string {
  let text = error instanceof Error ? error.message : "unknown error";
  for (const secret of secrets) {
    const trimmed = secret?.trim() ?? "";
    if (trimmed.length > 0) {
      text = text.split(trimmed).join("[REDACTED]");
    }
  }
  return text;
}

/** Send due Telegram pre/due notifications on cron tick and record deliveries idempotently. */
export async function handleWorkerScheduled(
  env: WorkerEnv,
  clock: Clock = systemClock,
  deps: WorkerScheduledDeps = {},
): Promise<CronRunSummary> {
  const botToken = env.BOT_TOKEN?.trim() ?? "";
  const ownerRaw = env.OWNER_TELEGRAM_ID?.trim();
  if (botToken.length === 0 || !isValidOwnerId(ownerRaw)) {
    return { skipped: true, checked: 0, sent: 0, failed: 0 };
  }

  const storage = new D1Storage(env.DB);
  const due = await findDueNotifications(storage, clock, "telegram");
  if (due.length === 0) {
    return { skipped: false, checked: 0, sent: 0, failed: 0 };
  }

  const rawSettings = await storage.getAllSettings();
  const locale: TgLocale = rawSettings["lang.tg"] === "en" ? "en" : "fa";
  const calendar: CalendarType = rawSettings.calendar === "gregorian" ? "gregorian" : "jalali";
  const tz =
    rawSettings.tz !== undefined && isValidTimeZone(rawSettings.tz)
      ? rawSettings.tz.trim()
      : "Asia/Tehran";

  const api = deps.api ?? new FetchTelegramApi(botToken);
  const secrets = [botToken, env.WEBHOOK_SECRET, env.API_TOKEN];

  let sent = 0;
  let failed = 0;

  for (const item of due) {
    const text = formatDueNotificationText(item, { locale, calendar, tz });
    try {
      await api.sendMessage(ownerRaw, text);
      await storage.recordDelivery({
        reminderId: item.reminderId,
        kind: item.kind,
        channel: "telegram",
        deliveredAt: clock.now().toISOString(),
      });
      sent += 1;
    } catch (error) {
      failed += 1;
      console.error(`Cron Telegram send failed: ${sanitizeCronError(error, secrets)}`);
    }
  }

  return {
    skipped: false,
    checked: due.length,
    sent,
    failed,
  };
}
EOF

cat > packages/worker/src/index.ts <<'EOF'
import { authorizeBearerRequest, constantTimeEqual, type AuthCheckResult } from "./auth.js";
import { handleWorkerScheduled, type CronRunSummary, type WorkerScheduledDeps } from "./cron.js";
import type {
  D1DatabaseLike,
  D1MetaLike,
  D1PreparedStatementLike,
  D1ResultLike,
  ExecutionContextLike,
  ScheduledEventLike,
  WorkerEnv,
} from "./d1Types.js";
import { handleWorkerRequest, type WorkerRequestOptions } from "./router.js";
import { D1Storage } from "./storage/d1.js";
import { FetchTelegramApi } from "./telegram/api.js";
import { TelegramBotHandler, type TelegramBotHandlerDeps } from "./telegram/handler.js";
import {
  buildTelegramCommands,
  createTelegramCommandRegistry,
  getTelegramStatus,
  setupTelegramBot,
  type TelegramSetupSummary,
} from "./telegram/setup.js";
import type {
  TelegramApi,
  TelegramBotCommand,
  TelegramHandleResult,
  TelegramInlineButton,
  TelegramInlineKeyboard,
  TelegramSessionState,
  TelegramUpdateLike,
  TelegramWebhookInfo,
} from "./telegram/types.js";
import { handleTelegramWebhook, type TelegramWebhookDeps } from "./telegram/webhook.js";

/** Cloudflare Worker entrypoint exposing REST API (M5), Telegram webhook (M6), and Cron notifications (M7). */
const worker = {
  fetch(request: Request, env: WorkerEnv, _ctx?: ExecutionContextLike): Promise<Response> {
    return handleWorkerRequest(request, env);
  },

  async scheduled(
    event: ScheduledEventLike,
    env: WorkerEnv,
    _ctx: ExecutionContextLike,
  ): Promise<void> {
    const scheduledMs = Number.isFinite(event.scheduledTime) ? event.scheduledTime : Date.now();
    await handleWorkerScheduled(env, { now: () => new Date(scheduledMs) });
  },
};

export default worker;
export {
  authorizeBearerRequest,
  buildTelegramCommands,
  constantTimeEqual,
  createTelegramCommandRegistry,
  D1Storage,
  FetchTelegramApi,
  getTelegramStatus,
  handleTelegramWebhook,
  handleWorkerRequest,
  handleWorkerScheduled,
  setupTelegramBot,
  TelegramBotHandler,
};
export type {
  AuthCheckResult,
  CronRunSummary,
  D1DatabaseLike,
  D1MetaLike,
  D1PreparedStatementLike,
  D1ResultLike,
  ExecutionContextLike,
  ScheduledEventLike,
  TelegramApi,
  TelegramBotCommand,
  TelegramBotHandlerDeps,
  TelegramHandleResult,
  TelegramInlineButton,
  TelegramInlineKeyboard,
  TelegramSessionState,
  TelegramSetupSummary,
  TelegramUpdateLike,
  TelegramWebhookDeps,
  TelegramWebhookInfo,
  WorkerEnv,
  WorkerRequestOptions,
  WorkerScheduledDeps,
};
EOF

cat > packages/worker/src/router.ts <<'EOF'
import {
  acknowledgeDeliveries,
  err,
  findDueNotifications,
  isValidTimeZone,
  LocalReminderService,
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
} from "@niloofar/core";
import { authorizeBearerRequest } from "./auth.js";
import type { WorkerEnv } from "./d1Types.js";
import { D1Storage } from "./storage/d1.js";
import { FetchTelegramApi } from "./telegram/api.js";
import { getTelegramStatus, setupTelegramBot } from "./telegram/setup.js";
import type { TelegramApi } from "./telegram/types.js";
import { handleTelegramWebhook } from "./telegram/webhook.js";

/** Optional dependencies injected into `handleWorkerRequest` for unit tests. */
export interface WorkerRequestOptions {
  telegramApi?: TelegramApi;
}

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
};

const VALID_SETTING_KEYS: ReadonlySet<SettingKey> = new Set<SettingKey>([
  "lang.cli",
  "lang.tg",
  "pre",
  "calendar",
  "tz",
  "channels",
]);

function jsonResponse<T>(payload: Result<T>, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: JSON_HEADERS,
  });
}

function errorResponse(code: ErrorCode, status: number, params?: MessageParams): Response {
  return jsonResponse(err(code, params), status);
}

function parseSettingKey(raw: string): SettingKey | null {
  return VALID_SETTING_KEYS.has(raw as SettingKey) ? (raw as SettingKey) : null;
}

function normalizeChannelsSetting(raw: string): string | null {
  const normalized = normalizeDigits(raw).trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (normalized === "none") {
    return "none";
  }
  if (normalized === "both") {
    return "telegram,windows";
  }
  const parts = normalized.split(/[\s,+]+/).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.length > 2) {
    return null;
  }
  const chosen = new Set<NotificationChannel>();
  for (const part of parts) {
    if (part === "telegram" || part === "windows") {
      chosen.add(part);
    } else {
      return null;
    }
  }
  const ordered: NotificationChannel[] = [];
  if (chosen.has("telegram")) {
    ordered.push("telegram");
  }
  if (chosen.has("windows")) {
    ordered.push("windows");
  }
  return ordered.join(",");
}

function validateAndNormalizeSetting(key: SettingKey, rawValue: string): Result<string> {
  const value = rawValue.trim();
  switch (key) {
    case "lang.cli":
      if (value === "en" || value === "fgl") {
        return ok(value);
      }
      return err("err.invalid_setting_value", { key, value: rawValue });
    case "lang.tg":
      if (value === "fa" || value === "en") {
        return ok(value);
      }
      return err("err.invalid_setting_value", { key, value: rawValue });
    case "pre": {
      const preRes = validatePreMinutes(value);
      return preRes.ok ? ok(String(preRes.data)) : preRes;
    }
    case "calendar":
      if (value === "jalali" || value === "gregorian") {
        return ok(value);
      }
      return err("err.invalid_setting_value", { key, value: rawValue });
    case "tz":
      if (isValidTimeZone(value)) {
        return ok(value);
      }
      return err("err.invalid_setting_value", { key, value: rawValue });
    case "channels": {
      const normalized = normalizeChannelsSetting(value);
      if (normalized !== null) {
        return ok(normalized);
      }
      return err("err.invalid_setting_value", { key, value: rawValue });
    }
  }
}

async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: errorResponse("err.unexpected", 400) };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, response: errorResponse("err.unexpected", 400) };
  }
  return { ok: true, body: raw as Record<string, unknown> };
}

function parseCreateReminderBody(body: Record<string, unknown>): Result<CreateReminderInput> {
  if (typeof body.name !== "string") {
    return err("err.invalid_name");
  }
  if (typeof body.dueAt !== "string") {
    return err("err.invalid_date", { format: "ISO-8601" });
  }
  if (
    body.leadMin !== undefined &&
    body.leadMin !== null &&
    typeof body.leadMin !== "number"
  ) {
    return err("err.invalid_pre");
  }
  return ok({
    name: body.name,
    dueAt: body.dueAt,
    ...(body.leadMin !== undefined ? { leadMin: body.leadMin } : {}),
  });
}

function parsePatchReminderBody(body: Record<string, unknown>): Result<UpdateReminderPatch> {
  const patch: UpdateReminderPatch = {};
  if (Object.hasOwn(body, "name") && body.name !== undefined) {
    if (typeof body.name !== "string") {
      return err("err.invalid_name");
    }
    patch.name = body.name;
  }
  if (Object.hasOwn(body, "dueAt") && body.dueAt !== undefined) {
    if (typeof body.dueAt !== "string") {
      return err("err.invalid_date", { format: "ISO-8601" });
    }
    patch.dueAt = body.dueAt;
  }
  if (Object.hasOwn(body, "leadMin") && body.leadMin !== undefined) {
    if (body.leadMin !== null && typeof body.leadMin !== "number") {
      return err("err.invalid_pre");
    }
    patch.leadMin = body.leadMin;
  }
  return ok(patch);
}

function statusForServiceError(code: ErrorCode): number {
  return code === "err.not_found" ? 404 : 400;
}

function parseNotificationChannel(raw: string): NotificationChannel | null {
  return raw === "telegram" || raw === "windows" ? raw : null;
}

function parseNotificationKind(raw: string): NotificationKind | null {
  return raw === "pre" || raw === "due" ? raw : null;
}

function parseAckSingleItem(raw: unknown): DeliveryAckItem | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.reminderId !== "number" || !Number.isSafeInteger(obj.reminderId) || obj.reminderId < 1) {
    return null;
  }
  if (typeof obj.kind !== "string" || typeof obj.channel !== "string") {
    return null;
  }
  const kind = parseNotificationKind(obj.kind);
  const channel = parseNotificationChannel(obj.channel);
  if (kind === null || channel === null) {
    return null;
  }
  return {
    reminderId: obj.reminderId,
    kind,
    channel,
  };
}

function parseAckBody(body: Record<string, unknown>): Result<DeliveryAckItem[]> {
  if (Object.hasOwn(body, "items")) {
    if (!Array.isArray(body.items)) {
      return err("err.unexpected");
    }
    const items: DeliveryAckItem[] = [];
    for (const rawItem of body.items) {
      const parsed = parseAckSingleItem(rawItem);
      if (parsed === null) {
        return err("err.unexpected");
      }
      items.push(parsed);
    }
    return ok(items);
  }

  const single = parseAckSingleItem(body);
  if (single === null) {
    return err("err.unexpected");
  }
  return ok([single]);
}

const defaultClock: Clock = {
  now: () => new Date(),
};

function sanitizeWorkerError(error: unknown, secrets: readonly (string | undefined)[]): string {
  let text = error instanceof Error ? error.message : "unknown error";
  for (const secret of secrets) {
    const trimmed = secret?.trim() ?? "";
    if (trimmed.length > 0) {
      text = text.split(trimmed).join("[REDACTED]");
    }
  }
  return text;
}

/** Route and handle Telegram webhook and authenticated REST API requests. */
export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv,
  clock: Clock = defaultClock,
  options: WorkerRequestOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  // Telegram webhook uses X-Telegram-Bot-Api-Secret-Token instead of API_TOKEN.
  if (path === "/telegram/webhook") {
    return handleTelegramWebhook(request, env, clock, {
      ...(options.telegramApi !== undefined ? { api: options.telegramApi } : {}),
    });
  }

  // Always enforce Bearer auth before instantiating storage or touching D1.
  const auth = await authorizeBearerRequest(request, env.API_TOKEN);
  if (!auth.ok) {
    return errorResponse(auth.code, auth.status);
  }

  if (path === "/api/telegram/setup" || path === "/api/telegram/status") {
    const botToken = env.BOT_TOKEN?.trim() ?? "";
    if (botToken.length === 0) {
      return errorResponse("err.unexpected", 500);
    }
    const api = options.telegramApi ?? new FetchTelegramApi(botToken);

    if (path === "/api/telegram/setup" && method === "POST") {
      const webhookSecret = env.WEBHOOK_SECRET?.trim() ?? "";
      if (webhookSecret.length === 0) {
        return errorResponse("err.unexpected", 500);
      }
      try {
        const summary = await setupTelegramBot({
          origin: url.origin,
          webhookSecret,
          api,
        });
        return jsonResponse(ok(summary), 200);
      } catch (error) {
        const sanitized = sanitizeWorkerError(error, [botToken, webhookSecret, env.API_TOKEN]);
        console.error(`Telegram setup failed: ${sanitized}`);
        return errorResponse("err.unexpected", 502);
      }
    }

    if (method === "GET") {
      try {
        const info = await getTelegramStatus(api);
        return jsonResponse(ok(info), 200);
      } catch (error) {
        const sanitized = sanitizeWorkerError(error, [botToken, env.WEBHOOK_SECRET, env.API_TOKEN]);
        console.error(`Telegram status failed: ${sanitized}`);
        return errorResponse("err.unexpected", 502);
      }
    }

    return errorResponse("err.unexpected", 405);
  }

  const storage = new D1Storage(env.DB);
  const service = new LocalReminderService(storage, clock);

  if (path === "/api/due") {
    if (method !== "GET") {
      return errorResponse("err.unexpected", 405);
    }
    const rawChannel = url.searchParams.get("channel") ?? "windows";
    const channel = parseNotificationChannel(rawChannel);
    if (channel === null) {
      return errorResponse("err.invalid_setting_value", 400, {
        key: "channels",
        value: rawChannel,
      });
    }
    const due = await findDueNotifications(storage, clock, channel);
    return jsonResponse(ok(due), 200);
  }

  if (path === "/api/ack") {
    if (method !== "POST") {
      return errorResponse("err.unexpected", 405);
    }
    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const ackRes = parseAckBody(parsedBody.body);
    if (!ackRes.ok) {
      return jsonResponse(ackRes, 400);
    }
    const acknowledged = await acknowledgeDeliveries(storage, clock, ackRes.data);
    return jsonResponse(ok({ acknowledged }), 200);
  }

  if (path === "/api/reminders") {
    if (method === "GET") {
      const res = await service.list();
      return jsonResponse(res, res.ok ? 200 : 500);
    }
    if (method === "POST") {
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }
      const inputRes = parseCreateReminderBody(parsedBody.body);
      if (!inputRes.ok) {
        return jsonResponse(inputRes, 400);
      }
      const created = await service.create(inputRes.data);
      return jsonResponse(created, created.ok ? 201 : statusForServiceError(created.code));
    }
    if (method === "DELETE") {
      const deleted = await service.deleteAll();
      return jsonResponse(deleted, deleted.ok ? 200 : 500);
    }
    return errorResponse("err.unexpected", 405);
  }

  const reminderPrefix = "/api/reminders/";
  if (path.startsWith(reminderPrefix)) {
    const rawId = decodeURIComponent(path.slice(reminderPrefix.length));
    if (rawId.includes("/")) {
      return errorResponse("err.not_found", 404, { id: path });
    }
    const idRes = validateReminderId(rawId);
    if (!idRes.ok) {
      return jsonResponse(idRes, 400);
    }
    const id = idRes.data;

    if (method === "GET") {
      const res = await service.get(id);
      return jsonResponse(res, res.ok ? 200 : statusForServiceError(res.code));
    }
    if (method === "PATCH") {
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }
      const patchRes = parsePatchReminderBody(parsedBody.body);
      if (!patchRes.ok) {
        return jsonResponse(patchRes, 400);
      }
      const updated = await service.update(id, patchRes.data);
      return jsonResponse(updated, updated.ok ? 200 : statusForServiceError(updated.code));
    }
    if (method === "DELETE") {
      const deleted = await service.delete(id);
      if (!deleted.ok) {
        return jsonResponse(deleted, statusForServiceError(deleted.code));
      }
      return jsonResponse(ok(null), 200);
    }
    return errorResponse("err.unexpected", 405);
  }

  if (path === "/api/settings") {
    if (method === "GET") {
      const all = await storage.getAllSettings();
      return jsonResponse(ok(all), 200);
    }
    return errorResponse("err.unexpected", 405);
  }

  const settingsPrefix = "/api/settings/";
  if (path.startsWith(settingsPrefix)) {
    const rawKey = decodeURIComponent(path.slice(settingsPrefix.length));
    if (rawKey.includes("/")) {
      return errorResponse("err.not_found", 404, { id: path });
    }
    const key = parseSettingKey(rawKey);
    if (key === null) {
      return errorResponse("err.invalid_setting_key", 400, { key: rawKey });
    }
    if (method === "GET") {
      const value = await storage.getSetting(key);
      return jsonResponse(ok(value), 200);
    }
    if (method === "PUT") {
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }
      if (typeof parsedBody.body.value !== "string") {
        return errorResponse("err.invalid_setting_value", 400, {
          key,
          value: String(parsedBody.body.value),
        });
      }
      const checked = validateAndNormalizeSetting(key, parsedBody.body.value);
      if (!checked.ok) {
        return jsonResponse(checked, 400);
      }
      await storage.setSetting(key, checked.data);
      return jsonResponse(ok({ key, value: checked.data }), 200);
    }
    return errorResponse("err.unexpected", 405);
  }

  return errorResponse("err.not_found", 404, { id: path });
}
EOF