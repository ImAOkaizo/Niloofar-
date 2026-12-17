import { authorizeBearerRequest, constantTimeEqual, type AuthCheckResult } from "./auth.js";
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

/** Cloudflare Worker entrypoint exposing REST API (M5), Telegram webhook (M6), and cron skeleton (M7). */
const worker = {
  fetch(request: Request, env: WorkerEnv, _ctx?: ExecutionContextLike): Promise<Response> {
    return handleWorkerRequest(request, env);
  },

  // Notification delivery via cron trigger is implemented in Milestone 7.
  scheduled(
    _event: ScheduledEventLike,
    _env: WorkerEnv,
    _ctx: ExecutionContextLike,
  ): Promise<void> {
    return Promise.resolve();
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
  setupTelegramBot,
  TelegramBotHandler,
};
export type {
  AuthCheckResult,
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
};
