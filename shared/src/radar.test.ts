import { describe, expect, it } from "vitest";
import { backMonths, briefing, changeOf, figuresOf, lastMonths, MAX_FIGURES, movers, RADAR_VIEWS, radarRange, radarWeeks, shiftDate, sortSignals, type RadarFigure, type RadarSignal } from "./radar";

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

describe("figures", () => {
  it("compares periods of the same progress", () => {
    expect(radarRange("30d", "previous", "2026-12-30")).toMatchObject({ from: "2026-12-01", before: { from: "2026-11-01", to: "2026-11-30" } });
    expect(radarRange("month", "previous", "2026-03-31")).toMatchObject({ from: "2026-03-01", before: { from: "2026-02-01", to: "2026-02-28" } });
    expect(radarRange("quarter", "previous", "2026-02-10")).toMatchObject({ from: "2026-01-01", before: { from: "2025-10-01", to: "2025-11-10" } });
    expect(radarRange("month", "year", "2028-02-29")).toMatchObject({ before: { from: "2027-02-01", to: "2027-02-28" } });
    expect(radarRange("year", "previous", "2026-06-15")).toMatchObject({ from: "2026-01-01", before: { from: "2025-01-01", to: "2025-06-15" } });
    expect(backMonths("2026-12-01", -1)).toBe("2027-01-01");
    expect(lastMonths([{ month: "2026-01", value: 5 }], "2026-02-03").slice(-3)).toEqual([{ month: "2025-12", value: 0 }, { month: "2026-01", value: 5 }, { month: "2026-02", value: 0 }]);
  });
  it("says nothing of a change without a past, and ranks moves whichever way they go", () => {
    expect([changeOf(150, 100), changeOf(5, 0), changeOf(5, undefined)]).toEqual([5000, null, null]);
    expect(movers([{ key: 1, label: "a", now: 5, before: 0 }, { key: 2, label: "b", now: 0, before: 9 }, { key: 3, label: "c", now: 1, before: 1 }]).map((m) => m.amount)).toEqual([-9, 5]);
  });
  const f = (id: string, area: RadarFigure["area"], impact?: number): RadarFigure => ({ id, area, label: id, value: 1, unit: "amount", ...(impact != null && { insight: { text: id, impact, tone: "info" } }) });
  it("says the heaviest first, and each area once before any comes back", () => {
    expect(briefing([f("a", "sales", 9), f("b", "sales", 8), f("c", "stock", 1), f("d", "tax")]).map((x) => x.id)).toEqual(["a", "c", "b"]);
  });
  it("keeps the user's figures in order, and falls back to the usual ones", () => {
    const all = RADAR_VIEWS[0].figures.map((id) => f(id, "sales"));
    expect(figuresOf(RADAR_VIEWS[0], all)).toHaveLength(5);
    expect(figuresOf(RADAR_VIEWS[0], all, ["sales.margin", "gone", "sales.turnover"]).map((x) => x.id)).toEqual(["sales.margin", "sales.turnover"]);
    expect(figuresOf(RADAR_VIEWS[0], all, ["gone"])).toHaveLength(5);
    expect(figuresOf(RADAR_VIEWS[0], all, all.map((x) => x.id))).toHaveLength(MAX_FIGURES);
  });
});
