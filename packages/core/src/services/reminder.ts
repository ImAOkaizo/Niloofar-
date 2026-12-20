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
      flags.time ??
      `${String(current.hour).padStart(2, "0")}:${String(current.minute).padStart(2, "0")}`;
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
