import { describe, expect, it } from "vitest";
import { askTerms, followUp, nextReminder, normalizeAsk, parseQuestion, SAME_WORDS } from "./ask";

const ask = (s: string) => parseQuestion(s, "2027-01-15");

describe("what a question holds", () => {
  it.each([
    ["facture steg 240 dt", [240_000]],
    ["facture STEG de 240", [240_000]],
    ["un client me doit 1 190,500 DT", [1_190_500]],
    ["payer 1.190,500 dinars", [1_190_500]],
    ["1190.5 dt", [1_190_500]],
    ["j'ai payé 3 millions au fournisseur", [3_000_000]], // millions of millimes, as people say it
    ["15 mille dinars", [15_000_000]],
    ["facture de 1000 DT, j'ai reçu 985 DT", [1_000_000, 985_000]],
    ["chèque impayé depuis 30 jours", []],
    ["2 clients en retard", []],
    ["bilan 2026", []],
    ["tva 19 %", []],
    ["facture du 12/03/2027", []],
    ["loyer payé le 5 janvier", []],
    ["FA26-00012", []],
  ])("amounts in « %s »", (q, amounts) => expect(ask(q).amounts).toEqual(amounts));

  it("finds the rate, the documents and the month", () => {
    expect(ask("steg 119 dt avec tva 19%")).toMatchObject({ rateBp: 1900, amounts: [119_000] });
    expect(ask("où en est fa26-00012 ?").documents).toEqual(["FA26-00012"]);
    expect(ask("ventes de décembre").period).toMatchObject({ from: "2026-12-01", to: "2026-12-31", label: "de décembre 2026" });
    expect(ask("ventes de janvier").period).toMatchObject({ from: "2027-01-01" });
    expect(ask("ventes du mois dernier").period).toMatchObject({ from: "2026-12-01" });
    expect(ask("tva avril 2026").period).toMatchObject({ from: "2026-04-01", to: "2026-04-30", label: "d'avril 2026" });
    expect(ask("dépenses de l'année dernière").period).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
    expect(ask("combien me doit Ben Ali").words).toEqual(["combien", "me", "doit", "ben", "ali"]);
  });
});

describe("the words people use", () => {
  const first = (s: string) => askTerms(normalizeAsk(s)).flat();
  it.each([
    ["فاتورة الستاغ", "steg"], ["fatourt dhaw", "steg"], ["kraya", "loyer"], ["chèque en bois", "impaye"], ["شيك", "cheque"], ["flous", "argent"], ["les chèques", "cheque"],
  ])("« %s » means %s", (said, word) => expect(first(said)).toContain(word));
  it("keeps the word typed first", () => expect(askTerms("dhaw")[0][0]).toBe("dhaw"));
  it("is written as it is compared", () => {
    expect(SAME_WORDS.flat().filter((w) => normalizeAsk(w) !== w)).toEqual([]);
    const all = SAME_WORDS.flat();
    expect(all.filter((w, i) => all.indexOf(w) !== i)).toEqual([]);
  });
});

it("puts the next reminder on the same day", () => {
  expect(nextReminder("2027-01-31", "monthly")).toBe("2027-02-28");
  expect(nextReminder("2027-02-28", "monthly", "2027-01-31")).toBe("2027-03-31");
  expect(nextReminder("2026-11-15", "quarterly")).toBe("2027-02-15");
  expect(nextReminder("2026-03-05", "yearly")).toBe("2027-03-05");
  expect(nextReminder("2026-03-05", "none")).toBeNull();
});

describe("a question that goes on with the one before", () => {
  const then = (before: string, text: string) => followUp(before, text, "2027-01-15");
  it.each([
    ["facture STEG 240 DT", "et avec 500 DT ?", "facture STEG avec 500 DT"],
    ["facture STEG de 1 240,500 DT", "500 dt", "facture STEG 500 dt"],
    ["ventes de décembre", "et en novembre ?", "ventes en novembre"],
    ["ventes du mois dernier", "et l'année dernière ?", "ventes l'année dernière"],
    ["retenue de 3 % sur un loyer", "et à 10 % ?", "retenue sur un loyer à 10 %"],
    ["facture STEG", "et si c'était 90 dinars", "facture STEG 90 dinars"],
  ])("« %s », then « %s »", (a, b, whole) => expect(then(a, b)).toBe(whole));
  it.each(["facture de téléphone 80 dt", "et les fournisseurs ?", "FA26-00012", "chèque impayé", "bonjour"])("« %s » stands on its own", (b) => expect(then("ventes de décembre", b)).toBeNull());
  it("needs a question before", () => expect(then("", "500 dt")).toBeNull());
});
