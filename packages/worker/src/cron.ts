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
  const rawSettings = await storage.getAllSettings();
  const due = await findDueNotifications(storage, clock, "telegram", { settings: rawSettings });
  if (due.length === 0) {
    return { skipped: false, checked: 0, sent: 0, failed: 0 };
  }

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

/** Cron expression of the daily cleanup trigger (03:00 UTC); must match wrangler.toml. */
export const DAILY_CLEANUP_CRON = "0 3 * * *";

/** Reminders whose due time is older than this many days are removed by the daily cleanup. */
export const FINISHED_REMINDER_RETENTION_DAYS = 7;

/** Delete reminders and completed todo lists finished over a week ago (isolated errors). */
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
    console.error(`Daily reminder cleanup failed: ${sanitizeCronError(error, secrets)}`);
  }

  let removedTodoLists = 0;
  try {
    removedTodoLists = await storage.deleteCompletedTodoListsBefore(cutoffIso);
  } catch (error) {
    console.error(`Daily todo cleanup failed: ${sanitizeCronError(error, secrets)}`);
  }

  return removedReminders + removedTodoLists;
}
