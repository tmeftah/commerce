import { describe, expect, it } from "vitest";
import { addTag, parseTag, replaceTag, retypeTag, suggestTags, tagDates, tagInput, tagLabel, type TagKind } from "./tags";

const today = "2026-12-29"; // a Tuesday
const kinds: TagKind[] = ["customer", "user", "date", "min", "max", "pay"];
const ask = (q: string, o: { due?: boolean } = {}) => suggestTags(q, today, { kinds, ...o });
const read = (raw: string) => tagLabel(parseTag(raw)!);

describe("dates of tags", () => {
  it.each([
    ["week", "2026-12-28", "2027-01-03"],
    ["last-week", "2026-12-21", "2026-12-27"],
    ["month", "2026-12-01", "2026-12-31"],
    ["next-month", "2027-01-01", "2027-01-31"],
    ["last-year", "2025-01-01", "2025-12-31"],
    ["2024-02", "2024-02-01", "2024-02-29"],
    ["2026-11-05", "2026-11-05", "2026-11-05"],
  ])("%s", (v, from, to) => expect(tagDates(v, today)).toEqual({ from, to }));
  it("crosses the year", () => expect(tagDates("last-month", "2027-01-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" }));
  it("starts the week on Monday, also on a Sunday", () => expect(tagDates("week", "2026-12-27")!.from).toBe("2026-12-21"));
  it("refuses days that don't exist", () => expect(tagDates("2026-02-31", today)).toBeNull());
});

describe("reading a tag", () => {
  it("refuses what it doesn't know", () => {
    for (const t of ["", "x", "date:", "date:soon", "customer:0", "customer:1 or 1", "pay:toString", "color:red", "min:-5"]) expect(parseTag(t), t).toBeNull();
  });
  it("names it", () => {
    expect([read("date:2026-11"), read("date:2026-11-05"), read("pay:overdue"), read("user:me"), read("customer:3")]).toEqual(["Novembre 2026", "05/11/2026", "Échu", "Moi", null]);
  });
  it("names the limits of dates", () => {
    expect(["after:2026-12-28", "from:last-week", "from:2026-11", "before:month", "to:2026-12-15", "to:last-month", "to:2025", "date:2026-12-01..2026-12-15", "date:2026-03..2026-05"].map(read)).toEqual([
      "Après le 28/12/2026", "Depuis la semaine dernière", "Depuis novembre 2026", "Avant ce mois", "Jusqu'au 15/12/2026", "Jusqu'au mois dernier", "Jusqu'à 2025", "Du 01/12/2026 au 15/12/2026", "De mars 2026 à mai 2026",
    ]);
  });
  it("refuses limits and periods that make no sense", () => {
    for (const t of ["after:soon", "from:2026-01-01..2026-02-01", "date:2026-05..2026-03", "date:month..2026-05", "date:2026-01..", "date:..2026-01", "date:2026-01..2026-02..2026-03"]) expect(parseTag(t), t).toBeNull();
  });
  it("keeps one start and one end", () => {
    expect(addTag(["after:2026-01", "to:2026-05"], "from:2026-02")).toEqual(["to:2026-05", "from:2026-02"]);
    expect(addTag(["from:2026-02"], "before:2026-05")).toEqual(["from:2026-02", "before:2026-05"]);
  });
  it("keeps one minimum", () => expect(addTag(["min:5", "customer:1"], "min:9")).toEqual(["customer:1", "min:9"]));
});

describe("what the words typed mean", () => {
  it.each([
    ["ce mois", "date:month"], ["mois dernier", "date:last-month"], ["cette semaine", "date:week"], ["nov", "date:2026-11"], ["août 2025", "date:2025-08"],
    ["28/12", "date:2026-12-28"], ["11/2026", "date:2026-11"], ["2025", "date:2025"], ["aujourd'hui", "date:today"],
    ["> 1000", "min:1000000"], ["plus de 1 000,5 DT", "min:1000500"], ["moins de 50", "max:50000"], ["au plus 20", "max:20000"],
    ["échu", "pay:overdue"], ["en retard", "pay:overdue"], ["impayé", "pay:open"], ["non réglé", "pay:open"], ["réglées", "pay:paid"], ["réglé", "pay:paid"], ["à régler", "pay:open"], ["payé", "pay:paid"], ["partiel", "pay:partial"], ["moi", "user:me"],
  ])("%s", (q, tag) => expect(ask(q)[0]).toBe(tag));
  it("looks ahead for due dates only", () => {
    expect(ask("semaine prochaine")).toEqual([]);
    expect(ask("semaine prochaine", { due: true })).toEqual(["date:next-week"]);
    expect(ask("janvier", { due: true })).toEqual(["date:2027-01", "from:2027-01", "to:2027-01"]);
    expect(ask("janvier")).toEqual(["date:2026-01", "from:2026-01", "to:2026-01"]);
  });
  it.each([
    ["après le 28/12", "after:2026-12-28"], ["> 28/12", "after:2026-12-28"], [">28/12/2025", "after:2025-12-28"], [">= 1/12", "from:2026-12-01"], ["depuis le 1er décembre", "from:2026-12-01"],
    ["depuis nov", "from:2026-11"], ["à partir du 5/12", "from:2026-12-05"], ["à partir de 2025", "from:2025"], ["dès le 5/12/26", "from:2026-12-05"], ["depuis le mois dernier", "from:last-month"], ["depuis hier", "from:yesterday"],
    ["avant le 15 mars", "before:2026-03-15"], ["< novembre", "before:2026-11"], ["avant ce mois", "before:month"], ["avant le 31/12", "before:2026-12-31"], ["jusqu'au 15/12", "to:2026-12-15"], ["jusqu’à novembre", "to:2026-11"], ["<= 15/12", "to:2026-12-15"],
    ["du 1/12 au 15/12", "date:2026-12-01..2026-12-15"], ["entre le 1/12 et le 15/12", "date:2026-12-01..2026-12-15"], ["de mars à mai", "date:2026-03..2026-05"], ["1/12 - 15/12", "date:2026-12-01..2026-12-15"],
    ["du 15/12 au 10/01", "date:2025-12-15..2026-01-10"], ["du 15/12/2026 au 1/12/2026", "date:2026-12-01..2026-12-15"], ["du 1/12 à aujourd'hui", "date:2026-12-01..2026-12-29"],
  ])("limits of dates: %s", (q, tag) => {
    expect(ask(q)[0]).toBe(tag);
    expect(parseTag(tag)).not.toBeNull();
  });
  it("reads a bare date three ways, and '> 2025' as an amount first", () => {
    expect(ask("28/12")).toEqual(["date:2026-12-28", "from:2026-12-28", "to:2026-12-28"]);
    expect(ask("> 2025")).toEqual(["min:2025000", "after:2025"]);
  });
  it("finds the year of a day without one", () => {
    expect(suggestTags("28/12", "2027-01-05", { kinds })[0]).toBe("date:2026-12-28");
    expect(suggestTags("après le 28/12", "2027-01-05", { kinds, due: true })[0]).toBe("after:2026-12-28");
    expect(ask("10/01", { due: true })[0]).toBe("date:2027-01-10");
    expect(ask("> 31/02")).toEqual([]);
  });
  it("leaves names alone", () => {
    for (const q of ["entre deux et trois", "des roches", "avantage auto", "de marco à maison", "du sahel", "après", "desmarais"]) expect(ask(q), q).toEqual([]);
  });
  it("never takes paid for unpaid", () => {
    for (const q of ["payé", "réglé", "payées"]) expect(ask(q).filter((t) => t === "pay:unpaid" || t === "pay:overdue"), q).toEqual([]);
    expect(ask("non payé")).not.toContain("pay:paid");
  });
  it("says nothing about a name, a number or a kind the list doesn't have", () => {
    for (const q of ["ben salah", "FA26-00386", "386", "a"]) expect(ask(q), q).toEqual([]);
    expect(suggestTags("échu", today, { kinds: ["date"] })).toEqual([]);
  });
});

describe("changing the value of a tag", () => {
  const retype = (tag: string, typed: string) => retypeTag(parseTag(tag)!, typed, today, { kinds })[0];
  it.each([
    ["min:1000000", "2000", "min:2000000"], ["min:1000000", "1 500,5", "min:1500500"], ["max:1000000", "2025", "max:2025000"], ["min:1000000", "< 500", "max:500000"], ["min:1000000", "abc", undefined], ["min:1000000", "", undefined],
    ["after:2026-12-28", "15/12", "after:2026-12-15"], ["from:2026-11", "octobre", "from:2026-10"], ["before:2026-12-15", "2026", "before:2026"], ["to:2026-12-15", "10/12", "to:2026-12-10"], ["after:2026-12-28", "avant le 5/12", "before:2026-12-05"],
    ["date:month", "mois dernier", "date:last-month"], ["date:2026-12-01..2026-12-15", "du 1/11 au 15/11", "date:2026-11-01..2026-11-15"], ["pay:overdue", "réglé", "pay:paid"], ["date:month", "échu", undefined], ["pay:open", "> 5", undefined],
  ])("%s, typing '%s'", (tag, typed, next) => expect(retype(tag, typed)).toBe(next));
  it("offers a text that reads back as the same tag", () => {
    for (const t of ["min:1000000", "max:50", "min:1234567890", "after:2026-12-28", "from:last-week", "from:last-month", "before:month", "to:last-year", "to:2025", "from:2026-11", "date:2026-11", "date:2026-12-01..2026-12-15", "date:2026-03..2026-05", "date:last-year", "date:today", "pay:overdue", "pay:paid", "pay:partial"]) expect(retype(t, tagInput(parseTag(t)!)!), t).toBe(t);
    expect(tagInput(parseTag("min:1000000")!)).toBe("1000");
    expect(tagInput(parseTag("customer:2")!)).toBeNull();
  });
  it("keeps the place, and still one limit of each sort", () => {
    expect(replaceTag(["customer:1", "min:5", "date:month"], "min:5", "min:9")).toEqual(["customer:1", "min:9", "date:month"]);
    expect(replaceTag(["max:9", "min:5", "date:month"], "min:5", "max:7")).toEqual(["max:7", "date:month"]);
    expect(replaceTag(["customer:1", "customer:2"], "customer:1", "customer:2")).toEqual(["customer:2"]);
    expect(replaceTag(["min:5"], "min:5", "min:5")).toEqual(["min:5"]);
  });
});
