// Who may call what. Every route of the API has its line in `routes()`: a new one without a decision makes this test fail.
// Each route is called without a session, by someone who holds every right but those that open it, and by someone who holds only one of them.
// The same requests, damaged in many ways, then check that bad data is refused, never an « Erreur interne ».
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DOCUMENT_TYPES, EXPLICIT_PERMISSIONS, PURCHASE_TYPES, TAX_REGIMES } from "@app/shared";
import { app, session, startApp, stopApp, type Client } from "./test-app";

/** "public": no session. "session": anyone signed in. Otherwise the rights, any one of which is enough. */
type Who = "public" | "session" | string[];
interface Call {
  who: Who;
  /** Rights needed on top of one of `who`. "a|b": either one. */
  and?: string[];
  /** Values of the `:names` in the path, in order. */
  ids?: (string | number)[];
  query?: string;
  body?: unknown;
}

const today = new Date().toLocaleDateString("sv-SE");
const Y = Number(today.slice(0, 4)) - 1;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const ok = (r: { status: number; data: any }) => { expect(r.status, JSON.stringify(r.data)).toBeLessThan(300); return r.data; };

let admin: Client;
let sqlite: any;
let probe: { cookie: string; roleId: number };
let adminCookie: string;
let calls: Record<string, Call[]>;
let allRights: string[];

async function cookieOf(username: string, password: string) {
  const r = await app.request("http://test/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
  return r.headers.get("set-cookie")!.split(";")[0];
}

/** One of everything, so that each route has something to work on. */
async function world() {
  const post = async (url: string, b: unknown = {}) => ok(await admin.post(url, b));
  await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" });
  await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["BIAT"] });
  await admin.put("/stock/settings", { ...(await admin.get("/stock/settings")).data, negativeStock: "allow" });
  const product = (await admin.get("/products/items?q=PEINT-ACR-BLA")).data.items[0]?.id ?? (await admin.get("/products/items")).data.items[0].id;
  const variant = (await admin.get("/products/lookup")).data.items.find((x: any) => x.type === "stock").variantId;
  const customer = (await post("/sales/customers", { code: "RT1", name: "Client routes", matriculeFiscal: "7654321/A/M/000" })).id;
  const supplier = (await post("/products/suppliers", { code: "RTF1", name: "Fournisseur routes", matriculeFiscal: "7654323/A/M/000" })).id;
  const line = { variantId: null, description: "Article", quantity: 1_000, unitPrice: 100_000, taxBp: 1_900 };
  const sale = (type: string, extra = {}) => ({ type, customerId: customer, date: today, lines: [line], ...extra });
  const buy = (type: string, extra = {}) => ({ type, supplierId: supplier, date: today, lines: [line], ...extra });
  const made = async (module: string, b: object, validate: boolean) => {
    const d = await post(`/${module}/documents`, b);
    if (validate) await post(`/${module}/documents/${d.id}/validate`);
    return d.id as number;
  };
  const docs: Record<string, { draft: number; done: number }> = {};
  for (const t of DOCUMENT_TYPES) if (t !== "credit_note") docs[`sales.${t}`] = { draft: await made("sales", sale(t), false), done: await made("sales", sale(t), true) };
  for (const t of PURCHASE_TYPES) if (t !== "credit_note") docs[`purchases.${t}`] = { draft: await made("purchases", buy(t), false), done: await made("purchases", buy(t, { supplierReference: `R-${t}` }), true) };
  for (const [module, b] of [["sales", sale("invoice")], ["purchases", buy("invoice", { supplierReference: "R-av" })]] as const) {
    const credit = async () => (await post(`/${module}/documents/convert`, { type: "credit_note", sourceIds: [await made(module, { ...b, ...(module === "purchases" ? { supplierReference: `R-av${Math.random()}` } : {}) }, true)] })).id as number;
    const done = await credit();
    docs[`${module}.credit_note`] = { draft: await credit(), done };
    await post(`/${module}/documents/${done}/validate`);
  }
  const pay = (b: object) => ({ partyKind: "customer", direction: "in", partyId: customer, date: today, method: "cash", amount: 10_000, ...b });
  const payment = { customer: (await post("/payments/payments", pay({}))).id, supplier: (await post("/payments/payments", pay({ partyKind: "supplier", direction: "out", partyId: supplier }))).id };
  const withheld = (await post("/payments/payments", pay({ amount: 98_500, withholdingBase: 100_000, withholdingBp: 150 }))).id;
  const withheldSupplier = (await post("/payments/payments", pay({ partyKind: "supplier", direction: "out", partyId: supplier, amount: 98_500, withholdingBase: 100_000, withholdingBp: 150 }))).id;
  const check = async (n: string, b = {}) => (await post("/payments/payments", pay({ method: "check", instrumentNumber: n, bank: "BIAT", dueDate: today, ...b }))).id;
  const [cheque, chequeIn, chequeOut] = [await check("1000001"), await check("1000002"), await check("1000003", { partyKind: "supplier", direction: "out", partyId: supplier })];
  const { depositId } = await post("/payments/instruments", { action: "deposit", ids: [chequeIn], date: today, bank: "BIAT" });
  const openInvoice = await made("sales", sale("invoice"), true);
  const openCredit = (await post("/sales/documents/convert", { type: "credit_note", sourceIds: [docs["sales.invoice"].done] })).id;
  await post(`/sales/documents/${openCredit}/validate`);
  const imputation = sqlite.prepare("select id from payment_allocations where credit_document_id is not null and module = 'sales' limit 1").pluck().get();
  const operation = async (type: string) => (await post("/stock/operations", operationBody(type))).id;
  const warehouse = (await admin.get("/stock/warehouses/options")).data[0].id;
  const warehouse2 = (await post("/stock/warehouses", { code: "RT2", name: "Dépôt routes" })).id;
  const operationBody = (type: string) => ({ type, date: today, warehouseId: warehouse, targetWarehouseId: type === "transfer" ? warehouse2 : null, reason: "Essai", lines: [{ variantId: variant, quantity: 1_000 }] });
  const operations = { adjustment: await operation("adjustment"), count: await operation("count") };
  const ref = async (path: string, b: object) => (await post(`/products/${path}`, b)).id;
  const catalog = {
    "tax-rates": { body: { name: "TVA 9", rateBp: 900 }, id: await ref("tax-rates", { name: "TVA 11", rateBp: 1_100 }) },
    units: { body: { name: "Bobine", symbol: "bob" }, id: await ref("units", { name: "Palette", symbol: "pal" }) },
    brands: { body: { name: "Marque neuve" }, id: await ref("brands", { name: "Marque routes" }) },
    categories: { body: { name: "Famille neuve", parentId: null }, id: await ref("categories", { name: "Famille routes" }) },
    attributes: { body: { name: "Matière", values: [{ value: "Bois" }] }, id: await ref("attributes", { name: "Finition", values: [{ value: "Mat" }] }) },
    "price-lists": { body: { name: "Liste neuve", code: "NEUVE" }, id: await ref("price-lists", { name: "Liste routes", code: "ROUTES" }) },
  };
  const defaultList = (await admin.get("/products/options")).data.priceLists[0].id;
  const spare = await ref("items", { sku: "RT-LIBRE", name: "Article libre", variants: [{ sku: "RT-LIBRE" }] });
  const spareSupplier = await ref("suppliers", { code: "RTF2", name: "Fournisseur libre" });
  const spareCustomer = (await post("/sales/customers", { code: "RT2", name: "Client libre" })).id;
  const spareWarehouse = (await post("/stock/warehouses", { code: "RT3", name: "Dépôt libre" })).id;

  await post("/ledger/start", { year: String(Y) });
  const entryBody = { modelId: null, journal: "OD", date: `${Y}-03-31`, label: "Essai", piece: null, lines: [{ account: "541", label: null, debit: 5_000, credit: 0 }, { account: "101", label: null, debit: 0, credit: 5_000 }] };
  const entry = (await post("/ledger/entries", entryBody)).id;
  await made("purchases", { type: "invoice", supplierId: supplier, date: `${Y}-02-06`, supplierReference: "R-L", lines: [{ ...line, description: "Boulons 12 mm" }] }, true);
  const review = ok(await admin.get("/ledger/entries?review=1")).items[0].id;
  const modelBody = { name: "Loyer", monthly: true, journal: "OD", label: "Loyer", lines: entryBody.lines };
  const model = (await post("/ledger/models", modelBody)).id;
  await post("/ledger/accounts", { code: "6139", label: "Loyers divers" });
  const assetBody = { label: "Ordinateur", account: "2282", startDate: `${Y}-01-01`, cost: 3_000_000, rateBp: 3_333, openingDepreciation: 0, entryId: null, notes: null };
  const asset = (await post("/ledger/assets", assetBody)).id;
  await made("purchases", { type: "invoice", supplierId: supplier, date: `${Y}-04-06`, supplierReference: "R-PC", lines: [{ ...line, description: "Ordinateur portable", unitPrice: 2_000_000 }] }, true);
  const purchaseLine = sqlite.prepare("select id from purchase_document_lines where description = 'Ordinateur portable'").pluck().get();
  const bank = ok(await admin.get("/ledger/bank"))[0].code as string;
  const statement = [{ date: today, label: "VIR RECU", amount: 10_000 }, { date: today, label: "VIR EMIS", amount: -10_000 }, { date: today, label: "REMISE CHEQUE", amount: 10_000 }, { date: today, label: "COMMISSION", amount: -2_380 }];
  await post(`/ledger/bank/${bank}/import`, { rows: statement });
  const bankLines = sqlite.prepare("select id from ledger_bank_lines order by id").pluck().all() as number[];
  const letterable = sqlite.prepare("select id from ledger_lines where entry_id = ?").pluck().all(entry) as number[];
  const roles = ok(await admin.get("/ledger/settings")).accounts;
  const taxResult = { regime: Object.keys(TAX_REGIMES)[0], exempt: false, note: null, amounts: {} };

  const template = (await post("/printing/templates", { kind: "sales.invoice", name: "Modèle routes", content: sheet })).id;
  const image = (await post("/printing/images", { name: "Logo", data: PNG })).id;
  const role = (await post("/core/roles", { name: "Rôle libre", permissions: [] })).id;
  const user = (await post("/core/users", { username: "libre", name: "Libre", password: "un-bon-secret-1", roleIds: [] })).id;
  const note = { title: "Rappel", body: "", place: null, shared: false, remindOn: today, repeat: "none" };
  const shared = (await post("/core/notes", { ...note, shared: true })).id;
  await post("/core/questions", { text: "Comment faire un avoir ?" });
  const question = ok(await admin.get("/core/questions"))[0].id;
  const tejFile = sqlite.prepare("insert into tej_files (period, act, name, content, changes, created_at, updated_at) values (?, 0, 'x.xml', '<x/>', '{\"add\":[],\"modify\":[],\"cancel\":[]}', 0, 0) returning id").pluck().get(`${Y}-05`);
  const period = `${Y}-06`;
  const figures = ok(await admin.get(`/accounting/declarations/${period}`));
  return {
    product, variant, customer, supplier, line, sale, buy, docs, pay, payment, withheld, withheldSupplier, cheque, chequeOut, depositId, openInvoice, openCredit, imputation, operationBody, operations, warehouse, warehouse2, catalog, defaultList,
    spare, spareSupplier, spareCustomer, spareWarehouse, entryBody, entry, review, model, modelBody, assetBody, asset, purchaseLine, bank, statement, bankLines, letterable, roles, taxResult, template, image, role, user, note, shared, question, period, figures, tejFile,
  };
}
const sheet = {
  v: 1, page: { size: "A4", landscape: false, margins: [10, 10, 10, 10] }, font: "inter", size: 10, cols: [190],
  rows: [{ h: 8, band: "body", cells: [{ t: "Facture {Document.Numero}" }] }], copies: [],
};

/** The decisions. Rights come from the README and from the labels of the permissions. */
function routes(w: Awaited<ReturnType<typeof world>>): Record<string, Call[]> {
  const out: Record<string, Call[]> = {};
  const on = (route: string, who: Who, more: Omit<Call, "who"> = {}) => void (out[route] ??= []).push({ who, ...more });
  const PUBLIC: Who = "public", ANYONE: Who = "session";

  on("GET /health", PUBLIC);
  on("POST /auth/login", PUBLIC, { body: { username: "personne", password: "rien-du-tout" } });
  on("POST /auth/logout", PUBLIC);
  for (const x of ["", "/style.css", "/logo", "/icon"]) on(`GET /theme${x}`, PUBLIC); // the login page has the colours of the company
  on("GET /auth/me", ANYONE);
  on("PUT /auth/password", ANYONE, { body: { current: "faux", next: "un-autre-secret" } });
  on("GET /search", ANYONE, { query: "q=a" }); // each module filters by right

  /* administration */
  const USERS = ["core.users.manage"], ROLES = ["core.roles.manage"], SETTINGS = ["core.settings.manage"], NOTES = ["core.notes.manage"];
  on("GET /core/users", USERS);
  on("GET /core/users/:id", USERS, { ids: [w.user] });
  on("POST /core/users", USERS, { body: { username: "nouveau", name: "Nouveau", password: "un-bon-secret-2", roleIds: [] } });
  on("PUT /core/users/:id", USERS, { ids: [w.user], body: { username: "libre", name: "Libre", roleIds: [] } });
  on("DELETE /core/users/:id", USERS, { ids: [w.user] });
  on("GET /core/roles", [...ROLES, ...USERS]);
  on("GET /core/roles/:id", ROLES, { ids: [w.role] });
  on("POST /core/roles", ROLES, { body: { name: "Rôle neuf", description: null, permissions: [] } });
  on("PUT /core/roles/:id", ROLES, { ids: [w.role], body: { name: "Rôle libre", description: null, permissions: [] } });
  on("DELETE /core/roles/:id", ROLES, { ids: [w.role] });
  on("GET /core/permissions", ROLES);
  on("GET /core/audit", ["core.audit.view"]);
  on("GET /core/backup", ["core.backup.download"]);
  on("GET /core/settings/appearance", ANYONE);
  on("PUT /core/settings/appearance", SETTINGS, { body: { color: "#155e9c", tint: "none", menu: "light", logo: `data:image/png;base64,${PNG}` } });
  on("GET /core/settings/company", ANYONE); // printed on every document
  on("PUT /core/settings/company", SETTINGS, { body: { name: "Test", matriculeFiscal: "1234567/A/M/000" } });
  on("GET /core/settings/closing", ANYONE);
  on("PUT /core/settings/closing", SETTINGS, { body: { closedUntil: null } });
  on("GET /core/radar", ANYONE); // each figure needs the right to its data
  on("PUT /core/radar/settings", ["core.radar.manage"], { body: { lateDays: 30, turnoverDropBp: 2_000, marginBp: 1_000, uninvoicedDays: 10, aheadDays: 7, monthlyGoal: 0 } });
  on("GET /core/ask", ANYONE, { query: "q=stock" }); // the same
  for (const [module, id] of [["sales", w.docs["sales.invoice"].done], ["purchases", w.docs["purchases.invoice"].done], ["payments", w.payment.customer]] as const) on("GET /core/ask/story/:module/:id", ANYONE, { ids: [module, id] });
  on("GET /core/notes", ANYONE); // private ones only for their author
  on("POST /core/notes", ANYONE, { body: w.note });
  on("POST /core/notes", NOTES, { body: { ...w.note, shared: true } });
  on("PUT /core/notes/:id", NOTES, { ids: [w.shared], body: { ...w.note, shared: true } });
  on("DELETE /core/notes/:id", NOTES, { ids: [w.shared] });
  on("POST /core/notes/:id/done", ANYONE, { ids: [w.shared], body: { remindOn: today } });
  on("POST /core/questions", ANYONE, { body: { text: "Où est le stock ?" } });
  on("GET /core/questions", NOTES);
  on("DELETE /core/questions/:id", NOTES, { ids: [w.question] });
  on("PUT /core/table-layouts/:id", ANYONE, { ids: ["sales.invoice"], body: { order: ["number"], hidden: [] } });
  on("DELETE /core/table-layouts/:id", ANYONE, { ids: ["sales.invoice"] });
  on("PUT /core/list-filters/:list", ANYONE, { ids: ["sales.invoice"], body: { name: "Mois", params: "status=draft", isDefault: true } });
  on("DELETE /core/list-filters/:id", ANYONE, { ids: [1] });

  /* products */
  const ITEMS = ["products.items.view"], COSTS = "products.costs.view", CATALOG = ["products.catalog.manage"];
  const itemBody = { sku: "RT-NEUF", name: "Article neuf", variants: [{ sku: "RT-NEUF", barcodes: [{ code: "619000001" }] }], specs: { Poids: "1 kg" }, tags: ["neuf"], suppliers: [{ supplierId: w.supplier, purchasePrice: 1_000 }], prices: [{ priceListId: w.defaultList, price: 2_000 }] };
  on("GET /products/items", ITEMS);
  on("GET /products/items/:id", ITEMS, { ids: [w.product] });
  on("POST /products/items", ["products.items.create"], { body: itemBody });
  on("PUT /products/items/:id", ["products.items.edit"], { ids: [w.spare], body: { ...itemBody, sku: "RT-LIBRE", variants: [{ sku: "RT-LIBRE" }] } });
  on("POST /products/items/:id/archive", ["products.items.archive"], { ids: [w.spare], body: { active: false } });
  on("DELETE /products/items/:id", ["products.items.archive"], { ids: [w.spare] });
  const IMPORT = ["products.items.create", "products.items.edit"];
  on("POST /products/import", IMPORT, { body: { fileName: "a.csv", options: { mode: "upsert", createMissing: false, dryRun: true }, rows: [{ line: 2, values: { sku: "RT-IMPORT", name: "Importé" } }] } });
  on("GET /products/import/:job", IMPORT, { ids: ["absent"] });
  on("GET /products/lookup", ITEMS, { query: "q=a" });
  on("GET /products/variants/refs", ITEMS, { query: `ids=${w.variant}` });
  on("GET /products/variants/:id/price", ITEMS, { ids: [w.variant] });
  on("POST /products/prices/resolve", ITEMS, { body: { priceListId: w.defaultList, date: null, items: [{ variantId: w.variant, qty: 1_000 }] } });
  on("POST /products/costs", [COSTS], { body: { variantIds: [w.variant] } });
  const SUPPLIERS = ["products.suppliers.view", "products.suppliers.manage", COSTS], MANAGE_SUPPLIERS = ["products.suppliers.manage"];
  on("GET /products/suppliers", SUPPLIERS);
  on("GET /products/suppliers/:id", SUPPLIERS, { ids: [w.supplier] });
  on("GET /products/suppliers/next-code", MANAGE_SUPPLIERS);
  on("POST /products/suppliers", MANAGE_SUPPLIERS, { body: { code: "RTF9", name: "Neuf", withholdingCode: null, birthDate: null } });
  on("PUT /products/suppliers/:id", MANAGE_SUPPLIERS, { ids: [w.spareSupplier], body: { code: "RTF2", name: "Libre" } });
  on("DELETE /products/suppliers/:id", MANAGE_SUPPLIERS, { ids: [w.spareSupplier] });
  const saleViews = DOCUMENT_TYPES.map((t) => `sales.${t}.view`), saleEdits = DOCUMENT_TYPES.map((t) => `sales.${t}.edit`);
  const buyViews = PURCHASE_TYPES.map((t) => `purchases.${t}.view`), buyEdits = PURCHASE_TYPES.map((t) => `purchases.${t}.edit`);
  on("GET /products/options", [...ITEMS, "sales.customers.view", ...saleViews, ...saleEdits, ...buyViews, ...buyEdits]);
  for (const [path, x] of Object.entries(w.catalog)) {
    const view = [path === "price-lists" ? COSTS : ITEMS[0], ...CATALOG]; // how a list is calculated tells the cost
    on(`GET /products/${path}`, view);
    on(`GET /products/${path}/:id`, view, { ids: [x.id] });
    on(`POST /products/${path}`, CATALOG, { body: x.body });
    on(`PUT /products/${path}/:id`, CATALOG, { ids: [x.id], body: x.body });
    on(`DELETE /products/${path}/:id`, CATALOG, { ids: [x.id] });
  }

  /* sales and purchases: the rights of each type of document */
  for (const [module, types, body] of [["sales", DOCUMENT_TYPES, w.sale], ["purchases", PURCHASE_TYPES, w.buy]] as const) {
    const D = `/${module}/documents`;
    const CANCEL = `${module}.documents.cancel`;
    for (const t of types) {
      const [view, edit, validate] = ["view", "edit", "validate"].map((a) => `${module}.${t}.${a}`);
      const { draft, done } = w.docs[`${module}.${t}`];
      on(`GET ${D}`, [view], { query: `type=${t}` });
      on(`GET ${D}/tags`, [view], { query: `type=${t}&q=a` });
      on(`GET ${D}/:id`, [view], { ids: [done] });
      on(`GET ${D}/:id/links`, [view], { ids: [draft] });
      on(`GET ${D}/:id/check`, [validate], { ids: [draft] });
      on(`POST ${D}`, [edit], { body: body(t) });
      on(`PUT ${D}/:id`, [edit], { ids: [draft], body: body(t) });
      on(`DELETE ${D}/:id`, [edit], { ids: [draft] });
      on(`POST ${D}/delete`, [edit], { body: { ids: [draft] } });
      on(`POST ${D}/:id/validate`, [validate], { ids: [draft], body: {} });
      on(`POST ${D}/:id/link`, [edit], { ids: [draft] });
      on(`POST ${D}/:id/close`, [validate], { ids: [done], body: { reason: "Essai" } });
      on(`POST ${D}/:id/reopen`, [validate], { ids: [done] });
      on(`POST ${D}/:id/cancel`, [CANCEL], { and: [view], ids: [done], body: { reason: "Essai" } });
      on(`POST ${D}/:id/duplicate`, [edit], { and: [view], ids: [done] });
    }
    const from = module === "sales" ? "order" : "order", to = module === "sales" ? "delivery" : "receipt";
    on(`POST ${D}/convert`, [`${module}.${to}.edit`], { and: [`${module}.${from}.view`], body: { type: to, sourceIds: [w.docs[`${module}.${from}`].done], date: today } });
    on(`GET /${module}/settings`, ANYONE); // numbering and controls: the editors need them
  }
  const CORRECT = { and: ["sales.invoice.view"], ids: [w.openInvoice], body: { ...w.sale("invoice"), received: false, reason: "Essai" } };
  on("POST /sales/documents/:id/correct/check", ["sales.invoice.correct"], CORRECT);
  on("POST /sales/documents/:id/correct", ["sales.invoice.correct"], CORRECT);
  on("PUT /sales/settings", ["sales.settings.manage"], { body: { stampMillimes: 1_000, fodecBp: 100, quoteValidityDays: 30, numberFormat: "{PREFIX}{YY}-{SEQ5}", prefixes: { quote: "DV", order: "BC", delivery: "BL", invoice: "FA", credit_note: "AV" }, footer: "", invoiceTerms: "" } });
  on("PUT /purchases/settings", ["purchases.settings.manage"], { body: { updateSupplierPrices: true, numberFormat: "{PREFIX}{YY}-{SEQ5}", prefixes: { order: "CF", receipt: "BR", invoice: "FF", credit_note: "AF" }, orderFooter: "" } });
  const CUSTOMERS = ["sales.customers.view", "sales.customers.manage", ...saleEdits], MANAGE_CUSTOMERS = ["sales.customers.manage"];
  on("GET /sales/customers", CUSTOMERS);
  on("GET /sales/customers/:id", CUSTOMERS, { ids: [w.customer] });
  on("GET /sales/customers/next-code", MANAGE_CUSTOMERS);
  on("POST /sales/customers", MANAGE_CUSTOMERS, { body: { code: "RT9", name: "Neuf", creditLimit: 1_000 } });
  on("PUT /sales/customers/:id", MANAGE_CUSTOMERS, { ids: [w.spareCustomer], body: { code: "RT2", name: "Libre" } });
  on("DELETE /sales/customers/:id", MANAGE_CUSTOMERS, { ids: [w.spareCustomer] });
  on("GET /purchases/suppliers", buyViews);
  on("GET /purchases/suppliers/:id", buyViews, { ids: [w.supplier] });
  on("GET /purchases/needs", ["purchases.order.edit"]);
  const { lines, type: _type, supplierId: _supplier, ...order } = w.buy("order");
  on("POST /purchases/orders", ["purchases.order.edit"], { body: { ...order, lines: lines.map((l) => ({ ...l, supplierId: w.supplier })) } });

  /* stock */
  const LEVELS = ["stock.levels.view"], WAREHOUSES = ["stock.warehouses.manage"];
  on("GET /stock/levels", LEVELS);
  on("GET /stock/levels/abc", LEVELS);
  on("GET /stock/levels/product/:id", LEVELS, { ids: [w.product] });
  on("PUT /stock/levels/min", ["stock.adjustments.manage"], { body: { variantId: w.variant, warehouseId: w.warehouse, minQty: 1_000 } });
  on("GET /stock/movements", ["stock.movements.view"]);
  const OPS = ["stock.movements.view", "stock.adjustments.manage", "stock.counts.manage", "stock.operations.validate"];
  on("GET /stock/operations", OPS);
  for (const [type, right] of [["adjustment", "stock.adjustments.manage"], ["count", "stock.counts.manage"]] as const) {
    const ids = [w.operations[type]];
    on("GET /stock/operations/:id", OPS, { ids });
    on("POST /stock/operations", [right], { body: w.operationBody(type) });
    on("PUT /stock/operations/:id", [right], { ids, body: w.operationBody(type) });
    on("DELETE /stock/operations/:id", [right], { ids });
    on("POST /stock/operations/:id/validate", ["stock.operations.validate"], { ids, body: {} });
    if (type === "adjustment") on("GET /stock/operations/:id/check", ["stock.operations.validate"], { ids });
  }
  on("GET /stock/warehouses/options", ANYONE); // names only, for the pickers
  on("GET /stock/warehouses", [...LEVELS, ...WAREHOUSES]);
  on("GET /stock/warehouses/:id", [...LEVELS, ...WAREHOUSES], { ids: [w.warehouse] });
  on("POST /stock/warehouses", WAREHOUSES, { body: { code: "RT9", name: "Neuf" } });
  on("PUT /stock/warehouses/:id", WAREHOUSES, { ids: [w.spareWarehouse], body: { code: "RT3", name: "Libre" } });
  on("DELETE /stock/warehouses/:id", WAREHOUSES, { ids: [w.spareWarehouse] });
  on("GET /stock/settings", ANYONE);
  on("PUT /stock/settings", ["stock.settings.manage"], { body: { negativeStock: "allow", invoiceMovesStock: true } });

  /* payments */
  for (const kind of ["customer", "supplier"] as const) {
    const [view, edit] = [`payments.${kind}.view`, `payments.${kind}.edit`];
    const see = [view, edit], party = kind === "customer" ? w.customer : w.supplier, module = kind === "customer" ? "sales" : "purchases";
    const [id, withheld] = [w.payment[kind], kind === "customer" ? w.withheld : w.withheldSupplier];
    on("GET /payments/payments", [view], { query: `partyKind=${kind}` });
    on("GET /payments/payments/tags", [view], { query: `partyKind=${kind}&q=a` });
    on("GET /payments/payments/:id", see, { ids: [id] });
    on("POST /payments/payments", [edit], { body: { ...w.pay({ partyKind: kind, direction: kind === "customer" ? "in" : "out", partyId: party }), allocations: [{ documentId: w.docs[`${module}.invoice`].done, amount: 1 }] } });
    on("PUT /payments/payments/:id/allocations", [edit], { ids: [id], body: { allocations: [] } });
    on("PUT /payments/payments/:id/certificate", [edit], { ids: [withheld], body: { withholdingRef: "R1" } });
    on("POST /payments/payments/:id/cancel", ["payments.cancel"], { and: [`${view}|${edit}`], ids: [id], body: { reason: "Essai" } });
    on("GET /payments/parties/:kind", see, { ids: [kind] });
    // the sales editor shows the balance of the customer
    on("GET /payments/parties/:kind/:id", kind === "customer" ? [...see, ...saleEdits] : see, { ids: [kind, party] });
    on("GET /payments/open/:kind/:id", see, { ids: [kind, party] });
    on("GET /payments/documents/:module/:id", see, { ids: [module, w.docs[`${module}.invoice`].done] });
    on("GET /payments/balances/:kind", see, { ids: [kind] });
    on("GET /payments/balances/:kind/tags", see, { ids: [kind], query: "q=a" });
    on("GET /payments/withholdings/:kind", see, { ids: [kind] });
    on("GET /payments/statement/:kind/:id", see, { ids: [kind, party] });
    on("POST /payments/instruments", ["payments.instruments.manage"], { and: [`${view}|${edit}`], body: { action: "paid", ids: [kind === "customer" ? w.cheque : w.chequeOut], date: today } });
  }
  on("POST /payments/imputations", ["payments.customer.edit"], { body: { kind: "customer", creditNoteId: w.openCredit, invoiceId: w.openInvoice, amount: null } });
  on("DELETE /payments/imputations/:id", ["payments.customer.edit"], { ids: [w.imputation] });
  const PORTFOLIO = ["payments.customer.view", "payments.customer.edit"];
  on("GET /payments/deposits", PORTFOLIO);
  on("GET /payments/deposits/:id", PORTFOLIO, { ids: [w.depositId] });
  on("GET /payments/settings", ANYONE);
  on("PUT /payments/settings", ["payments.settings.manage"], { body: { numberFormat: "{PREFIX}{YY}-{SEQ5}", prefixes: { customer_in: "RC", customer_out: "RB", supplier_out: "RF", supplier_in: "RS", deposit: "BR" }, withholdingThreshold: 1_000_000, withholdingRates: [{ label: "1,5 %", bp: 150, code: null }], creditLimitMode: "warn", banks: ["BIAT"] } });

  /* books */
  const BOOKS = ["ledger.books.view"], ENTRIES = ["ledger.entries.edit"], BANK = ["ledger.bank.manage"], ASSETS = ["ledger.assets.manage"], ACCOUNTS = ["ledger.accounts.manage"], CLOSE = ["ledger.books.close"], EXPORT = ["ledger.books.export"];
  for (const x of ["overview", "parties", "accounts", "vat", "entries", "models", "balance", "statements", "bank", "assets", "closing/months", "closing/opening"]) on(`GET /ledger/${x}`, BOOKS);
  on("POST /ledger/start", CLOSE, { body: { year: String(Y) } });
  on("POST /ledger/accounts", ACCOUNTS, { body: { code: "6138", label: "Essai" } });
  on("PUT /ledger/accounts/:code", ACCOUNTS, { ids: ["6139"], body: { label: "Essai" } });
  on("DELETE /ledger/accounts/:code", ACCOUNTS, { ids: ["6139"] });
  on("GET /ledger/settings", [...BOOKS, ...ACCOUNTS]);
  on("PUT /ledger/settings", ACCOUNTS, { body: { accounts: w.roles, journals: [], vatByRate: false } });
  on("GET /ledger/entries/:id", BOOKS, { ids: [w.entry] });
  on("POST /ledger/entries", ENTRIES, { body: w.entryBody });
  on("PUT /ledger/entries/:id", ENTRIES, { ids: [w.entry], body: w.entryBody });
  on("DELETE /ledger/entries/:id", ENTRIES, { ids: [w.entry] });
  on("POST /ledger/entries/:id/reverse", ENTRIES, { ids: [w.entry], body: { date: today } });
  on("POST /ledger/entries/:id/account", ENTRIES, { ids: [w.review], body: { account: "6068", always: false } });
  on("POST /ledger/entries/:id/reviewed", ENTRIES, { ids: [w.review] });
  on("POST /ledger/models", ENTRIES, { body: w.modelBody });
  on("PUT /ledger/models/:id", ENTRIES, { ids: [w.model], body: w.modelBody });
  on("DELETE /ledger/models/:id", ENTRIES, { ids: [w.model] });
  on("POST /ledger/operations/:id", ENTRIES, { ids: ["expense"], body: { date: today, piece: null, label: "Essai", treasury: "541", kind: "rent", amount: 1_000, vat: 0 } });
  on("GET /ledger/declarations/:period", BOOKS, { ids: [w.period] });
  on("POST /ledger/declarations/:period/pay", ENTRIES, { ids: [w.period], body: { date: today, account: "541" } });
  on("DELETE /ledger/declarations/:period/pay", ENTRIES, { ids: [w.period] });
  on("POST /ledger/letter", ENTRIES, { body: { lineIds: w.letterable } });
  on("POST /ledger/unletter/:id", ENTRIES, { ids: [w.letterable[0]] });
  on("GET /ledger/account/:code", BOOKS, { ids: ["541"] });
  on("GET /ledger/export/entries", EXPORT);
  on("GET /ledger/export/workbook", EXPORT);
  on("GET /ledger/bank/:account", BOOKS, { ids: [w.bank] });
  on("POST /ledger/bank/:account/import", BANK, { ids: [w.bank], body: { rows: w.statement } });
  on("POST /ledger/bank/:account/match", BANK, { ids: [w.bank] });
  const [received, sent, cheques, fee] = w.bankLines;
  on("POST /ledger/bank/lines/:id/match", BANK, { ids: [received], body: { entryIds: [w.entry] } });
  on("POST /ledger/bank/lines/:id/instruments", BANK, { and: ["payments.instruments.manage"], ids: [cheques], body: { ids: [w.cheque] } });
  on("POST /ledger/bank/lines/:id/entry", BANK, { ids: [fee], body: { account: "627", vatBp: 1_900, vat: 380, label: "Commission", remember: true } });
  on("GET /ledger/bank/lines/:id/party/:party", BANK, { ids: [received, w.customer] });
  on("POST /ledger/bank/lines/:id/payment", BANK, { and: ["payments.customer.edit"], ids: [received], body: { partyId: w.customer, documentIds: [] } });
  on("POST /ledger/bank/lines/:id/payment", BANK, { and: ["payments.supplier.edit"], ids: [sent], body: { partyId: w.supplier, documentIds: [] } });
  on("POST /ledger/bank/lines/:id/ignore", BANK, { ids: [fee], body: { reason: "Essai" } });
  on("POST /ledger/bank/lines/:id/release", BANK, { ids: [fee] });
  on("DELETE /ledger/bank/lines/:id", BANK, { ids: [fee] });
  on("POST /ledger/assets", ASSETS, { body: w.assetBody });
  on("GET /ledger/assets/purchases", ASSETS);
  on("POST /ledger/assets/from-purchase", ASSETS, { body: { lines: [{ lineId: w.purchaseLine, label: "Ordinateur", account: "2282", rateBp: 3_333, startDate: `${Y}-04-06`, quantity: 1_000, each: false }] } });
  on("POST /ledger/assets/purchase-lines/:id/not-asset", ASSETS, { ids: [w.purchaseLine], body: { as: "expense" } });
  on("PUT /ledger/assets/:id", ASSETS, { ids: [w.asset], body: w.assetBody });
  on("DELETE /ledger/assets/:id", ASSETS, { ids: [w.asset] });
  on("POST /ledger/assets/:id/dispose", ASSETS, { ids: [w.asset], body: { date: today, price: 1_000, treasury: "541" } });
  on("DELETE /ledger/assets/:id/dispose", ASSETS, { ids: [w.asset] });
  on("POST /ledger/closing/months/:period/validate", CLOSE, { ids: [`${Y}-01`] });
  on("POST /ledger/closing/months/:period/reopen", ["ledger.books.reopen"], { ids: [`${Y}-01`], body: { reason: "Essai" } });
  on("PUT /ledger/closing/opening", CLOSE, { body: { lines: [{ account: "541", label: null, debit: 1_000, credit: 0 }, { account: "101", label: null, debit: 0, credit: 1_000 }] } });
  on("GET /ledger/closing/years/:year", BOOKS, { ids: [Y] });
  on("GET /ledger/closing/years/:year/tax-result", BOOKS, { ids: [Y] });
  on("PUT /ledger/closing/years/:year/tax-result", CLOSE, { ids: [Y], body: w.taxResult });
  on("PUT /ledger/closing/years/:year/:step", CLOSE, { ids: [Y, "stock"], body: { amount: 1_000 } });
  on("POST /ledger/closing/years/:year/close", CLOSE, { ids: [Y] });

  /* taxes */
  const TAX = ["accounting.declaration.view"], FILE = ["accounting.declaration.file"], TEJ = ["accounting.tej.file"], DOSSIER = ["accounting.dossier.export"];
  const months = `from=${w.period}&to=${w.period}`;
  on("GET /accounting/declarations", TAX);
  on("GET /accounting/declarations/:period", TAX, { ids: [w.period] });
  on("PUT /accounting/declarations/:period", ["accounting.declaration.edit"], { ids: [w.period], body: { inputs: w.figures.inputs } });
  on("POST /accounting/declarations/:period/file", FILE, { ids: [w.period], body: { filedOn: today, reference: "D1", total: 0, vatCredit: 0 } });
  on("PUT /accounting/declarations/:period/reference", FILE, { ids: [w.period], body: { reference: "D1" } });
  on("POST /accounting/declarations/:period/reopen", ["accounting.declaration.reopen"], { ids: [w.period], body: { reason: "Essai" } });
  on("GET /accounting/tej/:period", TAX, { ids: [w.period] });
  on("GET /accounting/tej/files/:id", TAX, { ids: [w.tejFile] });
  on("POST /accounting/tej/:period/prepare", TEJ, { ids: [w.period], body: { version: "x" } });
  on("POST /accounting/tej/files/:id/accept", TEJ, { ids: [w.tejFile], body: { acceptedOn: today, reference: "D1" } });
  on("POST /accounting/tej/files/:id/discard", TEJ, { ids: [w.tejFile] });
  on("GET /accounting/dossier", DOSSIER, { query: months });
  on("GET /accounting/dossier/file", DOSSIER, { query: months });
  on("GET /accounting/suppliers/:id/fiscal", ["accounting.suppliers.fiscal"], { ids: [w.supplier] });
  on("PUT /accounting/suppliers/:id/fiscal", ["accounting.suppliers.fiscal"], { ids: [w.supplier], body: { matriculeFiscal: "7654323/A/M/000", cin: null, birthDate: null } });
  for (const kind of ["sales", "purchases", "withheld", "suffered"]) on("GET /accounting/journal/:kind", TAX, { ids: [kind], query: `period=${w.period}` });
  on("GET /accounting/settings", [...TAX, "accounting.settings.manage"]);
  on("PUT /accounting/settings", ["accounting.settings.manage"], { body: { filer: "legal", tfpBp: 200, foprolosBp: 100, tclBp: 20, tclExportBp: 10, minimumDue: 0, cashThreshold: 5_000_000 } });

  /* print templates: whoever prints reads them */
  const PRINT = ["printing.templates.manage"];
  on("GET /printing/templates", ANYONE);
  on("GET /printing/templates/:id", ANYONE, { ids: [w.template] });
  on("GET /printing/templates/:id/versions", PRINT, { ids: [w.template] });
  on("POST /printing/templates", PRINT, { body: { kind: "sales.invoice", name: "Neuf", content: sheet } });
  on("PUT /printing/templates/:id", PRINT, { ids: [w.template], body: { name: "Modèle routes", content: sheet } });
  on("DELETE /printing/templates/:id", PRINT, { ids: [w.template] });
  on("PUT /printing/defaults/:kind", PRINT, { ids: ["sales.invoice"], body: { id: w.template } });
  on("GET /printing/images", ANYONE);
  on("GET /printing/images/:id", ANYONE, { ids: [w.image] });
  on("POST /printing/images", PRINT, { body: { name: "Cachet", data: PNG } });
  on("DELETE /printing/images/:id", PRINT, { ids: [w.image] });
  return out;
}

const address = (route: string, c: Call) => {
  let i = 0;
  return route.split(" ")[1].replace(/:\w+/g, () => String(c.ids![i++])) + (c.query ? `?${c.query}` : "");
};
/** Sends a request and undoes what it did, so that every one finds the same data. */
async function send(route: string, c: Call, cookie: string | null, body = c.body, url = address(route, c)) {
  await new Promise(setImmediate); // without a pause SQLite never frees its statements
  const method = route.split(" ")[0];
  const undo = !url.startsWith("/core/backup"); // a backup can't be made in the middle of a transaction
  if (undo) sqlite.exec("begin");
  try {
    const r = await app.request(`http://test/api${url}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  } finally {
    if (undo) sqlite.exec("rollback");
  }
}
const give = (rights: string[]) => {
  sqlite.prepare("delete from role_permissions where role_id = ?").run(probe.roleId);
  const add = sqlite.prepare("insert into role_permissions (role_id, permission) values (?, ?)");
  for (const r of rights) add.run(probe.roleId, r);
};
const each = (fn: (route: string, c: Call) => Promise<string | false | null | undefined>) => async () => {
  const wrong: string[] = [];
  const [part, parts] = (process.env.FUZZ ?? "").split("/").map(Number);
  const some = Object.entries(calls).filter((_, i) => !parts || i % parts === part - 1);
  for (const [route, list] of some) for (const c of list) {
    const problem = await fn(route, c);
    if (problem) wrong.push(`${route} ${JSON.stringify(c.ids ?? "")}${c.query ?? ""}: ${problem}`);
  }
  expect(wrong).toEqual([]);
};

beforeAll(async () => {
  await startApp();
  ({ sqlite } = await import("./db/client"));
  admin = await session("admin", "admin-test-pass");
  adminCookie = await cookieOf("admin", "admin-test-pass");
  allRights = ok(await admin.get("/core/permissions")).flatMap((m: any) => m.permissions.map((p: any) => p.key));
  calls = routes(await world());
  const roleId = ok(await admin.post("/core/roles", { name: "Sonde", permissions: [] })).id;
  ok(await admin.post("/core/users", { username: "sonde", name: "Sonde", password: "un-bon-secret-3", roleIds: [roleId] }));
  probe = { roleId, cookie: await cookieOf("sonde", "un-bon-secret-3") };
});
afterAll(stopApp);

describe("who may call each route", () => {
  it("has a decision for every route, and only real rights", () => {
    const known = [...new Set((app as any).routes.filter((r: any) => r.method !== "ALL").map((r: any) => `${r.method} ${r.path.replace("/api", "")}`))].sort();
    expect(Object.keys(calls).sort()).toEqual(known);
    const named = Object.values(calls).flat().flatMap((c) => [...(Array.isArray(c.who) ? c.who : []), ...(c.and ?? []).flatMap((p) => p.split("|"))]);
    expect(named.filter((p) => !allRights.includes(p))).toEqual([]);
  });

  it("lets nobody in without a session", each(async (route, c) => {
    const { status } = await send(route, c, null);
    if (c.who === "public") return status >= 500 && `${status}`;
    return status !== 401 && `${status} instead of 401`;
  }));

  it("refuses someone who has every right but the one needed", each(async (route, c) => {
    if (!Array.isArray(c.who)) return null;
    for (const missing of [c.who, ...(c.and ?? []).map((p) => p.split("|"))]) {
      give(allRights.filter((p) => !missing.includes(p)));
      const { status } = await send(route, c, probe.cookie);
      if (status !== 403) return `${status} instead of 403 without ${missing}`;
    }
    return null;
  }), 120_000);

  it("lets in whoever has one of the rights, and nothing else", each(async (route, c) => {
    if (c.who === "public") return null;
    for (const p of Array.isArray(c.who) ? c.who : [null]) {
      give([...(p ? [p] : []), ...(c.and ?? []).map((p) => p.split("|")[0])]);
      const { status, text } = await send(route, c, probe.cookie);
      if (status === 401 || status === 403 || status >= 500) return `${status} with ${p}: ${text.slice(0, 200)}`;
    }
    return null;
  }), 120_000);

  it("« module.* » opens everything but the rights given one by one", each(async (route, c) => {
    if (!Array.isArray(c.who)) return null;
    give([...new Set(allRights.map((p) => `${p.split(".")[0]}.*`))]);
    const { status } = await send(route, c, probe.cookie);
    const explicit = c.who.every((p) => EXPLICIT_PERMISSIONS.includes(p));
    return (status === 403) !== explicit && `${status}`;
  }), 120_000);
});

/* ───────────────────────────── damaged requests ───────────────────────────── */

/** FUZZ=1: every parameter and every odd value, in several minutes instead of seconds. FUZZ=2/8: the second eighth of the routes. */
const DEEP = ["limit", "q", "to", "variantIds", "warehouseId", "customerId", "supplierId", "partyId", "partyKind", "qty", "date", "year", "period", "abc", "kind", "method", "rate", "priceListId", "document", "account", "parties"];
const LONG = "é".repeat(20_000);
const ODD: unknown[] = [null, "", "x", " \u0000'\"%_;--<b>😀", LONG, -1, 0, 1.5, 1e21, 9_007_199_254_740_991, true, [], {}, [null], { __proto__x: 1, constructor: 1 }];
/** Every way to replace one value of a body by something else. The first item stands for a whole list. */
function* damaged(x: any, odd = ODD): Generator<any> {
  yield* odd;
  if (x === null || typeof x !== "object") return;
  for (const k of Array.isArray(x) ? x.slice(0, 1).keys() : Object.keys(x)) {
    const copy = (v: unknown) => (Array.isArray(x) ? [v, ...x.slice(1)] : { ...x, [k]: v });
    if (!Array.isArray(x)) yield Object.fromEntries(Object.entries(x).filter(([name]) => name !== k));
    for (const v of damaged((x as any)[k], odd)) yield copy(v);
  }
}

describe("damaged requests", () => {
  // as an administrator: everything gets past the rights, to the data
  const failures = async (route: string, c: Call, bodies: Iterable<unknown>, url?: string) => {
    const seen = new Set<string>();
    for (const b of bodies) {
      const { status, text } = await send(route, c, adminCookie, b as any, url);
      // a raw string is sent as it is: not JSON
      if (status >= 500) seen.add(`${text.slice(0, 60)} ← ${(JSON.stringify(b) ?? url ?? "").slice(0, 160)}`);
    }
    return seen.size ? [...seen].slice(0, 5).join(" | ") : null;
  };
  const SKIP = ["POST /auth/login", "PUT /auth/password", "POST /auth/logout"]; // limited on purpose: every call would wait

  it("never answers with an internal error to a wrong body", each(async (route, c) => {
    if (c.body === undefined || SKIP.includes(route) || c !== calls[route][0]) return null;
    return failures(route, c, damaged(c.body, process.env.FUZZ ? ODD : [null, "x", -1, 1.5, 1e21, {}]));
  }), 600_000);

  it("nor to an account that is not a text", async () => {
    const r = await admin.post("/ledger/operations/expense", { date: today, piece: null, label: "Essai", treasury: 0, kind: "rent", amount: 1_000, vat: 0 });
    expect(r.status).toBe(422);
  });

  it("nor to a wrong address", each(async (route, c) => {
    if (SKIP.includes(route) || c !== calls[route][0] || route === "GET /core/backup") return null;
    const base = address(route, c);
    const names = route.match(/:\w+/g) ?? [];
    const urls = names.flatMap((_, i) => ["0", "-1", "1.5", "1e400", "999999999", "abc", "%00", "%F0%9F%98%80", "constructor", "__proto__", "9007199254740993", "2026-13", "x".repeat(3000)].map((v) => address(route, { ...c, ids: c.ids!.map((x, k) => (k === i ? v : x)) })));
    if (route.startsWith("GET")) {
      const q = base.includes("?") ? "&" : "?";
      for (const k of ["page", "pageSize", "sort", "filter", "type", "status", "groupBy", "tags", "from", "ids", ...(process.env.FUZZ ? DEEP : [])])
        for (const v of ["1e999", "1.5", "constructor", "%00", ...(process.env.FUZZ ? ["1e300", "-1", "-toString", "__proto__", "%25", "'", "x,y", "customer:1", "date:month", "min:9e99", "2026-02-31", "customer:constructor"] : [])]) urls.push(`${base.replace(new RegExp(`([?&])${k}=[^&]*&?`), "$1")}${q}${k}=${v}`);
    }
    const out: string[] = [];
    for (const u of urls) { const f = await failures(route, c, [c.body], u); if (f) out.push(`${u.slice(0, 120)} ${f}`); }
    return out.length ? out.slice(0, 6).join("\n     ") : null;
  }), 600_000);
});
