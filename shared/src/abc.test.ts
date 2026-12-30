import { describe, expect, it } from "vitest";
import { classifyAbc, coverDays } from "./abc";

const row = (id: number, value: number, sales = 1) => ({ id, value, sales });
const classes = (rows: ReturnType<typeof row>[]) => classifyAbc(rows).map((r) => `${r.id}${r.abc}`);

describe("ABC analysis", () => {
  it("cuts at 80 and 95 % of the value, the largest first", () => {
    expect(classes([row(1, 5), row(2, 50), row(3, 30), row(4, 12), row(5, 3)])).toEqual(["2A", "3A", "4B", "1B", "5C"]);
  });
  it("keeps the article that makes everything in A, and what brings no value in C", () => {
    expect(classes([row(1, 99), row(2, 1)])).toEqual(["1A", "2C"]);
    expect(classes([row(1, 0), row(2, -5)])).toEqual(["1C", "2C"]);
  });
  it("leaves out what did not sell", () => expect(classes([row(1, 10, 0), row(2, 10)])).toEqual(["2A"]));
  it("says how long the stock lasts", () => {
    expect([coverDays(10, 90), coverDays(0, 5), coverDays(-3, 5), coverDays(7, 0)]).toEqual([10, 0, 0, null]);
  });
});
