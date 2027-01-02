// What could quietly make the books wrong: a skipped step, a sale typed by mistake, a statement that answers a typed entry.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

const now = new Date().getFullYear();
const [X, Y, Z] = [String(now - 2), String(now - 1), String(now)];
const L = "/ledger";
let admin: Client, customer: any, sql: any;
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
const at = async (day: string) => Object.fromEntries(ok(await admin.get(`${L}/balance?from=${day.slice(0, 4)}-01-01&to=${day}`)).items.map((r: any) => [r.account, r.closing])) as Record<string, number>;
const side = (account: string, debit: number, credit: number) => ({ account, partyKind: null, partyId: null, label: null, debit, credit });
const entry = (date: string, a: string, b: string, n: number) => ({ journal: "OD", date, label: "Essai", piece: null, lines: [side(a, n, 0), side(b, 0, n)] });
const op = async (id: string, x: object) => ok(await admin.post(`${L}/operations/${id}`, x), 201);
const validate = async (m: string) => ok(await admin.post(`${L}/closing/months/${m}/validate`));
const reopen = async (m: string) => ok(await admin.post(`${L}/closing/months/${m}/reopen`, { reason: "essai" }));
const close = async (y: string) => ok(await admin.post(`${L}/closing/years/${y}/close`));
const step = async (y: string, name: string, x: object = {}) => ok(await admin.put(`${L}/closing/years/${y}/${name}`, x));
const sound = async (...days: string[]) => { for (const d of days) { expect(Object.values(await at(d)).reduce((n, x) => n + x, 0)).toBe(0); expect(ok(await admin.get(`${L}/statements?to=${d}`)).gap).toBe(0); } };

describe("the books against quiet mistakes", () => {
  let stb: string, biat: string;
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    sql = (await import("./db/raw")).raw();
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["STB", "BIAT"] });
    customer = ok(await admin.post("/sales/customers", { code: "K1", name: "Client", kind: "company", matriculeFiscal: "7654321/A/M/000" }), 201);
    ok(await admin.post(`${L}/start`, { year: X }));
    [stb, biat] = ok(await admin.get(`${L}/bank`)).map((b: any) => b.code);
  });
  afterAll(stopApp);

  const bank = async (code = biat) => ok(await admin.get(`${L}/bank/${code}`));
  it("finds the entries typed here on the statement, and lists them while the bank ignores them", async () => {
    const rent = await op("expense", { date: `${Y}-06-10`, kind: "rent", amount: 1_190_000, vat: 190_000, treasury: biat });
    await op("expense", { date: `${Y}-06-12`, kind: "ads", amount: 300_000, treasury: biat });
    ok(await admin.post(`${L}/bank/${biat}/import`, { rows: [{ date: `${Y}-06-09`, label: "FRAIS", amount: -5_000 }, { date: `${Y}-06-11`, label: "PRLV SCI EL AMEL", amount: -1_190_000 }, { date: `${Y}-06-20`, label: "FRAIS DEUX", amount: -7_000 }] }));
    const v = await bank();
    expect(v.done.map((l: any) => l.label)).toEqual(["PRLV SCI EL AMEL"]);
    expect(v.unseen.map((e: any) => e.amount)).toEqual([-300_000]);
    expect([v.book, v.expected]).toEqual([-1_490_000, -1_202_000]);
    // undone, then answered by hand
    ok(await admin.post(`${L}/bank/lines/${v.done[0].id}/release`));
    expect((await bank()).todo.find((l: any) => l.id === v.done[0].id).proposal).toMatchObject({ kind: "entries", ids: [rent.id] });
    ok(await admin.post(`${L}/bank/lines/${v.done[0].id}/match`, { entryIds: [rent.id] }));
    for (const l of (await bank()).todo) ok(await admin.post(`${L}/bank/lines/${l.id}/entry`, { account: "627", vatBp: 0, label: null, remember: false }), 201);
  });

  it("says what the bank should show when a matched entry changes, or is booked after a validated month", async () => {
    const e = ok(await admin.post(`${L}/entries`, entry(`${Y}-07-01`, stb, "541", 1_000_000)), 201);
    expect(ok(await admin.post(`${L}/bank/${stb}/import`, { rows: [{ date: `${Y}-07-02`, label: "VERSEMENT", amount: 1_000_000 }] })).matched).toBe(1);
    ok(await admin.put(`${L}/entries/${e.id}`, entry(`${Y}-07-01`, stb, "541", 900_000)));
    expect(await bank(stb)).toMatchObject({ book: 900_000, expected: 1_000_000, todo: [{ amount: 1_000_000 }] });
    ok(await admin.put(`${L}/entries/${e.id}`, entry(`${Y}-07-01`, stb, "541", 1_000_000)));
    await close(X);
    await validate(`${Y}-07`);
    ok(await admin.post(`${L}/bank/${stb}/import`, { rows: [{ date: `${Y}-07-20`, label: "COMMISSION", amount: -11_900 }] }));
    const [l] = (await bank(stb)).todo;
    expect((await bank(stb)).expected).toBe(988_100);
    ok(await admin.post(`${L}/bank/lines/${l.id}/entry`, { account: "627", vatBp: 1900, label: null, remember: false }), 201);
    expect(await bank(stb)).toMatchObject({ book: 1_000_000, expected: 988_100, todo: [] });
    await reopen(`${X}-01`);
  });

  let asset: number;
  const body = (cost: number, label = "Serveur") => ({ label, account: "22822", startDate: `${X}-01-01`, cost, rateBp: 2000, openingDepreciation: 0, entryId: null, notes: null });
  const inList = async (y: string) => { const a = ok(await admin.get(`${L}/assets?year=${y}`)).items.find((x: any) => x.id === asset); return [a.before, a.amount, a.net]; };
  it("writes off in the next year what a year closed without its depreciation missed", async () => {
    await op("asset", { date: `${X}-01-01`, kind: "computer", label: "Serveur", amount: 3_570_000, vat: 570_000, treasury: "541" });
    asset = ok(await admin.post(`${L}/assets`, body(3_000_000)), 201).id;
    await close(X);
    expect([await inList(X), await inList(Y)]).toEqual([[0, 0, 3_000_000], [0, 1_200_000, 1_800_000]]);
    await step(Y, "depreciation");
    expect((await at(`${Y}-12-31`))["28282"]).toBe(-1_200_000);
    // the year opened again: its own part comes back to it, and the next year says that its entry is too big
    await reopen(`${X}-12`);
    expect([await inList(X), await inList(Y)]).toEqual([[0, 600_000, 2_400_000], [600_000, 600_000, 1_800_000]]);
    expect(ok(await admin.get(`${L}/closing/years/${Y}`)).checks.map((c: any) => c.id)).toContain("depreciation");
    await step(Y, "depreciation", { remove: true });
    await close(X);
  });
  it("takes an asset out whole, and brings it back when the sale was a mistake", async () => {
    const before = await at(`${Y}-12-31`);
    const sell = (price: number) => admin.post(`${L}/assets/${asset}/dispose`, { date: `${Y}-12-31`, price, treasury: "541" });
    ok(await sell(1_000_000));
    const sold = await at(`${Y}-12-31`);
    expect([sold["22822"] ?? 0, sold["28282"] ?? 0, sold["681"], sold["636"]]).toEqual([0, 0, 1_200_000, 800_000]);
    expect((await admin.put(`${L}/assets/${asset}`, body(9_000_000))).status).toBe(409);
    ok(await admin.put(`${L}/assets/${asset}`, body(3_000_000, "Serveur vendu")));
    const { id } = sql.get("select id from ledger_entries where source_key = ?", `disposal:${asset}`);
    expect((await admin.post(`${L}/entries/${id}/reverse`, { date: `${Y}-12-31` })).data.error.message).toMatch(/fiche du bien/);
    await validate(`${Y}-12`);
    expect((await admin.del(`${L}/assets/${asset}/dispose`)).status).toBe(409);
    await reopen(`${Y}-12`);
    ok(await admin.del(`${L}/assets/${asset}/dispose`));
    expect(await at(`${Y}-12-31`)).toEqual(before);
    expect((await admin.del(`${L}/assets/${asset}/dispose`)).status).toBe(409);
    ok(await sell(2_000_000));
    expect((await at(`${Y}-12-31`))["736"]).toBe(-200_000);
    await sound(`${X}-12-31`, `${Y}-12-31`, `${Z}-01-01`);
  });

  it("does not undo twice what 1 January already takes back", async () => {
    const e = await op("accrued-charge", { date: `${Y}-12-31`, kind: "rent", amount: 40_000 });
    await validate(`${Y}-12`);
    expect((await admin.post(`${L}/entries/${e.id}/reverse`, { date: `${Z}-01-01` })).status).toBe(409);
    expect((await at(`${Z}-01-01`))["408"] ?? 0).toBe(0);
    await reopen(`${Y}-12`);
  });

  it("keeps the stock that was counted when the year before, or the first balances, change", async () => {
    await reopen(`${X}-01`);
    const stock = async () => [(await at(`${X}-12-31`))["37"], (await at(`${Y}-12-31`))["37"]];
    await step(X, "stock", { amount: 1_000_000 });
    await step(Y, "stock", { amount: 3_000_000 });
    await step(X, "stock", { amount: 1_500_000 });
    expect(await stock()).toEqual([1_500_000, 3_000_000]);
    ok(await admin.put(`${L}/closing/opening`, { lines: [side("37", 800_000, 0), side("541", 50_000_000, 0), side("101", 0, 50_800_000)] }));
    expect(await stock()).toEqual([1_500_000, 3_000_000]);
    expect((await at(`${X}-12-31`))["6037"]).toBe(-700_000);
    await step(X, "stock", { remove: true });
    expect(await stock()).toEqual([800_000, 3_000_000]);
    await sound(`${X}-12-31`, `${Y}-12-31`);
  });

  it("reverses the opening balances as a movement of that day, not as another opening", async () => {
    const { id } = sql.get("select id from ledger_entries where source_key = 'opening'");
    await validate(`${X}-01`);
    const back = ok(await admin.post(`${L}/entries/${id}/reverse`, { date: `${X}-02-01` }), 201);
    expect(back.journal).toBe("OD");
    expect(ok(await admin.get(`${L}/balance?from=${X}-01-01&to=${X}-02-28`)).items.find((r: any) => r.account === "101")).toMatchObject({ opening: -50_800_000, debit: 50_800_000, closing: 0 });
    ok(await admin.del(`${L}/entries/${back.id}`));
    await reopen(`${X}-01`);
  });

  it("sees every change, even after the clock of the computer was wrong", async () => {
    const cheque = async (instrumentNumber: string) => ok(await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: customer.id, method: "check", instrumentNumber, amount: 700_000, date: `${Y}-05-01`, withholdingBase: 0, withholdingBp: 0, allocations: [] }), 201).id;
    const [a, b] = [await cheque("123456"), await cheque("123457")];
    sql.run("update payments set updated_at = ? where id = ?", Date.now() + 86_400_000, a);
    expect((await at(`${Y}-12-31`))["5312"]).toBe(1_400_000);
    ok(await admin.post("/payments/instruments", { action: "paid", ids: [b], date: `${Y}-05-06` }));
    expect((await at(`${Y}-12-31`))["5312"]).toBe(700_000);
  });

  it("gives the numbers back in order after 99 999 entries", async () => {
    const e = ok(await admin.post(`${L}/entries`, entry(`${X}-01-05`, "613", "541", 1_000)), 201);
    sql.run("insert into sequences (key, value) values (?, 99998) on conflict (key) do update set value = 99998", `ledger.OD.${X}`);
    const f = ok(await admin.post(`${L}/entries`, entry(`${X}-01-06`, "613", "541", 1_000)), 201);
    await validate(`${X}-01`);
    await validate(`${X}-02`);
    await reopen(`${X}-02`);
    const number = async (id: number) => ok(await admin.get(`${L}/entries/${id}`)).number;
    expect([await number(e.id), await number(f.id)]).toEqual([`OD${X.slice(2)}-99999`, `OD${X.slice(2)}-100000`]);
    expect(sql.get("select value from sequences where key = ?", `ledger.OD.${X}`).value).toBe(100_000);
    await reopen(`${X}-01`);
  });

  it("answers a wrong address as a page that does not exist", async () => {
    for (const [m, url] of [["post", "/closing/months/abc/validate"], ["get", "/closing/years/abc"], ["get", "/closing/years/20x6/tax-result"], ["get", "/bank/lines/1/party/x"]] as const) expect((await admin[m](L + url)).status, url).toBe(404);
  });

  it("keeps the account of a journal", async () => {
    ok(await admin.post(`${L}/accounts`, { code: "5329", label: "Banque Zitouna" }), 201);
    const s = ok(await admin.get(`${L}/settings`));
    ok(await admin.put(`${L}/settings`, { ...s, journals: [{ code: "ZIT", label: "Zitouna", account: "5329" }] }));
    expect((await admin.del(`${L}/accounts/5329`)).status).toBe(409);
    ok(await admin.put(`${L}/settings`, { ...s, journals: [] }));
    ok(await admin.del(`${L}/accounts/5329`));
  });

  it("counts what was delivered and not invoiced, whatever happened to the invoice", async () => {
    const day = `${Y}-11-10`;
    const line = { sourceLineId: null, variantId: null, sku: null, description: "Vis", unit: null, quantity: 10_000, unitPrice: 100_000, discountBp: 0, taxBp: 1900, fodec: false };
    const proposed = async () => ok(await admin.get(`${L}/closing/years/${Y}`)).cutoff.delivered as number;
    const start = await proposed();
    const validated = async (id: number) => ok(await admin.post(`/sales/documents/${id}/validate`, { acknowledge: true, confirm: true }));
    const turn = async (id: number, type: string, date: string, quantity = 10_000, ext?: object) => {
      const x = ok(await admin.post("/sales/documents/convert", { type, sourceIds: [id], date }), 201);
      return ok(await admin.put(`/sales/documents/${x.id}`, { ...x, ...(ext && { ext: { ...x.ext, ...ext } }), lines: x.lines.map((l: any) => ({ ...l, quantity })) }));
    };
    const delivery = async () => validated(ok(await admin.post("/sales/documents", { type: "delivery", date: day, customerId: customer.id, discountBp: 0, lines: [line] }), 201).id);
    const left: number[] = [];
    const after = async (act: (id: number) => Promise<unknown>) => { const before = await proposed(); await act((await delivery()).id); left.push(((await proposed()) - before) / 100_000); };
    await after(async () => {});
    await after(async (id) => validated((await turn(id, "invoice", day)).id));
    await after(async (id) => validated((await turn(id, "invoice", day, 4_000)).id));
    await after((id) => turn(id, "invoice", day));
    await after(async (id) => validated((await turn(id, "invoice", `${Z}-01-01`)).id));
    // credit notes on the whole invoice: the goods came back, or stayed and are to be invoiced again
    for (const stock of [{ restock: true }, { restock: false, kept: true }]) await after(async (id) => { const f = await validated((await turn(id, "invoice", day)).id); await validated((await turn(f.id, "credit_note", day, 10_000, { stock })).id); });
    expect(left).toEqual([10, 0, 6, 10, 10, 0, 10]);

    // the same as following the chain of every line
    const { ChainQuota } = await import("./lib/chain");
    const { db } = await import("./db/client");
    const quota = new ChainQuota(db, "sales", "invoice", { validatedOnly: true, until: `${Y}-12-31` });
    const all = sql.all("select l.id, l.quantity, l.net from sales_document_lines l join sales_documents d on d.id = l.document_id where d.type = 'delivery' and d.status = 'validated' and d.date between ? and ?", `${X}-01-01`, `${Y}-12-31`) as any[];
    expect(all.reduce((n, l) => n + Math.round((l.net * quota.takeUpTo(l.id, l.quantity)) / l.quantity), 0)).toBe(await proposed());
    expect(start).toBe((await proposed()) - 46 * 100_000);
  });
});
