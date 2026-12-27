import { describe, expect, it } from "vitest";
import { radarWeeks, shiftDate, sortSignals, type RadarSignal } from "./radar";

describe("radar", () => {
  it("puts money in the week it is due, and what is late apart", () => {
    const r = radarWeeks([
      { date: "2026-12-26", direction: "in", amount: 1 },
      { date: "2026-12-27", direction: "in", amount: 10 },
      { date: "2027-01-02", direction: "out", amount: 20 },
      { date: "2027-01-03", direction: "in", amount: 40 },
      { date: "2027-02-07", direction: "in", amount: 80 }, // beyond the six weeks
    ], "2026-12-27");
    expect(r.late).toEqual({ in: 1, out: 0 });
    expect(r.weeks).toHaveLength(6);
    expect(r.weeks[0]).toEqual({ from: "2026-12-27", to: "2027-01-02", in: 10, out: 20 });
    expect(r.weeks[1].in).toBe(40);
    expect(r.weeks.reduce((s, w) => s + w.in, 0)).toBe(50);
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("shows what needs action first, then the nearest date, then the largest amount", () => {
    const s = (id: string, level: RadarSignal["level"], more: Partial<RadarSignal> = {}): RadarSignal => ({ id, level, area: "money", title: id, ...more });
    expect(sortSignals([s("a", "ok"), s("b", "watch"), s("c", "act", { amount: 5 }), s("d", "act", { amount: 9 }), s("e", "act", { due: "2027-01-01" })]).map((x) => x.id)).toEqual(["e", "d", "c", "b", "a"]);
  });
});
