import { describe, expect, it } from "vitest";
import { buildTejXml, isTejEmail, offeredRates, operationOf, sameCertificate, tejAmounts, tejFileName, tejMatricule, tejText, type TejCertificate } from "./tej";

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const groups = [{ rateBp: 700, base: 500_000, amount: 35_000 }, { rateBp: 1900, base: 1_000_001, amount: 190_000 }];
const total = 1_725_001 + 1000;

describe("TEJ amounts", () => {
  it("takes the invoice's own HT and TVA when it is paid in full", () => {
    const ops = tejAmounts({ base: total - 1000, withholding: 17_250, settled: total, year: 2026, invoices: [{ year: 2026, total, stamp: 1000, taxGroups: groups, amount: total }] });
    expect(ops.map((o) => [o.vatBp, o.ht, o.vat])).toEqual([[700, 500_000, 35_000], [1900, 1_000_001, 190_000]]);
    expect(sum(ops.map((o) => o.rs))).toBe(17_250);
  });
  it("puts the timbre on a line without TVA when it is in the base", () => {
    const ops = tejAmounts({ base: total, withholding: 17_260, settled: total, year: 2026, invoices: [{ year: 2026, total, stamp: 1000, taxGroups: groups, amount: total }] });
    expect(ops[0]).toMatchObject({ vatBp: 0, ht: 1000, vat: 0, ttc: 1000 });
    expect(sum(ops.map((o) => o.ttc))).toBe(total);
  });
  it("always adds up to what was recorded: parts, several years, advances", () => {
    for (let n = 1; n < 400; n++) {
      const paid = 1_000 + n * 3_137, advance = (n % 3) * 7_001, settled = paid + 50_003 + advance;
      const base = n % 2 ? settled : settled - 1000;
      const withholding = Math.round(base * 0.015);
      const ops = tejAmounts({ base, withholding, settled, year: 2026, invoices: [
        { year: 2026, total, stamp: 1000, taxGroups: groups, amount: paid }, { year: 2025, total: 119_000, stamp: 0, taxGroups: [{ rateBp: 1900, base: 100_000, amount: 19_000 }], amount: 50_003 },
      ] });
      expect([sum(ops.map((o) => o.ttc)), sum(ops.map((o) => o.rs))]).toEqual([base, withholding]);
      for (const o of ops) {
        expect(o.ht + o.vat).toBe(o.ttc);
        expect(Math.abs(o.vat - (o.ht * o.vatBp) / 10_000)).toBeLessThanOrEqual(1);
        expect(Math.abs(o.rs - o.ttc * 0.015)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("TEJ operations and identity", () => {
  it("guesses the operation only when the rate leaves no doubt", () => {
    expect([operationOf(null, 150), operationOf(null, 1000), operationOf(null, 1500), operationOf("RS1_000002", 1000), operationOf("RS1_000002", 150)]).toEqual(["RS7_000001", null, null, "RS1_000002", null]);
  });
  it("proposes the supplier's usual rate, even when the settings lack it", () => {
    const rates = [{ label: "Achats", bp: 100 }];
    expect(offeredRates(rates, null).proposed).toBe(0);
    const o = offeredRates(rates, "RS7_000001");
    expect(o.rates[o.proposed]).toMatchObject({ bp: 150, code: "RS7_000001" });
  });
  it("reads matricules, and says who is a company", () => {
    expect(tejMatricule("1234567/A/M/000")).toEqual({ id: "1234567A", category: "PM" });
    expect(tejMatricule("1234567ANC000")).toEqual({ id: "1234567A", category: "PP" });
    expect(tejMatricule("1234567/A/E/000")).toEqual({ id: "1234567A", category: null });
    expect(tejMatricule("1234567")).toBeNull();
    expect(tejMatricule(null)).toBeNull();
  });
  it("cleans texts the way the platform wants them", () => {
    expect(tejText("Société « Œuvre » & Fils -- l'or; n°1")).toBe("Societe OEuvre Fils - l or n 1");
    expect(tejText("شركة")).toBe("");
    expect([isTejEmail("a.b@example.com"), isTejEmail("a@b"), isTejEmail(null)]).toEqual([true, false, false]);
  });
});

describe("TEJ file", () => {
  const cert: TejCertificate = {
    ref: "RF26-00001", date: "2026-11-05", code: "RS7_000001", rateBp: 150,
    beneficiary: { idType: "matricule", id: "7654321B", birthDate: null, category: "PM", name: "Électro & Cie", address: "Rue 1, Tunis", email: "a@example.com", phone: "71 000 000" },
    operations: [{ year: 2026, vatBp: 1900, ht: 1_000_000, vat: 190_000, ttc: 1_190_000, rs: 17_850 }],
  };
  it("is named and written as the specification asks", () => {
    const d = { id: "1234567A", category: "PM" as const };
    expect(tejFileName(d, "2026-11", 0)).toBe("1234567A-2026-11-0.xml");
    const xml = buildTejXml(d, "2026-11", 1, { add: [cert], modify: [], cancel: ["RF26-00009"] });
    expect(xml).toContain("<ActeDepot>1</ActeDepot><AnneeDepot>2026</AnneeDepot><MoisDepot>11</MoisDepot>");
    expect(xml).toContain("<NometprenonOuRaisonsociale>Electro Cie</NometprenonOuRaisonsociale>");
    expect(xml).toContain("<TauxRS>1.50</TauxRS><TauxTVA>19</TauxTVA>");
    expect(xml).toContain("<MontantNetServi>1172150</MontantNetServi>");
    expect(xml).not.toContain("ModifierCertificats");
    expect(xml).toMatch(/^[\x20-\x7e\n]+$/);
  });
  it("does not ask for a correction when only contact details change", () => {
    const b = cert.beneficiary;
    expect(sameCertificate(cert, { ...cert, beneficiary: { ...b, phone: "1", email: "z@example.com", address: "Sfax" } })).toBe(true);
    expect(sameCertificate(cert, { ...cert, beneficiary: { ...b, id: "7654321C" } })).toBe(false);
  });
});
