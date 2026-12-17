import { describe, expect, it } from "vitest";
import type { Clock } from "../ports.js";
import { InMemoryStorage } from "../storage/memory.js";
import {
  acknowledgeDeliveries,
  findDueNotifications,
  formatDueNotificationText,
  formatMissedGroupText,
} from "./notifications.js";
import { LocalReminderService } from "./reminder.js";

class FakeClock implements Clock {
  private ms: number;

  constructor(iso: string) {
    this.ms = Date.parse(iso);
  }

  now(): Date {
    return new Date(this.ms);
  }

  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }

  advanceHours(hours: number): void {
    this.ms += hours * 60 * 60_000;
  }
}

describe("Notification scheduling & delivery logic", () => {
  it("triggers pre and due notifications for a 2-minute-ahead reminder without duplicates", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-15T10:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    await service.create({
      name: "Tea break",
      dueAt: "2026-12-15T10:02:00.000Z",
      leadMin: 1,
    });

    // At 10:00 -> neither pre (10:01) nor due (10:02) is due.
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // At 10:01 -> pre is due.
    clock.advanceMinutes(1);
    const preDue = await findDueNotifications(storage, clock, "telegram");
    expect(preDue).toHaveLength(1);
    expect(preDue[0]?.kind).toBe("pre");
    expect(preDue[0]?.missed24h).toBe(false);

    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "pre", channel: "telegram" },
    ]);
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // At 10:02 -> only due fires on telegram; windows still has pre+due since not acked on windows.
    clock.advanceMinutes(1);
    const dueTg = await findDueNotifications(storage, clock, "telegram");
    expect(dueTg.map((item) => item.kind)).toEqual(["due"]);

    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "due", channel: "telegram" },
    ]);
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);
  });

  it("skips pre notification when lead is 0 or when pre moment was already past on creation", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-15T10:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    // #1 has lead=0 -> only due.
    await service.create({
      name: "Zero lead",
      dueAt: "2026-12-15T10:05:00.000Z",
      leadMin: 0,
    });

    // #2 is 10m away with global pre=30 -> pre (09:40) <= createdAt (10:00) -> skip pre.
    await service.create({
      name: "Short notice",
      dueAt: "2026-12-15T10:10:00.000Z",
    });

    clock.advanceMinutes(1); // 10:01
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    clock.advanceMinutes(9); // 10:10
    const due = await findDueNotifications(storage, clock, "telegram");
    expect(due.map((item) => `${String(item.reminderId)}:${item.kind}`)).toEqual([
      "1:due",
      "2:due",
    ]);
  });

  it("resets deliveries when dueAt or leadMin changes, but keeps them when only name changes", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-15T10:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    await service.create({
      name: "Physics",
      dueAt: "2026-12-15T11:00:00.000Z",
      leadMin: 30,
    });

    clock.advanceMinutes(30); // 10:30 -> pre fires
    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "pre", channel: "telegram" },
    ]);
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // Name-only edit keeps delivery state intact.
    await service.update(1, { name: "Physics exam" });
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);

    // Pre edit clears deliveries so the new pre can fire.
    await service.update(1, { leadMin: 20 }); // pre = 10:40
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);
    clock.advanceMinutes(10); // 10:40
    const afterPreEdit = await findDueNotifications(storage, clock, "telegram");
    expect(afterPreEdit.map((item) => item.kind)).toEqual(["pre"]);
    await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "pre", channel: "telegram" },
    ]);

    // Date/time edit clears deliveries again.
    await service.update(1, { dueAt: "2026-12-15T12:00:00.000Z" }); // pre = 11:40
    expect(await storage.hasDelivery(1, "pre", "telegram")).toBe(false);
    clock.advanceMinutes(60); // 11:40
    const afterDueEdit = await findDueNotifications(storage, clock, "telegram");
    expect(afterDueEdit.map((item) => item.kind)).toEqual(["pre"]);
  });

  it("marks >24h late moments as missed and respects channels setting", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const service = new LocalReminderService(storage, clock);

    await service.create({
      name: "Submit form",
      dueAt: "2026-12-10T10:00:00.000Z", // 13:30 Asia/Tehran
      leadMin: 15, // 09:45 -> 13:15 Asia/Tehran
    });

    clock.advanceHours(26); // 2026-12-11T11:00:00.000Z -> >24h late for both pre and due
    const dueTg = await findDueNotifications(storage, clock, "telegram");
    expect(dueTg).toHaveLength(2);
    expect(dueTg.every((item) => item.missed24h)).toBe(true);

    const dueItem = dueTg[1];
    expect(dueItem).toBeDefined();
    if (dueItem === undefined) return;
    const faMissedDue = formatDueNotificationText(dueItem, {
      locale: "fa",
      calendar: "jalali",
      tz: "Asia/Tehran",
    });
    expect(faMissedDue).toContain("یادآوری از دست رفته: Submit form");
    expect(faMissedDue).toContain("۱۳:۳۰");

    expect(formatMissedGroupText(3, "fgl")).toBe("3 yaadavari-ye ja-moonde dari.");

    // Disabling telegram in channels returns empty for telegram but leaves windows active.
    await storage.setSetting("channels", "windows");
    expect(await findDueNotifications(storage, clock, "telegram")).toEqual([]);
    expect(await findDueNotifications(storage, clock, "windows")).toHaveLength(2);
  });

  it("ignores acknowledgements for deleted/unknown reminders and deduplicates items", async () => {
    const storage = new InMemoryStorage();
    const clock = new FakeClock("2026-12-10T09:00:00.000Z");
    const service = new LocalReminderService(storage, clock);
    await service.create({ name: "Active", dueAt: "2026-12-10T10:00:00.000Z" });

    const count = await acknowledgeDeliveries(storage, clock, [
      { reminderId: 1, kind: "due", channel: "windows" },
      { reminderId: 1, kind: "due", channel: "windows" },
      { reminderId: 999, kind: "due", channel: "windows" },
    ]);
    expect(count).toBe(1);
    expect(await storage.hasDelivery(1, "due", "windows")).toBe(true);
    expect(await storage.hasDelivery(999, "due", "windows")).toBe(false);
  });
});
