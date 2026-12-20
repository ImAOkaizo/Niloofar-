import { authorizeBearerRequest, constantTimeEqual, type AuthCheckResult } from "./auth.js";
import {
  DAILY_CLEANUP_CRON,
  handleDailyCleanup,
  handleWorkerScheduled,
  type CronRunSummary,
  type WorkerScheduledDeps,
} from "./cron.js";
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
    const clock = { now: () => new Date(scheduledMs) };
    if (event.cron === DAILY_CLEANUP_CRON) {
      await handleDailyCleanup(env, clock);
      return;
    }
    await handleWorkerScheduled(env, clock);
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
  handleDailyCleanup,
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
