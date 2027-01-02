// Random days of a company, always the same ones for a seed: whatever the order, the books must say what the other modules say.
// More of them: LEDGER_SEEDS=1,2,3 LEDGER_STEPS=400 npx vitest run src/ledger-consistency.test.ts
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

const seeds = (process.env.LEDGER_SEEDS ?? "7").split(",").map(Number);
const STEPS = Number(process.env.LEDGER_STEPS ?? 130);
const L = "/ledger";
const now = new Date().getFullYear();
const today = new Date().toLocaleDateString("sv-SE");
const YEARS = [now - 2, now - 1, now].map(String);
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };

let admin: Client;
let sql: { all: <T = any>(q: string, ...a: unknown[]) => T[]; get: <T = any>(q: string, ...a: unknown[]) => T | undefined };
let sync: { forgetSync(): void; syncLedger(): void };

/** Small, fast and the same everywhere (mulberry32). */
function dice(seed: number) {
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (a: number, b: number) => a + Math.floor(next() * (b - a + 1));
  return { int, chance: (p: number) => next() < p, pick: <T>(x: readonly T[]): T => x[int(0, x.length - 1)]! };
}

/* ───────── what the other modules say, in their own tables ───────── */

const n = (q: string, ...a: unknown[]) => sql.get<{ n: number | null }>(q, ...a)?.n ?? 0;
const docs = (module: string, party: string) => `select d.${party} as party, sum(case when d.type = 'invoice' then d.total else -d.total end) as n from ${module}_documents d where d.type in ('invoice', 'credit_note') and d.status = 'validated' group by 1`;
const paid = (kind: string) => `select ${kind}_id as party, sum(case when direction = 'in' then 1 else -1 end * (amount + withholding)) as n from payments where party_kind = '${kind}' and status = 'validated' and instrument_status <> 'rejected' group by 1`;
function expected() {
  const party = (kind: string, module: string, sign: number) => {
    const out = new Map<number, number>();
    for (const r of sql.all(docs(module, `${kind}_id`))) out.set(r.party, sign * r.n);
    for (const r of sql.all(paid(kind))) out.set(r.party, (out.get(r.party) ?? 0) - r.n);
    return [...out].filter(([, v]) => v).sort((a, b) => a[0] - b[0]);
  };
  const waiting = (where: string) => n(`select sum(case when direction = 'in' then amount else -amount end) as n from payments where status = 'validated' and instrument_status in ('pending', 'deposited') and ${where}`);
  const tax = (module: string) => n(`select sum(case when type = 'invoice' then tax else -tax end) as n from ${module}_documents where type in ('invoice', 'credit_note') and status = 'validated'`);
  const net = (module: string, col: string) => n(`select sum(case when type = 'invoice' then ${col} else -(${col}) end) as n from ${module}_documents where type in ('invoice', 'credit_note') and status = 'validated'`);
  return {
    customers: party("customer", "sales", 1), suppliers: party("supplier", "purchase", -1),
    cheques: waiting("direction = 'in' and method = 'check'"), drafts: waiting("direction = 'in' and method = 'draft'"), promised: waiting("direction = 'out' and (method = 'draft' or coalesce(due_date, date) > date)"),
    cash: n("select sum(case when direction = 'in' then amount else -amount end) as n from payments where status = 'validated' and method = 'cash'"),
    bank: n(`select sum(case when direction = 'in' then amount else -amount end) as n from payments where status = 'validated' and method <> 'cash' and instrument_status <> 'rejected' and not (method in ('check', 'draft') and instrument_status in ('pending', 'deposited') and (direction = 'in' or method = 'draft' or coalesce(due_date, date) > date))`),
    withheld: n("select sum(case when direction = 'in' then withholding else -withholding end) as n from payments where status = 'validated' and instrument_status <> 'rejected' and party_kind = 'customer'"),
    withholding: n("select sum(case when direction = 'in' then withholding else -withholding end) as n from payments where status = 'validated' and instrument_status <> 'rejected' and party_kind = 'supplier'"),
    vatSales: -tax("sales"), vatPurchases: tax("purchase"), sales: -net("sales", "net"), purchases: net("purchase", "net + fodec"),
  };
}

/* ───────── what the books say: documents only, what is typed by hand and the year ends apart ───────── */

const OWN = "e.source_key glob 'sales:*' or e.source_key glob 'purchases:*' or e.source_key glob 'payment:*' or e.source_key glob 'paid:*' or e.source_key glob 'rejected:*'";
const books = (...accounts: string[]) => n(`select sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where (${OWN}) and (${accounts.map((a) => `l.account glob '${a}*'`).join(" or ")})`);
const byParty = (kind: string) => sql.all(`select l.party_id as party, sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where (${OWN}) and l.party_kind = ? group by 1 having n <> 0 order by 1`, kind).map((r) => [r.party, r.n]);
const inBooks = () => ({
  customers: byParty("customer"), suppliers: byParty("supplier"), cheques: books("5312"), drafts: books("413"), promised: books("403"), cash: books("541"), bank: books("5321"),
  withheld: books("4341"), withholding: books("432"), vatSales: books("43671"), vatPurchases: books("43666", "43662"), sales: books("70"), purchases: books("60", "61", "62", "2"),
});

const dump = () => JSON.stringify([
  sql.all("select id, journal, date, label, piece, number, source_key, hash, facts, review from ledger_entries order by id"),
  sql.all("select entry_id, position, account, party_kind, party_id, label, debit, credit, letter from ledger_lines order by entry_id, position, id"),
]);
/** Numbered entries, as handed over: only a reopening may take one back. */
const frozen = () => new Map(sql.all(
  `select e.id, e.number || '|' || e.journal || '|' || e.date || '|' || e.label || '|' || coalesce(e.piece, '') || '|' || (select group_concat(l.account || ':' || coalesce(l.party_id, '') || ':' || l.debit || ':' || l.credit) from (select * from ledger_lines x where x.entry_id = e.id order by x.position) l) as said
   from ledger_entries e where e.number is not null`).map((r) => [r.id, r.said as string]));

async function check(what: string) {
  await admin.get(`${L}/entries`);
  expect(sql.all("select e.id, e.source_key from ledger_entries e join ledger_lines l on l.entry_id = e.id group by e.id having sum(l.debit) <> sum(l.credit)"), what).toEqual([]);
  expect(inBooks(), what).toEqual(expected());
  const before = dump();
  sync.forgetSync();
  sync.syncLedger();
  expect(dump() === before, `${what}: a second reading changes nothing`).toBe(true);
  for (const y of YEARS) {
    const to = y === String(now) ? today : `${y}-12-31`;
    const st = ok(await admin.get(`${L}/statements?to=${to}`));
    const trial = ok(await admin.get(`${L}/balance?from=${y}-01-01&to=${to}`)).items as any[];
    const sum = (k: string, t = /./) => trial.reduce((s, r) => s + (t.test(r.account) ? r[k] : 0), 0);
    const row = (part: string, key: string) => st[part].find((r: any) => r.key === key).amount;
    expect([st.gap, sum("opening"), sum("debit") - sum("credit"), sum("closing")], `${what} ${y}`).toEqual([0, 0, 0, 0]);
    expect([row("assets", "total"), st.result, row("liabilities", "result")], `${what} ${y}`).toEqual([row("liabilities", "total"), -sum("closing", /^[67]/) || 0, st.result]);
    expect(row("cash", "closing"), `${what} ${y}`).toBe(sum("closing", /^5[3-8]/));
  }
}

describe("the books after random days", () => {
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    const { raw } = await import("./db/raw");
    sql = raw() as any;
    sync = await import("./modules/ledger/sync");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["STB", "BIAT"] });
    // what the demo brings is after the first day: everything is in the entries, nothing in the opening balances
    expect(n("select count(*) as n from (select date from payments union all select date from sales_documents union all select date from purchase_documents) where date < ?", `${YEARS[0]}-01-01`)).toBe(0);
    ok(await admin.post(`${L}/start`, { year: YEARS[0] }));
  });
  afterAll(stopApp);

  for (const seed of seeds) it(`seed ${seed}`, { timeout: 600_000 }, async () => {
    const d = dice(seed);
    const party = { customer: [] as number[], supplier: [] as number[] };
    for (let i = 0; i < 3; i++) {
      party.customer.push(ok(await admin.post("/sales/customers", { code: `C${seed}-${i}`, name: `Client ${seed} ${i}`, kind: "company", matriculeFiscal: "7654321/A/M/000" }), 201).id);
      party.supplier.push(ok(await admin.post("/products/suppliers", { code: `F${seed}-${i}`, name: `Fournisseur ${seed} ${i}`, matriculeFiscal: "7654323/A/M/000" }), 201).id);
    }
    const made = { sales: [] as any[], purchases: [] as any[], payments: [] as any[] };
    const day = () => { const at = new Date(Date.UTC(now - 2, 0, 1) + d.int(0, 729) * 86_400_000).toISOString().slice(0, 10); return at > today ? today : at; };
    const words = ["Boulons", "Loyer du dépôt", "Ordinateur portable", "Transport", "Vis inox", "Honoraires du comptable"];
    const line = () => ({ sourceLineId: null, variantId: null, sku: null, description: d.pick(words), unit: null, quantity: d.int(1, 9) * d.pick([1000, 500, 333]), unitPrice: d.int(1, 900_000), discountBp: d.pick([0, 0, 500, 1250]), taxBp: d.pick([1900, 1900, 700, 1300, 0]), fodec: d.chance(0.2) });
    const reason = { reason: "Erreur" };
    const log: string[] = [];
    let states = { refused: 0, done: 0 };
    const tried = (r: { status: number; data: any }) => { if (r.status >= 500) throw new Error(JSON.stringify(r.data)); states[r.status < 300 ? "done" : "refused"]++; return r.status < 300 ? r.data : null; };
    let held = frozen();
    let steps = 0;

    const acts: [number, string, () => Promise<unknown>][] = [
      [10, "sale", async () => { const x = tried(await admin.post("/sales/documents", { type: "invoice", date: day(), customerId: d.pick(party.customer), discountBp: 0, lines: Array.from({ length: d.int(1, 4) }, line) })); if (x) { const v = tried(await admin.post(`/sales/documents/${x.id}/validate`, { acknowledge: true, confirmed: true })); if (v) made.sales.push(v); } }],
      [8, "purchase", async () => { const at = day(); const x = tried(await admin.post("/purchases/documents", { type: "invoice", date: at, receivedOn: d.chance(0.2) ? day() : null, supplierId: d.pick(party.supplier), supplierReference: `R${seed}-${steps}`, lines: Array.from({ length: d.int(1, 4) }, line) })); if (x) { const v = tried(await admin.post(`/purchases/documents/${x.id}/validate`, {})); if (v) made.purchases.push(v); } }],
      [4, "credit", async () => {
        const module = d.pick(["sales", "purchases"] as const);
        if (!made[module].length) return;
        const from = d.pick(made[module]);
        const x = tried(await admin.post(`/${module}/documents/convert`, { type: "credit_note", sourceIds: [from.id], date: from.date }));
        if (!x) return;
        const part = { ...x, supplierReference: `AV${steps}`, lines: x.lines.map((l: any) => ({ ...l, quantity: Math.max(1, Math.round(l.quantity / d.int(1, 2))), unitPrice: d.chance(0.3) ? Math.round(l.unitPrice / 3) : l.unitPrice })) };
        tried(await admin.put(`/${module}/documents/${x.id}`, part));
        const v = tried(await admin.post(`/${module}/documents/${x.id}/validate`, {}));
        if (v) made[module].push(v); else await admin.del(`/${module}/documents/${x.id}`);
      }],
      [3, "cancel", async () => { const module = d.pick(["sales", "purchases"] as const); if (made[module].length) tried(await admin.post(`/${module}/documents/${d.pick(made[module]).id}/cancel`, reason)); }],
      [3, "correct", async () => { if (!made.sales.length) return; const x = ok(await admin.get(`/sales/documents/${d.pick(made.sales).id}`)); tried(await admin.post(`/sales/documents/${x.id}/correct`, { ...x, lines: [line()], reason: "Prix", received: false })); }],
      [12, "payment", async () => {
        const kind = d.pick(["customer", "customer", "supplier"] as const);
        const id = d.pick(party[kind]);
        const open = ok(await admin.get(`/payments/open/${kind}/${id}`));
        const doc = (open.invoices ?? open.documents ?? open.items ?? (Array.isArray(open) ? open : [])).find((o: any) => o.remaining > 0);
        const usual = kind === "customer" ? "in" : "out";
        const direction = d.chance(0.9) ? usual : usual === "in" ? "out" : "in";
        const at = day();
        const whole = direction === usual && doc && d.chance(0.6);
        const base = whole && d.chance(0.4) ? doc.remaining : 0;
        const withholding = Math.round((base * 100) / 10_000);
        const value = whole ? doc.remaining : d.int(1_000, 2_000_000);
        const method = d.pick(["cash", "check", "check", "draft", "transfer", "card"] as const);
        const x = tried(await admin.post("/payments/payments", { partyKind: kind, direction, partyId: id, date: at, method, amount: value - withholding, withholdingBase: base, withholdingBp: base ? 100 : 0, instrumentNumber: method === "check" || method === "draft" ? `${seed}${steps}00` : null, bank: d.pick(["STB", "BIAT", null]), dueDate: method === "draft" || d.chance(0.5) ? (d.chance(0.5) ? at : today > at ? today : at) : null, allocations: whole ? [{ documentId: doc.id, amount: value }] : [], allowDuplicate: true }));
        if (x) made.payments.push(x);
      }],
      [10, "instrument", async () => { const list = made.payments.filter((p) => p.method === "check" || p.method === "draft"); if (!list.length) return; const p = d.pick(list); const at = day(); tried(await admin.post("/payments/instruments", { ids: [p.id], action: d.pick(["deposit", "paid", "paid", "rejected", "pending"]), date: at < p.date ? p.date : at, bank: d.pick(["STB", "BIAT"]), reason: "Essai" })); }],
      [3, "cancel payment", async () => { if (made.payments.length) tried(await admin.post(`/payments/payments/${d.pick(made.payments).id}/cancel`, reason)); }],
      [3, "typed", async () => tried(await admin.post(`${L}/operations/expense`, { date: day(), kind: d.pick(["rent", "energy", "bank"]), amount: d.int(1_000, 900_000), vat: d.int(0, 900), treasury: d.pick(["541", "5321"]) }))],
      [1, "declaration", async () => {
        const url = `/accounting/declarations/${YEARS[0]}-0${d.int(1, 3)}`;
        const x = (await admin.get(url)).data;
        if (!x?.declaration) return;
        if (x.status === "filed") return void tried(await admin.post(`${url}/reopen`, reason));
        tried(await admin.post(`${url}/file`, { filedOn: today, reference: "Q", total: x.declaration.total, vatCredit: x.declaration.vat.credit }));
      }],
      [2, "account", async () => { const e = d.pick((await admin.get(`${L}/entries?journal=AC&pageSize=100`)).data.items as any[]); if (e) tried(await admin.post(`${L}/entries/${e.id}/account`, { account: d.pick(["607", "613", "624", "22822"]), always: d.chance(0.3) })); }],
      [2, "assets", async () => {
        const list = ok(await admin.get(`${L}/assets`)).proposed as any[];
        const a = list.find((x) => x.lineId && x.quantity === Math.round(x.quantity / 1000) * 1000) ?? list[0];
        if (a?.lineId) tried(await admin.post(`${L}/assets/from-purchase`, { lines: [{ lineId: a.lineId, label: "PC", account: a.account, rateBp: 3333, startDate: a.date, quantity: a.quantity, each: false }] }));
      }],
      [1, "rates", async () => { const s = ok(await admin.get(`${L}/settings`)); tried(await admin.put(`${L}/settings`, { ...s, vatByRate: !s.vatByRate })); }],
      [4, "validate", async () => { const s = ok(await admin.get(`${L}/settings`)); const from = s.lockedUntil ? new Date(Date.parse(s.lockedUntil) + 86_400_000).toISOString().slice(0, 7) : `${YEARS[0]}-01`; if (tried(await admin.post(`${L}/closing/months/${from.slice(0, 5)}${String(Math.min(12, Number(from.slice(5)) + d.int(0, 1))).padStart(2, "0")}/validate`))) held = frozen(); }],
      [1, "year end", async () => { const y = d.pick(YEARS.slice(0, 2)); for (const [step, amount] of [["cutoff"], ["stock", d.int(0, 9_000_000)], ["depreciation"], ["tax", d.int(0, 900_000)]] as const) tried(await admin.put(`${L}/closing/years/${y}/${step}`, { amount })); if (d.chance(0.6)) tried(await admin.post(`${L}/closing/years/${y}/close`)); held = frozen(); }],
      [3, "reopen", async () => { const s = ok(await admin.get(`${L}/settings`)); if (s.lockedUntil && tried(await admin.post(`${L}/closing/months/${s.lockedUntil.slice(0, 7)}/reopen`, reason))) held = frozen(); }],
    ];
    const total = acts.reduce((s, [w]) => s + w, 0);
    for (; steps < STEPS; steps++) {
      let w = d.int(1, total);
      const [, name, act] = acts.find(([x]) => (w -= x) <= 0)!;
      await act();
      log.push(name);
      const at = `seed ${seed}, step ${steps}: ${log.slice(-4).join(", ")}`;
      await admin.get(`${L}/entries`);
      const is = frozen();
      for (const [id, said] of held) expect(is.get(id), `${at}: a validated entry stays`).toBe(said);
      if (steps % 5 === 4) await check(at);
    }
    if (process.env.LEDGER_SEEDS) process.stderr.write(`${JSON.stringify([seed, states, n("select count(*) as n from ledger_entries"), ok(await admin.get(`${L}/settings`)).lockedUntil])}\n`);
    await check("at the end");
    // everything open again: the corrections are gone, and the books are those of a company that never validated anything
    while (ok(await admin.get(`${L}/settings`)).lockedUntil) ok(await admin.post(`${L}/closing/months/${ok(await admin.get(`${L}/settings`)).lockedUntil.slice(0, 7)}/reopen`, reason));
    await check("opened again");
    const auto = () => sql.all(`select e.source_key as k, e.journal, e.date, e.label, l.account, l.party_id as party, l.debit, l.credit, l.letter is not null as settled from ledger_entries e join ledger_lines l on l.entry_id = e.id where e.hash is not null order by 1, l.position`);
    const after = auto();
    const { sqlite } = await import("./db/client");
    sqlite.prepare("delete from ledger_entries where hash is not null or source_key like '%#%'").run();
    sync.forgetSync();
    sync.syncLedger();
    expect(after).toEqual(auto());
  });
});
