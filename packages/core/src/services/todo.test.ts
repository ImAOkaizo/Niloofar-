import { describe, expect, it } from "vitest";
import { InMemoryStorage } from "../storage/memory.js";
import {
  LocalTodoService,
  MAX_TODO_TASK_LENGTH,
  MAX_TODO_TASKS_PER_LIST,
  isoDateToCalendarDate,
  resolveTodoDueDate,
  splitTodoTasksInput,
  summarizeOpenTodos,
} from "./todo.js";

function createHarness(initialIso = "2026-12-20T09:00:00.000Z") {
  let currentIso = initialIso;
  const storage = new InMemoryStorage();
  const clock = { now: () => new Date(currentIso) };
  const service = new LocalTodoService(storage, clock);
  return {
    storage,
    service,
    setNow: (iso: string) => {
      currentIso = iso;
    },
  };
}

describe("todo helpers", () => {
  it("splits tasks by # and newline while dropping empty pieces and keeping Persian digits", () => {
    expect(splitTodoTasksInput("berenj # rob\n# \n۲ کیلو سیب  # ")).toEqual([
      "berenj",
      "rob",
      "۲ کیلو سیب",
    ]);
  });

  it("converts Jalali 1405 10 05 to 2026-12-26 and round-trips back", () => {
    const resolved = resolveTodoDueDate("1405 10 05", "jalali");
    expect(resolved).toEqual({ ok: true, data: "2026-12-26" });
    if (resolved.ok && resolved.data !== null) {
      expect(isoDateToCalendarDate(resolved.data, "jalali")).toEqual({
        year: 1405,
        month: 10,
        day: 5,
        calendar: "jalali",
      });
      expect(isoDateToCalendarDate(resolved.data, "gregorian")).toEqual({
        year: 2026,
        month: 12,
        day: 26,
        calendar: "gregorian",
      });
    }
  });

  it("supports clearing the due date with none", () => {
    expect(resolveTodoDueDate("none", "jalali")).toEqual({ ok: true, data: null });
    expect(resolveTodoDueDate("NONE", "gregorian")).toEqual({ ok: true, data: null });
  });

  it("summarizes only open todo lists", async () => {
    const { service } = createHarness();
    await service.create({ name: "open-1", tasks: ["a", "b", "c"] });
    await service.setItemDone(1, 1, true);
    await service.create({ name: "done-list", tasks: ["x"] });
    await service.setItemDone(2, 1, true);
    await service.create({ name: "open-2", tasks: ["m", "n"] });

    const lists = await service.list();
    expect(lists.ok).toBe(true);
    if (lists.ok) {
      expect(summarizeOpenTodos(lists.data)).toEqual({
        openLists: 2,
        doneTasks: 1,
        totalTasks: 5,
      });
    }
  });
});

describe("LocalTodoService", () => {
  it("allows creating an empty list with completedAt = null and keeps Persian digits", async () => {
    const { service } = createHarness();
    const created = await service.create({
      name: "خرید ۲",
      dueDate: "2026-12-26",
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.data.id).toBe(1);
      expect(created.data.name).toBe("خرید ۲");
      expect(created.data.dueDate).toBe("2026-12-26");
      expect(created.data.completedAt).toBeNull();
      expect(created.data.items).toEqual([]);
    }
  });

  it("preserves Persian digits in task text and supports clearing dueDate", async () => {
    const { service } = createHarness();
    await service.create({ name: "kharid", dueDate: "2026-12-26", tasks: ["۳ عدد نان"] });
    const updated = await service.update(1, { dueDate: null });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.dueDate).toBeNull();
      expect(updated.data.items[0]?.text).toBe("۳ عدد نان");
    }
  });

  it("updates completedAt across set/unset/add/remove according to completion rules", async () => {
    const { service, setNow } = createHarness("2026-12-20T10:00:00.000Z");
    await service.create({ name: "tasks", tasks: ["a", "b"] });

    // Ticking first task leaves list open.
    const step1 = await service.setItemDone(1, 1, true);
    expect(step1.ok && step1.data.completedAt).toBeNull();

    // Ticking last remaining task sets completedAt.
    setNow("2026-12-20T11:00:00.000Z");
    const step2 = await service.setItemDone(1, 2, true);
    expect(step2.ok && step2.data.completedAt).toBe("2026-12-20T11:00:00.000Z");

    // Adding a task clears completedAt.
    setNow("2026-12-20T12:00:00.000Z");
    const step3 = await service.update(1, { addTasks: ["c"] });
    expect(step3.ok && step3.data.completedAt).toBeNull();
    expect(step3.ok && step3.data.items.map((item) => item.id)).toEqual([1, 2, 3]);

    // Removing the last unticked task (while ticked ones remain) sets completedAt.
    setNow("2026-12-20T13:00:00.000Z");
    const step4 = await service.update(1, { removeItemIds: [3] });
    expect(step4.ok && step4.data.completedAt).toBe("2026-12-20T13:00:00.000Z");

    // Unticking a task clears completedAt.
    const step5 = await service.setItemDone(1, 1, false);
    expect(step5.ok && step5.data.completedAt).toBeNull();

    // Removing all remaining tasks leaves completedAt = null.
    const step6 = await service.update(1, { removeItemIds: [1, 2] });
    expect(step6.ok && step6.data.items).toEqual([]);
    expect(step6.ok && step6.data.completedAt).toBeNull();
  });

  it("enforces the 50-task limit and the 100-character task length limit", async () => {
    const { service } = createHarness();
    const fifty = Array.from({ length: MAX_TODO_TASKS_PER_LIST }, (_, i) => `t${String(i + 1)}`);
    const fiftyOne = [...fifty, "extra"];

    const tooMany = await service.create({ name: "big", tasks: fiftyOne });
    expect(tooMany).toEqual({
      ok: false,
      code: "err.too_many_tasks",
      params: { max: MAX_TODO_TASKS_PER_LIST },
    });

    const created = await service.create({ name: "full", tasks: fifty });
    expect(created.ok).toBe(true);
    const addOverflow = await service.update(1, { addTasks: ["overflow"] });
    expect(addOverflow).toEqual({
      ok: false,
      code: "err.too_many_tasks",
      params: { max: MAX_TODO_TASKS_PER_LIST },
    });

    const tooLong = "x".repeat(MAX_TODO_TASK_LENGTH + 1);
    expect(await service.create({ name: "len", tasks: [tooLong] })).toEqual({
      ok: false,
      code: "err.invalid_task",
    });
  });

  it("returns todo-specific not found codes and invalid_id params", async () => {
    const { service } = createHarness();
    expect(await service.get(0)).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "0" },
    });
    expect(await service.get(9)).toEqual({
      ok: false,
      code: "err.todo_not_found",
      params: { id: 9 },
    });

    await service.create({ name: "list", tasks: ["one"] });
    expect(await service.setItemDone(1, 0, true)).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "0" },
    });
    expect(await service.setItemDone(1, 9, true)).toEqual({
      ok: false,
      code: "err.task_not_found",
      params: { listId: 1, taskId: 9 },
    });
  });
});
