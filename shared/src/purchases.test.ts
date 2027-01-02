import { describe, expect, it } from "vitest";
import { cheaperOffer, offerNet, rankOffers, type SupplierOffer } from "./purchases";

const offer = (name: string, p: Partial<SupplierOffer> = {}): SupplierOffer => ({ supplierId: name.charCodeAt(0), name, unitPrice: 10_000, discountBp: 0, supplierSku: null, minQty: 1000, leadTimeDays: null, preferred: false, ...p });
const names = (offers: SupplierOffer[]) => rankOffers(offers).map((o) => o.name);

describe("supplier offers", () => {
  it("puts the preferred supplier first, even when dearer", () => {
    expect(names([offer("A", { unitPrice: 8_000 }), offer("B", { unitPrice: 12_000, preferred: true })])).toEqual(["B", "A"]);
  });
  it("then the cheapest after discount, and those without a price last", () => {
    expect(names([offer("A", { unitPrice: 0 }), offer("B", { unitPrice: 9_500 }), offer("C", { discountBp: 1_000 })])).toEqual(["C", "B", "A"]);
    expect(offerNet(offer("C", { discountBp: 1_000 }))).toBe(9_000);
  });
  it("finds a cheaper supplier only for a quantity they sell", () => {
    const offers = [offer("A", { unitPrice: 7_000, minQty: 50_000 }), offer("B", { unitPrice: 9_000 }), offer("C", { unitPrice: 0 })];
    const line = { quantity: 5_000, unitPrice: 10_000, discountBp: 0 };
    expect(cheaperOffer(offers, line)?.name).toBe("B");
    expect(cheaperOffer(offers, { ...line, quantity: 50_000 })?.name).toBe("A");
    expect(cheaperOffer(offers, { ...line, unitPrice: 9_000 })).toBeNull();
    expect(cheaperOffer(offers, { ...line, unitPrice: 0 })).toBeNull();
  });
});
