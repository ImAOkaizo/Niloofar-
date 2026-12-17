mkdir -p packages/core/src/services

cat > packages/core/src/types.ts <<'EOF'
/** Supported terminal UI languages. */
export type CliLocale = "en" | "fgl";

/** Supported Telegram UI languages. */
export type TgLocale = "fa" | "en";

/** All supported UI locales across front-ends. */
export type Locale = CliLocale | TgLocale;

/** Registered item types in Niloofar (extensible in future milestones). */
export type ItemType = "rem";

/** Supported calendar systems for date input and display. */
export type CalendarType = "jalali" | "gregorian";

/** Supported notification delivery channels. */
export type NotificationChannel = "telegram" | "windows";

/** Notification timing kinds for a reminder. */
export type NotificationKind = "pre" | "due";

/** Persisted reminder entity (dueAt is stored as UTC ISO-8601). */
export interface Reminder {
  id: number;
  name: string;
  dueAt: string;
  leadMin: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Input required to create a new reminder. */
export interface CreateReminderInput {
  name: string;
  dueAt: string;
  leadMin?: number | null;
}

/** Partial patch for editing only selected reminder fields. */
export interface UpdateReminderPatch {
  name?: string;
  dueAt?: string;
  leadMin?: number | null;
}

/** Delivery log entry preventing duplicate notifications per channel/kind. */
export interface DeliveryRecord {
  reminderId: number;
  kind: NotificationKind;
  channel: NotificationChannel;
  deliveredAt: string;
}

/** Single notification due for delivery on a specific channel. */
export interface DueNotification {
  reminderId: number;
  name: string;
  dueAt: string;
  scheduledAt: string;
  kind: NotificationKind;
  channel: NotificationChannel;
  leadMin: number;
  missed24h: boolean;
}

/** Payload item used to acknowledge a delivered notification. */
export interface DeliveryAckItem {
  reminderId: number;
  kind: NotificationKind;
  channel: NotificationChannel;
}

/** Stateless bot conversation session stored with an expiration timestamp. */
export interface SessionRecord {
  chatId: string;
  state: string;
  expiresAt: string;
}

/** Supported persistent settings keys. */
export type SettingKey = "lang.cli" | "lang.tg" | "pre" | "calendar" | "tz" | "channels";

/** Resolved application settings map. */
export interface SettingsData {
  "lang.cli"?: CliLocale;
  "lang.tg": TgLocale;
  pre: number;
  calendar: CalendarType;
  tz: string;
  channels: NotificationChannel[];
}

/** Localized error codes returned by core boundaries. */
export type ErrorCode =
  | "err.unknown_command"
  | "err.unknown_type"
  | "err.unknown_flag"
  | "err.missing_flag_value"
  | "err.unclosed_quote"
  | "err.unexpected_arg"
  | "err.missing_type"
  | "err.missing_id"
  | "err.invalid_name"
  | "err.invalid_date"
  | "err.invalid_time"
  | "err.invalid_pre"
  | "err.invalid_id"
  | "err.past"
  | "err.not_found"
  | "err.invalid_setting_key"
  | "err.invalid_setting_value"
  | "err.unauthorized"
  | "err.network"
  | "err.unexpected";

/** Interpolation parameters for localized messages and errors. */
export type MessageParams = Record<string, string | number>;

/** Discriminated result value returned across core boundaries instead of throwing. */
export type Result<T, E extends string = ErrorCode> =
  | { ok: true; data: T }
  | { ok: false; code: E; params?: MessageParams };

/** Construct a successful Result value. */
export function ok<T>(data: T): Result<T, never> {
  return { ok: true, data };
}

/** Construct a failed Result value with a localized error code. */
export function err<E extends string = ErrorCode>(
  code: E,
  params?: MessageParams,
): Result<never, E> {
  if (params === undefined) {
    return { ok: false, code };
  }
  return { ok: false, code, params };
}
EOF

cat > packages/core/src/index.ts <<'EOF'
export * from "./types.js";
export * from "./ports.js";
export * from "./i18n/index.js";
export * from "./utils/digits.js";
export * from "./utils/time.js";
export * from "./commands/registry.js";
export * from "./parser/tokenizer.js";
export * from "./parser/parse.js";
export * from "./storage/memory.js";
export * from "./services/reminder.js";
export * from "./services/notifications.js";
EOF

cat > packages/core/src/services/reminder.ts <<'EOF'
import type { Clock, ReminderService, Storage } from "../ports.js";
import {
  err,
  ok,
  type CalendarType,
  type CreateReminderInput,
  type Reminder,
  type Result,
  type UpdateReminderPatch,
} from "../types.js";
import {
  resolveDueAt,
  utcIsoToLocalDateTime,
  validateDueAtIso,
  validateName,
  validatePreMinutes,
} from "../utils/time.js";

/** User-facing reminder creation fields before date/time resolution. */
export interface LocalReminderCreateFlags {
  name: string;
  date: string;
  time: string;
  pre?: string | number | null;
}

/** User-facing partial edit fields before date/time resolution. */
export interface LocalReminderEditFlags {
  name?: string;
  date?: string;
  time?: string;
  pre?: string | number | null;
}

/** Resolution options derived from user settings and injected Clock. */
export interface ReminderResolveOptions {
  calendar?: CalendarType;
  tz?: string;
  now: Date;
}

function isValidPositiveId(id: number): boolean {
  return Number.isSafeInteger(id) && id >= 1;
}

/** Validate and resolve local user flags into a UTC `CreateReminderInput`. */
export function resolveCreateReminderInput(
  flags: LocalReminderCreateFlags,
  options: ReminderResolveOptions,
): Result<CreateReminderInput> {
  const nameRes = validateName(flags.name);
  if (!nameRes.ok) {
    return nameRes;
  }

  const dueRes = resolveDueAt(flags.date, flags.time, options);
  if (!dueRes.ok) {
    return dueRes;
  }

  let leadMin: number | null = null;
  if (flags.pre !== undefined && flags.pre !== null) {
    const preRes = validatePreMinutes(flags.pre);
    if (!preRes.ok) {
      return preRes;
    }
    leadMin = preRes.data;
  }

  return ok({ name: nameRes.data, dueAt: dueRes.data, leadMin });
}

/** Validate and resolve partial edit flags against an existing reminder without touching unchanged fields. */
export function resolveEditReminderPatch(
  existing: Reminder,
  flags: LocalReminderEditFlags,
  options: ReminderResolveOptions,
): Result<UpdateReminderPatch> {
  const patch: UpdateReminderPatch = {};
  const calendar = options.calendar ?? "jalali";
  const tz = options.tz ?? "Asia/Tehran";

  if (flags.name !== undefined) {
    const nameRes = validateName(flags.name);
    if (!nameRes.ok) {
      return nameRes;
    }
    patch.name = nameRes.data;
  }

  if (flags.date !== undefined || flags.time !== undefined) {
    const current = utcIsoToLocalDateTime(existing.dueAt, calendar, tz);
    const dateRaw =
      flags.date ?? `${String(current.year)} ${String(current.month)} ${String(current.day)}`;
    const timeRaw =
      flags.time ?? `${String(current.hour).padStart(2, "0")}:${String(current.minute).padStart(2, "0")}`;
    const dueRes = resolveDueAt(dateRaw, timeRaw, options);
    if (!dueRes.ok) {
      return dueRes;
    }
    patch.dueAt = dueRes.data;
  }

  if (flags.pre !== undefined) {
    if (flags.pre === null) {
      patch.leadMin = null;
    } else {
      const preRes = validatePreMinutes(flags.pre);
      if (!preRes.ok) {
        return preRes;
      }
      patch.leadMin = preRes.data;
    }
  }

  return ok(patch);
}

/** Pure core ReminderService backed by Storage and Clock. */
export class LocalReminderService implements ReminderService {
  constructor(
    private readonly storage: Storage,
    private readonly clock: Clock,
  ) {}

  /** Validate input and create a new reminder. */
  async create(input: CreateReminderInput): Promise<Result<Reminder>> {
    const nameRes = validateName(input.name);
    if (!nameRes.ok) {
      return nameRes;
    }

    const now = this.clock.now();
    const dueRes = validateDueAtIso(input.dueAt, now);
    if (!dueRes.ok) {
      return dueRes;
    }

    let leadMin: number | null = null;
    if (input.leadMin !== undefined && input.leadMin !== null) {
      const preRes = validatePreMinutes(input.leadMin);
      if (!preRes.ok) {
        return preRes;
      }
      leadMin = preRes.data;
    }

    const created = await this.storage.createReminder(
      { name: nameRes.data, dueAt: dueRes.data, leadMin },
      now.toISOString(),
    );
    return ok(created);
  }

  /** Return all pending (future) reminders sorted by due time ascending. */
  async list(): Promise<Result<Reminder[]>> {
    const nowMs = this.clock.now().getTime();
    const items = (await this.storage.listReminders()).filter(
      (item) => Date.parse(item.dueAt) > nowMs,
    );
    items.sort((a, b) => {
      const diff = Date.parse(a.dueAt) - Date.parse(b.dueAt);
      return diff !== 0 ? diff : a.id - b.id;
    });
    return ok(items);
  }

  /** Fetch one reminder by ID or return `err.not_found`. */
  async get(id: number): Promise<Result<Reminder>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const found = await this.storage.getReminder(id);
    if (found === null) {
      return err("err.not_found", { id });
    }
    return ok(found);
  }

  /** Update only fields present in `patch`; reset deliveries when schedule or lead changes. */
  async update(id: number, patch: UpdateReminderPatch): Promise<Result<Reminder>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }

    const existing = await this.storage.getReminder(id);
    if (existing === null) {
      return err("err.not_found", { id });
    }

    const now = this.clock.now();
    const cleanPatch: UpdateReminderPatch = {};

    if (patch.name !== undefined) {
      const nameRes = validateName(patch.name);
      if (!nameRes.ok) {
        return nameRes;
      }
      cleanPatch.name = nameRes.data;
    }

    if (patch.dueAt !== undefined) {
      const dueRes = validateDueAtIso(patch.dueAt, now);
      if (!dueRes.ok) {
        return dueRes;
      }
      cleanPatch.dueAt = dueRes.data;
    }

    if (patch.leadMin !== undefined) {
      if (patch.leadMin === null) {
        cleanPatch.leadMin = null;
      } else {
        const preRes = validatePreMinutes(patch.leadMin);
        if (!preRes.ok) {
          return preRes;
        }
        cleanPatch.leadMin = preRes.data;
      }
    }

    if (
      cleanPatch.name === undefined &&
      cleanPatch.dueAt === undefined &&
      cleanPatch.leadMin === undefined
    ) {
      return ok(existing);
    }

    const updated = await this.storage.updateReminder(id, cleanPatch, now.toISOString());
    if (updated === null) {
      return err("err.not_found", { id });
    }

    // Changing dueAt or leadMin resets notification state so the reminder can fire again.
    if (cleanPatch.dueAt !== undefined || cleanPatch.leadMin !== undefined) {
      await this.storage.clearDeliveriesForReminder(id);
    }

    return ok(updated);
  }

  /** Delete one reminder by ID and remove its delivery records. */
  async delete(id: number): Promise<Result<void>> {
    if (!isValidPositiveId(id)) {
      return err("err.invalid_id", { id: String(id) });
    }
    const deleted = await this.storage.deleteReminder(id);
    if (!deleted) {
      return err("err.not_found", { id });
    }
    await this.storage.clearDeliveriesForReminder(id);
    return ok(undefined);
  }

  /** Delete all reminders and return the deleted count. */
  async deleteAll(): Promise<Result<number>> {
    const count = await this.storage.deleteAllReminders();
    return ok(count);
  }
}
EOF

cat > packages/core/src/services/notifications.ts <<'EOF'
import { t } from "../i18n/index.js";
import type { Clock, Storage } from "../ports.js";
import type {
  CalendarType,
  DeliveryAckItem,
  DueNotification,
  Locale,
  NotificationChannel,
  Reminder,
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

async function collectReminderDueMoments(
  reminder: Reminder,
  options: {
    storage: Storage;
    channel: NotificationChannel;
    globalPre: number;
    nowMs: number;
  },
): Promise<DueNotification[]> {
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
      const alreadySentPre = await options.storage.hasDelivery(
        reminder.id,
        "pre",
        options.channel,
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
    const alreadySentDue = await options.storage.hasDelivery(reminder.id, "due", options.channel);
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

/** Find all undelivered pre and due notifications whose scheduled moment is <= now for `channel`. */
export async function findDueNotifications(
  storage: Storage,
  clock: Clock,
  channel: NotificationChannel,
): Promise<DueNotification[]> {
  const settings = await storage.getAllSettings();
  const channels = parseChannelsSetting(settings.channels);
  if (!channels.includes(channel)) {
    return [];
  }

  const globalPre = resolveNotificationPre(settings.pre);
  const nowMs = clock.now().getTime();
  const reminders = await storage.listReminders();

  const due: DueNotification[] = [];
  for (const reminder of reminders) {
    const items = await collectReminderDueMoments(reminder, {
      storage,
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
  const nowIso = clock.now().toISOString();
  const seen = new Set<string>();
  let acknowledged = 0;

  for (const item of items) {
    const key = `${String(item.reminderId)}:${item.kind}:${item.channel}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const exists = await storage.getReminder(item.reminderId);
    if (exists === null) {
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
EOF