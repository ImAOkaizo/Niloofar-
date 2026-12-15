import { describe, expect, it } from "vitest";
import { normalizeDigits, toPersianDigits } from "./digits.js";
import {
  formatDisplayDate,
  formatDisplayTime,
  isValidTimeZone,
  localDateTimeToUtcIso,
  parseDateInput,
  parseTimeInput,
  resolveDueAt,
  utcIsoToLocalDateTime,
  validateName,
  validatePreMinutes,
  validateReminderId,
} from "./time.js";

describe("digit utilities", () => {
  it("normalizes Persian and Arabic-Indic digits to ASCII", () => {
    expect(normalizeDigits("۱۴۰۵/۰۹/۲۴ - ۱۸:۰۰")).toBe("1405/09/24 - 18:00");
    expect(normalizeDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
  });

  it("formats ASCII digits into Persian digits", () => {
    expect(toPersianDigits("24 Azar 1405 - 18:00")).toBe("۲۴ Azar ۱۴۰۵ - ۱۸:۰۰");
    expect(toPersianDigits(30)).toBe("۳۰");
  });
});

describe("parseDateInput", () => {
  it("parses space, slash, and dash separated Jalali dates", () => {
    expect(parseDateInput("1405 09 24")).toEqual({
      ok: true,
      data: { year: 1405, month: 9, day: 24, calendar: "jalali" },
    });
    expect(parseDateInput("1405/09/24")).toEqual({
      ok: true,
      data: { year: 1405, month: 9, day: 24, calendar: "jalali" },
    });
    expect(parseDateInput("1405-9-24")).toEqual({
      ok: true,
      data: { year: 1405, month: 9, day: 24, calendar: "jalali" },
    });
  });

  it("expands 2-digit Jalali years to 14xx and normalizes Persian digits", () => {
    expect(parseDateInput("05/09/24")).toEqual({
      ok: true,
      data: { year: 1405, month: 9, day: 24, calendar: "jalali" },
    });
    expect(parseDateInput("۰۵/۰۹/۲۴")).toEqual({
      ok: true,
      data: { year: 1405, month: 9, day: 24, calendar: "jalali" },
    });
  });

  it("enforces Jalali month lengths and Esfand leap years", () => {
    expect(parseDateInput("1405/06/31").ok).toBe(true);
    expect(parseDateInput("1405/06/32").ok).toBe(false);
    expect(parseDateInput("1405/07/30").ok).toBe(true);
    expect(parseDateInput("1405/07/31").ok).toBe(false);

    // 1403 and 1399 are Jalali leap years; 1404 and 1405 are common years.
    expect(parseDateInput("1403/12/30").ok).toBe(true);
    expect(parseDateInput("1399/12/30").ok).toBe(true);
    expect(parseDateInput("1404/12/30").ok).toBe(false);
    expect(parseDateInput("1405/12/30").ok).toBe(false);
    expect(parseDateInput("1404/12/29").ok).toBe(true);
  });

  it("validates Gregorian dates when calendar is gregorian", () => {
    expect(parseDateInput("2026-12-15", "gregorian")).toEqual({
      ok: true,
      data: { year: 2026, month: 12, day: 15, calendar: "gregorian" },
    });
    expect(parseDateInput("24/02/29", "gregorian")).toEqual({
      ok: true,
      data: { year: 2024, month: 2, day: 29, calendar: "gregorian" },
    });
    expect(parseDateInput("2026-02-29", "gregorian").ok).toBe(false);
  });

  it("rejects malformed date strings", () => {
    for (const bad of ["", "1405", "405/09/24", "/1405/09/24", "1405/13/01", "1405/00/10"]) {
      const res = parseDateInput(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("err.invalid_date");
      }
    }
  });
});

describe("parseTimeInput", () => {
  it("parses valid 24-hour times including single-digit hours and Persian digits", () => {
    expect(parseTimeInput("18:00")).toEqual({ ok: true, data: { hour: 18, minute: 0 } });
    expect(parseTimeInput("8:05")).toEqual({ ok: true, data: { hour: 8, minute: 5 } });
    expect(parseTimeInput("۱۸:۰۵")).toEqual({ ok: true, data: { hour: 18, minute: 5 } });
    expect(parseTimeInput("00:00")).toEqual({ ok: true, data: { hour: 0, minute: 0 } });
    expect(parseTimeInput("23:59")).toEqual({ ok: true, data: { hour: 23, minute: 59 } });
  });

  it("rejects invalid times", () => {
    for (const bad of ["24:00", "18:60", "18", "8:5", "ab:cd", ""]) {
      const res = parseTimeInput(bad);
      expect(res).toEqual({ ok: false, code: "err.invalid_time" });
    }
  });
});

describe("Jalali <-> UTC conversion", () => {
  it("converts Asia/Tehran Jalali local time to exact UTC ISO and back", () => {
    const date = parseDateInput("1405 09 24");
    const time = parseTimeInput("18:00");
    expect(date.ok && time.ok).toBe(true);
    if (!date.ok || !time.ok) return;

    // 1405-09-24 is 2026-12-15; Asia/Tehran is UTC+03:30 => 14:30Z.
    const utcRes = localDateTimeToUtcIso(date.data, time.data, "Asia/Tehran");
    expect(utcRes).toEqual({ ok: true, data: "2026-12-15T14:30:00.000Z" });

    if (utcRes.ok) {
      expect(utcIsoToLocalDateTime(utcRes.data, "jalali", "Asia/Tehran")).toEqual({
        year: 1405,
        month: 9,
        day: 24,
        hour: 18,
        minute: 0,
        calendar: "jalali",
      });
    }
  });

  it("handles historical Asia/Tehran DST offset accurately", () => {
    const date = parseDateInput("1400/03/15");
    const time = parseTimeInput("12:00");
    expect(date.ok && time.ok).toBe(true);
    if (!date.ok || !time.ok) return;

    // 1400-03-15 is 2021-06-05 when Tehran observed +04:30 DST => 07:30Z.
    const utcRes = localDateTimeToUtcIso(date.data, time.data, "Asia/Tehran");
    expect(utcRes).toEqual({ ok: true, data: "2021-06-05T07:30:00.000Z" });
  });

  it("rejects invalid IANA timezones", () => {
    expect(isValidTimeZone("Asia/Tehran")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    const res = localDateTimeToUtcIso(
      { year: 1405, month: 9, day: 24, calendar: "jalali" },
      { hour: 18, minute: 0 },
      "Mars/Olympus",
    );
    expect(res).toEqual({
      ok: false,
      code: "err.invalid_setting_value",
      params: { key: "tz", value: "Mars/Olympus" },
    });
  });

  it("rejects past or current moments in resolveDueAt", () => {
    const now = new Date("2026-12-15T14:30:00.000Z"); // 1405/09/24 18:00 Tehran
    expect(resolveDueAt("1405 09 24", "17:59", { now })).toEqual({ ok: false, code: "err.past" });
    expect(resolveDueAt("1405 09 24", "18:00", { now })).toEqual({ ok: false, code: "err.past" });
    expect(resolveDueAt("1405 09 24", "18:01", { now })).toEqual({
      ok: true,
      data: "2026-12-15T14:31:00.000Z",
    });
  });
});

describe("field validators & display formatting", () => {
  it("validates reminder name, pre minutes, and IDs", () => {
    expect(validateName("  azmon fizik  ")).toEqual({ ok: true, data: "azmon fizik" });
    expect(validateName("  آزمون فصل ۱  ")).toEqual({ ok: true, data: "آزمون فصل ۱" });
    expect(validateName("   ")).toEqual({ ok: false, code: "err.invalid_name" });
    expect(validateName("a".repeat(101))).toEqual({ ok: false, code: "err.invalid_name" });

    expect(validatePreMinutes("۰")).toEqual({ ok: true, data: 0 });
    expect(validatePreMinutes("1440")).toEqual({ ok: true, data: 1440 });
    expect(validatePreMinutes("-5")).toEqual({ ok: false, code: "err.invalid_pre" });
    expect(validatePreMinutes("1441")).toEqual({ ok: false, code: "err.invalid_pre" });
    expect(validatePreMinutes("12.5")).toEqual({ ok: false, code: "err.invalid_pre" });

    expect(validateReminderId("۱۲")).toEqual({ ok: true, data: 12 });
    expect(validateReminderId("0")).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "0" },
    });
    expect(validateReminderId("abc")).toEqual({
      ok: false,
      code: "err.invalid_id",
      params: { id: "abc" },
    });
  });

  it("formats display dates and times per locale", () => {
    const date = { year: 1405, month: 9, day: 24, calendar: "jalali" as const };
    const time = { hour: 8, minute: 5 };
    expect(formatDisplayDate(date, "fgl")).toBe("24 Azar 1405");
    expect(formatDisplayDate(date, "fa")).toBe("۲۴ آذر ۱۴۰۵");
    expect(formatDisplayTime(time, "en")).toBe("08:05");
    expect(formatDisplayTime(time, "fa")).toBe("۰۸:۰۵");
  });
});
