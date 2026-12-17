import type { Storage } from "../ports.js";
import type {
  CreateReminderInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  UpdateReminderPatch,
} from "../types.js";

function deliveryKey(
  reminderId: number,
  kind: NotificationKind,
  channel: NotificationChannel,
): string {
  return `${String(reminderId)}:${kind}:${channel}`;
}

function compareReminders(a: Reminder, b: Reminder): number {
  const diff = Date.parse(a.dueAt) - Date.parse(b.dueAt);
  return diff !== 0 ? diff : a.id - b.id;
}

/** Pure in-memory Storage implementation for unit tests and local dev mode. */
export class InMemoryStorage implements Storage {
  private readonly reminders = new Map<number, Reminder>();
  private readonly settings = new Map<SettingKey, string>();
  private readonly deliveries = new Map<string, DeliveryRecord>();
  private readonly sessions = new Map<string, SessionRecord>();
  // Monotonic per-owner ID counter; never decremented or reset on delete/deleteAll.
  private nextId = 1;

  /** Create and persist a new reminder with a strictly monotonic ID. */
  createReminder(input: CreateReminderInput, nowIso: string): Promise<Reminder> {
    const reminder: Reminder = {
      id: this.nextId++,
      name: input.name,
      dueAt: input.dueAt,
      leadMin: input.leadMin ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.reminders.set(reminder.id, reminder);
    return Promise.resolve({ ...reminder });
  }

  /** List all reminders sorted ascending by dueAt (tie-broken by id). */
  listReminders(): Promise<Reminder[]> {
    const items = [...this.reminders.values()].sort(compareReminders).map((r) => ({ ...r }));
    return Promise.resolve(items);
  }

  /** Fetch a single reminder by ID or null if absent. */
  getReminder(id: number): Promise<Reminder | null> {
    const found = this.reminders.get(id);
    return Promise.resolve(found === undefined ? null : { ...found });
  }

  /** Apply only fields present in `patch`, keeping all other fields unchanged. */
  updateReminder(
    id: number,
    patch: UpdateReminderPatch,
    nowIso: string,
  ): Promise<Reminder | null> {
    const existing = this.reminders.get(id);
    if (existing === undefined) {
      return Promise.resolve(null);
    }

    const updated: Reminder = {
      id: existing.id,
      name: patch.name !== undefined ? patch.name : existing.name,
      dueAt: patch.dueAt !== undefined ? patch.dueAt : existing.dueAt,
      leadMin: patch.leadMin !== undefined ? patch.leadMin : existing.leadMin,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
    };
    this.reminders.set(id, updated);
    return Promise.resolve({ ...updated });
  }

  /** Delete one reminder and its delivery records. Returns false if not found. */
  deleteReminder(id: number): Promise<boolean> {
    const existed = this.reminders.delete(id);
    if (existed) {
      this.removeDeliveriesForReminder(id);
    }
    return Promise.resolve(existed);
  }

  /** Delete all reminders and delivery records without resetting the ID sequence. */
  deleteAllReminders(): Promise<number> {
    const count = this.reminders.size;
    this.reminders.clear();
    this.deliveries.clear();
    return Promise.resolve(count);
  }

  /** Read a setting value by key. */
  getSetting(key: SettingKey): Promise<string | null> {
    return Promise.resolve(this.settings.get(key) ?? null);
  }

  /** Persist a setting value. */
  setSetting(key: SettingKey, value: string): Promise<void> {
    this.settings.set(key, value);
    return Promise.resolve();
  }

  /** Return all stored settings as a key-value map. */
  getAllSettings(): Promise<Partial<Record<SettingKey, string>>> {
    const result: Partial<Record<SettingKey, string>> = {};
    for (const [key, value] of this.settings.entries()) {
      result[key] = value;
    }
    return Promise.resolve(result);
  }

  /** Record a notification delivery to prevent duplicate sends. */
  recordDelivery(record: DeliveryRecord): Promise<void> {
    this.deliveries.set(deliveryKey(record.reminderId, record.kind, record.channel), { ...record });
    return Promise.resolve();
  }

  /** List recorded deliveries, optionally filtered by channel. */
  listDeliveries(channel?: NotificationChannel): Promise<DeliveryRecord[]> {
    const items: DeliveryRecord[] = [];
    for (const record of this.deliveries.values()) {
      if (channel === undefined || record.channel === channel) {
        items.push({ ...record });
      }
    }
    return Promise.resolve(items);
  }

  /** Check whether a notification delivery has already been recorded. */
  hasDelivery(
    reminderId: number,
    kind: NotificationKind,
    channel: NotificationChannel,
  ): Promise<boolean> {
    return Promise.resolve(this.deliveries.has(deliveryKey(reminderId, kind, channel)));
  }

  /** Remove all delivery records belonging to a specific reminder. */
  clearDeliveriesForReminder(reminderId: number): Promise<void> {
    this.removeDeliveriesForReminder(reminderId);
    return Promise.resolve();
  }

  /** Fetch a bot session by chatId. */
  getSession(chatId: string): Promise<SessionRecord | null> {
    const found = this.sessions.get(chatId);
    return Promise.resolve(found === undefined ? null : { ...found });
  }

  /** Persist a bot session. */
  setSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.chatId, { ...session });
    return Promise.resolve();
  }

  /** Delete a bot session by chatId. */
  deleteSession(chatId: string): Promise<void> {
    this.sessions.delete(chatId);
    return Promise.resolve();
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}
