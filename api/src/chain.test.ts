// What is left to invoice on a line: read line by line (documents) or all at once (declaration, closing of the year).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startApp, stopApp } from "./test-app";

beforeAll(() => startApp({ demo: "full" }), 60_000);
afterAll(stopApp);

describe("quantities left on a chain of documents", () => {
  it("are the same read line by line or all at once", async () => {
    const { ChainQuota } = await import("./lib/chain");
    const { db, sqlite } = await import("./db/client");
    let partly = 0;
    for (const [module, table] of [["sales", "sales_document"], ["purchases", "purchase_document"]] as const) {
      const lines = sqlite.prepare(`select id, quantity from ${table}_lines order by id`).all() as { id: number; quantity: number }[];
      const middle = sqlite.prepare(`select date from ${table}s order by date limit 1 offset (select count(*) / 2 from ${table}s)`).pluck().get() as string;
      const draft = sqlite.prepare(`select document_id from ${table}_lines where source_line_id is not null limit 1 offset 20`).pluck().get() as number;
      for (const opts of [{}, { validatedOnly: true, until: middle }, { excludeId: draft }]) {
        const [one, all] = [new ChainQuota(db, module, "invoice", opts), new ChainQuota(db, module, "invoice", opts)];
        all.preload(lines.map((l) => l.id));
        const left = (q: typeof one) => lines.map((l) => [l.id, q.remaining(l.id), q.takeUpTo(l.id, l.quantity)]);
        const expected = left(one);
        expect(left(all)).toEqual(expected);
        partly += expected.filter(([, n]) => n > 0).length;
      }
    }
    expect(partly).toBeGreaterThan(100);
  });

  it("are found without reading every document", async () => {
    const { ChainQuota } = await import("./lib/chain");
    const { db, sqlite } = await import("./db/client");
    sqlite.exec("analyze"); // as in real life: its statistics are what makes SQLite choose the wrong way
    const line = sqlite.prepare("select id from sales_document_lines where source_line_id is not null limit 1").pluck().get() as number;
    const prepare = vi.spyOn(sqlite, "prepare");
    for (const type of ["delivery", "invoice", "credit_note"]) new ChainQuota(db, "sales", type).remaining(line);
    const queries = prepare.mock.calls.map(([q]) => q);
    prepare.mockRestore();
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) {
      const plan = (sqlite.prepare(`explain query plan ${q}`).all(...(q.match(/\?/g) ?? []).map(() => null)) as { detail: string }[]).map((r) => r.detail);
      expect(plan.filter((d) => /^SCAN (?!up|t\b|tree|json_each|CONSTANT)/.test(d))).toEqual([]);
    }
  });
});
