// Money: random but repeatable sequences of payments, bounced cheques, refunds and credit notes. After each step the
// raw rows are added up again, apart from the application's own code, and must agree with what it shows.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
const today = new Date().toLocaleDateString("sv-SE");
const rows = async <T = any>(query: string, ...params: unknown[]) => (await import("./db/client")).sqlite.prepare(query).all(...params) as T[];
const ok = async <T = any>(call: Promise<{ status: number; data: T }>): Promise<T> => {
  const r = await call;
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  const company = (await admin.get("/core/settings/company")).data;
  await ok(admin.put("/core/settings/company", { ...company, matriculeFiscal: "1234567/A/M/000" }));
});
afterAll(stopApp);

type Kind = "customer" | "supplier";
const MODULE = { customer: "sales", supplier: "purchases" } as const;
const TABLE = { customer: "sales_documents", supplier: "purchase_documents" } as const;
const PARTY = { customer: "customer_id", supplier: "supplier_id" } as const;
const NORMAL = { customer: "in", supplier: "out" } as const;
const REVERSE = { customer: "out", supplier: "in" } as const;
const key = { customer: "customerId", supplier: "supplierId" } as const;

let n = 0;
const party = async (kind: Kind) =>
  (kind === "customer"
    ? await ok(admin.post("/sales/customers", { code: `MON${++n}`, name: `Client ${n}`, matriculeFiscal: "7654321/B/M/000" }))
    : await ok(admin.post("/products/suppliers", { code: `MOF${++n}`, name: `Fournisseur ${n}` }))).id as number;
const invoice = async (kind: Kind, partyId: number, price: number, more = {}) => {
  const d = await ok(admin.post(`/${MODULE[kind]}/documents`, {
    type: "invoice", [key[kind]]: partyId, date: today, ...(kind === "supplier" ? { supplierReference: `M${++n}` } : {}),
    lines: [{ variantId: null, description: "Prestation", quantity: 3000, unitPrice: price, discountBp: 0, taxBp: 1900, fodec: false }], ...more,
  }));
  return ok(admin.post(`/${MODULE[kind]}/documents/${d.id}/validate`));
};
const pay = (kind: Kind, partyId: number, amount: number, more = {}) =>
  admin.post("/payments/payments", { partyKind: kind, direction: NORMAL[kind], partyId, date: today, method: "cash", amount, ...more });
const cheque = () => ({ method: "check", instrumentNumber: String(100_000 + ++n), bank: "Banque A" });
const effect = (id: number, action: string) => admin.post("/payments/instruments", { ids: [id], action, date: today, bank: "Banque A", reason: "Sans provision" });
const letter = (id: number, allocations: { documentId: number; amount: number }[]) => admin.put(`/payments/payments/${id}/allocations`, { allocations });
const remaining = async (kind: Kind, id: number) => (await ok(admin.get(`/payments/documents/${MODULE[kind]}/${id}`))).remaining as number;

/** Everything that must be true of a party, whatever happened before. */
async function check(kind: Kind, partyId: number, step: string) {
  const docs = await rows(`select id, type, status, total from ${TABLE[kind]} where ${PARTY[kind]} = ? and type in ('invoice', 'credit_note')`, partyId);
  const pays = await rows(`select id, direction, status, instrument_status as state, amount + withholding as value from payments where ${PARTY[kind]} = ?`, partyId);
  const live = new Map(pays.filter((p) => p.status === "validated" && p.state !== "rejected").map((p) => [p.id, p]));
  const byId = new Map(docs.map((d) => [d.id, d]));
  const settled = new Map<number, number>();
  const used = new Map<number, number>();
  const plus = (m: Map<number, number>, id: number, amount: number) => m.set(id, (m.get(id) ?? 0) + amount);
  for (const a of await rows("select document_id as doc, payment_id as pay, credit_document_id as credit, amount from payment_allocations where module = ?", MODULE[kind])) {
    if (!byId.has(a.doc)) {
      expect(live.has(a.pay) || byId.has(a.credit), `${step}: settles someone else's document`).toBe(false);
      continue;
    }
    expect(a.amount, step).toBeGreaterThan(0);
    if (a.pay && !live.has(a.pay)) continue;
    const type = byId.get(a.doc).type;
    expect(byId.get(a.doc).status, `${step}: settles a document that does not stand`).toBe("validated");
    plus(settled, a.doc, a.amount);
    if (a.credit) {
      expect([type, byId.get(a.credit)?.type, byId.get(a.credit)?.status], step).toEqual(["invoice", "credit_note", "validated"]);
      plus(settled, a.credit, a.amount);
    } else {
      expect(type, step).toBe(live.get(a.pay).direction === NORMAL[kind] ? "invoice" : "credit_note");
      plus(used, a.pay, a.amount);
    }
  }
  for (const r of await rows("select payment_id as advance, refund_id as refund, amount from payment_refunds")) {
    if (!live.has(r.advance) || !live.has(r.refund)) continue;
    plus(used, r.advance, r.amount);
    plus(used, r.refund, r.amount);
  }
  const sum = (list: any[], of: (x: any) => number) => list.reduce((s, x) => s + of(x), 0);
  const standing = docs.filter((d) => d.status === "validated");
  const left = (d: any) => d.total - (settled.get(d.id) ?? 0);
  const free = (p: any) => p.value - (used.get(p.id) ?? 0);
  for (const d of standing) expect(left(d), `${step}: ${d.type} ${d.id} settled beyond its total`).toBeGreaterThanOrEqual(0);
  for (const p of live.values()) expect(free(p), `${step}: payment ${p.id} used twice`).toBeGreaterThanOrEqual(0);

  const sign = (d: any) => (d.type === "invoice" ? 1 : -1);
  const back = (p: any) => (p.direction === NORMAL[kind] ? 1 : -1);
  const balance = sum(standing, (d) => sign(d) * d.total) - sum([...live.values()], (p) => back(p) * p.value);
  // the same balance, seen from what is open
  expect(sum(standing, (d) => sign(d) * left(d)) - sum([...live.values()], (p) => back(p) * free(p)), step).toBe(balance);
  const st = await ok(admin.get(`/payments/statement/${kind}/${partyId}`));
  expect([st.summary.balance, st.closing], step).toEqual([balance, balance]);
  expect(st.summary.unallocated, step).toBe(sum([...live.values()].filter((p) => p.direction === NORMAL[kind]), free));
  const open = (await ok(admin.get(`/payments/open/${kind}/${partyId}`))).items;
  expect(open.map((d: any) => [d.id, d.remaining]).sort(), step).toEqual(standing.filter((d) => d.type === "invoice" && left(d) > 0).map((d) => [d.id, left(d)]).sort());
}

/** Small seeded generator: a failure can be played again. */
function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), pick: <T>(list: T[]): T | undefined => list[Math.floor(next() * list.length)] };
}

async function play(kind: Kind, seed: number, steps: number) {
  const r = random(seed);
  const id = await party(kind);
  const log: string[] = [];
  let accepted = 0;
  const documents = (type: string) => rows(`select id, total from ${TABLE[kind]} where ${PARTY[kind]} = ? and type = ? and status = 'validated'`, id, type);
  const payments = (where = "1") => rows(`select * from payments where ${PARTY[kind]} = ? and status = 'validated' and ${where}`, id);
  const spread = async (type: string, value: number) => {
    const out: { documentId: number; amount: number }[] = [];
    let left = value;
    for (const d of await documents(type)) {
      if (left <= 0 || r.chance(0.4)) continue;
      const due = await remaining(kind, d.id);
      // now and then more than is due, or than the payment
      const amount = r.chance(0.1) ? due + r.int(1, 5000) : Math.min(left, r.chance(0.5) ? due : r.int(1, Math.max(1, due)));
      if (amount > 0) out.push({ documentId: d.id, amount });
      left -= amount;
    }
    return out;
  };
  const actions: Record<string, () => Promise<{ status: number; data: any } | undefined>> = {
    invoice: async () => ({ status: 200, data: await invoice(kind, id, r.int(1_000, 900_000)) }),
    credit: async () => {
      const inv = r.pick(await documents("invoice"));
      if (!inv) return;
      const d = await admin.post(`/${MODULE[kind]}/documents/convert`, { type: "credit_note", sourceIds: [inv.id], date: today });
      if (d.status >= 300) return d;
      const put = await admin.put(`/${MODULE[kind]}/documents/${d.data.id}`, { ...d.data, supplierReference: `M${++n}`, lines: d.data.lines.map((l: any) => ({ ...l, quantity: r.int(1, l.quantity) })) });
      if (put.status >= 300) return put;
      return admin.post(`/${MODULE[kind]}/documents/${d.data.id}/validate`);
    },
    pay: async () => {
      const value = r.int(1_000, 1_500_000);
      const withheld = r.chance(0.3);
      const withholding = withheld ? Math.round(value / 100) : 0;
      return pay(kind, id, value - withholding, { ...(withheld ? { withholdingBase: value, withholdingBp: 100 } : {}), ...(r.chance(0.6) ? cheque() : {}), allocations: await spread("invoice", value) });
    },
    refund: async () => {
      const value = r.int(1_000, 600_000);
      return pay(kind, id, value, { direction: REVERSE[kind], ...(r.chance(0.6) ? cheque() : {}), allocations: await spread("credit_note", value) });
    },
    letter: async () => {
      const p = r.pick(await payments());
      return p && letter(p.id, await spread(p.direction === NORMAL[kind] ? "invoice" : "credit_note", p.amount + p.withholding));
    },
    effect: async () => {
      const p = r.pick(await payments("method = 'check'"));
      return p && effect(p.id, r.pick(p.instrument_status === "rejected" ? ["pending"] : ["deposit", "paid", "rejected", "rejected", "pending"])!);
    },
    cancel: async () => {
      const p = r.pick(await payments());
      return p && admin.post(`/payments/payments/${p.id}/cancel`, { reason: "Test" });
    },
    impute: async () => {
      const [creditNote, inv] = [r.pick(await documents("credit_note")), r.pick(await documents("invoice"))];
      return creditNote && inv && admin.post("/payments/imputations", { kind, creditNoteId: creditNote.id, invoiceId: inv.id, amount: r.chance(0.5) ? r.int(1, 100_000) : null });
    },
    unimpute: async () => {
      const a = r.pick(await rows(`select a.id from payment_allocations a join ${TABLE[kind]} d on d.id = a.credit_document_id where a.module = ? and d.${PARTY[kind]} = ?`, MODULE[kind], id));
      return a && admin.del(`/payments/imputations/${a.id}`);
    },
    cancelDocument: async () => {
      const d = r.pick([...(await documents("invoice")), ...(await documents("credit_note"))]);
      return d && admin.post(`/${MODULE[kind]}/documents/${d.id}/cancel`, { reason: "Test" });
    },
  };
  const often = ["invoice", "credit", "pay", "pay", "pay", "refund", "refund", "letter", "letter", "letter", "effect", "effect", "effect", "effect", "cancel", "impute", "unimpute", "cancelDocument"];
  for (let i = 0; i < steps; i++) {
    const name = i < 2 ? "invoice" : r.pick(often)!;
    const res = await actions[name]();
    log.push(`${name}:${res?.status ?? "-"}`);
    if (res && res.status < 300) accepted++;
    if (res) expect(res.status, `${kind} ${seed} ${log.join(" ")} ${JSON.stringify(res.data)}`).toBeLessThan(500);
    await check(kind, id, `${kind}, seed ${seed}, step ${i} (${log.slice(-6).join(" ")})`);
  }
  return accepted / steps;
}

describe("whatever the order of the operations", () => {
  const [seeds, steps] = [Number(process.env.MONEY_SEEDS ?? 4), Number(process.env.MONEY_STEPS ?? 60)];
  for (const kind of ["customer", "supplier"] as const) {
    it(`nobody's money is used twice, and every screen gives the same balance (${kind})`, async () => {
      for (let seed = 1; seed <= seeds; seed++) expect(await play(kind, seed, steps)).toBeGreaterThan(0.4);
    }, 120_000);
  }
});

describe("bounced refunds", () => {
  it("does not give the same advance back after it has settled an invoice", async () => {
    const c = await party("customer");
    const advance = await ok(pay("customer", c, 100_000));
    const refund = await ok(pay("customer", c, 100_000, { direction: "out", ...cheque() }));
    await ok(effect(refund.id, "rejected"));
    const inv = await invoice("customer", c, 50_000);
    await ok(letter(advance.id, [{ documentId: inv.id, amount: 100_000 }]));
    await ok(effect(refund.id, "pending"));
    await check("customer", c, "refund presented again");
    expect((await ok(admin.get(`/payments/payments/${advance.id}`))).unallocated).toBe(0);
    expect((await ok(admin.get(`/payments/payments/${refund.id}`))).unallocated).toBe(100_000);
  });
});

describe("the same payment sent several times at once", () => {
  it("settles the invoice once: the others are refused, and say what is left", async () => {
    for (const kind of ["customer", "supplier"] as const) {
      const id = await party(kind);
      const inv = await invoice(kind, id, 100_000);
      const sent = await Promise.all(Array.from({ length: 5 }, () => pay(kind, id, inv.total, { allocations: [{ documentId: inv.id, amount: inv.total }] })));
      expect(sent.map((r) => r.status).sort()).toEqual([201, 422, 422, 422, 422]);
      expect(await remaining(kind, inv.id)).toBe(0);
      await check(kind, id, "sent five times");
    }
  });
});

it("accepts a payment whose invoice is left at 0: it stays an advance", async () => {
  const id = await party("customer");
  const inv = await invoice("customer", id, 100_000);
  const r = await pay("customer", id, 50_000, { allocations: [{ documentId: inv.id, amount: 0 }] });
  expect(r.status).toBe(201);
  expect(await remaining("customer", inv.id)).toBe(inv.total);
});

describe("a payment cancelled while something else happens to it", () => {
  it("is cancelled once", async () => {
    const p = await ok(pay("customer", await party("customer"), 50_000));
    const sent = await Promise.all(["Erreur", "Doublon"].map((reason) => admin.post(`/payments/payments/${p.id}/cancel`, { reason })));
    expect(sent.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await rows("select id from audit_log where action = 'cancel' and entity = 'payments.payment' and entity_id = ?", p.id)).toHaveLength(1);
  });

  it("is never both cancelled and on a deposit slip", async () => {
    for (let i = 0; i < 5; i++) {
      const p = await ok(pay("customer", await party("customer"), 50_000, cheque()));
      await Promise.all([admin.post(`/payments/payments/${p.id}/cancel`, { reason: "Erreur" }), effect(p.id, "deposited")]);
      const [now] = await rows("select status, instrument_status as state from payments where id = ?", p.id);
      expect([now.status, now.state]).not.toEqual(["cancelled", "deposited"]);
    }
  });
});
