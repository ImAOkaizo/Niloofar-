import { describe, expect, it } from "vitest";
import { formatHomeDateText, homeShortDate } from "./homeDate.js";

const NOW = new Date("2026-12-20T11:02:00.000Z");

describe("home date text", () => {
  it("formats a Jalali date with Finglish names", () => {
    const text = formatHomeDateText(NOW, "jalali", "Asia/Tehran", "fgl", " · ");
    expect(text).toContain("Yekshanbeh");
    expect(text).toContain("29 Azar 1405");
    expect(text).toContain("14:32");
  });

  it("formats a Jalali date in Persian with Persian digits", () => {
    const text = formatHomeDateText(NOW, "jalali", "Asia/Tehran", "fa", " · ");
    expect(text).toContain("۲۹ آذر ۱۴۰۵");
    expect(text).toContain("۱۴:۳۲");
  });

  it("formats a Gregorian date in English", () => {
    const text = formatHomeDateText(NOW, "gregorian", "UTC", "en", " · ");
    expect(text).toContain("Sunday");
    expect(text).toContain("20 Dec 2026");
    expect(text).toContain("11:02");
  });

  it("formats a short date per locale", () => {
    expect(homeShortDate({ month: 9, day: 29 }, "jalali", "fgl")).toBe("29 Azar");
    expect(homeShortDate({ month: 9, day: 29 }, "jalali", "fa")).toBe("۲۹ آذر");
  });
});
