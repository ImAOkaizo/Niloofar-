import { InMemoryStorage, LocalReminderService } from "@niloofar/core";
import { describe, expect, it } from "vitest";
import { formatHomeDateLine } from "./dates.js";
import { renderFrame, visibleLength } from "./frame.js";
import { buildHomeScreenLines, collectHomeInfo, screenHint, type HomeInfo } from "./home.js";

const info: HomeInfo = {
  locale: "en",
  now: new Date("2026-12-20T11:02:00.000Z"),
  calendar: "jalali",
  tz: "Asia/Tehran",
  pendingCount: 2,
  next: { name: "azmon fizik", when: "18:00" },
};

describe("home screen", () => {
  it("shows the wordmark, counts and the next reminder", () => {
    const text = buildHomeScreenLines(info, false).join("\n");
    expect(text).toContain("N I L O O F A R");
    expect(text).toContain("2 pending");
    expect(text).toContain("azmon fizik");
    expect(text).toContain("29 Azar 1405");
  });

  it("uses only printable ASCII in ascii mode and still frames evenly", () => {
    const lines = buildHomeScreenLines(info, true);
    for (const line of lines) {
      expect(/^[\x20-\x7e]*$/.test(line), line).toBe(true);
    }
    for (const ascii of [true, false]) {
      const rows = renderFrame({
        title: "Home",
        lines: buildHomeScreenLines(info, ascii),
        hint: screenHint("home", ascii),
        ascii,
        color: false,
      });
      expect(new Set(rows.map(visibleLength)).size).toBe(1);
    }
  });

  it("shows a question mark when the server was unreachable", () => {
    const offline = buildHomeScreenLines({ ...info, pendingCount: null, next: null }, false);
    expect(offline.join("\n")).toContain("?");
  });

  it("formats the weekday, Jalali date and time in Finglish", () => {
    const line = formatHomeDateLine(info.now, "jalali", "Asia/Tehran", "fgl", " · ");
    expect(line).toContain("Yekshanbeh");
    expect(line).toContain("29 Azar 1405");
  });

  it("collects the pending count and the soonest reminder", async () => {
    const clock = { now: () => new Date("2026-12-20T09:00:00.000Z") };
    const storage = new InMemoryStorage();
    await storage.setSetting("calendar", "gregorian");
    await storage.setSetting("tz", "UTC");
    const service = new LocalReminderService(storage, clock);
    await service.create({ name: "later", dueAt: "2026-12-22T10:00:00.000Z" });
    await service.create({ name: "soon", dueAt: "2026-12-20T18:00:00.000Z" });

    const collected = await collectHomeInfo({ service, storage, locale: "en", now: clock.now() });
    expect(collected.pendingCount).toBe(2);
    expect(collected.next?.name).toBe("soon");
    expect(collected.next?.when).toContain("18");
  });

  it("shows the open todo line only when open lists exist", () => {
    const withTodo = buildHomeScreenLines(
      { ...info, todoSummary: { openLists: 2, doneTasks: 1, totalTasks: 5 } },
      true,
    ).join("\n");
    expect(withTodo).toContain("todo: 2 open lists - 1/5 done");

    const noOpen = buildHomeScreenLines(
      { ...info, todoSummary: { openLists: 0, doneTasks: 0, totalTasks: 0 } },
      true,
    ).join("\n");
    expect(noOpen).not.toContain("todo:");
  });
});
