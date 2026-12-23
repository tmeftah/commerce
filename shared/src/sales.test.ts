import { describe, expect, it } from "vitest";
import { computeDocument, computeLine, effectiveTaxBp, lossBelowCost, supplierNetCost } from "./sales";
import { formatAmount, htFromTtc, parseAmount, parseQty, parseRate } from "./money";

describe("money", () => {
  it("parses french input", () => {
    expect(parseAmount("1 234,5")).toBe(1234500);
    expect(parseAmount("0,001")).toBe(1);
    expect(parseAmount("abc")).toBeNull();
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
  });
  it("spells amounts", () => {
    expect(amountToWords(1534779)).toBe("mille cinq cent trente-quatre dinars et sept cent soixante-dix-neuf millimes");
    expect(amountToWords(1000)).toBe("un dinar");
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
