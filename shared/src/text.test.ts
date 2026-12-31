import { describe, expect, it } from "vitest";
import { MATRICULE_FISCAL_RE } from "./text";

describe("matricule fiscal", () => {
  it.each(["1234567/A/M/000", "1234567AM000", "1234567/A/A/M/000", "1234567AAM000", "1234567 / a / p / c / 001"])("accepts %s", (mf) => expect(mf).toMatch(MATRICULE_FISCAL_RE));
  it.each(["", "1234567", "1234567/A", "123456/A/M/000", "1234567/A/M/00", "1234567/A/X/000", "1234567/M/000"])("refuses %s", (mf) => expect(mf).not.toMatch(MATRICULE_FISCAL_RE));
});
