/**
 * DEV-ONLY local JSON file storage for Milestone 4 manual CLI testing.
 * Replaced by RemoteReminderService (Cloudflare Worker + D1 REST API) in Milestone 5.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  CreateReminderInput,
  DeliveryRecord,
  NotificationChannel,
  NotificationKind,
  Reminder,
  SessionRecord,
  SettingKey,
  Storage,
  UpdateReminderPatch,
} from "@niloofar/core";
import { resolveNiloofarHome } from "../config.js";

interface DevStorageSnapshot {
  nextId: number;
  reminders: Reminder[];
  settings: Partial<Record<SettingKey, string>>;
  deliveries: DeliveryRecord[];
  sessions: SessionRecord[];
}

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

/** DEV-ONLY JSON-persisted Storage implementation (will be replaced by remote API client in M5). */
export class DevFileStorage implements Storage {
  readonly filePath: string;
  private loaded = false;
  private nextId = 1;
  private readonly reminders = new Map<number, Reminder>();
  private readonly settings = new Map<SettingKey, string>();
  private readonly deliveries = new Map<string, DeliveryRecord>();
  private readonly sessions = new Map<string, SessionRecord>();

  constructor(filePath: string = path.join(resolveNiloofarHome(), "dev-data.json")) {
    this.filePath = filePath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return;
      }
      const data = parsed as Record<string, unknown>;
      if (
        typeof data.nextId === "number" &&
        Number.isSafeInteger(data.nextId) &&
        data.nextId >= 1
      ) {
        this.nextId = data.nextId;
      }
      if (Array.isArray(data.reminders)) {
        for (const item of data.reminders) {
          const rem = item as Reminder;
          this.reminders.set(rem.id, { ...rem });
          if (rem.id >= this.nextId) {
            this.nextId = rem.id + 1;
          }
        }
      }
      if (
        typeof data.settings === "object" &&
        data.settings !== null &&
        !Array.isArray(data.settings)
      ) {
        for (const [key, value] of Object.entries(data.settings as Record<string, unknown>)) {
          if (typeof value === "string") {
            this.settings.set(key as SettingKey, value);
          }
        }
      }
      if (Array.isArray(data.deliveries)) {
        for (const item of data.deliveries) {
          const rec = item as DeliveryRecord;
          this.deliveries.set(deliveryKey(rec.reminderId, rec.kind, rec.channel), { ...rec });
        }
      }
      if (Array.isArray(data.sessions)) {
        for (const item of data.sessions) {
          const sess = item as SessionRecord;
          this.sessions.set(sess.chatId, { ...sess });
        }
      }
    } catch {
      // Missing or unreadable dev file starts fresh without failing.
    }
  }

  private async flush(): Promise<void> {
    const settingsObj: Partial<Record<SettingKey, string>> = {};
    for (const [key, value] of this.settings.entries()) {
      settingsObj[key] = value;
    }
    const snapshot: DevStorageSnapshot = {
      nextId: this.nextId,
      reminders: [...this.reminders.values()].map((r) => ({ ...r })),
      settings: settingsObj,
      deliveries: [...this.deliveries.values()].map((d) => ({ ...d })),
      sessions: [...this.sessions.values()].map((s) => ({ ...s })),
    };

    const dir = path.dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    await rename(tempPath, this.filePath);
  }

  /** Create and persist a reminder with a strictly monotonic ID. */
  async createReminder(input: CreateReminderInput, nowIso: string): Promise<Reminder> {
    await this.ensureLoaded();
    const reminder: Reminder = {
      id: this.nextId++,
      name: input.name,
      dueAt: input.dueAt,
      leadMin: input.leadMin ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.reminders.set(reminder.id, reminder);
    await this.flush();
    return { ...reminder };
  }

  /** List all reminders sorted ascending by due time (tie-broken by ID). */
  async listReminders(): Promise<Reminder[]> {
    await this.ensureLoaded();
    return [...this.reminders.values()].sort(compareReminders).map((r) => ({ ...r }));
  }

  /** Fetch one reminder by ID or null if absent. */
  async getReminder(id: number): Promise<Reminder | null> {
    await this.ensureLoaded();
    const found = this.reminders.get(id);
    return found === undefined ? null : { ...found };
  }

  /** Apply only changed fields from `patch` and flush to disk. */
  async updateReminder(
    id: number,
    patch: UpdateReminderPatch,
    nowIso: string,
  ): Promise<Reminder | null> {
    await this.ensureLoaded();
    const existing = this.reminders.get(id);
    if (existing === undefined) {
      return null;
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
    await this.flush();
    return { ...updated };
  }

  /** Delete one reminder and its delivery records. */
  async deleteReminder(id: number): Promise<boolean> {
    await this.ensureLoaded();
    const existed = this.reminders.delete(id);
    if (existed) {
      this.removeDeliveriesForReminder(id);
      this.restartNumberingIfEmpty();
      await this.flush();
    }
    return existed;
  }

  /** Delete all reminders and delivery records, then restart numbering at 1. */
  async deleteAllReminders(): Promise<number> {
    await this.ensureLoaded();
    const count = this.reminders.size;
    this.reminders.clear();
    this.deliveries.clear();
    this.nextId = 1;
    await this.flush();
    return count;
  }

  /** Read a persisted setting by key. */
  async getSetting(key: SettingKey): Promise<string | null> {
    await this.ensureLoaded();
    return this.settings.get(key) ?? null;
  }

  /** Persist a setting value. */
  async setSetting(key: SettingKey, value: string): Promise<void> {
    await this.ensureLoaded();
    this.settings.set(key, value);
    await this.flush();
  }

  /** Return all stored settings. */
  async getAllSettings(): Promise<Partial<Record<SettingKey, string>>> {
    await this.ensureLoaded();
    const result: Partial<Record<SettingKey, string>> = {};
    for (const [key, value] of this.settings.entries()) {
      result[key] = value;
    }
    return result;
  }

  /** Record a notification delivery. */
  async recordDelivery(record: DeliveryRecord): Promise<void> {
    await this.ensureLoaded();
    this.deliveries.set(deliveryKey(record.reminderId, record.kind, record.channel), { ...record });
    await this.flush();
  }

  /** List recorded deliveries, optionally filtered by channel. */
  async listDeliveries(channel?: NotificationChannel): Promise<DeliveryRecord[]> {
    await this.ensureLoaded();
    const items: DeliveryRecord[] = [];
    for (const record of this.deliveries.values()) {
      if (channel === undefined || record.channel === channel) {
        items.push({ ...record });
      }
    }
    return items;
  }

  /** Check whether a notification delivery has been recorded. */
  async hasDelivery(
    reminderId: number,
    kind: NotificationKind,
    channel: NotificationChannel,
  ): Promise<boolean> {
    await this.ensureLoaded();
    return this.deliveries.has(deliveryKey(reminderId, kind, channel));
  }

  /** Clear all delivery records for a reminder. */
  async clearDeliveriesForReminder(reminderId: number): Promise<void> {
    await this.ensureLoaded();
    this.removeDeliveriesForReminder(reminderId);
    await this.flush();
  }

  /** Fetch a bot session by chatId. */
  async getSession(chatId: string): Promise<SessionRecord | null> {
    await this.ensureLoaded();
    const found = this.sessions.get(chatId);
    return found === undefined ? null : { ...found };
  }

  /** Persist a bot session. */
  async setSession(session: SessionRecord): Promise<void> {
    await this.ensureLoaded();
    this.sessions.set(session.chatId, { ...session });
    await this.flush();
  }

  /** Delete a bot session by chatId. */
  async deleteSession(chatId: string): Promise<void> {
    await this.ensureLoaded();
    if (this.sessions.delete(chatId)) {
      await this.flush();
    }
  }

  /** Delete reminders due before `cutoffIso` together with their deliveries. */
  async deleteRemindersDueBefore(cutoffIso: string): Promise<number> {
    await this.ensureLoaded();
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const [id, reminder] of this.reminders.entries()) {
      if (Date.parse(reminder.dueAt) < cutoffMs) {
        this.reminders.delete(id);
        this.removeDeliveriesForReminder(id);
        count += 1;
      }
    }
    this.restartNumberingIfEmpty();
    if (count > 0) {
      await this.flush();
    }
    return count;
  }

  private restartNumberingIfEmpty(): void {
    if (this.reminders.size === 0) {
      this.nextId = 1;
    }
  }

  private removeDeliveriesForReminder(reminderId: number): void {
    for (const [key, record] of this.deliveries.entries()) {
      if (record.reminderId === reminderId) {
        this.deliveries.delete(key);
      }
    }
  }
}
