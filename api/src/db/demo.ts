// Business of a fictional hardware dealer, ending today: the two years before this one, then this one (`make seed-demo`).
//
// Everything goes through the real HTTP API, day by day and as the user who would do it, with the
// clock set to that day. Numbers, stock, average costs, balances and the activity log are therefore
// exactly what the application would have produced. Sales are drawn at random: the same `seed` on the
// same day gives the same data.
import { and, count, eq } from "drizzle-orm";
import { shiftPeriod, tejOperation } from "@app/shared";
import { createApp } from "../app";
import { sessions, users } from "../core/schema";
import { newToken, sha256 } from "../lib/password";
import { attributeValues, attributes, brands, categories, priceLists, productPrices, products, productSuppliers, suppliers, taxRates, units, variants } from "../modules/products/schema";
import { seedProductsDemo } from "../modules/products/seed";
import { supplierTerms } from "../modules/purchases/service";
import { purchaseDocuments } from "../modules/purchases/schema";
import { payments } from "../modules/payments/schema";
import { resolveModules } from "../modules/registry";
import { salesDocuments } from "../modules/sales/schema";
import { reservedFor, reservedQuantities } from "../modules/stock/service";
import { stockLevels, stockMovements, warehouses } from "../modules/stock/schema";
import { db, sqlite } from "./client";

export const DEMO_PASSWORD = "demo1234";
const NEEDED = ["products", "sales", "stock", "purchases", "payments", "accounting"];

/** Every module is on: the story uses them all together. */
export const canRunDemo = () => NEEDED.every((id) => resolveModules().some((m) => m.id === id));
export const hasBusinessData = () =>
  [products, salesDocuments, purchaseDocuments, payments, stockMovements].some((t) => db.select({ n: count() }).from(t).get()!.n > 0);

/* ───────────────────────────── clock ───────────────────────────── */

const RealDate = Date;
let clock = RealDate.now();
/** `new Date()` and `Date.now()` follow the story; explicit dates are untouched. */
class StoryDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length) super(...(args as [number]));
    else super(clock);
  }
  static now() {
    return clock;
  }
}

const iso = (d: Date) => d.toLocaleDateString("sv-SE");
const plus = (day: string, n: number) => {
  const d = new RealDate(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
};

/** Tens of thousands of requests ask the same questions: compiling each query once saves a third of the time. */
function reuseStatements() {
  const known = new Map<string, ReturnType<typeof sqlite.prepare>>();
  const prepare = sqlite.prepare;
  sqlite.prepare = ((sql: string) => {
    let statement = known.get(sql);
    if (!statement) known.set(sql, (statement = prepare.call(sqlite, sql)));
    else if (statement.reader) statement.raw(false); // drizzle may have asked for arrays
    return statement;
  }) as typeof sqlite.prepare;
  return () => {
    sqlite.prepare = prepare;
  };
}

/* ───────────────────────────── reference data ───────────────────────────── */

type Tier = { list: "DET" | "GRO"; price: number; minQty?: number; promo?: boolean };
interface Item {
  sku: string; name: string; cat: string; brand: string; unit: string; tva?: number; sup: string; cost: number; prices: Tier[];
  type?: "stock" | "service" | "consumable"; fodec?: boolean; lead?: number; pack?: number; barcode?: string; specs?: Record<string, string>; tags?: string[]; options?: { attr: string; values: string[] };
}
const det = (price: number, ...more: Tier[]): Tier[] => [{ list: "DET", price }, ...more];

/** Prices in millimes: cost HT, selling price TTC (list Détail). */
const ITEMS: Item[] = [
  { sku: "MEUL-125", name: "Meuleuse d'angle 125 mm 900 W", cat: "Outillage électroportatif", brand: "Bosch", unit: "pc", sup: "F001", cost: 168_000, fodec: true, barcode: "2000000000015", specs: { Puissance: "900 W", Disque: "125 mm", Garantie: "2 ans" }, tags: ["meuleuse"], prices: det(289_000) },
  { sku: "VISS-18V", name: "Visseuse sans fil 18 V, 2 batteries", cat: "Outillage électroportatif", brand: "Bosch", unit: "pc", sup: "F001", cost: 312_000, fodec: true, barcode: "2000000000022", specs: { Tension: "18 V", Couple: "55 Nm" }, tags: ["visseuse", "batterie"], prices: det(529_000, { list: "DET", price: 479_000, promo: true }) },
  { sku: "TOURN-6", name: "Jeu de 6 tournevis", cat: "Outillage à main", brand: "Stanley", unit: "pc", sup: "F001", cost: 21_500, barcode: "2000000000039", prices: det(38_900) },
  { sku: "METRE-5M", name: "Mètre ruban 5 m", cat: "Outillage à main", brand: "Stanley", unit: "pc", sup: "F001", cost: 7_200, barcode: "2000000000046", pack: 12, prices: det(13_500, { list: "DET", price: 11_900, minQty: 10 }) },
  { sku: "DISQ-125", name: "Disque à tronçonner métal 125 mm", cat: "Consommables", brand: "Bosch", unit: "pc", sup: "F001", cost: 1_900, barcode: "2000000000053", pack: 50, prices: det(3_900, { list: "DET", price: 3_300, minQty: 25 }) },
  { sku: "VIS-BOIS-440", name: "Vis à bois 4 × 40 mm", cat: "Quincaillerie", brand: "Sans marque", unit: "bte", sup: "F004", cost: 6_800, barcode: "2000000000060", pack: 20, specs: { Contenu: "200 vis" }, prices: det(12_500, { list: "DET", price: 10_900, minQty: 10 }) },
  { sku: "CHEV-8", name: "Chevilles nylon 8 mm", cat: "Quincaillerie", brand: "Sans marque", unit: "bte", sup: "F004", cost: 4_100, barcode: "2000000000077", pack: 20, specs: { Contenu: "100 chevilles" }, prices: det(8_200) },
  { sku: "CLOU-70", name: "Clous acier 70 mm", cat: "Quincaillerie", brand: "Sans marque", unit: "kg", sup: "F004", cost: 3_600, pack: 25, prices: det(6_500, { list: "DET", price: 5_800, minQty: 20 }) },
  { sku: "CIM-CPA", name: "Ciment CPA 42,5 — sac 50 kg", cat: "Gros œuvre", brand: "Sans marque", unit: "pc", sup: "F005", cost: 14_200, lead: 2, pack: 100, prices: det(20_500, { list: "DET", price: 19_600, minQty: 50 }, { list: "GRO", price: 16_300 }) },
  { sku: "COLLE-CAR", name: "Colle à carrelage 25 kg", cat: "Gros œuvre", brand: "Sans marque", unit: "pc", sup: "F005", cost: 9_400, lead: 2, pack: 40, prices: det(16_900) },
  { sku: "CABLE-H07-15", name: "Câble H07V-U 1,5 mm²", cat: "Électricité", brand: "Sans marque", unit: "m", sup: "F002", cost: 410, pack: 500, prices: det(780, { list: "DET", price: 690, minQty: 100 }) },
  { sku: "DISJ-16A", name: "Disjoncteur 1P+N 16 A", cat: "Électricité", brand: "Legrand", unit: "pc", sup: "F002", cost: 13_800, barcode: "2000000000084", pack: 12, prices: det(23_900) },
  { sku: "TAB-13M", name: "Tableau électrique 13 modules", cat: "Électricité", brand: "Legrand", unit: "pc", sup: "F002", cost: 38_500, barcode: "2000000000091", prices: det(67_000) },
  { sku: "LED-9W", name: "Ampoule LED E27 9 W", cat: "Électricité", brand: "Sans marque", unit: "pc", sup: "F002", cost: 3_100, barcode: "2000000000107", pack: 50, specs: { Température: "4000 K" }, prices: det(6_900, { list: "DET", price: 5_900, minQty: 20 }) },
  { sku: "INTER-VV", name: "Interrupteur va-et-vient", cat: "Électricité", brand: "Legrand", unit: "pc", sup: "F002", cost: 6_300, pack: 20, prices: det(11_500), options: { attr: "Couleur", values: ["Blanc", "Gris"] } },
  { sku: "ROUL-180", name: "Rouleau peintre 180 mm", cat: "Peinture", brand: "Astral", unit: "pc", sup: "F003", cost: 5_200, barcode: "2000000000114", pack: 10, prices: det(9_800) },
  { sku: "PEINT-GLY", name: "Peinture glycéro satinée 3 L", cat: "Peinture", brand: "Astral", unit: "pc", sup: "F003", cost: 34_500, prices: det(58_500), options: { attr: "Couleur", values: ["Blanc", "Rouge", "Bleu"] } },
  { sku: "TUBE-PVC-100", name: "Tube PVC évacuation Ø 100 — 4 m", cat: "Plomberie", brand: "Sans marque", unit: "pc", sup: "F006", cost: 17_600, pack: 10, prices: det(29_500) },
  { sku: "ROB-15", name: "Robinet d'arrêt 1/2\"", cat: "Plomberie", brand: "Sans marque", unit: "pc", sup: "F006", cost: 8_900, barcode: "2000000000121", pack: 10, prices: det(16_500) },
  { sku: "MITIG-LAV", name: "Mitigeur lavabo chromé", cat: "Plomberie", brand: "Sans marque", unit: "pc", sup: "F006", cost: 54_000, barcode: "2000000000138", prices: det(94_000) },
  { sku: "CHAUSS-S3", name: "Chaussures de sécurité S3", cat: "Vêtements de travail", brand: "Sans marque", unit: "pc", sup: "F001", cost: 48_000, lead: 10, prices: det(82_000), options: { attr: "Pointure", values: ["41", "42", "43", "44"] } },
  { sku: "GANT-CUIR", name: "Gants de manutention cuir", cat: "Vêtements de travail", brand: "Sans marque", unit: "pc", tva: 700, sup: "F001", cost: 5_400, barcode: "2000000000145", pack: 24, prices: det(9_900) },
  { sku: "SAC-GRAVAT", name: "Sacs à gravats, lot de 10", cat: "Consommables", brand: "Sans marque", unit: "pqt", type: "consumable", sup: "F004", cost: 5_000, prices: det(9_500) },
  { sku: "SRV-LIVR", name: "Livraison sur chantier", cat: "Services", brand: "", unit: "pc", type: "service", tva: 700, sup: "", cost: 0, prices: det(45_000) },
];

const SUPPLIERS = [
  { code: "F004", name: "Visserie du Sahel", city: "Monastir", matriculeFiscal: "0000004/S/M/000", paymentTermsDays: 30, contactName: "Service commercial", address: "Route de Sousse", phone: "73 000 004", email: "f004@example.com", withholdingCode: "RS7_000001" },
  // no e-mail nor usual withholding: shows what TEJ asks for
  { code: "F005", name: "Matériaux Carthage", city: "Ben Arous", matriculeFiscal: "0000005/T/M/000", paymentTermsDays: 15 },
  { code: "F006", name: "Sanitaires du Golfe", city: "Gabès", matriculeFiscal: "0000006/V/M/000", paymentTermsDays: 45, address: "Avenue de la Mer", phone: "75 000 006", email: "f006@example.com", withholdingCode: "RS7_000002" },
];

interface Customer { code: string; name: string; city: string; list?: "GRO" | "REV"; terms?: number; discountBp?: number; limit?: number; kind?: "individual"; [k: string]: unknown }
const CUSTOMERS: Customer[] = [
  { code: "C0001", name: "Entreprise Ben Salah BTP", city: "Sousse", list: "GRO", terms: 30, limit: 60_000_000, matriculeFiscal: "0000101/D/M/000", contactName: "Bureau des achats", address: "Zone industrielle, route de Tunis" },
  { code: "C0002", name: "Hôtel La Corniche", city: "Hammamet", list: "REV", terms: 60, discountBp: 500, matriculeFiscal: "0000102/A/M/000", notes: "Livraison le matin uniquement." },
  { code: "C0003", name: "Ali Trabelsi", city: "Tunis", kind: "individual" },
  { code: "C0004", name: "Électricité Générale du Centre", city: "Kairouan", list: "REV", terms: 30, limit: 25_000_000, matriculeFiscal: "0000104/E/M/000" },
  { code: "C0005", name: "Quincaillerie El Amen", city: "Monastir", list: "GRO", terms: 45, discountBp: 200, limit: 30_000_000, matriculeFiscal: "0000105/F/M/000" },
  { code: "C0006", name: "Résidence Les Jasmins (syndic)", city: "Sousse", terms: 30, matriculeFiscal: "0000106/G/N/000" },
  { code: "C0007", name: "Société Export Textile du Sahel", city: "Monastir", list: "REV", terms: 30, matriculeFiscal: "0000107/H/M/000", vatExempt: true, exemptionRef: "ATT-DEMO-0042", notes: "Totalement exportatrice : achats en suspension de TVA." },
  { code: "C0008", name: "Peinture & Déco Mahdia", city: "Mahdia", list: "REV", terms: 30, limit: 15_000_000, matriculeFiscal: "0000108/J/M/000" },
  { code: "C0009", name: "Municipalité (services techniques)", city: "Msaken", terms: 90, stampExempt: true, matriculeFiscal: "0000109/N/N/000" },
  { code: "C0010", name: "Plomberie Moderne", city: "Sousse", list: "REV", terms: 15, matriculeFiscal: "0000110/K/M/000" },
  { code: "C0011", name: "Chantiers du Littoral", city: "Nabeul", list: "GRO", terms: 30, limit: 8_000_000, matriculeFiscal: "0000111/L/M/000", notes: "Client à surveiller : plafond dépassé, chèque impayé." },
  { code: "C0012", name: "Salma Gharbi", city: "Sousse", kind: "individual" },
  { code: "C0013", name: "Ancien Client SARL", city: "Sfax", matriculeFiscal: "0000113/M/M/000", isActive: false },
];

const USERS = [
  { username: "gerant", name: "Gérant Démo", role: "Gérant" },
  { username: "commercial", name: "Commercial Démo", role: "Commercial" },
  { username: "magasin", name: "Magasinier Démo", role: "Magasinier" },
  { username: "compta", name: "Comptable Démo", role: "Comptable" },
] as const;
type Who = (typeof USERS)[number]["username"];

/** What each customer usually buys: [sku, smallest, largest quantity]. */
const BASKETS: Record<string, [string, number, number][]> = {
  C0001: [["CIM-CPA", 30, 80], ["COLLE-CAR", 8, 25], ["CLOU-70", 10, 30], ["DISQ-125", 10, 30], ["GANT-CUIR", 6, 12], ["MEUL-125", 1, 2], ["CHAUSS-S3-42", 2, 4], ["CHAUSS-S3-43", 2, 4], ["TUBE-PVC-100", 4, 10]],
  C0002: [["LED-9W", 20, 50], ["PEINT-ACR-BLA", 3, 8], ["ROUL-180", 3, 6], ["MITIG-LAV", 2, 5], ["INTER-VV-BLA", 5, 12], ["SRV-POSE", 4, 10]],
  C0004: [["CABLE-H07-15", 100, 300], ["CABLE-H07-25", 100, 250], ["DISJ-16A", 6, 14], ["TAB-13M", 1, 4], ["PRISE-MOS-BLA", 10, 25], ["INTER-VV-BLA", 8, 15], ["INTER-VV-GRI", 3, 8]],
  C0005: [["VIS-BOIS-440", 10, 25], ["CHEV-8", 10, 20], ["TOURN-6", 3, 8], ["METRE-5M", 10, 20], ["MART-500", 4, 8], ["ROB-15", 5, 12], ["DISQ-125", 25, 40]],
  C0006: [["LED-9W", 10, 25], ["PEINT-ACR-GRI", 2, 5], ["ROB-15", 2, 5], ["SRV-POSE", 2, 6], ["SRV-LIVR", 1, 1]],
  C0007: [["GILET-HV-ROU-L", 5, 12], ["GILET-HV-BLE-M", 5, 12], ["GANT-CUIR", 10, 20], ["LED-9W", 20, 40], ["CHAUSS-S3-41", 1, 4]],
  C0008: [["PEINT-ACR-BLA", 4, 10], ["PEINT-GLY-BLA", 4, 9], ["PEINT-GLY-ROU", 2, 5], ["PEINT-GLY-BLE", 2, 5], ["ROUL-180", 6, 12]],
  C0009: [["CIM-CPA", 20, 40], ["PEINT-GLY-BLA", 3, 8], ["GILET-HV-ROU-XL", 4, 8], ["TUBE-PVC-100", 5, 10], ["SRV-LIVR", 1, 1]],
  C0010: [["TUBE-PVC-100", 5, 12], ["ROB-15", 6, 15], ["MITIG-LAV", 2, 5], ["CHEV-8", 2, 5]],
};
/** Bought during the first year of a story of several years, then stopped. */
const FORMER = "C0013";
const FORMER_BASKET: [string, number, number][] = [["MART-500", 2, 5], ["VIS-BOIS-440", 5, 12], ["CHEV-8", 4, 8], ["GANT-CUIR", 4, 8], ["METRE-5M", 3, 8]];
const COUNTER: [string, number, number][] = [
  ["PERC-GSB13", 1, 1], ["MART-500", 1, 1], ["TOURN-6", 1, 1], ["METRE-5M", 1, 2], ["LED-9W", 2, 8], ["VIS-BOIS-440", 1, 3], ["CHEV-8", 1, 2], ["DISQ-125", 2, 6],
  ["PEINT-ACR-BLA", 1, 2], ["ROUL-180", 1, 2], ["PRISE-MOS-BLA", 1, 5], ["PRISE-MOS-NOI", 1, 3], ["VISS-18V", 1, 1], ["CLOU-70", 1, 4], ["GANT-CUIR", 1, 2], ["MITIG-LAV", 1, 1], ["SAC-GRAVAT", 1, 3],
];
const BANKS = ["Banque A", "Banque B", "Banque C"];

/* ───────────────────────────── the story ───────────────────────────── */

export interface DemoSummary { from: string; to: string; counts: Record<string, number> }

export interface DemoOptions {
  /** How far back the story starts (at least five, for the oldest scenes). */
  months?: number;
  /** Whole years before this one, instead of `months`. */
  years?: number;
  /** What chance decides: another number, other sales. */
  seed?: number;
}

export async function runDemo({ months = 11, years = 0, seed = 20_240_601 }: DemoOptions = {}): Promise<DemoSummary> {
  const today = iso(new RealDate());
  const now = RealDate.now();
  // first day of the month: eleven months back fills the dashboard's twelve months
  const first = new RealDate();
  first.setDate(1);
  if (years) first.setFullYear(first.getFullYear() - years, 0);
  else first.setMonth(first.getMonth() - months);
  const start = iso(first);

  const { log } = console;
  globalThis.Date = StoryDate as DateConstructor;
  console.log = () => {}; // the development server logs every request
  const forget = reuseStatements();
  // one transaction: the demo is loaded completely or not at all
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    await play(start, today, now, seed);
    sqlite.exec("COMMIT");
  } catch (e) {
    sqlite.exec("ROLLBACK");
    throw e;
  } finally {
    forget();
    globalThis.Date = RealDate;
    console.log = log;
  }
  const n = (t: Parameters<ReturnType<typeof db.select>["from"]>[0]) => (db.select({ n: count() }).from(t).get() as { n: number }).n;
  return { from: start, to: today, counts: { produits: n(products), "documents de vente": n(salesDocuments), "documents d'achat": n(purchaseDocuments), règlements: n(payments), "mouvements de stock": n(stockMovements) } };
}

async function play(start: string, today: string, now: number, seed: number) {
  let day = start;
  /** Opens at 8:00, then every action takes three minutes; never later than the real time. */
  const openDay = (d: string) => {
    day = d;
    clock = d === today ? Math.min(new RealDate(`${d}T08:00:00`).getTime(), now) : new RealDate(`${d}T08:00:00`).getTime();
  };
  const tick = () => {
    clock = Math.min(clock + 180_000, now);
  };
  openDay(start);

  const random = () => {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const between = (a: number, b: number) => a + Math.floor(random() * (b - a + 1));
  const chance = (p: number) => random() < p;
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const some = <T>(list: T[], n: number) => {
    const rest = [...list];
    return Array.from({ length: Math.min(n, rest.length) }, () => rest.splice(Math.floor(random() * rest.length), 1)[0]);
  };

  /* what changes from one year to the next */
  const yearOf = (d: string) => Number(d.slice(0, 4));
  const long = yearOf(today) - yearOf(start) > 1;
  /** Prices of each year, compared with today's: 2 to 6 % more every January. */
  const levels = new Map([[yearOf(today), 1]]);
  for (let y = yearOf(today) - 1; y >= yearOf(start); y--) levels.set(y, long ? levels.get(y + 1)! / (1 + between(20, 60) / 1000) : 1);
  const levelOf = (d: string) => levels.get(yearOf(d))!;
  /** The same draw for a whole period: a good or a bad month, an article in fashion for a year. */
  const drawn = new Map<string, number>();
  const factor = (key: string, min: number, max: number) => {
    if (!drawn.has(key)) drawn.set(key, min + random() * (max - min));
    return drawn.get(key)!;
  };

  /* people */
  const app = createApp();
  const cookies = new Map<string, string>();
  const openSession = (username: string, userId: number) => {
    const token = newToken();
    db.insert(sessions).values({ id: sha256(token), userId, expiresAt: new RealDate(now + 86_400_000), userAgent: "demo" }).run();
    cookies.set(username, `sid=${token}`);
  };
  const call = async <T = any>(who: string, method: string, url: string, body?: unknown): Promise<T> => {
    tick();
    const res = await app.request(`http://demo/api${url}`, {
      method, headers: { cookie: cookies.get(who)!, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (res.status >= 400) throw new Error(`${day} ${who} ${method} ${url}: ${res.status} ${text}`);
    return JSON.parse(text) as T;
  };
  const root = db.select().from(users).where(and(eq(users.isSuperadmin, true), eq(users.isActive, true))).get();
  if (!root) throw new Error("No active administrator.");
  openSession("root", root.id);
  // an administrator who still has to choose a password can't act through the API
  if (root.mustChangePassword) throw new Error("Choose the administrator's password first.");

  await call("root", "PUT", "/core/settings/company", {
    name: "Comptoir du Bâtiment", legalName: "Comptoir du Bâtiment SARL (société fictive)", matriculeFiscal: "0000001/A/M/000", registreCommerce: "B00000012020", address: "12, rue de l'Exemple",
    city: "Sousse", postalCode: "4000", phone: "73 000 000", email: "contact@example.com", website: "www.example.com", bank: BANKS[0], rib: "00 000 0000000000000 00",
  });
  const settings = await call("root", "GET", "/sales/settings");
  await call("root", "PUT", "/sales/settings", { ...settings, footer: "Données de démonstration : société, clients et fournisseurs fictifs.", invoiceTerms: "Marchandise livrée non reprise après 15 jours." });
  const paySettings = await call("root", "GET", "/payments/settings");
  await call("root", "PUT", "/payments/settings", { ...paySettings, banks: BANKS });

  const roles = (await call<{ items: { id: number; name: string }[] }>("root", "GET", "/core/roles")).items;
  for (const u of USERS) {
    const role = roles.find((r) => r.name === u.role);
    // accounts that already exist keep their password and rights
    const known = db.select().from(users).where(eq(users.username, u.username)).get();
    if (known || !role) throw new Error(known ? `The user "${u.username}" already exists.` : `The role "${u.role}" is missing.`);
    const created = await call("root", "POST", "/core/users", { username: u.username, name: u.name, email: null, password: DEMO_PASSWORD, isActive: true, isSuperadmin: false, roleIds: [role.id] });
    openSession(u.username, created.id);
  }

  /* catalogue */
  seedProductsDemo(db);
  const idOf = (table: any, column: any, value: unknown): number | null => (db.select({ id: table.id }).from(table).where(eq(column, value)).get() as { id: number } | undefined)?.id ?? null;
  const ensure = (table: any, name: string): number => idOf(table, table.name, name) ?? (db.insert(table).values({ name }).returning({ id: table.id }).get() as { id: number }).id;
  if (!idOf(attributes, attributes.name, "Pointure")) {
    const a = db.insert(attributes).values({ name: "Pointure", position: 2 }).returning().get();
    db.insert(attributeValues).values(["41", "42", "43", "44"].map((value, position) => ({ attributeId: a.id, value, position }))).run();
  }
  for (const s of SUPPLIERS) await call("gerant", "POST", "/products/suppliers", s);
  for (const [code, days] of [["F001", 30], ["F002", 60], ["F003", 30]] as const) db.update(suppliers).set({ paymentTermsDays: days }).where(eq(suppliers.code, code)).run();
  const list = (code: string) => idOf(priceLists, priceLists.code, code);

  for (const p of ITEMS) {
    const attributeId = p.options ? idOf(attributes, attributes.name, p.options.attr)! : 0;
    const values = p.options ? db.select().from(attributeValues).where(eq(attributeValues.attributeId, attributeId)).all() : [];
    await call("gerant", "POST", "/products/items", {
      sku: p.sku, name: p.name, type: p.type ?? "stock", fodec: p.fodec ?? false, specs: p.specs ?? {}, tags: p.tags ?? [],
      categoryId: ensure(categories, p.cat), brandId: p.brand ? ensure(brands, p.brand) : null, unitId: idOf(units, units.symbol, p.unit), taxRateId: idOf(taxRates, taxRates.rateBp, p.tva ?? 1900),
      attributes: p.options ? [{ attributeId }] : [],
      variants: p.options
        ? p.options.values.map((v) => ({ sku: `${p.sku}-${v.slice(0, 3).toUpperCase()}`, name: v, valueIds: [values.find((x) => x.value === v)!.id], barcodes: [] }))
        : [{ sku: p.sku, name: null, valueIds: [], barcodes: p.barcode ? [{ code: p.barcode, kind: "EAN13" }] : [] }],
      suppliers: p.sup ? [{ supplierId: idOf(suppliers, suppliers.code, p.sup), purchasePrice: p.cost, minQty: (p.pack ?? 1) * 1000, leadTimeDays: p.lead ?? 5, isPreferred: true }] : [],
      prices: p.prices.map((t) => ({ priceListId: list(t.list), price: t.price, minQty: (t.minQty ?? 0) * 1000, validFrom: t.promo ? plus(today, -20) : null, validTo: t.promo ? plus(today, 20) : null })),
    });
  }
  const catalogue = {
    sale: db.select({ id: productPrices.id, price: productPrices.price }).from(productPrices).all(),
    cost: db.select({ id: productSuppliers.id, price: productSuppliers.purchasePrice }).from(productSuppliers).all(),
  };
  const atLevel = (price: number, level: number) => Math.round((price * level) / 10) * 10;
  const raisePrices = (level: number) => {
    for (const p of catalogue.sale) db.update(productPrices).set({ price: atLevel(p.price, level) }).where(eq(productPrices.id, p.id)).run();
  };
  if (long) {
    raisePrices(levelOf(start));
    for (const p of catalogue.cost) db.update(productSuppliers).set({ purchasePrice: atLevel(p.price, levelOf(start)) }).where(eq(productSuppliers.id, p.id)).run();
  }
  const old = await call("gerant", "POST", "/products/items", {
    sku: "PERC-OLD", name: "Perceuse 500 W (ancien modèle)", categoryId: ensure(categories, "Outillage électroportatif"), brandId: ensure(brands, "Bosch"), unitId: idOf(units, units.symbol, "pc"), taxRateId: idOf(taxRates, taxRates.rateBp, 1900),
    variants: [{ sku: "PERC-OLD", barcodes: [] }], notes: "Remplacée par PERC-GSB13.",
  });
  await call("gerant", "POST", `/products/items/${old.id}/archive`, { active: false });

  const articles = db
    .select({ id: variants.id, sku: variants.sku, type: products.type, fodec: products.fodec, taxBp: taxRates.rateBp, unit: units.symbol, active: products.isActive })
    .from(variants).innerJoin(products, eq(products.id, variants.productId)).leftJoin(taxRates, eq(taxRates.id, products.taxRateId)).leftJoin(units, eq(units.id, products.unitId)).all();
  const article = (sku: string) => {
    const a = articles.find((x) => x.sku === sku);
    if (!a) throw new Error(`Unknown article ${sku}`);
    return a;
  };
  const stocked = articles.filter((a) => a.type === "stock" && a.active);

  /* customers */
  const customerId = new Map<string, number>([["C0000", (await call<{ items: { id: number }[] }>("gerant", "GET", "/sales/customers?q=C0000")).items[0].id]]);
  for (const { list: l, terms, limit, ...c } of CUSTOMERS) {
    const r = await call("gerant", "POST", "/sales/customers", { ...c, priceListId: l ? list(l) : null, paymentTermsDays: terms ?? 0, creditLimit: limit ?? null, ...(long && c.code === FORMER && { isActive: true }) });
    customerId.set(c.code, r.id);
  }
  const cust = (code: string) => customerId.get(code)!;

  /* stock */
  const main = db.select().from(warehouses).where(eq(warehouses.isDefault, true)).get()!;
  const shop = await call("gerant", "POST", "/stock/warehouses", { code: "MAG", name: "Magasin", address: "Comptoir de vente, centre-ville" });
  const onHand = (variantId: number, warehouseId = main.id) => db.select({ q: stockLevels.quantity }).from(stockLevels).where(and(eq(stockLevels.variantId, variantId), eq(stockLevels.warehouseId, warehouseId))).get()?.q ?? 0;
  const free = (variantId: number, warehouseId = main.id) => onHand(variantId, warehouseId) - reservedFor(reservedQuantities(db, [variantId]), variantId, warehouseId);

  /** Reorder threshold and target of the main warehouse, from the largest usual basket. */
  const largest = (sku: string) => Math.max(5, ...Object.values(BASKETS).flat().filter(([s]) => s === sku).map(([, , max]) => max));
  const threshold = (sku: string) => largest(sku) * 1000;
  const target = (sku: string) => largest(sku) * 3500;
  const round = (sku: string, q: number) => {
    const pack = (ITEMS.find((p) => sku === p.sku || sku.startsWith(`${p.sku}-`))?.pack ?? 1) * 1000;
    return Math.ceil(q / pack) * pack;
  };

  const operation = async (who: Who, body: Record<string, unknown>) => {
    const op = await call(who, "POST", "/stock/operations", { targetWarehouseId: null, reason: null, notes: null, date: day, ...body });
    await call("gerant", "POST", `/stock/operations/${op.id}/validate`, {});
    return op.id as number;
  };
  await operation("magasin", { type: "adjustment", warehouseId: main.id, reason: "Stock initial", lines: stocked.map((a) => ({ variantId: a.id, quantity: round(a.sku, target(a.sku)) })) });
  for (const a of stocked) await call("magasin", "PUT", "/stock/levels/min", { variantId: a.id, warehouseId: main.id, minQty: threshold(a.sku) });

  const shopItems = COUNTER.map(([sku, , max]) => ({ a: article(sku), max })).filter((x) => x.a.type === "stock");
  const refillShop = async () => {
    const lines = shopItems.flatMap(({ a, max }) => {
      const missing = max * 6000 - onHand(a.id, shop.id);
      const quantity = Math.min(missing, Math.max(0, free(a.id) - 2000));
      return quantity >= 1000 ? [{ variantId: a.id, quantity: Math.floor(quantity / 1000) * 1000 }] : [];
    });
    if (lines.length) await operation("magasin", { type: "transfer", warehouseId: main.id, targetWarehouseId: shop.id, reason: "Réassort du magasin", lines });
  };

  /* agenda: what is due on which day */
  const agenda = new Map<string, (() => Promise<unknown>)[]>();
  const at = (d: string, fn: () => Promise<unknown>): void => {
    if (new RealDate(`${d}T12:00:00`).getDay() === 0) d = plus(d, 1);
    if (d <= day) d = plus(day, 1);
    if (d <= today) agenda.set(d, [...(agenda.get(d) ?? []), fn]);
  };

  /* documents */
  const saleLine = (sku: string, qty: number, more = {}) => ({ sourceLineId: null, variantId: article(sku).id, description: "", quantity: qty * 1000, unitPrice: 0, ...more });
  /** The gérant may type prices, so theirs come from the price list like the editor does it. */
  const priced = async (code: string, basket: [string, number][]) => {
    const c = CUSTOMERS.find((x) => x.code === code);
    const priceListId = list(c?.list ?? "DET")!;
    const lines = [];
    for (const [sku, qty] of basket) {
      const a = article(sku);
      const p = await call<{ ht: number } | null>("gerant", "GET", `/products/variants/${a.id}/price?priceListId=${priceListId}&qty=${qty * 1000}`);
      lines.push(saleLine(sku, qty, { unitPrice: p?.ht ?? 0, discountBp: c?.discountBp ?? 0, taxBp: a.taxBp ?? 0, fodec: a.fodec }));
    }
    return lines;
  };
  const sale = (who: Who, type: string, code: string, lines: unknown[], more = {}) =>
    call(who, "POST", "/sales/documents", { type, customerId: cust(code), date: day, dueDate: null, reference: null, priceListId: null, notes: null, internalNotes: null, lines, ...more });
  const validateSale = (who: Who, id: number) => call(who, "POST", `/sales/documents/${id}/validate`, {});
  const convertSale = (who: Who, sourceIds: number[], type: string) => call(who, "POST", "/sales/documents/convert", { type, sourceIds, date: day });
  const editSale = (who: Who, doc: any, change: Record<string, unknown>) => call(who, "PUT", `/sales/documents/${doc.id}`, { ...doc, ...change });

  const pay = (kind: "customer" | "supplier", partyId: number, amount: number, method: string, more: Record<string, unknown> = {}) =>
    call("compta", "POST", "/payments/payments", { partyKind: kind, direction: kind === "customer" ? "in" : "out", partyId, date: day, method, amount, ...more });
  const remaining = async (kind: "customer" | "supplier", partyId: number, id: number) =>
    (await call<{ items: { id: number; remaining: number }[] }>("compta", "GET", `/payments/open/${kind}/${partyId}`)).items.find((d) => d.id === id)?.remaining ?? 0;
  let cheque = 1_000_120;

  /** Cheques waiting for the weekly trip to the bank. */
  let toDeposit: { id: number; due: string }[] = [];

  /** The customer pays an invoice, as people do: mostly cheques, sometimes late or in two parts. */
  const settle = async (code: string, invoiceId: number, share = 1) => {
    const left = await remaining("customer", cust(code), invoiceId);
    if (!left) return;
    const amount = share < 1 ? Math.round((left * share) / 1000) * 1000 : left;
    const allocations = [{ documentId: invoiceId, amount }];
    const way = random();
    if (way < 0.55) {
      const due = chance(0.3) ? plus(day, 30) : day;
      const p = await pay("customer", cust(code), amount, "check", { instrumentNumber: String(cheque++), bank: pick(BANKS), dueDate: due, allocations });
      toDeposit.push({ id: p.id, due });
    } else if (way < 0.7) {
      const due = plus(day, 60);
      const p = await pay("customer", cust(code), amount, "draft", { instrumentNumber: `T${cheque++}`, bank: pick(BANKS), dueDate: due, allocations });
      toDeposit.push({ id: p.id, due });
    } else if (amount > 1_000_000 && way < 0.8) {
      // the customer withholds 1 % and sends the certificate
      const w = Math.round(amount / 100);
      await pay("customer", cust(code), amount - w, "transfer", { withholdingBase: amount, withholdingBp: 100, withholdingRef: `CERT-${cheque++}`, reference: `VIR-${cheque}`, allocations });
    } else {
      await pay("customer", cust(code), amount, "transfer", { reference: `VIR-${cheque++}`, allocations });
    }
  };
  const bank = async () => {
    const ready = toDeposit.filter((c) => c.due <= day);
    toDeposit = toDeposit.filter((c) => c.due > day);
    if (!ready.length) return;
    const ids = ready.map((c) => c.id);
    await call("compta", "POST", "/payments/instruments", { ids, action: "deposit", date: day, bank: BANKS[0] });
    at(plus(day, 4), async () => {
      const bounced = ids.length > 2 && chance(0.12) ? ids[0] : null;
      const cashed = ids.filter((i) => i !== bounced);
      await call("compta", "POST", "/payments/instruments", { ids: cashed, action: "paid", date: day });
      if (!bounced) return;
      await call("compta", "POST", "/payments/instruments", { ids: [bounced], action: "rejected", date: day, reason: "Provision insuffisante" });
      // presented again a week later, and cashed this time
      at(plus(day, 7), async () => {
        await call("compta", "POST", "/payments/instruments", { ids: [bounced], action: "pending", date: day });
        toDeposit.push({ id: bounced, due: day });
      });
    });
  };

  /** Bills validated deliveries or orders, then plans the payment. */
  const invoice = async (code: string, sourceIds: number[]) => {
    const draft = await convertSale("gerant", sourceIds, "invoice");
    const inv = await validateSale("gerant", draft.id);
    if (chance(0.06)) at(plus(day, between(2, 6)), () => customerReturn(code, inv.id));
    const terms = CUSTOMERS.find((c) => c.code === code)?.terms ?? 0;
    const late = chance(0.25) ? between(10, 40) : between(-3, 6);
    if (chance(0.2)) {
      at(plus(day, Math.max(1, terms - 10)), () => settle(code, inv.id, 0.5));
      at(plus(day, terms + 20 + Math.max(0, late)), () => settle(code, inv.id));
    } else at(plus(day, Math.max(1, terms + late)), () => settle(code, inv.id));
    return inv;
  };
  /** One damaged article comes back: credit note with return to stock. */
  const customerReturn = async (code: string, invoiceId: number) => {
    const draft = await convertSale("gerant", [invoiceId], "credit_note");
    const line = draft.lines.find((l: any) => l.variantId && article(l.sku).type === "stock");
    if (!line) return call("gerant", "DELETE", `/sales/documents/${draft.id}`);
    await editSale("gerant", draft, { notes: "Article défectueux repris.", lines: [{ ...line, quantity: 1000 }] });
    return validateSale("gerant", draft.id);
  };

  /** Delivers what the main warehouse holds; the rest follows a week later. */
  const deliver = async (code: string, orderId: number, done: number[] = [], attempt = 0): Promise<void> => {
    const draft = await convertSale("commercial", [orderId], "delivery");
    const left = new Map<number, number>();
    const lines = draft.lines.flatMap((l: any) => {
      if (article(l.sku).type !== "stock") return [l];
      const have = left.get(l.variantId) ?? Math.max(0, onHand(l.variantId));
      const quantity = Math.min(l.quantity, Math.floor(have / 1000) * 1000);
      left.set(l.variantId, have - quantity);
      return quantity > 0 ? [{ ...l, quantity }] : [];
    });
    const complete = lines.length === draft.lines.length && lines.every((l: any, i: number) => l.quantity === draft.lines[i].quantity);
    if (!lines.length) {
      await call("commercial", "DELETE", `/sales/documents/${draft.id}`);
    } else {
      if (!complete) await editSale("commercial", draft, { notes: "Livraison partielle, solde à suivre.", lines });
      await validateSale("commercial", draft.id);
      done = [...done, draft.id];
    }
    if (!complete && attempt < 4) return at(plus(day, 7), () => deliver(code, orderId, done, attempt + 1));
    if (!complete) await call("gerant", "POST", `/sales/documents/${orderId}/close`, { reason: "Solde annulé avec le client." });
    if (done.length) at(plus(day, between(1, 3)), () => invoice(code, done));
  };

  const basketOf = (code: string): [string, number][] => some(BASKETS[code] ?? FORMER_BASKET, between(2, 5)).map(([sku, min, max]) => [sku, Math.max(1, Math.round(between(min, max) * factor(`${sku} ${yearOf(day)}`, 0.6, 1.3)))]);
  /** Quote → order → delivery → invoice → payment, over a few weeks. */
  const project = async (code: string) => {
    const lines = basketOf(code).map(([sku, qty]) => saleLine(sku, qty));
    const direct = chance(0.35);
    const doc = await sale("commercial", direct ? "order" : "quote", code, lines, { reference: chance(0.5) ? `DA-${between(100, 999)}` : null });
    await validateSale("commercial", doc.id);
    const order = (id: number) => at(plus(day, between(1, 4)), () => deliver(code, id));
    if (direct) {
      order(doc.id);
      return;
    }
    if (chance(0.25)) return; // no answer: the quote expires
    at(plus(day, between(2, 8)), async () => {
      const o = await convertSale("commercial", [doc.id], "order");
      await validateSale("commercial", o.id);
      order(o.id);
    });
  };

  /** Counter sale: invoiced and paid on the spot, taken from the shop's shelves. */
  const counterSale = async () => {
    const code = chance(0.75) ? "C0000" : pick(["C0003", "C0012"]);
    const basket = some(COUNTER, between(1, 4)).flatMap(([sku, min, max]): [string, number][] => {
      const a = article(sku);
      const qty = Math.min(between(min, max), a.type === "stock" ? Math.floor(onHand(a.id, shop.id) / 1000) : max);
      return qty > 0 ? [[sku, qty]] : [];
    });
    if (!basket.length) return;
    const doc = await sale("gerant", "invoice", code, await priced(code, basket), { ext: { stock: { warehouseId: shop.id } } });
    const inv = await validateSale("gerant", doc.id);
    await pay("customer", cust(code), inv.total, chance(0.7) ? "cash" : "card", { allocations: [{ documentId: inv.id, amount: inv.total }] });
  };

  /* purchases */
  const onOrder = new Map<number, number>();
  const buyLine = (supplierId: number, sku: string, quantity: number, unitPrice?: number) => {
    const a = article(sku);
    const t = supplierTerms(db, supplierId, a.id);
    return { sourceLineId: null, variantId: a.id, supplierSku: t?.supplierSku ?? null, description: "", quantity, unitPrice: unitPrice ?? t?.unitPrice ?? 0, discountBp: t?.discountBp ?? 0, taxBp: a.taxBp ?? 1900, fodec: a.fodec };
  };
  const buy = (who: Who, body: Record<string, unknown>) =>
    call(who, "POST", "/purchases/documents", { date: day, dueDate: null, supplierReference: null, notes: null, internalNotes: null, applyStamp: false, ...body });
  const validateBuy = (who: Who, id: number) => call(who, "POST", `/purchases/documents/${id}/validate`, {});
  const convertBuy = (who: Who, sourceIds: number[], type: string) => call(who, "POST", "/purchases/documents/convert", { type, sourceIds, date: day });
  const editBuy = (who: Who, doc: any, change: Record<string, unknown>) => call(who, "PUT", `/purchases/documents/${doc.id}`, { ...doc, applyStamp: doc.type === "invoice", ...change });
  let supplierRef = 4_210;

  const paySupplier = async (supplierId: number, id: number) => {
    const left = await remaining("supplier", supplierId, id);
    if (!left) return;
    // withheld from the threshold set by law, at the supplier's usual rate
    const code = db.select({ code: suppliers.withholdingCode }).from(suppliers).where(eq(suppliers.id, supplierId)).get()?.code;
    const bp = tejOperation(code)?.bp ?? 100;
    const base = left >= 1_000_000 ? left : 0;
    const amount = left - Math.round((base * bp) / 10_000);
    const way = pick(["check", "check", "draft", "transfer"]);
    const due = way === "draft" ? plus(day, 30) : day;
    const p = await pay("supplier", supplierId, amount, way, {
      ...(base ? { withholdingBase: base, withholdingBp: bp, withholdingCode: tejOperation(code) ? code : null } : {}),
      ...(way === "transfer" ? { reference: `VIR-${cheque++}` } : { instrumentNumber: String(7_000_000 + cheque++), bank: BANKS[0], dueDate: due }),
      allocations: [{ documentId: id, amount: left }],
    });
    if (way !== "transfer") at(plus(due, 3), () => call("compta", "POST", "/payments/instruments", { ids: [p.id], action: "paid", date: day }));
  };
  const supplierInvoice = async (supplierId: number, receipts: number[]) => {
    const draft = await convertBuy("gerant", receipts, "invoice");
    const inv = await editBuy("gerant", draft, { supplierReference: `FC-${supplierRef++}` });
    await validateBuy("gerant", inv.id);
    if (inv.dueDate) at(plus(inv.dueDate, between(-2, 5)), () => paySupplier(supplierId, inv.id));
  };
  const receive = async (supplierId: number, orderId: number, first = true): Promise<void> => {
    const draft = await convertBuy("magasin", [orderId], "receipt");
    // now and then the supplier is short of the last article: a second delivery follows
    const partial = first && draft.lines.length > 1 && chance(0.2);
    const lines = partial ? draft.lines.slice(0, -1) : draft.lines;
    const receipt = await editBuy("magasin", draft, { supplierReference: `BL-${supplierRef++}`, lines });
    await validateBuy("magasin", receipt.id);
    for (const l of lines) onOrder.set(l.variantId, (onOrder.get(l.variantId) ?? 0) - l.quantity);
    at(plus(day, between(1, 5)), () => supplierInvoice(supplierId, [receipt.id]));
    if (partial) at(plus(day, 6), () => receive(supplierId, orderId, false));
  };
  /** Orders what is running low, one order per supplier. */
  const restock = async () => {
    const bySupplier = new Map<number, ReturnType<typeof buyLine>[]>();
    const raise = (levelOf(day) / levelOf(start)) * (day > plus(start, 180) ? 1.03 : 1); // suppliers raise their prices in January, and once mid-year
    for (const a of stocked) {
      const projected = free(a.id) + (onOrder.get(a.id) ?? 0);
      if (projected >= threshold(a.sku) * 1.3) continue;
      const code = ITEMS.find((p) => a.sku === p.sku || a.sku.startsWith(`${p.sku}-`))?.sup ?? (/^PEINT/.test(a.sku) ? "F003" : /^(CABLE|PRISE)/.test(a.sku) ? "F002" : "F001");
      const supplierId = idOf(suppliers, suppliers.code, code)!;
      const quantity = round(a.sku, target(a.sku) - projected);
      const line = buyLine(supplierId, a.sku, quantity);
      const base = baseCost.get(a.sku) ?? line.unitPrice;
      baseCost.set(a.sku, base);
      line.unitPrice = Math.round((base * raise) / 10) * 10;
      bySupplier.set(supplierId, [...(bySupplier.get(supplierId) ?? []), line]);
      onOrder.set(a.id, (onOrder.get(a.id) ?? 0) + quantity);
    }
    for (const [supplierId, lines] of bySupplier) {
      const o = await buy("gerant", { type: "order", supplierId, lines });
      await validateBuy("gerant", o.id);
      at(plus(day, between(2, 6)), () => receive(supplierId, o.id));
    }
  };
  const baseCost = new Map<string, number>();

  /** Inventory of a few articles, with small differences. */
  const inventory = async () => {
    const lines = some(stocked, 8).map((a) => ({ variantId: a.id, quantity: Math.max(0, onHand(a.id) + pick([0, 0, 0, 0, -1000, -1000, 1000])) }));
    await operation("magasin", { type: "count", warehouseId: main.id, reason: "Inventaire tournant", lines });
  };
  const breakage = async () => {
    const a = article(pick(["LED-9W", "PEINT-ACR-BLA", "COLLE-CAR"]));
    if (onHand(a.id) >= 5000) await operation("magasin", { type: "adjustment", warehouseId: main.id, reason: "Casse", lines: [{ variantId: a.id, quantity: -between(1, 3) * 1000 }] });
  };

  /* ── situations worth looking at today ── */
  const ago = (n: number) => plus(today, -n);
  const story = new Map<string, (() => Promise<unknown>)[]>();
  const on = (n: number, fn: () => Promise<unknown>) => {
    const d = new RealDate(`${ago(n)}T12:00:00`).getDay() === 0 && n > 0 ? ago(n + 1) : ago(n);
    story.set(d, [...(story.get(d) ?? []), fn]);
  };
  const need = async (basket: [string, number][]) => {
    // the scenes below need their goods whatever the sales of the year left
    const short = basket.flatMap(([sku, qty]) => {
      const a = article(sku);
      const missing = a.type === "stock" ? qty * 1000 - onHand(a.id) : 0;
      return missing > 0 ? [{ variantId: a.id, quantity: missing }] : [];
    });
    if (short.length) await operation("magasin", { type: "adjustment", warehouseId: main.id, reason: "Écart retrouvé", lines: short });
  };
  const bill = async (code: string, basket: [string, number][], more = {}) => {
    await need(basket);
    const d = await sale("gerant", "invoice", code, await priced(code, basket), more);
    return validateSale("gerant", d.id);
  };

  // C0011: overdue invoices of every age, a bounced cheque, credit limit exceeded
  on(130, () => bill("C0011", [["CIM-CPA", 90], ["CLOU-70", 20]]));
  on(100, () => bill("C0011", [["CIM-CPA", 60], ["COLLE-CAR", 20]]));
  on(75, async () => {
    const inv = await bill("C0011", [["TUBE-PVC-100", 20], ["CIM-CPA", 100]]);
    const p = await pay("customer", cust("C0011"), inv.total, "check", { instrumentNumber: "3300417", bank: BANKS[1], dueDate: ago(60), allocations: [{ documentId: inv.id, amount: inv.total }] });
    on2(58, () => call("compta", "POST", "/payments/instruments", { ids: [p.id], action: "deposit", date: day, bank: BANKS[0] }));
    on2(54, () => call("compta", "POST", "/payments/instruments", { ids: [p.id], action: "rejected", date: day, reason: "Provision insuffisante" }));
  });
  on(20, () => bill("C0011", [["CIM-CPA", 120], ["CHAUSS-S3-42", 6], ["MEUL-125", 4]]));
  // C0001: two deliveries of the same order, not invoiced yet
  on(9, async () => {
    const basket: [string, number][] = [["CIM-CPA", 60], ["COLLE-CAR", 20], ["DISQ-125", 40]];
    const o = await sale("commercial", "order", "C0001", basket.map(([s, q]) => saleLine(s, q)), { reference: "CHANTIER-NORD" });
    await validateSale("commercial", o.id);
    await need([["CIM-CPA", 60], ["COLLE-CAR", 20], ["DISQ-125", 40]]);
    const first = await convertSale("commercial", [o.id], "delivery");
    await editSale("commercial", first, { lines: first.lines.map((l: any) => ({ ...l, quantity: l.quantity / 2 })), notes: "Première livraison." });
    await validateSale("commercial", first.id);
    on2(4, async () => {
      const second = await convertSale("commercial", [o.id], "delivery");
      await editSale("commercial", second, { lines: second.lines.slice(0, 2).map((l: any) => ({ ...l, quantity: Math.floor(l.quantity / 2000) * 1000 })), notes: "Deuxième livraison, solde à suivre." });
      await validateSale("commercial", second.id);
    });
  });
  // C0002: invoice half paid, and an advance not allocated yet
  on(12, async () => {
    const inv = await bill("C0002", [["PEINT-ACR-BLA", 6], ["MITIG-LAV", 4], ["SRV-POSE", 8]]);
    const half = Math.round(inv.total / 2000) * 1000;
    await pay("customer", cust("C0002"), half, "transfer", { reference: "VIR-ACOMPTE", allocations: [{ documentId: inv.id, amount: half }] });
  });
  on(3, () => pay("customer", cust("C0002"), 1_500_000, "transfer", { reference: "VIR-AVANCE", notes: "Avance sur prochaine commande, à lettrer." }));
  // C0008: a paid invoice with a return, so a credit note is available for the open invoice
  on(16, async () => {
    const inv = await bill("C0008", [["PEINT-GLY-BLA", 8], ["ROUL-180", 6]]);
    await pay("customer", cust("C0008"), inv.total, "transfer", { reference: "VIR-8801", allocations: [{ documentId: inv.id, amount: inv.total }] });
    on2(10, async () => {
      const cn = await convertSale("gerant", [inv.id], "credit_note");
      await editSale("gerant", cn, { notes: "Teinte non conforme, reprise de 2 pots.", lines: [{ ...cn.lines[0], quantity: 2000 }] });
      await validateSale("gerant", cn.id);
    });
  });
  on(5, () => bill("C0008", [["PEINT-GLY-ROU", 4], ["PEINT-GLY-BLE", 4]]));
  // a wrong invoice cancelled, a wrong payment cancelled
  on(14, async () => {
    const inv = await bill("C0006", [["LED-9W", 30]]);
    await call("gerant", "POST", `/sales/documents/${inv.id}/cancel`, { reason: "Erreur de client." });
  });
  on(13, async () => {
    const p = await pay("customer", cust("C0003"), 85_000, "cash");
    await call("compta", "POST", `/payments/payments/${p.id}/cancel`, { reason: "Saisi deux fois." });
  });
  // cheques: one slip at the bank, others waiting in the portfolio
  on(6, async () => {
    const ids: number[] = [];
    for (const [code, amount] of [["C0005", 850_000], ["C0010", 420_000]] as const) ids.push((await pay("customer", cust(code), amount, "check", { instrumentNumber: String(cheque++), bank: BANKS[2], dueDate: day, notes: "Acompte sur commande." })).id);
    on2(2, () => call("compta", "POST", "/payments/instruments", { ids, action: "deposit", date: day, bank: BANKS[0] }));
  });
  on(2, async () => {
    await pay("customer", cust("C0004"), 1_200_000, "draft", { instrumentNumber: "T3300902", bank: BANKS[1], dueDate: plus(today, 45), notes: "Traite à échéance, en portefeuille." });
    await pay("customer", cust("C0010"), 640_000, "check", { instrumentNumber: "3300950", bank: BANKS[1], dueDate: plus(today, 15), notes: "Chèque postdaté." });
  });
  // purchases: credit note after a return, an order partly received, an invoice to pay
  on(18, async () => {
    const supplierId = idOf(suppliers, suppliers.code, "F006")!;
    const r = await buy("gerant", { type: "invoice", supplierId, supplierReference: "FC-9001", applyStamp: true, lines: [buyLine(supplierId, "MITIG-LAV", 10_000), buyLine(supplierId, "ROB-15", 20_000)] });
    await validateBuy("gerant", r.id);
    on2(11, async () => {
      const cn = await convertBuy("gerant", [r.id], "credit_note");
      await editBuy("gerant", cn, { supplierReference: "AV-9001", notes: "2 mitigeurs rayés retournés.", lines: [{ ...cn.lines[0], quantity: 2000 }] });
      await validateBuy("gerant", cn.id);
    });
  });
  on(7, async () => {
    const supplierId = idOf(suppliers, suppliers.code, "F002")!;
    const o = await buy("gerant", { type: "order", supplierId, supplierReference: "OFFRE-118", lines: [buyLine(supplierId, "TAB-13M", 10_000), buyLine(supplierId, "DISJ-16A", 48_000)] });
    await validateBuy("gerant", o.id);
    on2(3, async () => {
      const r = await convertBuy("magasin", [o.id], "receipt");
      await editBuy("magasin", r, { supplierReference: "BL-9107", notes: "Disjoncteurs incomplets.", lines: r.lines.map((l: any) => ({ ...l, quantity: l.sku === "DISJ-16A" ? 24_000 : l.quantity })) });
      await validateBuy("magasin", r.id);
    });
  });
  // today: work in progress
  on(0, async () => {
    const q = await sale("commercial", "quote", "C0005", [saleLine("VIS-BOIS-440", 30), saleLine("TOURN-6", 10), saleLine("METRE-5M", 24)], { notes: "Offre valable selon stock disponible." });
    await validateSale("commercial", q.id);
    await sale("commercial", "quote", "C0009", [saleLine("CIM-CPA", 100), saleLine("SRV-LIVR", 2)], { internalNotes: "Attendre le bon de commande." });
    const o = await sale("commercial", "order", "C0010", [saleLine("ROB-15", 5), saleLine("MITIG-LAV", 2)]);
    await validateSale("commercial", o.id);
    // validating these two shows the controls: a sale at a loss with a gift (the gérant may confirm),
    // and more than the stock (refused to the commercial, the gérant may confirm)
    const loss = await priced("C0006", [["MEUL-125", 1], ["METRE-5M", 1]]);
    await sale("gerant", "invoice", "C0006", [{ ...loss[0], unitPrice: 120_000 }, { ...loss[1], unitPrice: 0 }], { internalNotes: "Démo : vente à perte et article offert." });
    await sale("commercial", "delivery", "C0004", [saleLine("TAB-13M", 100)], { internalNotes: "Démo : quantité supérieure au stock." });
    await call("magasin", "POST", "/stock/operations", {
      type: "count", date: day, warehouseId: shop.id, targetWarehouseId: null, reason: "Inventaire du magasin (en cours)", notes: null, fullCount: false,
      lines: shopItems.slice(0, 5).map(({ a }) => ({ variantId: a.id, quantity: Math.max(0, onHand(a.id, shop.id) - 1000) })),
    });
    // some articles below their threshold, ready for « Réapprovisionner »
    for (const sku of ["CHEV-8", "PEINT-ACR-GRI", "TOURN-6", "CABLE-H07-25"]) {
      const a = article(sku);
      await call("magasin", "PUT", "/stock/levels/min", { variantId: a.id, warehouseId: main.id, minQty: Math.max(5000, Math.ceil((onHand(a.id) + 5000) / 5000) * 5000) });
    }
    const f3 = idOf(suppliers, suppliers.code, "F003")!;
    await buy("gerant", { type: "order", supplierId: f3, internalNotes: "À confirmer par téléphone.", lines: [buyLine(f3, "PEINT-ACR-BLA", 10_000), buyLine(f3, "PEINT-GLY-BLA", 12_000)] });
  });
  /** Like `on`, from inside a scene that is already playing. */
  function on2(n: number, fn: () => Promise<unknown>) {
    at(ago(n), fn);
  }

  // every month is declared before its deadline but the last one, left to file; declaring a month closes it
  const declare = async (period: string) => {
    const url = `/accounting/declarations/${period}`;
    const draft = await call("compta", "GET", url);
    const payrollGross = Math.round(7_850 * levelOf(day) * factor(`payroll ${period}`, 0.96, 1.06)) * 1000;
    const base = between(900, 2_000) * 1000;
    const saved = await call("compta", "PUT", url, {
      updatedAt: draft.updatedAt,
      inputs: {
        ...draft.inputs, openingCredit: period === start.slice(0, 7) ? 0 : null,
        payrollGross, salaryTax: Math.round(payrollGross * 0.078), salaryCss: Math.round(payrollGross * 0.004), otherLocal: { base, vat: Math.round(base * 0.19) },
      },
    });
    await call("compta", "POST", `${url}/file`, { filedOn: day, reference: `Q${period.replace("-", "")}118`, total: saved.declaration.total, vatCredit: saved.declaration.vat.credit });
  };
  for (let period = start.slice(0, 7); period <= shiftPeriod(today.slice(0, 7), -2); period = shiftPeriod(period, 1)) at(`${shiftPeriod(period, 1)}-${between(12, 19)}`, () => declare(period));

  /* ── day after day ── */
  await refillShop();
  /** Regular customers, from the day they first bought. */
  const regulars = new Map(Object.keys(BASKETS).map((code) => [code, start]));
  if (long) {
    for (const code of some([...regulars.keys()], 3)) regulars.set(code, plus(start, between(60, 500)));
    regulars.set(FORMER, start);
    at(`${yearOf(start) + 1}-01-02`, async () => regulars.delete(FORMER));
    at(`${yearOf(start) + 1}-07-01`, async () => {
      const c = await call("gerant", "GET", `/sales/customers/${cust(FORMER)}`);
      await call("gerant", "PUT", `/sales/customers/${c.id}`, { ...c, isActive: false });
    });
  }
  // more building work from spring to autumn, and a business that grows over the whole story
  const season = [0.7, 0.8, 1, 1.15, 1.25, 1.2, 1, 0.7, 1.15, 1.25, 1.1, 0.95];
  const total = Math.max(365, Math.round((new RealDate(today).getTime() - new RealDate(start).getTime()) / 86_400_000));
  let elapsed = 0;
  let level = levelOf(start);
  for (; day <= today; openDay(plus(day, 1)), elapsed++) {
    const weekday = new RealDate(`${day}T12:00:00`).getDay();
    if (weekday === 0 && day !== today) continue;
    const pace = season[Number(day.slice(5, 7)) - 1] * (0.75 + (0.5 * elapsed) / total) * factor(day.slice(0, 7), 0.8, 1.25);
    if (long && levelOf(day) !== level) raisePrices((level = levelOf(day)));
    if (weekday === 1 && day < ago(8)) await restock();
    if (weekday === 2 || day === today) await refillShop();
    for (const fn of agenda.get(day) ?? []) await fn();
    for (const fn of story.get(day) ?? []) await fn();
    if (day === today) break;
    if (chance(0.55 * pace)) await project(pick([...regulars].filter(([, since]) => since <= day).map(([code]) => code)));
    if (chance(0.75 * pace)) await counterSale();
    if (weekday === 5) await bank();
    if (day.endsWith("-15")) await inventory();
    if (day.endsWith("-22")) await breakage();
  }
  db.delete(sessions).where(eq(sessions.userAgent, "demo")).run();
}
