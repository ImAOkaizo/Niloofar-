import { err, ok, type Clock } from "@niloofar/core";
import { Bot, webhookCallback } from "grammy";
import type { BotFullInfo } from "grammy/types";
import { constantTimeEqual } from "../auth.js";
import type { WorkerEnv } from "../d1Types.js";
import { D1Storage } from "../storage/d1.js";
import { FetchTelegramApi } from "./api.js";
import { TelegramBotHandler } from "./handler.js";
import { toTelegramUpdateLike, type TelegramApi } from "./types.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
};

// Pre-supplied BotFullInfo prevents grammY from calling getMe() over the network on every Worker cold start.
const DEFAULT_BOT_INFO: BotFullInfo = {
  id: 1,
  is_bot: true,
  first_name: "Niloofar",
  username: "niloofar_bot",
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_guest_queries: false,
  supports_inline_queries: false,
  needs_inline_query_location: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

/** Optional dependency overrides for Telegram webhook testing. */
export interface TelegramWebhookDeps {
  api?: TelegramApi;
}

function isValidOwnerId(raw: string | undefined): raw is string {
  return raw !== undefined && /^[1-9]\d*$/.test(raw.trim());
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const parts = [error.message];
    const record = error as Error & { error?: unknown; cause?: unknown };
    if (record.error !== undefined) {
      parts.push(extractErrorMessage(record.error));
    }
    if (record.cause !== undefined) {
      parts.push(extractErrorMessage(record.cause));
    }
    return parts.join(": ");
  }
  return typeof error === "string" ? error : "unknown error";
}

function isMessageNotModifiedError(error: unknown): boolean {
  return extractErrorMessage(error).toLowerCase().includes("message is not modified");
}

function sanitizeWebhookError(error: unknown, secrets: readonly (string | undefined)[]): string {
  let text = extractErrorMessage(error);
  for (const secret of secrets) {
    const trimmed = secret?.trim() ?? "";
    if (trimmed.length > 0) {
      text = text.split(trimmed).join("[REDACTED]");
    }
  }
  return text;
}

/** Verify Telegram webhook secrets & header before routing updates through grammY. */
export async function handleTelegramWebhook(
  request: Request,
  env: WorkerEnv,
  clock: Clock,
  deps: TelegramWebhookDeps = {},
): Promise<Response> {
  if (request.method.toUpperCase() !== "POST") {
    return new Response(JSON.stringify(err("err.unexpected")), {
      status: 405,
      headers: JSON_HEADERS,
    });
  }

  const botToken = env.BOT_TOKEN?.trim() ?? "";
  const webhookSecret = env.WEBHOOK_SECRET?.trim() ?? "";
  const ownerRaw = env.OWNER_TELEGRAM_ID?.trim();

  // Fail closed before touching D1 or grammY if required bot secrets are missing.
  if (botToken.length === 0 || webhookSecret.length === 0 || !isValidOwnerId(ownerRaw)) {
    return new Response(JSON.stringify(err("err.unexpected")), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }

  const providedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (providedSecret === null || !(await constantTimeEqual(providedSecret, webhookSecret))) {
    return new Response(JSON.stringify(err("err.unauthorized")), {
      status: 401,
      headers: JSON_HEADERS,
    });
  }

  const bot = new Bot(botToken, { botInfo: DEFAULT_BOT_INFO });
  const ownerId = ownerRaw;
  const secrets = [botToken, webhookSecret, env.API_TOKEN];

  bot.catch((botError) => {
    if (isMessageNotModifiedError(botError.error)) {
      return;
    }
    console.error(`Telegram webhook bot error: ${sanitizeWebhookError(botError.error, secrets)}`);
  });

  bot.use(async (ctx, next) => {
    if (ctx.from === undefined || String(ctx.from.id) !== ownerId) {
      return;
    }
    await next();
  });

  bot.on(["message", "callback_query"], async (ctx) => {
    const storage = new D1Storage(env.DB);
    const api = deps.api ?? new FetchTelegramApi(botToken);
    const handler = new TelegramBotHandler({
      storage,
      clock,
      api,
      ownerTelegramId: ownerId,
    });
    try {
      await handler.handleUpdate(toTelegramUpdateLike(ctx.update));
    } catch (error) {
      if (isMessageNotModifiedError(error)) {
        return;
      }
      console.error(`Telegram webhook update error: ${sanitizeWebhookError(error, secrets)}`);
    }
  });

  const adapter = webhookCallback(bot, "cloudflare-mod", {
    onTimeout: "return",
  });
  try {
    return await adapter(request);
  } catch (error) {
    if (!isMessageNotModifiedError(error)) {
      console.error(`Telegram webhook request error: ${sanitizeWebhookError(error, secrets)}`);
    }
    return new Response(JSON.stringify(ok(null)), {
      status: 200,
      headers: JSON_HEADERS,
    });
  }
}
