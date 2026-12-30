import { describe, expect, it } from "vitest";
import { calendarDays, endOfMonth, parseDateInput, shiftMonths, type DateContext } from "./dates";

const read = (typed: string, more: Partial<DateContext> = {}) => parseDateInput(typed, { today: "2026-12-30", ...more });

describe("date typed in a field", () => {
  it("reads the usual ways to write a date", () => {
    for (const t of ["05/12/2026", "5/12/2026", "5/12/26", "5.12.26", "5-12-2026", "5 12 26", "051226", "05122026", "5/12", "0512", "5", "05", "5 déc", "5 décembre 2026", "2026-12-05", " 5/12 "]) expect(read(t), t).toBe("2026-12-05");
    expect(read("1er août")).toBe("2026-08-01");
  });
  it("reads words and shifts", () => {
    expect([read("auj"), read("aujourd'hui"), read("Aujourd’hui"), read("hier"), read("demain")]).toEqual(["2026-12-30", "2026-12-30", "2026-12-30", "2026-12-29", "2026-12-31"]);
    expect([read("+30"), read("-7"), read("+2 mois"), read("+30 j")]).toEqual(["2027-01-29", "2026-12-23", "2027-02-28", "2027-01-29"]);
    expect(read("+30", { after: "2026-11-01" })).toBe("2026-12-01");
  });
  it("keeps the month and the year of the field for what isn't typed", () => {
    expect(read("5", { current: "2025-03-20" })).toBe("2025-03-05");
    expect(read("5/4", { current: "2025-03-20" })).toBe("2025-04-05");
  });
  it("takes a due date after the document", () => {
    expect(read("15/1", { after: "2026-12-30" })).toBe("2027-01-15");
    expect(read("15", { after: "2026-12-30" })).toBe("2027-01-15");
    expect(read("31/12", { after: "2026-12-30" })).toBe("2026-12-31");
    expect(read("15/1/2026", { after: "2026-12-30" })).toBe("2026-01-15"); // typed in full: as typed
  });
  it("takes the last date gone by when the future is refused", () => {
    expect(read("31/12", { max: "2026-12-30" })).toBe("2025-12-31");
    expect(read("5/3/85", { max: "2026-12-30" })).toBe("1985-03-05");
    expect(read("5/3/40", { max: "2026-12-30" })).toBe("1940-03-05");
    expect(read("5/3/40")).toBe("2040-03-05");
  });
  it("refuses what isn't a date", () => {
    for (const t of ["", "abc", "31/02", "32/1", "5/13", "0", "123", "5 jui", "29/02/2026", "5/12/1", "5/12/0026"]) expect(read(t), t).toBeNull();
    expect(read("29/02/2028")).toBe("2028-02-29");
  });
});

describe("calendar", () => {
  it("starts on a Monday and always has six weeks", () => {
    for (const m of ["2026-12", "2026-02", "2027-02", "2026-06"]) {
      const days = calendarDays(m);
      expect(days).toHaveLength(42);
      expect(new Date(`${days[0]}T00:00:00Z`).getUTCDay()).toBe(1);
      expect(days.filter((d) => d.startsWith(m))).toContain(`${m}-28`);
      expect(days).toContain(`${m}-01`);
    }
  });
  it("moves by months without skipping one", () => {
    expect([shiftMonths("2026-01-31", 1), shiftMonths("2026-12-15", 1), shiftMonths("2026-01-15", -1), endOfMonth("2028-02-10")]).toEqual(["2026-02-28", "2027-01-15", "2025-12-15", "2028-02-29"]);
  });
});
