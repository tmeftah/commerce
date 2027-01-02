import { describe, expect, it } from "vitest";
import { computeDocument, computeLine, effectiveTaxBp, lossBelowCost, markupOnCost, priceFromCost, supplierNetCost, exactTtc, type LineInput } from "./sales";
import { formatAmount, htFromTtc, parseAmount, parseQty, parseRate } from "./money";

describe("price from the cost", () => {
  it("adds a percentage to the cost, HT or TTC", () => {
    expect(priceFromCost(10_000, 3000, 1900, false)).toBe(13_000);
    expect(priceFromCost(10_000, 3000, 1900, true)).toBe(15_470);
    expect(priceFromCost(10_000, 3000, effectiveTaxBp(1900, true), true)).toBe(15_625); // with FODEC
  });
  it("reads the percentage back from a price", () => {
    expect(markupOnCost(13_000, 10_000, 1900, false)).toBe(3000);
    expect(markupOnCost(15_470, 10_000, 1900, true)).toBe(3000);
    expect(markupOnCost(9_000, 10_000, 1900, false)).toBe(-1000);
    expect(markupOnCost(9_000, 0, 1900, false)).toBeNull();
  });
});

describe("money", () => {
  it("parses french input", () => {
    expect(parseAmount("1 234,5")).toBe(1234500);
    expect(parseAmount("0,001")).toBe(1);
    expect(parseAmount("abc")).toBeNull();
    // pasted from elsewhere, with thousands
    expect(parseAmount("1.234,500")).toBe(1234500);
    expect(parseAmount("1,234,567.5 DT")).toBe(1234567500);
    expect(parseAmount("1.23,5")).toBeNull();
    expect(parseQty("2,5")).toBe(2500);
    expect(parseRate("19 %")).toBe(1900);
  });
  it("formats amounts with 3 decimals", () => {
    expect(formatAmount(1234567)).toBe("1 234,567");
  });
  it("converts TTC to HT", () => {
    expect(htFromTtc(119000, 1900)).toBe(100000);
  });
});

describe("sales computation", () => {
  it("computes a line with discount, fodec and TVA", () => {
    // 2 × 50,000 = 100,000 ; -10% = 90,000 ; fodec 1% = 0,900 ; TVA 19% of 90,900 = 17,271
    const l = computeLine({ quantity: 2000, unitPrice: 50000, discountBp: 1000, taxBp: 1900, fodec: true });
    expect(l).toEqual({ gross: 100000, discount: 10000, net: 90000, fodec: 900, tax: 17271, total: 108171 });
  });

  it("groups TVA by rate and adds the stamp", () => {
    const t = computeDocument(
      [
        { quantity: 1000, unitPrice: 10000, discountBp: 0, taxBp: 1900, fodec: false },
        { quantity: 3000, unitPrice: 3333, discountBp: 0, taxBp: 1900, fodec: false },
        { quantity: 1000, unitPrice: 20000, discountBp: 0, taxBp: 700, fodec: false },
      ],
      { stamp: 1000 },
    );
    expect(t.net).toBe(39999);
    expect(t.taxGroups).toEqual([
      { rateBp: 700, base: 20000, amount: 1400 },
      { rateBp: 1900, base: 19999, amount: 3800 },
    ]);
    expect(t.total).toBe(39999 + 5200 + 1000);
  });
});

import { amountToWords, numberToWords } from "./words";
describe("words", () => {
  it("spells numbers in french", () => {
    expect(numberToWords(71)).toBe("soixante et onze");
    expect(numberToWords(80)).toBe("quatre-vingts");
    expect(numberToWords(91)).toBe("quatre-vingt-onze");
    expect(numberToWords(200)).toBe("deux cents");
    expect(numberToWords(1534)).toBe("mille cinq cent trente-quatre");
    expect(numberToWords(200000)).toBe("deux cent mille");
    expect(numberToWords(80000)).toBe("quatre-vingt mille");
    expect(numberToWords(80_000_000)).toBe("quatre-vingts millions");
  });
  it("spells amounts", () => {
    expect(amountToWords(1534779)).toBe("mille cinq cent trente-quatre dinars et sept cent soixante-dix-neuf millimes");
    expect(amountToWords(1000)).toBe("un dinar");
    expect(amountToWords(2_000_000_000)).toBe("deux millions de dinars");
    expect(amountToWords(1_500_000_000)).toBe("un million cinq cent mille dinars");
  });
});

describe("cost price", () => {
  const row = (p: Partial<Parameters<typeof supplierNetCost>[0][number]>) => ({ supplierId: 1, variantSku: null, purchasePrice: 10_000, discountBp: 0, isPreferred: false, ...p });

  it("picks the supplier line like the server: variant first, preferred, then cheapest", () => {
    expect(supplierNetCost([], null)).toBeNull();
    expect(supplierNetCost([row({ purchasePrice: 12_000 }), row({ purchasePrice: 9_000 })], null)).toBe(9_000);
    expect(supplierNetCost([row({ purchasePrice: 9_000 }), row({ purchasePrice: 12_000, isPreferred: true })], null)).toBe(12_000);
    expect(supplierNetCost([row({ isPreferred: true }), row({ variantSku: "A", purchasePrice: 15_000 })], "A")).toBe(15_000);
    expect(supplierNetCost([row({ variantSku: "B", purchasePrice: 1 })], "A")).toBeNull();
    expect(supplierNetCost([row({ purchasePrice: 50_000, discountBp: 1_000 })], null)).toBe(45_000);
    expect(supplierNetCost([row({ supplierId: null })], null)).toBeNull(); // a row still being typed
  });

  it("measures the loss of a line sold below cost, after discount", () => {
    // 3 units at 110,000 − 20 % = 264,000 HT against 3 × 100,000
    const net = computeLine({ quantity: 3_000, unitPrice: 110_000, discountBp: 2_000, taxBp: 1900, fodec: false }).net;
    expect(lossBelowCost({ quantity: 3_000, net }, 100_000)).toBe(36_000);
    expect(lossBelowCost({ quantity: 3_000, net }, 80_000)).toBe(0);
    expect(lossBelowCost({ quantity: 3_000, net }, null)).toBe(0);
  });

  it("includes FODEC in the HT → TTC multiplier", () => {
    expect(effectiveTaxBp(1900, false)).toBe(1900);
    expect(effectiveTaxBp(1900, true)).toBe(2019); // 1.01 × 1.19 = 1.2019
  });
});

describe("prices of TTC lists", () => {
  const line = (priceTtc: number, qty: number, more: Partial<LineInput> = {}): LineInput => {
    const l = { quantity: qty * 1000, discountBp: 0, taxBp: 1900, fodec: false, ...more };
    return { ...l, priceTtc, unitPrice: htFromTtc(priceTtc, effectiveTaxBp(l.taxBp, l.fodec)) };
  };
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

  it("come back exactly, whatever the quantity", () => {
    for (const [ttc, qty] of [[10_000, 1], [10_000, 3], [10_000, 100], [1_200, 500], [780, 1000]]) {
      expect(computeDocument([line(ttc, qty)]).total).toBe(ttc * qty);
      expect(computeDocument([line(ttc, qty)], { stamp: 1000 }).total).toBe(ttc * qty + 1000);
    }
    // without the TTC price, as before
    expect(computeDocument([{ ...line(10_000, 100), priceTtc: null }]).total).toBe(999_957);
    // every price, also those that no HT price gives
    for (let ttc = 5; ttc <= 50_000; ttc += 7) for (const fodec of [false, true]) expect(computeDocument([line(ttc, 1, { fodec })]).total).toBe(ttc);
  });

  it("add up on long documents, with a TVA close to base × rate", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 2000; i++) {
      const lines = Array.from({ length: 1 + rnd(60) }, () => line(50 + rnd(90_000), 1 + rnd(200), { discountBp: rnd(3) ? 0 : rnd(4000), taxBp: [1900, 700, 1300][rnd(3)], fodec: !rnd(3) }));
      const d = computeDocument(lines);
      const expected = sum(lines.map((l) => { const full = (l.quantity / 1000) * l.priceTtc!; return full - Math.round((full * l.discountBp) / 10_000); }));
      expect(d.total).toBe(expected);
      expect(sum(d.lines.map((l) => l.total))).toBe(d.total);
      expect(d.net).toBe(d.gross - d.discount);
      expect(d.tax).toBe(sum(d.taxGroups.map((g) => g.amount)));
      for (const l of d.lines) expect(Math.min(l.gross, l.discount, l.net, l.fodec, l.tax)).toBeGreaterThanOrEqual(0);
      for (const g of d.taxGroups) expect(Math.abs(g.amount - (g.base * g.rateBp) / 10_000)).toBeLessThan(3); // two running totals: with and without FODEC
    }
  });

  it("never make a TVA at 0 %, with FODEC either", () => {
    // 2 916 × 1,223 TTC, FODEC only: the rounding went into a TVA of −0,001
    for (const [ttc, qty] of [[1_223, 2916], [999, 7], [10_010, 3]]) {
      const d = computeDocument([line(ttc, qty, { taxBp: 0, fodec: true, discountBp: 500 })]);
      expect(d.tax).toBe(0);
      expect(d.lines[0].tax).toBe(0);
      expect(d.total).toBe(d.net + d.fodec);
    }
  });

  it("mix with HT prices, and give way to a price or a rate changed by hand", () => {
    const ht: LineInput = { quantity: 3000, unitPrice: 8_403, discountBp: 0, taxBp: 1900, fodec: false };
    expect(computeDocument([line(10_000, 3), ht]).total).toBe(30_000 + computeDocument([ht]).total);
    expect(exactTtc({ ...line(10_000, 1), unitPrice: 8_000 })).toBeNull();
    expect(exactTtc({ ...line(10_000, 1), taxBp: 700 })).toBeNull();
    expect(exactTtc({ ...line(10_000, 1), taxBp: 0 })).toBeNull();
    expect(exactTtc(line(10_000, 1))).toBe(10_000);
  });
});
