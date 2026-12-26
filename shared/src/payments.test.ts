import { describe, expect, it } from "vitest";
import { agingBucket, settlementState, withholdingBase } from "./payments";

describe("payment state", () => {
  it("derives paid / partial / overdue from what is left", () => {
    expect(settlementState(1000, 1000, "2026-01-01", "2026-06-01")).toBe("paid");
    expect(settlementState(1000, 400, "2026-07-01", "2026-06-01")).toBe("partial");
    expect(settlementState(1000, 0, null, "2026-06-01")).toBe("unpaid");
    expect(settlementState(1000, 400, "2026-05-31", "2026-06-01")).toBe("overdue");
  });

  it("puts overdue amounts in aging buckets by days past due", () => {
    expect(agingBucket("2026-06-01", "2026-06-01")).toBe("current");
    expect(agingBucket("2026-05-31", "2026-06-01")).toBe("d30");
    expect(agingBucket("2026-04-15", "2026-06-01")).toBe("d60");
    expect(agingBucket("2026-03-10", "2026-06-01")).toBe("d90");
    expect(agingBucket("2025-12-01", "2026-06-01")).toBe("older");
    expect(agingBucket(null, "2026-06-01")).toBe("current");
  });

  it("leaves the timbre of the invoices paid out of the withholding base, unless included", () => {
    const docs = [{ id: 1, stamp: 1000 }, { id: 2, stamp: 1000 }, { id: 3, stamp: 0 }];
    expect(withholdingBase(1_191_000, docs, { 1: 1_191_000 }, true)).toBe(1_191_000);
    expect(withholdingBase(1_191_000, docs, { 1: 1_191_000 }, false)).toBe(1_190_000);
    expect(withholdingBase(3_000_000, docs, { 1: 1_000_000, 2: 1_000_000, 3: 500_000 }, false)).toBe(2_998_000);
    expect(withholdingBase(500_000, docs, {}, false)).toBe(500_000); // advance
    expect(withholdingBase(500, docs, { 1: 500 }, false)).toBe(0);
  });
});
