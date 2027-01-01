// « Demander »: figures read in the data, and the life of a document. Each answer is compared with the screen that shows it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatAmount, formatQty, periodEnd, periodLabel, shiftDate, shiftPeriod, type AskFact, type Story } from "@app/shared";
import { restartApp, session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
const today = new Date().toLocaleDateString("sv-SE");
const month = shiftPeriod(today.slice(0, 7), -1); // the last one that is over
const older = shiftPeriod(month, -1);
const fr = (d: string) => d.split("-").reverse().join("/");
const dt = (n: number) => `${formatAmount(n)} DT`;
const ok = (r: { status: number; data: any }) => {
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};
const ask = async (q: string, who: Client = admin): Promise<AskFact[]> => ok(await who.get(`/core/ask?q=${encodeURIComponent(q)}`)).facts;
/** The first answer, which has to be that one. */
const fact = async (q: string, id: string, who: Client = admin) => {
  const all = await ask(q, who);
  expect(all[0]?.id, `${q} → ${JSON.stringify(all.map((f) => [f.id, f.title]))}`).toBe(id);
  return all[0];
};
const story = async (module: string, id: number, who: Client = admin): Promise<Story> => ok(await who.get(`/core/ask/story/${module}/${id}`));
const texts = (s: Story) => [...s.events, ...s.state, ...s.next].map((x) => x.text).join("\n");

const line = (unitPrice: number, more: object = {}) => ({ sourceLineId: null, variantId: null, sku: null, description: "Prestation", unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp: 1900, fodec: false, ...more });
async function draft(module: "sales" | "purchases", type: string, date: string, partyId: number, unitPrice: number, more: object = {}) {
  return ok(await admin.post(`/${module}/documents`, { type, date, ...(module === "sales" ? { customerId: partyId } : { supplierId: partyId }), lines: [line(unitPrice)], ...more }));
}
async function document(...args: Parameters<typeof draft>) {
  const d = await draft(...args);
  return ok(await admin.post(`/${args[0]}/documents/${d.id}/validate`));
}
let made = 0;
async function userWith(...permissions: string[]) {
  const n = ++made;
  const role = ok(await admin.post("/core/roles", { name: `Rôle ${n}`, description: null, permissions }));
  ok(await admin.post("/core/users", { username: `limite${n}`, name: "Limité", password: "Secret-pass-77", roleIds: [role.id] }));
  return session(`limite${n}`, "Secret-pass-77");
}
const pay = async (kind: "customer" | "supplier", partyId: number, documentId: number, amount: number, more: object = {}) =>
  ok(await admin.post("/payments/payments", { partyKind: kind, direction: kind === "customer" ? "in" : "out", partyId, date: today, method: "cash", amount, allocations: [{ documentId, amount }], ...more }));

let customer: any, supplier: any;
beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" });
  customer = ok(await admin.post("/sales/customers", { code: "ZQ1", name: "Société Sotuvi Équipement", kind: "company", matriculeFiscal: "7654321/A/M/000" }));
  supplier = ok(await admin.post("/products/suppliers", { code: "ZQF", name: "Papeterie Zouari" }));
});
afterAll(stopApp);

describe("questions that no figure answers", () => {
  it.each([
    "", "facture", "comment faire un avoir", "comment enregistrer un chèque impayé", "facture steg 240 dt", "kifech nsajjel chèque", "enregistrer une facture steg", "que faire si un client ne paie pas",
    "pourquoi ma tva est plus que prévu", "puis-je corriger une facture", "client qui paie en retard, que faire", "différence entre devis et commande", "facture d'électricité de 240,500 dt à payer", "un chèque impayé", "stock", "mon client a payé 500 dt",
    "combien de tva sur une facture", "stock de sécurité", "salaire de mon employé", "résultat fiscal", "où voir les ventes", "vendre à perte", "mon client me doit 300 dt et veut payer en deux fois", "stock de licornes violettes", "prix de la lune",
  ])("« %s »", async (q) => expect(await ask(q)).toEqual([]));
  it("reads what the question holds, and no more than 300 characters of it", async () => {
    expect(ok(await admin.get(`/core/ask?q=${encodeURIComponent(`facture steg 240,500 dt de ${periodLabel(month)}`)}`))).toMatchObject({ question: { amounts: [240_500], documents: [], period: { from: `${month}-01` } }, facts: [] });
    expect(ok(await admin.get(`/core/ask?q=${"x".repeat(400)}`)).facts).toEqual([]);
  });
});

describe("answers", () => {
  let late: any, order: any, bill: any;
  beforeAll(async () => {
    late = await document("sales", "invoice", `${month}-02`, customer.id, 2_000_000, { dueDate: `${month}-10` });
    order = await document("purchases", "order", `${month}-05`, supplier.id, 700_000, { dueDate: `${month}-12` });
    bill = await document("purchases", "invoice", `${month}-06`, supplier.id, 400_000, { supplierReference: "ZP-7781", dueDate: shiftDate(today, 20) });
  });
  const balances = async (kind: string) => ok(await admin.get(`/payments/balances/${kind}?pageSize=200`));

  it("who owes money, and how much", async () => {
    const rows = (await balances("customer")).items as any[];
    const owed = rows.filter((r) => r.balance > 0);
    const all = await fact("qui me doit de l'argent ?", "payments.owed.customer");
    expect(all.title).toBe(`Vos clients vous doivent ${dt(owed.reduce((n, r) => n + r.balance, 0))}`);
    for (const q of ["combien me doivent mes clients", "quels clients me doivent le plus"]) expect((await fact(q, "payments.owed.customer")).title).toBe(all.title);
    expect((await fact("factures impayées", "payments.late.customer")).url).toBe("/payments/balances/clients?filter=overdue");
    const behind = await fact("clients en retard", "payments.late.customer");
    expect(behind.title).toContain(dt(rows.reduce((n, r) => n + r.overdue, 0)));
    expect(behind).toMatchObject({ tone: "warn", case: "client-ne-paie-pas" });
    for (const q of ["combien me doit sotuvi", "solde Sotuvi", "combien sotuvi me doit ?", "solde du client SOTUVI equipement", "combien me doit sotuvy"]) {
      expect(await fact(q, "payments.balance.customer")).toMatchObject({ title: `Société Sotuvi Équipement vous doit ${dt(late.total)}`, url: `/payments/statement/clients/${customer.id}`, tone: "warn", case: "client-ne-paie-pas" });
    }
    expect(await ask("combien me doit Tartempion")).toEqual([]);
  });

  it("what is owed to suppliers", async () => {
    const owed = ((await balances("supplier")).items as any[]).filter((r) => r.balance > 0);
    expect((await fact("à qui je dois de l'argent", "payments.owed.supplier")).title).toBe(`Vous devez ${dt(owed.reduce((n, r) => n + r.balance, 0))} à vos fournisseurs`);
    expect((await fact("combien je dois à zouari", "payments.balance.supplier")).title).toBe(`Vous devez ${dt(bill.total)} à Papeterie Zouari`);
  });

  it("cheques, and a payment by its number", async () => {
    const sale = await document("sales", "invoice", today, customer.id, 300_000);
    const cheque = await pay("customer", customer.id, sale.id, sale.total, { method: "check", instrumentNumber: "ZQ-55", dueDate: shiftDate(today, 400) });
    const held = async (state: string) => (ok(await admin.get(`/payments/payments?direction=in&method=check,draft&instrumentStatus=${state}&pageSize=200`)).items as any[]);
    const [pending, deposited] = [await held("pending"), await held("deposited")];
    const total = (rows: any[]) => dt(rows.reduce((n, p) => n + p.amount, 0));
    expect((await fact("chèques à encaisser", "payments.cheques")).title).toContain(total([...pending, ...deposited]));
    expect((await fact("chèques en portefeuille", "payments.cheques")).title).toContain(total(pending));
    ok(await admin.post("/payments/instruments", { ids: [cheque.id], action: "rejected", date: today, reason: "Sans provision" }));
    const bounced = await fact("chèques impayés", "payments.bounced");
    expect(bounced).toMatchObject({ case: "cheque-impaye", tone: "warn" });
    expect(bounced.title).toContain(total(await held("rejected")));
    expect(await fact(`comment annuler ${cheque.number} ?`, `payments.payment.${cheque.id}`)).toMatchObject({ url: `/payments/${cheque.id}`, tone: "warn" });
  });

  it("sales", async () => {
    const listed = async (type: string, period: string) => (ok(await admin.get(`/sales/documents?type=${type}&status=validated&tags=date:${period}&pageSize=200`)).items as any[]);
    const net = (rows: any[]) => rows.reduce((n, d) => n + d.net, 0);
    const expected = net(await listed("invoice", month)) - net(await listed("credit_note", month));
    for (const q of [`ventes ${periodLabel(month)}`, `chiffre d'affaires de ${periodLabel(month)}`, `combien j'ai vendu en ${periodLabel(month)} ?`]) expect((await fact(q, "sales.turnover")).title).toBe(`Vous avez vendu pour ${dt(expected)} HT en ${periodLabel(month)}`);
    const best = await fact("quel est mon meilleur client", "sales.best");
    expect(best.title).toContain(best.items![0].label);
    expect(best.items![0].amount).toBe(Math.max(...best.items!.map((i) => i.amount!)));
    const quote = await document("sales", "quote", today, customer.id, 900_000);
    const quotes = await fact("devis sans réponse", "sales.quotes");
    expect(quotes.title).toMatch(/^\d+ devis attend/);
    ok(await admin.post(`/sales/documents/${quote.id}/cancel`, { reason: "Erreur" }));
    const delivery = await document("sales", "delivery", `${month}-20`, customer.id, 50_000_000);
    const open = await fact("livré pas facturé", "sales.uninvoiced");
    expect(open.items).toContainEqual({ label: `Société Sotuvi Équipement · ${delivery.number}`, amount: delivery.total, url: `/sales/${delivery.id}` });
    expect(open.case).toBe("livre-pas-facture");
    expect((await fact(`${late.number}`, `sales.document.${late.id}`)).title).toBe(`Facture ${late.number} : ${dt(late.total)}, Société Sotuvi Équipement`);
    const last = await fact("dernière facture de sotuvi", "sales.last");
    expect(last.title).toMatch(new RegExp(`^Dernière facture de Société Sotuvi Équipement : FA`));
    expect((await fact("dernier devis de sotuvi", "sales.last")).title).toBe("Aucun devis pour Société Sotuvi Équipement");
  });

  it("purchases", async () => {
    const rows = ok(await admin.get(`/purchases/documents?type=invoice&status=validated&tags=date:${month}&pageSize=200`)).items as any[];
    const back = ok(await admin.get(`/purchases/documents?type=credit_note&status=validated&tags=date:${month}&pageSize=200`)).items as any[];
    const net = (list: any[]) => list.reduce((n, d) => n + d.net, 0);
    expect((await fact(`achats de ${periodLabel(month)}`, "purchases.bought")).title).toContain(dt(net(rows) - net(back)));
    expect((await fact("commandes en attente", "purchases.awaited")).items).toContainEqual({ label: `Papeterie Zouari · ${order.number}`, note: `prévue le ${fr(`${month}-12`)}`, amount: 700_000, url: `/purchases/${order.id}` });
    expect((await fact("dernière facture de zouari", "purchases.last")).url).toBe(`/purchases/${bill.id}`);
    for (const q of [bill.number, "où en est la ZP-7781", "facture zp-7781"]) expect((await fact(q, `purchases.document.${bill.id}`)).title).toContain(dt(bill.total));
    expect(await ask("facture zp-77")).toEqual([]);
  });

  it("stock and prices", async () => {
    const hammer = (ok(await admin.get("/stock/levels?q=MART-500")).items as any[])[0];
    for (const q of ["stock de marteau de menuisier", "il reste combien de marteaux de menuisier ?"]) {
      const f = await fact(q, "stock.level");
      expect(f.title).toBe(`${hammer.label} : ${hammer.onHand ? `${formatQty(hammer.onHand)}${hammer.unit ? ` ${hammer.unit}` : ""} en stock` : "rien en stock"}`);
    }
    const count = async (filter: string) => ok(await admin.get(`/stock/levels?filter=${filter}`)).total;
    const starts = (n: number) => (n ? new RegExp(`^${n} articles? `) : /^Aucun article/);
    expect((await fact("articles en rupture", "stock.empty")).title).toMatch(starts(await count("empty")));
    expect((await fact("articles à commander", "stock.low")).title).toMatch(starts(await count("low")));
    const price = ok(await admin.get(`/products/variants/${hammer.variantId}/price`));
    expect((await fact("prix de marteau de menuisier", "products.price")).title).toBe(`${hammer.label} se vend ${dt(price.ttc)} TTC`);
    expect((await fact("prix d'achat du marteau de menuisier", "products.cost")).title).toContain("vous coûte");
  });

  it("taxes", async () => {
    const d = ok(await admin.get(`/accounting/declarations/${month}`)).declaration.vat;
    const f = await fact(`combien de tva je paie en ${periodLabel(month)}`, "accounting.vat");
    expect(f.title).toContain(d.due ? `: ${dt(d.due)}` : `crédit de ${dt(d.credit)}`);
    expect(await fact("combien de tva je dois payer", "accounting.vat")).toMatchObject({ url: `/accounting/declarations/${month}` });
    expect((await fact("prochaine échéance fiscale", "accounting.next")).items!.length).toBe(4);
    expect((await fact(`déclaration de ${periodLabel(month)} déposée ?`, "accounting.filed")).title).toMatch(/n'est pas encore déposée|en retard/);
  });

  it("the books, once they are kept here", async () => {
    expect(await ask("combien j'ai en banque")).toEqual([]);
    ok(await admin.post("/ledger/start", { year: older.slice(0, 4) }));
    ok(await admin.post("/ledger/operations/expense", { date: `${month}-15`, kind: "rent", amount: 1_190_000, vat: 190_000, treasury: "541" }));
    const trial = async (from: string, to: string) => ok(await admin.get(`/ledger/balance?from=${from}&to=${to}`)).items as any[];
    const end = periodEnd(month);
    const at = await trial(`${month.slice(0, 4)}-01-01`, end);
    const closing = (test: RegExp) => at.filter((r) => test.test(r.account)).reduce((n, r) => n + r.closing, 0);
    const bank = (await ask(`combien j'ai en banque en ${periodLabel(month)}`))[0];
    expect(bank.title).toContain(dt(Math.abs(closing(/^532/))));
    const cash = await fact(`combien j'ai en caisse en ${periodLabel(month)}`, "ledger.money");
    expect(cash.title).toContain(dt(Math.abs(closing(/^54/))));
    const moved = await trial(`${month}-01`, end);
    const net = (test: RegExp) => moved.filter((r) => test.test(r.account)).reduce((n, r) => n + r.debit - r.credit, 0);
    const result = -net(/^[67]/);
    expect((await fact(`bénéfice de ${periodLabel(month)}`, "ledger.result")).title).toMatch(new RegExp(`^${result < 0 ? "Perte" : "Bénéfice"} d.*: ${formatAmount(Math.abs(result)).replace(/[.]/g, "\\.")} DT$`));
    for (const q of [`combien j'ai dépensé en loyer en ${periodLabel(month)}`, `combien j'ai payé de kraya en ${periodLabel(month)}`]) expect((await fact(q, "ledger.spent")).title).toContain(dt(net(/^613/)));
    for (const q of ["combien j'ai dépensé en steg", "combien j'ai payé la sonede", "combien j'ai dépensé en salaires cette année", "combien j'ai dépensé en carburant"]) await fact(q, "ledger.spent");
    expect((await fact("combien j'ai dépensé en steg", "ledger.spent")).detail).toContain("SONEDE");
    expect((await fact("combien j'ai payé de salaires", "ledger.spent")).title).toContain("personnel");
    expect(await ask("combien j'ai dépensé en licornes")).toEqual([]);
  });

  it("keeps to what the user may see", async () => {
    const questions = ["qui me doit de l'argent", "à qui je dois de l'argent", "solde sotuvi", "chèques impayés", "ventes ce mois", "meilleur client", "devis sans réponse", "livré pas facturé", late.number, "dernière facture de sotuvi", "achats ce mois", "commandes en attente", bill.number, "facture zp-7781", "stock de marteau de menuisier", "articles en rupture", "prix de marteau de menuisier", "prix d'achat du marteau de menuisier", "combien je paie de tva", "prochaine échéance fiscale", "combien j'ai en banque", "bénéfice cette année"];
    const nobody = await userWith("core.radar.view");
    for (const q of questions) expect(await ask(q, nobody), q).toEqual([]);
    const seller = await userWith("sales.quote.view", "products.items.view", "payments.customer.view");
    const seen = new Set<string>();
    for (const q of questions) for (const f of await ask(q, seller)) seen.add(f.id);
    expect([...seen].sort()).toEqual(["payments.balance.customer", "payments.bounced", "payments.owed.customer", "products.price", "sales.quotes"]);
  });
});

describe("the life of a document", () => {
  it("a partly paid invoice whose cheque bounced", async () => {
    const inv = await document("sales", "invoice", `${month}-08`, customer.id, 1_000_000, { dueDate: `${month}-15` });
    await pay("customer", customer.id, inv.id, 200_000);
    const cheque = await pay("customer", customer.id, inv.id, 500_000, { method: "check", instrumentNumber: "ZQ-90" });
    ok(await admin.post("/payments/instruments", { ids: [cheque.id], action: "rejected", date: today, reason: "Sans provision" }));
    const s = await story("sales", inv.id);
    expect(s.title).toBe(`Facture ${inv.number} · Société Sotuvi Équipement`);
    expect(s.events.map((e) => e.date)).toEqual(s.events.map((e) => e.date).sort());
    expect(texts(s)).toMatch(/Chèque n° ZQ-90 revenu impayé : Sans provision/);
    expect(texts(s)).toContain(`Il reste ${dt(inv.total - 200_000)} à encaisser`);
    expect(s.state.some((x) => x.text.includes(`compte dans la déclaration`))).toBe(true);
    expect(s.next.find((n) => n.case === "cheque-impaye")).toMatchObject({ url: `/payments/${cheque.id}` });
    expect(s.next.some((n) => n.article === "encaisser")).toBe(true);
    const entry = s.entries!.find((e) => e.label)!;
    expect(entry.lines.reduce((n, l) => n + l.debit - l.credit, 0)).toBe(0);
    expect(entry.lines[0].label).not.toBe("");

    const p = await story("payments", cheque.id);
    expect(p.title).toContain(cheque.number);
    expect(texts(p)).toContain(`${dt(500_000)} affectés à la facture ${inv.number}`);
    expect(p.entries!.length).toBeGreaterThan(1); // taken, then bounced
    expect(p.state[0].tone).toBe("warn");

    // the same invoice, for someone who only sees sales
    const seller = await userWith("sales.invoice.view");
    const less = await story("sales", inv.id, seller);
    expect(less.entries).toEqual([]);
    expect(texts(less)).not.toMatch(/chèque|encaisser|déclaration|stock|comptab/i);
    expect((await seller.get(`/core/ask/story/payments/${cheque.id}`)).status).toBe(404);
  });

  it("a draft, then a cancelled one", async () => {
    const d = await draft("sales", "invoice", today, customer.id, 100_000);
    let s = await story("sales", d.id);
    expect(s.title).toBe("Facture (brouillon) · Société Sotuvi Équipement");
    expect(s.state.map((x) => x.text)).toEqual(["C'est un brouillon : il n'a encore aucun effet."]);
    expect(texts(s)).toMatch(/Valider lui donne son numéro/);
    expect(s.entries).toEqual([]);
    const v = ok(await admin.post(`/sales/documents/${d.id}/validate`));
    expect((await story("sales", d.id)).next.some((n) => n.article === "corriger-facture")).toBe(true);
    ok(await admin.post(`/sales/documents/${d.id}/cancel`, { reason: "Mauvais client", received: false }));
    s = await story("sales", v.id);
    expect(texts(s)).toContain("Annulée : Mauvais client");
    expect(s.state[0].tone).toBe("warn");
    expect(texts(s)).not.toMatch(/encaisser|déclaration/);
  });

  it("goods, from the order to the invoice", async () => {
    const hammer = (ok(await admin.get("/stock/levels?q=MART-500")).items as any[])[0];
    const delivery = await document("sales", "delivery", today, customer.id, 0, { lines: [line(20_000, { variantId: hammer.variantId, description: hammer.label })] });
    const s = await story("sales", delivery.id);
    expect(texts(s)).toMatch(/Sorti du stock \(.+\) : 1 .*Marteau/);
    expect(s.next.some((n) => n.case === "livre-pas-facture")).toBe(true);
    const inv = ok(await admin.post("/sales/documents/convert", { sourceIds: [delivery.id], type: "invoice" }));
    ok(await admin.post(`/sales/documents/${inv.id}/validate`));
    expect(texts(await story("sales", inv.id))).toContain("la marchandise est sortie avec le bon de livraison");
    const after = await story("sales", delivery.id);
    expect(texts(after)).toContain("Tout est facturé.");
    expect(after.events.some((e) => e.url === `/sales/${inv.id}`)).toBe(true);
  });

  it("a supplier bill paid with a retenue", async () => {
    const bill = await document("purchases", "invoice", `${month}-09`, supplier.id, 2_000_000, { supplierReference: "ZP-9" });
    const withholding = Math.round(bill.total / 100);
    const p = await pay("supplier", supplier.id, bill.id, bill.total - withholding, { withholding, withholdingBase: bill.total, withholdingBp: 100, withholdingRef: null, allocations: [{ documentId: bill.id, amount: bill.total }] });
    const s = await story("purchases", bill.id);
    expect(s.title).toBe(`Facture fournisseur ${bill.number} · Papeterie Zouari`);
    expect(texts(s)).toContain("Elle est entièrement réglée.");
    expect(s.entries!.length).toBe(1);
    const paid = await story("payments", p.id);
    expect(texts(paid)).toContain(`La retenue de ${dt(withholding)} est à reverser`);
    expect(paid.next.some((n) => n.article === "fichier-tej")).toBe(true);
  });

  it("a month that is filed, then validated in the books", async () => {
    const inv = await document("sales", "invoice", `${month}-11`, customer.id, 800_000);
    expect(texts(await story("sales", inv.id))).not.toContain("ne peut plus être corrigée ni annulée");
    for (const period of [older, month]) {
      const d = ok(await admin.get(`/accounting/declarations/${period}`));
      ok(await admin.post(`/accounting/declarations/${period}/file`, { filedOn: today, reference: "Q1", total: d.declaration.total, vatCredit: d.declaration.vat.credit }));
    }
    const s = await story("sales", inv.id);
    expect(s.next).toContainEqual(expect.objectContaining({ article: "faire-avoir", text: expect.stringContaining("ne peut plus être corrigée ni annulée") }));
    expect(s.events).toContainEqual(expect.objectContaining({ date: today, tone: "ok", text: expect.stringContaining(`${periodLabel(month)} déposée`) }));
    expect((await fact(`déclaration de ${periodLabel(month)} déposée ?`, "accounting.filed")).tone).toBe("ok");
    ok(await admin.post(`/ledger/closing/months/${month}/validate`));
    expect(texts(await story("sales", inv.id))).toContain("Son mois est validé en comptabilité");
  });

  it("answers 404 to what is not there", async () => {
    expect((await admin.get("/core/ask/story/sales/999999")).status).toBe(404);
    expect((await admin.get("/core/ask/story/stock/1")).status).toBe(404);
    expect((await admin.get("/core/ask/story/sales/abc")).status).toBe(404);
  });

  it("does without the modules that are off", async () => {
    const id = (ok(await admin.get("/sales/documents?type=invoice&status=validated&pageSize=1")).items as any[])[0].id;
    await restartApp("products,sales,purchases,payments");
    admin = await session("admin", "admin-test-pass");
    const s = await story("sales", id);
    expect(s.entries).toEqual([]);
    expect(texts(s)).not.toMatch(/déclaration de|comptabilité/);
    for (const q of ["combien j'ai en banque", "combien je paie de tva", "stock de marteau de menuisier"]) expect(await ask(q)).toEqual([]);
    expect((await ask("qui me doit de l'argent"))[0].id).toBe("payments.owed.customer");
  });
});
