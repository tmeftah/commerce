// Random days in the life of a stock: orders, receipts, deliveries, invoices in any order, credit notes, cancellations, transfers
// and counts validated late. After every step the figures are compared with a model written apart from the application.
// STOCK_SEEDS and STOCK_STEPS make a longer run: `STOCK_SEEDS=40 STOCK_STEPS=250 npx vitest run src/stock-random.test.ts`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

const SEEDS = Number(process.env.STOCK_SEEDS ?? 3);
const FIRST = Number(process.env.STOCK_FIRST ?? 1);
const STEPS = Number(process.env.STOCK_STEPS ?? 70);

type Module = "sales" | "purchases";
interface Doc { id: number; type: string; date: string; quantity: number; moved: number; from: number | null; alive: boolean; warehouse: number }
/** One article ordered (or moved directly) and everything made from it. */
interface Chain { module: Module; variantId: number; warehouse: number; quantity: number; docs: Doc[]; closed: boolean }

let admin: Client;
let all: <T>(sql: string, ...args: unknown[]) => T[];
let customer: number;
let supplier: number;
let service: number;
let unique = 0;
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString("sv-SE");
const ok = (r: { status: number; data: any }) => {
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};

beforeAll(async () => {
  await startApp();
  const { sqlite } = await import("./db/client");
  all = <T>(sql: string, ...args: unknown[]) => sqlite.prepare(sql).all(...args) as T[];
  admin = await session("admin", "admin-test-pass");
  ok(await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" }));
  customer = ok(await admin.post("/sales/customers", { code: "HASARD", name: "Client au hasard", matriculeFiscal: "7654321/B/M/000" })).id;
  supplier = (await admin.get("/products/suppliers?q=F001")).data.items[0].id;
  service = (await admin.get("/products/lookup?q=SRV-POSE")).data.items[0].variantId;
});
afterAll(stopApp);

/** Average cost from the ledger alone: what stands, in the order it was entered. Articles with goods sent back are left out. */
function replay(variantId: number): number | null | undefined {
  const moves = all<{ quantity: number; kind: string; cost: number | null; gone: number; document: number }>(
    `select m.quantity, m.kind, m.unit_cost as cost, m.source_id as document, coalesce((select d.status = 'cancelled' from purchase_documents d where m.source_type = 'purchases' and d.id = m.source_id), 0) as gone
     from stock_movements m where m.variant_id = ? order by m.id`, variantId);
  if (moves.some((m) => m.kind.startsWith("purchase_return") && !m.gone)) return undefined;
  let [held, cost, bought] = [0, null as number | null, false];
  const wrong = new Set<number>(); // receipts cancelled later: while they stood, the other movements carried their cost
  for (const m of moves) {
    if (m.gone) { m.kind === "receipt" ? wrong.add(m.document) : wrong.delete(m.document); continue; }
    if (m.kind === "receipt") {
      if (m.cost) cost = cost == null ? m.cost : Math.round((Math.max(0, held) * cost + m.quantity * m.cost) / (Math.max(0, held) + m.quantity));
      bought ||= !!m.cost;
    } else if (!bought && !wrong.size) cost = m.cost ?? cost;
    held += m.quantity;
  }
  return cost;
}

/** What orders still hold or wait for, from the documents alone. */
function open(module: Module, articles: number[]): Map<string, number> {
  const [party, mover] = module === "sales" ? ["sales", "delivery"] : ["purchase", "receipt"];
  const lines = all<{ id: number; source: number | null; quantity: number; variantId: number; type: string; status: string; closed: number | null; warehouse: number }>(
    `select l.id, l.source_line_id as source, l.quantity, l.variant_id as variantId, d.type, d.status, d.closed_at as closed, json_extract(d.ext, '$.stock.warehouseId') as warehouse
     from ${party}_document_lines l join ${party}_documents d on d.id = l.document_id where l.variant_id in (${articles.join(",")})`);
  const served = (id: number, type: string): number => lines.filter((l) => l.source === id).reduce((n, l) => n + (l.type === type && l.status === "validated" ? l.quantity : 0) + served(l.id, type), 0);
  const out = new Map<string, number>();
  for (const l of lines.filter((x) => x.type === "order" && x.status === "validated" && !x.closed && x.warehouse)) {
    const rest = Math.max(0, l.quantity - Math.max(served(l.id, mover), served(l.id, "invoice")));
    const key = `${l.variantId}:${l.warehouse}`;
    if (rest) out.set(key, (out.get(key) ?? 0) + rest);
  }
  return out;
}

class World {
  levels = new Map<string, number>();
  chains: Chain[] = [];
  counts: { id: number; lines: { key: string; correction: number }[] }[] = [];
  journal: string[] = [];
  private state: number;
  constructor(seed: number, readonly articles: number[], readonly depots: number[]) { this.state = seed * 2_654_435_761 % 2 ** 32; }

  random() {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  }
  int = (a: number, b: number) => a + Math.floor(this.random() * (b - a + 1));
  pick = <T>(list: T[]) => list[this.int(0, list.length - 1)];
  quantity = () => (this.random() < 0.3 ? this.int(1, 20_000) : this.int(1, 20) * 1000);
  price = () => (this.random() < 0.15 ? 0 : this.random() < 0.1 ? this.int(1, 40) : this.int(500, 90_000));
  move(key: string, quantity: number) { this.levels.set(key, (this.levels.get(key) ?? 0) + quantity); }
  key = (c: Chain, d?: Doc) => `${c.variantId}:${d?.warehouse ?? c.warehouse}`;

  /** Everything that a cancellation must put back. */
  snapshot(): string {
    const ids = this.articles.join(",");
    return JSON.stringify({
      levels: all(`select variant_id, warehouse_id, quantity from stock_levels where variant_id in (${ids}) and quantity <> 0 order by 1, 2`),
      costs: all(`select variant_id, avg_cost from stock_costs where variant_id in (${ids}) order by 1`),
      prices: all(`select s.variant_id, s.purchase_price, s.discount_bp from product_suppliers s join product_variants v on v.product_id = s.product_id where v.id in (${ids}) order by v.id, s.id`),
      reserved: [...open("sales", this.articles)].sort(), awaited: [...open("purchases", this.articles)].sort(),
    });
  }

  line = (variantId: number, quantity: number, module: Module) =>
    ({ variantId, quantity, unitPrice: module === "sales" ? 100_000 : this.price(), discountBp: module === "purchases" && this.random() < 0.3 ? this.int(0, 3000) : 0, taxBp: 1900, fodec: module === "purchases" && this.random() < 0.3 });

  async start(module: Module, type: string) {
    const [variantId, warehouse, quantity] = [this.pick(this.articles), this.pick(this.depots), this.quantity()];
    const date = module === "sales" && type === "invoice" ? day(0) : day(this.int(0, 40));
    const party = module === "sales" ? { customerId: customer } : { supplierId: supplier, supplierReference: `H-${++unique}` };
    const draft = ok(await admin.post(`/${module}/documents`, { type, date, ...party, ext: { stock: { warehouseId: warehouse } }, lines: [this.line(variantId, quantity, module), this.line(service, 1000, module)] }));
    const chain: Chain = { module, variantId, warehouse, quantity, docs: [], closed: false };
    await this.validate(chain, { id: draft.id, type, date, quantity, moved: 0, from: null, alive: true, warehouse });
    this.chains.push(chain);
  }

  async next() {
    const chain = this.pick(this.chains);
    const from = chain && this.pick(chain.docs.filter((d) => d.alive));
    if (!from) return;
    const { module } = chain;
    const mover = module === "sales" ? "delivery" : "receipt";
    const type = this.pick(from.type === "order" ? [mover, "invoice"] : from.type === mover ? ["invoice"] : from.type === "invoice" ? [mover, "credit_note", "credit_note"] : []);
    if (!type) return;
    const r = await admin.post(`/${module}/documents/convert`, { type, sourceIds: [from.id] });
    if (r.status >= 300) return expect(r.data.error.message).toMatch(/Tout a déjà été|est soldée/);
    const goods = r.data.lines.find((l: any) => l.variantId === chain.variantId);
    if (!goods) return void ok(await admin.del(`/${module}/documents/${r.data.id}`));
    const quantity = this.random() < 0.5 ? goods.quantity : this.int(1, goods.quantity);
    const repriced = module === "purchases" && type !== "credit_note" && this.random() < 0.4;
    const correction = type === "credit_note" && this.random() < 0.3 && goods.unitPrice > 1;
    const lines = r.data.lines.map((l: any) => (l === goods ? { ...l, quantity, unitPrice: correction ? Math.ceil(l.unitPrice / 3) : repriced ? this.price() : l.unitPrice } : l))
      .filter((l: any) => l === goods || l.variantId === chain.variantId || !correction);
    const date = type === mover ? day(this.int(0, 20)) : day(0);
    const ext = correction || (type === "credit_note" && this.random() < 0.15) ? { stock: { ...r.data.ext.stock, restock: false } } : r.data.ext;
    ok(await admin.put(`/${module}/documents/${r.data.id}`, { ...r.data, date, dueDate: null, supplierReference: `H-${++unique}`, ext, lines }));
    await this.validate(chain, { id: r.data.id, type, date, quantity, moved: 0, from: from.id, alive: true, warehouse: chain.warehouse }, ext?.stock?.restock === false);
  }

  /** Validates, and half of the time cancels at once: nothing may remain of it. */
  async validate(chain: Chain, doc: Doc, goodsStay = false) {
    const before = this.snapshot();
    const undo = this.random() < 0.3;
    const url = `/${chain.module}/documents/${doc.id}`;
    ok(await admin.post(`${url}/validate`));
    if (undo) {
      ok(await admin.post(`${url}/cancel`, { reason: "essai" }));
      const after = this.snapshot();
      expect(after, `${doc.type} ${chain.module} validated then cancelled: ${this.journal.slice(-12).join(" | ")}`).toBe(before);
      return;
    }
    chain.docs.push(doc);
    const sign = chain.module === "sales" ? -1 : 1;
    if (doc.type === "credit_note") doc.moved = goodsStay ? 0 : -Math.min(doc.quantity, this.total(chain));
    else if (doc.type !== "order") doc.moved = Math.min(doc.quantity, this.missing(chain));
    this.move(this.key(chain, doc), sign * doc.moved);
  }
  total = (c: Chain) => Math.max(0, c.docs.reduce((n, d) => n + d.moved, 0));
  /** A unit delivered and a unit invoiced are the same one: the larger of both has to move. */
  missing(c: Chain, moversOnly = false) {
    const live = c.docs.filter((d) => d.alive);
    const sum = (list: Doc[], of: (d: Doc) => number) => list.reduce((n, d) => n + of(d), 0);
    const movers = live.filter((d) => d.type === "delivery" || d.type === "receipt");
    const invoices = live.filter((d) => d.type === "invoice");
    const needed = Math.max(sum(movers, (d) => d.quantity), moversOnly ? 0 : sum(invoices, (d) => d.quantity));
    return Math.max(0, Math.min(c.quantity, needed) - sum([...movers, ...invoices], (d) => d.moved));
  }

  async cancel() {
    const chain = this.pick(this.chains);
    const doc = chain && this.pick(chain.docs.filter((d) => d.alive));
    if (!doc) return;
    const r = await admin.post(`/${chain.module}/documents/${doc.id}/cancel`, { reason: "essai" });
    if (chain.docs.some((d) => d.alive && d.from === doc.id)) return expect(r.status).toBe(409);
    ok(r);
    const sign = chain.module === "sales" ? -1 : 1;
    // a credit note may already have given back what this document moved
    const undone = doc.type === "credit_note" ? doc.moved : Math.min(doc.moved, this.total(chain));
    this.move(this.key(chain, doc), -sign * undone);
    doc.moved -= undone;
    doc.alive = false;
    if (doc.type === "credit_note" || doc.type === "order") return;
    for (const d of chain.docs.filter((x) => x.alive && (x.type === "delivery" || x.type === "receipt")).sort((a, b) => a.id - b.id)) {
      const take = Math.min(this.missing(chain, true), d.quantity - d.moved);
      d.moved += take;
      this.move(this.key(chain, d), sign * take);
    }
  }

  async close() {
    const chain = this.pick(this.chains.filter((c) => c.docs[0]?.type === "order" && c.docs[0].alive));
    if (!chain) return;
    ok(await admin.post(`/${chain.module}/documents/${chain.docs[0].id}/${chain.closed ? "reopen" : "close"}`, { reason: "reste annulé" }));
    chain.closed = !chain.closed;
  }

  private operation = async (type: string, warehouseId: number, lines: { variantId: number; quantity: number }[], extra = {}) =>
    ok(await admin.post("/stock/operations", { type, date: day(this.int(0, 30)), warehouseId, lines, ...extra })).id as number;

  async adjust() {
    const [variantId, warehouse, quantity] = [this.pick(this.articles), this.pick(this.depots), this.quantity() * (this.random() < 0.7 ? 1 : -1)];
    ok(await admin.post(`/stock/operations/${await this.operation("adjustment", warehouse, [{ variantId, quantity }])}/validate`));
    this.move(`${variantId}:${warehouse}`, quantity);
  }

  async transfer() {
    const [from, to] = this.random() < 0.5 ? this.depots : [...this.depots].reverse();
    const [variantId, quantity] = [this.pick(this.articles), this.quantity()];
    const costs = () => JSON.stringify(all("select variant_id, avg_cost from stock_costs order by 1"));
    const before = costs();
    ok(await admin.post(`/stock/operations/${await this.operation("transfer", from, [{ variantId, quantity }], { targetWarehouseId: to })}/validate`));
    this.move(`${variantId}:${from}`, -quantity);
    this.move(`${variantId}:${to}`, quantity);
    expect(costs()).toBe(before);
  }

  /** A sheet typed now and validated later. Another sheet may correct the same article meanwhile. */
  async count() {
    if (this.counts.length && this.random() < 0.6) {
      const [sheet] = this.counts.splice(this.int(0, this.counts.length - 1), 1);
      ok(await admin.post(`/stock/operations/${sheet.id}/validate`));
      for (const l of sheet.lines) {
        this.move(l.key, l.correction);
        for (const other of this.counts) for (const o of other.lines) if (o.key === l.key) o.correction -= l.correction;
      }
      return;
    }
    const warehouse = this.pick(this.depots);
    const lines = this.articles.filter(() => this.random() < 0.6).map((variantId) => {
      const key = `${variantId}:${warehouse}`;
      const recorded = this.levels.get(key) ?? 0;
      const quantity = Math.max(0, recorded + (this.random() < 0.5 ? 0 : this.int(-3, 3) * 1000));
      return { variantId, quantity, key, correction: quantity - recorded };
    });
    if (!lines.length) return;
    this.counts.push({ id: await this.operation("count", warehouse, lines.map(({ variantId, quantity }) => ({ variantId, quantity }))), lines: lines.map(({ key, correction }) => ({ key, correction })) });
  }

  async step() {
    const r = this.random();
    const act = r < 0.1 ? "cancel" : r < 0.5 ? "next" : r < 0.56 ? "adjust" : r < 0.62 ? "transfer" : r < 0.7 ? "count" : r < 0.73 ? "close" : "start";
    const [module, type] = [this.pick<Module>(["sales", "purchases", "purchases"]), this.pick(["order", "order", "mover", "invoice"])];
    this.journal.push(act === "start" ? `${module} ${type}` : act);
    if (act === "start") await this.start(module, type === "mover" ? (module === "sales" ? "delivery" : "receipt") : type);
    else await this[act]();
  }

  async check() {
    const where = this.journal.slice(-15).join(" | ");
    const ids = this.articles.join(",");
    const ledger = all<{ k: string; q: number }>(`select variant_id || ':' || warehouse_id as k, sum(quantity) as q from stock_movements where variant_id in (${ids}) group by 1`);
    const cached = all<{ k: string; q: number }>(`select variant_id || ':' || warehouse_id as k, quantity as q from stock_levels where variant_id in (${ids})`);
    const clean = (rows: { k: string; q: number }[]) => Object.fromEntries(rows.filter((x) => x.q).map((x) => [x.k, x.q]).sort());
    expect(clean(cached), where).toEqual(clean([...this.levels].map(([k, q]) => ({ k, q }))));
    expect(clean(ledger), where).toEqual(clean(cached));
    expect(all("select 1 from stock_movements where variant_id = ?", service), where).toEqual([]);

    const screen = ok(await admin.get(`/stock/levels?pageSize=500&ids=${this.articles.join(",")}`));
    const reserved = open("sales", this.articles);
    let value = 0;
    for (const variantId of this.articles) {
      const row = screen.items.find((i: any) => i.variantId === variantId);
      expect(row.reserved, where).toBe(this.depots.reduce((n, w) => n + (reserved.get(`${variantId}:${w}`) ?? 0), 0));
      const stored = all<{ c: number }>("select avg_cost as c from stock_costs where variant_id = ?", variantId)[0]?.c ?? null;
      if (stored != null) expect(Number.isInteger(stored) && stored >= 0, `cost ${stored} after ${where}`).toBe(true);
      const expected = replay(variantId);
      if (expected !== undefined && stored != null) expect(stored, where).toBe(expected);
      value += Math.max(0, row.onHand) * (row.unitCost ?? 0);
    }
    expect(Math.abs(screen.sums.value - value / 1000), where).toBeLessThanOrEqual(1);
  }
}

describe("random sequences", () => {
  it.each(Array.from({ length: SEEDS }, (_, i) => FIRST + i))("keep quantities, reservations and costs right (seed %i)", { timeout: 600_000 }, async (seed) => {
    const suffix = `${seed}-${++unique}`;
    const articles: number[] = [];
    for (const n of [1, 2, 3]) articles.push(ok(await admin.post("/products/items", { sku: `HAS-${suffix}-${n}`, name: `Hasard ${suffix} ${n}`, type: "stock", variants: [{ sku: `HAS-${suffix}-${n}` }], ...(n === 1 ? { suppliers: [{ supplierId: supplier, purchasePrice: 7_000 }] } : {}) })).variants[0].id);
    const depots: number[] = [];
    for (const n of [1, 2]) depots.push(ok(await admin.post("/stock/warehouses", { code: `H${suffix}-${n}`, name: `Dépôt ${suffix} ${n}` })).id);
    const world = new World(seed, articles, depots);
    for (let i = 0; i < STEPS; i++) {
      await world.step();
      await world.check();
      // requests answered in the process never leave the event loop a turn: without one, closed statements are never freed
      await new Promise((r) => setImmediate(r));
    }
  });
});
