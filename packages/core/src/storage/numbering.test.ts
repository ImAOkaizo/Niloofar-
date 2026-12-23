import { describe, expect, it } from "vitest";
import { InMemoryStorage } from "./memory.js";

const NOW = "2026-12-20T09:00:00.000Z";

describe("InMemoryStorage numbering and cleanup", () => {
  it("keeps numbers stable while reminders exist and restarts at 1 when none remain", async () => {
    const storage = new InMemoryStorage();
    await storage.createReminder({ name: "a", dueAt: "2026-12-25T10:00:00.000Z" }, NOW);
    await storage.createReminder({ name: "b", dueAt: "2026-12-26T10:00:00.000Z" }, NOW);

    expect(await storage.deleteReminder(1)).toBe(true);
    const third = await storage.createReminder(
      { name: "c", dueAt: "2026-12-27T10:00:00.000Z" },
      NOW,
    );
    expect(third.id).toBe(3);

    expect(await storage.deleteReminder(2)).toBe(true);
    expect(await storage.deleteReminder(3)).toBe(true);
    const next = await storage.createReminder(
      { name: "d", dueAt: "2026-12-28T10:00:00.000Z" },
      NOW,
    );
    expect(next.id).toBe(1);
  });

  it("restarts numbering at 1 after deleteAllReminders", async () => {
    const storage = new InMemoryStorage();
    await storage.createReminder({ name: "a", dueAt: "2026-12-25T10:00:00.000Z" }, NOW);
    await storage.createReminder({ name: "b", dueAt: "2026-12-26T10:00:00.000Z" }, NOW);
    expect(await storage.deleteAllReminders()).toBe(2);

    const next = await storage.createReminder(
      { name: "c", dueAt: "2026-12-27T10:00:00.000Z" },
      NOW,
    );
    expect(next.id).toBe(1);
  });

  it("deleteRemindersDueBefore removes only old reminders and their deliveries", async () => {
    const storage = new InMemoryStorage();
    await storage.createReminder({ name: "old", dueAt: "2026-12-01T10:00:00.000Z" }, NOW);
    await storage.createReminder({ name: "recent", dueAt: "2026-12-19T10:00:00.000Z" }, NOW);
    await storage.createReminder({ name: "future", dueAt: "2026-12-30T10:00:00.000Z" }, NOW);
    for (const reminderId of [1, 2]) {
      await storage.recordDelivery({
        reminderId,
        kind: "due",
        channel: "telegram",
        deliveredAt: NOW,
      });
    }

    expect(await storage.deleteRemindersDueBefore("2026-12-13T09:00:00.000Z")).toBe(1);
    expect((await storage.listReminders()).map((item) => item.id)).toEqual([2, 3]);
    expect(await storage.hasDelivery(1, "due", "telegram")).toBe(false);
    expect(await storage.hasDelivery(2, "due", "telegram")).toBe(true);
  });

  it("restarts numbering when cleanup empties the table", async () => {
    const storage = new InMemoryStorage();
    await storage.createReminder({ name: "old", dueAt: "2026-12-01T10:00:00.000Z" }, NOW);
    expect(await storage.deleteRemindersDueBefore("2026-12-13T09:00:00.000Z")).toBe(1);

    const next = await storage.createReminder(
      { name: "new", dueAt: "2026-12-30T10:00:00.000Z" },
      NOW,
    );
    expect(next.id).toBe(1);
  });

  it("restarts todo list numbering when empty and never reuses deleted task numbers", async () => {
    const storage = new InMemoryStorage();
    const first = await storage.createTodoList({ name: "a", tasks: ["t1", "t2"] }, NOW);
    expect(first.id).toBe(1);
    expect(first.items.map((item) => item.id)).toEqual([1, 2]);

    const afterRemove = await storage.updateTodoList(1, { removeItemIds: [2] }, NOW);
    expect(afterRemove?.items.map((item) => item.id)).toEqual([1]);

    const afterAdd = await storage.updateTodoList(1, { addTasks: ["t3"] }, NOW);
    expect(afterAdd?.items.map((item) => item.id)).toEqual([1, 3]);

    expect(await storage.deleteTodoList(1)).toBe(true);
    const restarted = await storage.createTodoList({ name: "b", tasks: ["x"] }, NOW);
    expect(restarted.id).toBe(1);
    expect(restarted.items.map((item) => item.id)).toEqual([1]);
  });

  it("deletes only completed todo lists older than cutoff and restarts when empty", async () => {
    const storage = new InMemoryStorage();
    await storage.createTodoList({ name: "old-done", tasks: ["a"] }, NOW);
    await storage.setTodoItemDone(1, 1, true, "2026-12-01T10:00:00.000Z", NOW);
    await storage.createTodoList({ name: "recent-done", tasks: ["b"] }, NOW);
    await storage.setTodoItemDone(2, 1, true, "2026-12-19T10:00:00.000Z", NOW);
    await storage.createTodoList({ name: "open", tasks: ["c"] }, NOW);

    expect(await storage.deleteCompletedTodoListsBefore("2026-12-13T09:00:00.000Z")).toBe(1);
    expect((await storage.listTodoLists()).map((list) => list.id)).toEqual([2, 3]);

    expect(await storage.deleteAllTodoLists()).toBe(2);
    const next = await storage.createTodoList({ name: "fresh" }, NOW);
    expect(next.id).toBe(1);
  });
});
