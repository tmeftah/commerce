// A small company sells at random: quotes, orders, BL, invoices and avoirs are made, merged, corrected, cancelled and
// paid in any order. After every step the books must hold, worked out again here from the raw tables.
// SEED=7 STEPS=2000 replays or lengthens a run.
import { afterAll, beforeAll, expect, it } from "vitest";
import { DOCUMENT_FLOW, type DocumentType } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

const STEPS = Number(process.env.STEPS ?? 250);
let seed = Number(process.env.SEED ?? 20270102);
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const int = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));
const pick = <T>(list: T[]): T => list[int(0, list.length - 1)];

let admin: Client;
let today: string;
let initial: Map<number, number>;
const customers: number[] = [];
const articles: number[] = [];
const trace: string[] = [];

interface Doc { id: number; type: DocumentType; status: string; number: string | null; customer_id: number; date: string; gross: number; discount: number; net: number; fodec: number; tax: number; stamp: number; total: number; tax_groups: string; ext: string; corrected_at: number | null }
interface Line { id: number; document_id: number; source_line_id: number | null; variant_id: number | null; quantity: number; unit_price: number; price_ttc: number | null; discount_bp: number; tax_bp: number; fodec: number; gross: number; discount: number; net: number; fodec_amount: number; tax: number; total: number }

const read = async <T>(query: string) => (await import("./db/client")).sqlite.prepare(query).all() as T[];
const sum = <T>(list: T[], of: (x: T) => number) => list.reduce((n, x) => n + of(x), 0);

/* ───────────── the amounts of a document, in exact integers ───────────── */

const div = (n: bigint, d: bigint) => (2n * n + d) / (2n * d); // rounded half up
function amounts(lines: Line[]) {
  const B = 10_000n;
  const rates = new Map<number, { ht: bigint; tax: bigint }>();
  const running = new Map<string, { ttc: bigint; net: bigint; fodec: bigint }>();
  let [net, fodec] = [0n, 0n];
  for (const l of lines) {
    const [q, t, f, d] = [BigInt(l.quantity), BigInt(l.tax_bp), l.fodec ? 100n : 0n, BigInt(l.discount_bp)];
    const rate = rates.get(l.tax_bp) ?? { ht: 0n, tax: 0n };
    rates.set(l.tax_bp, rate);
    if (l.price_ttc == null) {
      const gross = div(q * BigInt(l.unit_price), 1000n);
      const n = gross - div(gross * d, B);
      const x = div(n * f, B);
      net += n; fodec += x; rate.ht += n + x;
    } else {
      const full = div(q * BigInt(l.price_ttc), 1000n);
      const key = `${l.tax_bp}:${l.fodec}`;
      const was = running.get(key) ?? { ttc: 0n, net: 0n, fodec: 0n };
      const ttc = was.ttc + full - div(full * d, B);
      const ht = div(ttc * B * B, (B + f) * (B + t));
      const x = div(ht * f, B);
      const now = { ttc, net: t ? ht : ttc - x, fodec: x };
      running.set(key, now);
      net += now.net - was.net; fodec += now.fodec - was.fodec;
      rate.tax += ttc - was.ttc - (now.net - was.net) - (now.fodec - was.fodec);
    }
  }
  const tax = [...rates].reduce((n, [bp, r]) => n + div(r.ht * BigInt(bp), B) + r.tax, 0n);
  return { net: Number(net), fodec: Number(fodec), tax: Number(tax) };
}

/* ───────────── what must always hold ───────────── */

const frozen = new Map<number, string>();
async function check(at: string) {
  const say = (what: string) => `${what}\n${trace.slice(-25).join("\n")}\n→ ${at}`;
  const docs = await read<Doc>("select * from sales_documents order by id");
  const lines = await read<Line>("select * from sales_document_lines order by document_id, position");
  const links = await read<{ source_id: number; target_id: number }>("select * from sales_document_links");
  const doc = new Map(docs.map((d) => [d.id, d]));
  const line = new Map(lines.map((l) => [l.id, l]));
  const of = new Map<number, Line[]>(docs.map((d) => [d.id, []]));
  for (const l of lines) of.get(l.document_id)!.push(l);
  const stock = (d: Doc) => (JSON.parse(d.ext).stock ?? {}) as { restock?: boolean; kept?: boolean };
  const isCorrection = (l: Line) => {
    const s = stock(doc.get(l.document_id)!);
    const src = line.get(l.source_line_id ?? 0);
    return s.restock === false && !s.kept && !!src && l.unit_price * (10_000 - l.discount_bp) < src.unit_price * (10_000 - src.discount_bp);
  };
  const kept = (l: Line) => { const s = stock(doc.get(l.document_id)!); return s.restock === false && !!s.kept; };

  for (const d of docs) {
    const own = of.get(d.id)!;
    const name = `${d.type} #${d.id} ${d.number ?? ""}`;
    // stored totals = lines = exact computation
    for (const k of ["gross", "discount", "net"] as const) expect(d[k], say(`${name}: ${k}`)).toBe(sum(own, (l) => l[k]));
    expect(d.fodec, say(`${name}: fodec`)).toBe(sum(own, (l) => l.fodec_amount));
    expect(d.total, say(`${name}: total`)).toBe(d.net + d.fodec + d.tax + d.stamp);
    const groups = JSON.parse(d.tax_groups) as { base: number; amount: number }[];
    expect(d.tax, say(`${name}: TVA by rate`)).toBe(sum(groups, (g) => g.amount));
    expect(d.net + d.fodec, say(`${name}: base by rate`)).toBe(sum(groups, (g) => g.base));
    expect(d.stamp, say(`${name}: timbre`)).toBe(d.type === "invoice" ? 1000 : 0);
    const exact = amounts(own);
    const trimmed = d.type === "credit_note" && d.status !== "draft" ? 2 * own.length + 2 : 0; // rounding taken off the last avoir
    const off = exact.net + exact.fodec + exact.tax + d.stamp - d.total;
    expect(off >= 0 && off <= trimmed, say(`${name}: ${d.total} instead of ${exact.net + exact.fodec + exact.tax + d.stamp}`)).toBe(true);
    // a validated document no longer changes, unless it is corrected (a cancelled avoir may lose its source line then)
    if (d.status !== "draft") {
      const now = JSON.stringify([d.number, d.date, d.customer_id, d.total, d.tax_groups, d.ext, d.corrected_at, own.map((l) => [l.id, l.quantity, l.unit_price, l.total])]);
      if (frozen.has(d.id)) expect(now, say(`${name} changed`)).toBe(frozen.get(d.id));
      frozen.set(d.id, now);
    }
  }

  // numbers follow one another, without gap or double
  for (const type of Object.keys(DOCUMENT_FLOW)) {
    const numbers = docs.filter((d) => d.type === type && d.number).map((d) => Number(d.number!.split("-")[1])).sort((a, b) => a - b);
    expect(numbers, say(`numbers of ${type}`)).toEqual(numbers.map((_, i) => i + 1));
  }
  expect(docs.filter((d) => (d.status === "draft") !== (d.number == null)).map((d) => d.id), say("number of a draft")).toEqual([]);

  // links: same customer, nothing standing on a document that does not stand, every source known
  const linked = new Set(links.map((l) => `${l.source_id}>${l.target_id}`));
  for (const l of links) expect(doc.get(l.source_id)!.customer_id, say(`link ${l.source_id}>${l.target_id}`)).toBe(doc.get(l.target_id)!.customer_id);
  const below = new Map<number, Line[]>();
  for (const l of lines) {
    if (!l.source_line_id) continue;
    const from = line.get(l.source_line_id)!;
    below.set(from.id, [...(below.get(from.id) ?? []), l]);
    expect(linked.has(`${from.document_id}>${l.document_id}`), say(`no link ${from.document_id}>${l.document_id}`)).toBe(true);
    if (doc.get(l.document_id)!.status !== "cancelled") expect(doc.get(from.document_id)!.status, say(`source of #${l.document_id}`)).toBe("validated");
  }

  // each unit is delivered once and invoiced once, whatever the path; avoirs give back no more than the invoice
  const tree = (l: Line): Line[] => (below.get(l.id) ?? []).filter((c) => doc.get(c.document_id)!.status !== "cancelled").flatMap((c) => [c, ...tree(c)]);
  for (const l of lines) {
    if (doc.get(l.document_id)!.status !== "validated") continue;
    const all = tree(l);
    const on = (type: string) => all.filter((c) => doc.get(c.document_id)!.type === type);
    const given = (c: Line) => sum(on("credit_note").filter((x) => x.source_line_id === c.id && kept(x) && doc.get(x.document_id)!.status === "validated"), (x) => x.quantity);
    expect(sum(on("delivery"), (c) => c.quantity), say(`line ${l.id} delivered too much`)).toBeLessThanOrEqual(l.quantity);
    expect(sum(on("invoice"), (c) => c.quantity - given(c)), say(`line ${l.id} invoiced too much`)).toBeLessThanOrEqual(l.quantity);
    if (doc.get(l.document_id)!.type === "invoice") {
      const back = (below.get(l.id) ?? []).filter((c) => doc.get(c.document_id)!.type === "credit_note" && doc.get(c.document_id)!.status !== "cancelled" && !isCorrection(c));
      expect(sum(back, (c) => c.quantity), say(`line ${l.id} given back too much`)).toBeLessThanOrEqual(l.quantity);
    }
  }
  for (const d of docs.filter((x) => x.type === "invoice" && x.status === "validated")) {
    const avoirs = links.filter((l) => l.source_id === d.id).map((l) => doc.get(l.target_id)!).filter((x) => x.type === "credit_note" && x.status === "validated");
    expect(sum(avoirs, (x) => x.total), say(`avoirs of ${d.number}`)).toBeLessThanOrEqual(d.total - d.stamp);
  }

  // nobody buys here: the stock never goes above what it was, and the ledger of movements explains it
  const levels = await read<{ v: number; q: number; m: number }>("select variant_id as v, sum(quantity) as q, (select sum(quantity) from stock_movements m where m.variant_id = l.variant_id) as m from stock_levels l group by variant_id");
  for (const s of levels.filter((x) => articles.includes(x.v))) {
    expect(s.q, say(`stock of ${s.v}`)).toBe(s.m);
    expect(s.q, say(`stock of ${s.v} above what there ever was`)).toBeLessThanOrEqual(initial.get(s.v)!);
  }

  // reports: turnover, customer totals and balances
  const billed = docs.filter((d) => d.status === "validated" && (d.type === "invoice" || d.type === "credit_note"));
  const signed = (d: Doc, k: "net" | "total") => (d.type === "credit_note" ? -d[k] : d[k]);
  const { turnover } = await import("./modules/sales/figures");
  expect(turnover("2000-01-01", "2099-12-31"), say("turnover")).toBe(sum(billed, (d) => signed(d, "net")));
  const { partyBalances } = await import("./modules/payments/service");
  const { db } = await import("./db/client");
  const paid = new Map((await read<{ c: number; n: number }>("select customer_id as c, sum(case when direction = 'in' then amount else -amount end) as n from payments where status <> 'cancelled' and customer_id is not null group by customer_id")).map((p) => [p.c, p.n]));
  for (const c of customers) {
    const mine = sum(billed.filter((d) => d.customer_id === c), (d) => signed(d, "total"));
    const b = partyBalances(db, "customer", { partyIds: [c] })[0];
    expect(b?.balance ?? 0, say(`balance of customer ${c}`)).toBe(mine - (paid.get(c) ?? 0));
  }
}

/* ───────────── what people do ───────────── */

const line = () => {
  const variantId = rnd() < 0.9 ? pick(articles) : null;
  return { variantId, description: variantId ? "" : "Main d'œuvre", quantity: pick([1000, 2000, 5000, 10_000, 1250, int(1, 30_000)]), unitPrice: pick([int(1, 900), int(1000, 900_000), 8_403]), discountBp: pick([0, 0, 0, 500, 1250, int(0, 9000)]), taxBp: pick([1900, 1900, 700, 1300, 0]), fodec: rnd() < 0.2 };
};
/** What the catalogue would propose, so that exact TTC prices come up. */
const catalogLine = async () => {
  const l = { ...line(), variantId: pick(articles) };
  const [p] = (await admin.post("/products/prices/resolve", { priceListId: 1, date: today, items: [{ variantId: l.variantId, qty: l.quantity }] })).data;
  return { ...l, unitPrice: p.ht, taxBp: p.taxBp, fodec: p.fodec ?? false };
};
const some = async () => Promise.all(Array.from({ length: int(1, 4) }, () => (rnd() < 0.5 ? catalogLine() : line())));

async function act(): Promise<string> {
  const docs = await read<Doc>("select * from sales_documents order by id desc limit 60");
  const of = (status: string, types?: string[]) => docs.filter((d) => d.status === status && (!types || types.includes(d.type)));
  const get = async (id: number) => (await admin.get(`/sales/documents/${id}`)).data;
  const run = async (label: string, call: Promise<{ status: number; data: any }>) => {
    const r = await call;
    expect(r.status, `${label}: ${JSON.stringify(r.data)}\n${trace.slice(-25).join("\n")}`).toBeLessThan(500);
    return `${label} ${r.status}${r.status >= 400 ? ` ${r.data.error.message} ${JSON.stringify(r.data.error.fields ?? "")}` : ` #${r.data?.id ?? ""}`}`;
  };
  const drafts = of("draft");
  const standing = of("validated");
  switch (pick(["create", "create", "validate", "validate", "validate", "validate", "convert", "convert", "convert", "merge", "avoir", "avoir", "edit", "cancel", "cancel", "delete", "link", "link", "correct", "duplicate", "close", "pay"])) {
    case "create": {
      const type = pick(["quote", "order", "order", "delivery", "delivery", "invoice"]);
      return run(`create ${type}`, admin.post("/sales/documents", { type, customerId: pick(customers), date: today, lines: await some() }));
    }
    case "validate": {
      if (!drafts.length) return "";
      const d = pick(drafts);
      const twice = rnd() < 0.1;
      const call = admin.post(`/sales/documents/${d.id}/validate`);
      if (twice) expect((await admin.post(`/sales/documents/${d.id}/validate`)).status + (await call).status).not.toBe(400);
      return run(`validate ${d.type} #${d.id}`, call);
    }
    case "convert": {
      const from = standing.filter((d) => DOCUMENT_FLOW[d.type].targets.length);
      if (!from.length) return "";
      const d = pick(from);
      const type = pick(DOCUMENT_FLOW[d.type].targets);
      const r = await admin.post("/sales/documents/convert", { type, sourceIds: [d.id], date: today });
      if (r.status === 201 && rnd() < 0.5) {
        // a part only
        const lines = r.data.lines.map((l: Line) => ({ ...l, quantity: Math.max(1, Math.floor(l.quantity * pick([1, 0.5, 0.3]))) })).filter((_: unknown, i: number) => !i || rnd() < 0.8);
        return run(`convert ${d.type} #${d.id} → ${type} #${r.data.id}, a part`, admin.put(`/sales/documents/${r.data.id}`, { ...r.data, lines }));
      }
      return run(`convert ${d.type} #${d.id} → ${type}`, Promise.resolve(r));
    }
    case "merge": {
      const type = pick(["order", "delivery"]);
      const customer = pick(customers);
      const ids = standing.filter((d) => d.type === type && d.customer_id === customer).slice(0, 3).map((d) => d.id);
      return ids.length > 1 ? run(`merge ${type} ${ids}`, admin.post("/sales/documents/convert", { type: "invoice", sourceIds: ids, date: today })) : "";
    }
    case "avoir": {
      const invoices = of("validated", ["invoice"]);
      if (!invoices.length) return "";
      const r = await admin.post("/sales/documents/convert", { type: "credit_note", sourceIds: [pick(invoices).id], date: today });
      if (r.status >= 400) return run("avoir", Promise.resolve(r));
      const how = pick(["back", "back", "gone", "kept", "price"]);
      const stock = { back: {}, gone: { restock: false }, kept: { restock: false, kept: true }, price: { restock: false } }[how];
      const lines = r.data.lines.map((l: { quantity: number; unitPrice: number }) => (how === "price" ? { ...l, unitPrice: Math.floor(l.unitPrice / int(2, 10)) } : rnd() < 0.5 ? l : { ...l, quantity: Math.max(1, Math.floor(l.quantity / 2)) }));
      await run("", admin.put(`/sales/documents/${r.data.id}`, { ...r.data, lines, ext: { ...r.data.ext, stock: { ...r.data.ext?.stock, ...stock } } }));
      return run(`avoir ${how} #${r.data.id} of ${r.data.sources[0].number}`, rnd() < 0.7 ? admin.post(`/sales/documents/${r.data.id}/validate`) : Promise.resolve(r));
    }
    case "edit": {
      if (!drafts.length) return "";
      const d = await get(pick(drafts).id);
      const other = d.type !== "credit_note" && rnd() < 0.3;
      const lines = [...d.lines.filter(() => rnd() < 0.8), ...(d.type === "credit_note" ? [] : await some())].map((l) => (other ? { ...l, sourceLineId: null } : l));
      return run(`edit ${d.type} #${d.id}${other ? " for another customer" : ""}`, admin.put(`/sales/documents/${d.id}`, { ...d, customerId: other ? pick(customers) : d.customerId, lines }));
    }
    case "cancel": {
      if (!standing.length) return "";
      const d = pick(standing);
      return run(`cancel ${d.type} #${d.id}`, admin.post(`/sales/documents/${d.id}/cancel`, { reason: "Essai" }));
    }
    case "delete": return drafts.length ? run(`delete #${drafts[0].id}`, admin.del(`/sales/documents/${drafts[0].id}`)) : "";
    case "link": {
      // goods of an order typed again by hand, then linked to it
      const orders = of("validated", ["order", "delivery"]);
      if (!orders.length) return "";
      const d = await get(pick(orders).id);
      const made = await admin.post("/sales/documents", { type: pick(["delivery", "invoice"]), customerId: d.customerId, date: today, lines: d.lines.map((l: object) => ({ ...l, sourceLineId: null })) });
      return run(`link #${made.data.id} to #${d.id}`, admin.post(`/sales/documents/${made.data.id}/link`));
    }
    case "correct": {
      const invoices = of("validated", ["invoice"]);
      if (!invoices.length) return "";
      const d = await get(pick(invoices).id);
      const moved = rnd() < 0.3;
      const r = await admin.post(`/sales/documents/${d.id}/correct`, { ...d, customerId: moved ? pick(customers) : d.customerId, lines: d.lines.map((l: Line & { unitPrice: number }) => ({ ...l, unitPrice: l.unitPrice + int(0, 50) })), received: false, reason: "Essai" });
      if (r.status < 300) frozen.delete(d.id);
      return run(`correct #${d.id}`, Promise.resolve(r));
    }
    case "duplicate": return standing.length ? run("duplicate", admin.post(`/sales/documents/${pick(standing).id}/duplicate`)) : "";
    case "close": {
      const orders = of("validated", ["order"]);
      return orders.length ? run("close or reopen", rnd() < 0.5 ? admin.post(`/sales/documents/${pick(orders).id}/close`, { reason: "Essai" }) : admin.post(`/sales/documents/${pick(orders).id}/reopen`)) : "";
    }
    default: {
      const invoices = of("validated", ["invoice"]);
      if (!invoices.length) return "";
      const d = pick(invoices);
      const amount = Math.min(d.total, pick([d.total, 5000]));
      return run(`pay #${d.id}`, admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: d.customer_id, date: today, method: "cash", amount, allocations: [{ documentId: d.id, amount }] }));
    }
  }
}

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  today = new Date().toLocaleDateString("sv-SE");
  const ok = async (call: Promise<{ status: number; data: any }>) => { const r = await call; expect(r.status, JSON.stringify(r.data)).toBeLessThan(300); return r.data; };
  await ok(admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" }));
  const [{ taxRates }, warehouses] = [(await admin.get("/products/options")).data, (await admin.get("/stock/warehouses/options")).data];
  for (const [i, more] of [{}, { discountBp: 750 }, { vatExempt: true, exemptionRef: "AT-1" }].entries()) customers.push((await ok(admin.post("/sales/customers", { code: `RND${i}`, name: `Client ${i}`, kind: "individual", ...more }))).id);
  for (const [i, [bp, fodec]] of ([[1900, false], [1900, true], [700, false], [0, true]] as const).entries()) {
    const sku = `RND-${i}`;
    const p = await ok(admin.post("/products/items", { sku, name: `Article ${i}`, type: "stock", fodec, taxRateId: taxRates.find((t: { rateBp: number }) => t.rateBp === bp).id, variants: [{ sku }], prices: [{ priceListId: 1, price: int(100, 90_000), minQty: 1000 }] }));
    articles.push(p.variants[0].id);
  }
  const op = await ok(admin.post("/stock/operations", { type: "adjustment", date: today, warehouseId: warehouses.find((w: { isDefault: boolean }) => w.isDefault).id, reason: "Départ", lines: articles.map((variantId) => ({ variantId, quantity: 5_000_000 })) }));
  await ok(admin.post(`/stock/operations/${op.id}/validate`));
  // the documents of the demo data are not ours to check
  const { sqlite } = await import("./db/client");
  for (const t of ["payment_allocations", "payments", "sales_document_links", "sales_document_lines", "sales_documents"]) sqlite.exec(`delete from ${t}`);
  sqlite.exec("delete from sequences where key like 'sales.%'");
  initial = new Map(articles.map((v) => [v, 5_000_000]));
});
afterAll(stopApp);

it("keeps totals, numbers, links, quantities, stock and balances right, whatever is done", async () => {
  const done = new Map<string, number>();
  for (let i = 0; i < STEPS; i++) {
    const what = await act();
    if (!what) continue;
    trace.push(`${i}. ${what}`);
    const key = what.replace(/[#\d].*?( |$)/g, "").split(" ")[0] + (/ 20\d /.test(what) ? " ok" : " refused");
    done.set(key, (done.get(key) ?? 0) + 1);
    await check(trace.at(-1)!);
  }
  // a run that refuses everything would prove nothing
  for (const a of ["create", "validate", "convert", "avoir", "cancel", "link", "correct", "pay"]) expect(done.get(`${a} ok`) ?? 0, `${a}: ${JSON.stringify([...done])}`).toBeGreaterThan(0);
  if (process.env.PL) (await import("node:fs")).appendFileSync(process.env.PL, `${JSON.stringify([...done])}\n`);
}, 120_000);
