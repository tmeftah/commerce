import { describe, expect, it } from "vitest";
import { agingBucket, settlementState } from "./payments";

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
});
