import { t } from "../i18n/index.js";
import type { Clock, Storage } from "../ports.js";
import type {
  CalendarType,
  DeliveryAckItem,
  DueNotification,
  Locale,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SettingKey,
} from "../types.js";
import { normalizeDigits, toPersianDigits } from "../utils/digits.js";
import { formatDisplayTime, utcIsoToLocalDateTime, validatePreMinutes } from "../utils/time.js";

/** Default pre-reminder lead time in minutes when no setting or override exists. */
export const DEFAULT_NOTIFICATION_PRE_MINUTES = 30;

/** Default notification delivery channels when `channels` setting is unset. */
export const DEFAULT_NOTIFICATION_CHANNELS: readonly NotificationChannel[] = [
  "telegram",
  "windows",
];

/** Moments older than 24 hours use "missed" notification wording. */
export const MISSED_LATE_THRESHOLD_MS = 24 * 60 * 60_000;

/** Parse the `channels` setting value into normalized channels (defaults to both). */
export function parseChannelsSetting(raw: string | undefined): NotificationChannel[] {
  if (raw === undefined) {
    return [...DEFAULT_NOTIFICATION_CHANNELS];
  }
  const normalized = normalizeDigits(raw).trim().toLowerCase();
  if (normalized.length === 0) {
    return [...DEFAULT_NOTIFICATION_CHANNELS];
  }
  if (normalized === "none") {
    return [];
  }
  if (normalized === "both") {
    return ["telegram", "windows"];
  }

  const parts = normalized.split(/[\s,+]+/).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.length > 2) {
    return [...DEFAULT_NOTIFICATION_CHANNELS];
  }

  const chosen = new Set<NotificationChannel>();
  for (const part of parts) {
    if (part === "telegram" || part === "windows") {
      chosen.add(part);
    } else {
      return [...DEFAULT_NOTIFICATION_CHANNELS];
    }
  }

  const ordered: NotificationChannel[] = [];
  if (chosen.has("telegram")) {
    ordered.push("telegram");
  }
  if (chosen.has("windows")) {
    ordered.push("windows");
  }
  return ordered;
}

/** Resolve global pre-reminder minutes from stored settings with fallback to default 30m. */
export function resolveNotificationPre(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_NOTIFICATION_PRE_MINUTES;
  }
  const checked = validatePreMinutes(raw);
  return checked.ok ? checked.data : DEFAULT_NOTIFICATION_PRE_MINUTES;
}

function compareDueNotifications(a: DueNotification, b: DueNotification): number {
  const timeDiff = Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt);
  if (timeDiff !== 0) {
    return timeDiff;
  }
  if (a.reminderId !== b.reminderId) {
    return a.reminderId - b.reminderId;
  }
  if (a.kind === b.kind) {
    return 0;
  }
  return a.kind === "pre" ? -1 : 1;
}

function deliveryLookupKey(
  reminderId: number,
  kind: NotificationKind,
  channel: NotificationChannel,
): string {
  return `${String(reminderId)}:${kind}:${channel}`;
}

function collectReminderDueMoments(
  reminder: Reminder,
  options: {
    sentKeys: ReadonlySet<string>;
    channel: NotificationChannel;
    globalPre: number;
    nowMs: number;
  },
): DueNotification[] {
  const dueAtMs = Date.parse(reminder.dueAt);
  const createdAtMs = Date.parse(reminder.createdAt);
  if (!Number.isFinite(dueAtMs)) {
    return [];
  }

  const leadMin = reminder.leadMin ?? options.globalPre;
  const results: DueNotification[] = [];

  if (leadMin > 0) {
    const preAtMs = dueAtMs - leadMin * 60_000;
    // Skip pre-reminder if its scheduled time was already in the past when created.
    const wasFutureOnCreate = !Number.isFinite(createdAtMs) || preAtMs > createdAtMs;
    if (wasFutureOnCreate && preAtMs <= options.nowMs) {
      const alreadySentPre = options.sentKeys.has(
        deliveryLookupKey(reminder.id, "pre", options.channel),
      );
      if (!alreadySentPre) {
        results.push({
          reminderId: reminder.id,
          name: reminder.name,
          dueAt: reminder.dueAt,
          scheduledAt: new Date(preAtMs).toISOString(),
          kind: "pre",
          channel: options.channel,
          leadMin,
          missed24h: options.nowMs - preAtMs > MISSED_LATE_THRESHOLD_MS,
        });
      }
    }
  }

  if (dueAtMs <= options.nowMs) {
    const alreadySentDue = options.sentKeys.has(
      deliveryLookupKey(reminder.id, "due", options.channel),
    );
    if (!alreadySentDue) {
      results.push({
        reminderId: reminder.id,
        name: reminder.name,
        dueAt: reminder.dueAt,
        scheduledAt: reminder.dueAt,
        kind: "due",
        channel: options.channel,
        leadMin,
        missed24h: options.nowMs - dueAtMs > MISSED_LATE_THRESHOLD_MS,
      });
    }
  }

  return results;
}

/** Optional overrides for `findDueNotifications` (avoids duplicate settings reads). */
export interface FindDueNotificationsOptions {
  settings?: Partial<Record<SettingKey, string>>;
}

/** Find all undelivered pre and due notifications whose scheduled moment is <= now for `channel`. */
export async function findDueNotifications(
  storage: Storage,
  clock: Clock,
  channel: NotificationChannel,
  options: FindDueNotificationsOptions = {},
): Promise<DueNotification[]> {
  const settings = options.settings ?? (await storage.getAllSettings());
  const channels = parseChannelsSetting(settings.channels);
  if (!channels.includes(channel)) {
    return [];
  }

  const globalPre = resolveNotificationPre(settings.pre);
  const nowMs = clock.now().getTime();
  const reminders = await storage.listReminders();
  if (reminders.length === 0) {
    return [];
  }

  const deliveries = await storage.listDeliveries(channel);
  const sentKeys = new Set<string>(
    deliveries.map((record) => deliveryLookupKey(record.reminderId, record.kind, record.channel)),
  );

  const due: DueNotification[] = [];
  for (const reminder of reminders) {
    const items = collectReminderDueMoments(reminder, {
      sentKeys,
      channel,
      globalPre,
      nowMs,
    });
    due.push(...items);
  }

  due.sort(compareDueNotifications);
  return due;
}

/** Record deliveries idempotently for existing reminders and return count acknowledged. */
export async function acknowledgeDeliveries(
  storage: Storage,
  clock: Clock,
  items: readonly DeliveryAckItem[],
): Promise<number> {
  if (items.length === 0) {
    return 0;
  }

  const nowIso = clock.now().toISOString();
  const existingIds = new Set((await storage.listReminders()).map((reminder) => reminder.id));
  const seen = new Set<string>();
  let acknowledged = 0;

  for (const item of items) {
    const key = deliveryLookupKey(item.reminderId, item.kind, item.channel);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    if (!existingIds.has(item.reminderId)) {
      continue;
    }

    await storage.recordDelivery({
      reminderId: item.reminderId,
      kind: item.kind,
      channel: item.channel,
      deliveredAt: nowIso,
    });
    acknowledged += 1;
  }

  return acknowledged;
}

/** Format a single due or missed notification message in the target locale, calendar, and timezone. */
export function formatDueNotificationText(
  item: DueNotification,
  options: {
    locale: Locale;
    calendar?: CalendarType;
    tz?: string;
    forceMissed?: boolean;
  },
): string {
  const calendar = options.calendar ?? "jalali";
  const tz = options.tz ?? "Asia/Tehran";
  const dueLocal = utcIsoToLocalDateTime(item.dueAt, calendar, tz);
  const dueTimeStr = formatDisplayTime(
    { hour: dueLocal.hour, minute: dueLocal.minute },
    options.locale,
  );
  const isMissed = options.forceMissed === true || item.missed24h;

  if (item.kind === "pre") {
    if (isMissed) {
      const preLocal = utcIsoToLocalDateTime(item.scheduledAt, calendar, tz);
      const preTimeStr = formatDisplayTime(
        { hour: preLocal.hour, minute: preLocal.minute },
        options.locale,
      );
      return t(options.locale, "notify.missed_pre", {
        name: item.name,
        time: preTimeStr,
      });
    }

    const minutes =
      options.locale === "fa" ? toPersianDigits(String(item.leadMin)) : String(item.leadMin);
    return t(options.locale, "notify.pre", {
      name: item.name,
      minutes,
      time: dueTimeStr,
    });
  }

  if (isMissed) {
    return t(options.locale, "notify.missed_due", {
      name: item.name,
      time: dueTimeStr,
    });
  }

  return t(options.locale, "notify.due", {
    name: item.name,
    time: dueTimeStr,
  });
}

/** Format the grouped missed-reminders summary line in the target locale. */
export function formatMissedGroupText(count: number, locale: Locale): string {
  const countText = locale === "fa" ? toPersianDigits(String(count)) : String(count);
  return t(locale, "notify.missed_group", { count: countText });
}
