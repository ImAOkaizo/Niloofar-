import { describe, expect, it } from "vitest";
import type { Clock } from "../ports.js";
import { InMemoryStorage } from "../storage/memory.js";
import {
  LocalReminderService,
  resolveCreateReminderInput,
  resolveEditReminderPatch,
} from "./reminder.js";

class FakeClock implements Clock {
  private currentMs: number;

  constructor(iso: string) {
    this.currentMs = Date.parse(iso);
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  advanceMinutes(minutes: number): void {
    this.currentMs += minutes * 60_000;
  }
}

function makeHarness(nowIso = "2026-12-15T10:00:00.000Z") {
  const storage = new InMemoryStorage();
  const clock = new FakeClock(nowIso);
  const service = new LocalReminderService(storage, clock);
  return { storage, clock, service };
}

describe("LocalReminderService with InMemoryStorage", () => {
  it("creates, retrieves, and lists reminders sorted by due time ascending", async () => {
    const { service } = makeHarness("2026-12-15T10:00:00.000Z");

    const later = await service.create({
      name: "  evening study  ",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 15,
    });
    const earlier = await service.create({
      name: "lunch call",
      dueAt: "2026-12-15T11:00:00.000Z",
    });

    expect(later).toEqual({
      ok: true,
      data: {
        id: 1,
        name: "evening study",
        dueAt: "2026-12-15T14:30:00.000Z",
        leadMin: 15,
        createdAt: "2026-12-15T10:00:00.000Z",
        updatedAt: "2026-12-15T10:00:00.000Z",
      },
    });
    expect(earlier.ok).toBe(true);

    const listRes = await service.list();
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.data.map((r) => r.id)).toEqual([2, 1]);
    }

    const getRes = await service.get(1);
    expect(getRes.ok).toBe(true);
    if (getRes.ok) {
      expect(getRes.data.name).toBe("evening study");
    }
  });

  it("hides past reminders from list() while keeping them in storage for delivery checks", async () => {
    const { service, storage, clock } = makeHarness("2026-12-15T10:00:00.000Z");

    await service.create({ name: "soon", dueAt: "2026-12-15T10:15:00.000Z" });
    await service.create({ name: "later", dueAt: "2026-12-15T12:00:00.000Z" });

    clock.advanceMinutes(15); // 10:15:00 -> "soon" is now due/past
    const listAtDue = await service.list();
    expect(listAtDue.ok).toBe(true);
    if (listAtDue.ok) {
      expect(listAtDue.data.map((r) => r.name)).toEqual(["later"]);
    }

    clock.advanceMinutes(30); // 10:45:00 -> still hidden from /list, still in storage
    const listAfter = await service.list();
    expect(listAfter.ok && listAfter.data.map((r) => r.name)).toEqual(["later"]);
    expect((await storage.listReminders()).map((r) => r.name)).toEqual(["soon", "later"]);
  });

  it("keeps IDs stable while reminders exist and restarts at #1 once all are deleted", async () => {
    const { service } = makeHarness();

    const r1 = await service.create({ name: "one", dueAt: "2026-12-15T11:00:00.000Z" });
    const r2 = await service.create({ name: "two", dueAt: "2026-12-15T12:00:00.000Z" });
    expect(r1.ok && r1.data.id).toBe(1);
    expect(r2.ok && r2.data.id).toBe(2);

    expect(await service.delete(1)).toEqual({ ok: true, data: undefined });
    const r3 = await service.create({ name: "three", dueAt: "2026-12-15T13:00:00.000Z" });
    expect(r3.ok && r3.data.id).toBe(3);

    expect(await service.deleteAll()).toEqual({ ok: true, data: 2 });
    expect(await service.list()).toEqual({ ok: true, data: [] });

    const r4 = await service.create({ name: "four", dueAt: "2026-12-15T14:00:00.000Z" });
    expect(r4.ok && r4.data.id).toBe(1);
  });

  it("updates only the fields present in patch and leaves others untouched", async () => {
    const { service, clock } = makeHarness("2026-12-15T10:00:00.000Z");
    await service.create({
      name: "azmon fizik",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 30,
    });

    clock.advanceMinutes(5);
    const nameOnly = await service.update(1, { name: "azmon riazi" });
    expect(nameOnly).toEqual({
      ok: true,
      data: {
        id: 1,
        name: "azmon riazi",
        dueAt: "2026-12-15T14:30:00.000Z",
        leadMin: 30,
        createdAt: "2026-12-15T10:00:00.000Z",
        updatedAt: "2026-12-15T10:05:00.000Z",
      },
    });

    const leadNull = await service.update(1, { leadMin: null });
    expect(leadNull.ok && leadNull.data.leadMin).toBeNull();
    expect(leadNull.ok && leadNull.data.name).toBe("azmon riazi");
    expect(leadNull.ok && leadNull.data.dueAt).toBe("2026-12-15T14:30:00.000Z");
  });

  it("clears deliveries on dueAt or leadMin edit, but preserves them on name-only edit", async () => {
    const { service, storage } = makeHarness("2026-12-15T10:00:00.000Z");
    await service.create({
      name: "physics",
      dueAt: "2026-12-15T14:30:00.000Z",
      leadMin: 30,
    });

    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:00:00.000Z",
    });

    await service.update(1, { name: "physics final" });
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(true);

    await service.update(1, { dueAt: "2026-12-15T15:30:00.000Z" });
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);

    await storage.recordDelivery({
      reminderId: 1,
      kind: "pre",
      channel: "windows",
      deliveredAt: "2026-12-15T15:00:00.000Z",
    });

    await service.update(1, { leadMin: 15 });
    expect(await storage.hasDelivery(1, "pre", "windows")).toBe(false);
  });

  it("removes delivery records when deleting a reminder", async () => {
    const { service, storage } = makeHarness("2026-12-15T10:00:00.000Z");
    await service.create({ name: "call", dueAt: "2026-12-15T14:30:00.000Z" });
    await storage.recordDelivery({
      reminderId: 1,
      kind: "due",
      channel: "telegram",
      deliveredAt: "2026-12-15T14:30:00.000Z",
    });

    expect(await service.delete(1)).toEqual({ ok: true, data: undefined });
    expect(await storage.hasDelivery(1, "due", "telegram")).toBe(false);
  });

  it("rejects past moments on create and update", async () => {
    const { service } = makeHarness("2026-12-15T10:00:00.000Z");

    expect(await service.create({ name: "late", dueAt: "2026-12-15T09:59:00.000Z" })).toEqual({
      ok: false,
      code: "err.past",
    });
    expect(await service.create({ name: "now", dueAt: "2026-12-15T10:00:00.000Z" })).toEqual({
      ok: false,
      code: "err.past",
    });

    await service.create({ name: "future", dueAt: "2026-12-15T11:00:00.000Z" });
    expect(await service.update(1, { dueAt: "2026-12-15T09:00:00.000Z" })).toEqual({
      ok: false,
      code: "err.past",
    });
  });

  it("returns err.not_found for unknown IDs and validates name and leadMin", async () => {
    const { service } = makeHarness("2026-12-15T10:00:00.000Z");

    expect(await service.get(99)).toEqual({ ok: false, code: "err.not_found", params: { id: 99 } });
    expect(await service.update(99, { name: "x" })).toEqual({
      ok: false,
      code: "err.not_found",
      params: { id: 99 },
    });
    expect(await service.delete(99)).toEqual({
      ok: false,
      code: "err.not_found",
      params: { id: 99 },
    });

    expect(await service.create({ name: "  ", dueAt: "2026-12-15T11:00:00.000Z" })).toEqual({
      ok: false,
      code: "err.invalid_name",
    });
    expect(
      await service.create({ name: "a".repeat(101), dueAt: "2026-12-15T11:00:00.000Z" }),
    ).toEqual({ ok: false, code: "err.invalid_name" });
    expect(
      await service.create({ name: "ok", dueAt: "2026-12-15T11:00:00.000Z", leadMin: 1441 }),
    ).toEqual({ ok: false, code: "err.invalid_pre" });
    expect(
      await service.create({ name: "ok", dueAt: "2026-12-15T11:00:00.000Z", leadMin: -1 }),
    ).toEqual({ ok: false, code: "err.invalid_pre" });
  });

  it("resolves Jalali flags for create and single-field edit via M2 utilities", async () => {
    const { service, clock } = makeHarness("2026-12-15T10:00:00.000Z"); // 1405/09/24 13:30 Tehran
    const createInput = resolveCreateReminderInput(
      { name: "azmon fizik", date: "1405 09 24", time: "18:00", pre: "15" },
      { calendar: "jalali", tz: "Asia/Tehran", now: clock.now() },
    );
    expect(createInput.ok).toBe(true);
    if (!createInput.ok) return;

    const created = await service.create(createInput.data);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.dueAt).toBe("2026-12-15T14:30:00.000Z");

    // Edit only time (18:00 -> 19:00); Jalali date 1405/09/24 stays preserved.
    const editPatch = resolveEditReminderPatch(
      created.data,
      { time: "19:00" },
      { calendar: "jalali", tz: "Asia/Tehran", now: clock.now() },
    );
    expect(editPatch).toEqual({ ok: true, data: { dueAt: "2026-12-15T15:30:00.000Z" } });
    if (!editPatch.ok) return;

    const updated = await service.update(created.data.id, editPatch.data);
    expect(updated.ok && updated.data.dueAt).toBe("2026-12-15T15:30:00.000Z");
    expect(updated.ok && updated.data.name).toBe("azmon fizik");
    expect(updated.ok && updated.data.leadMin).toBe(15);
  });
});
