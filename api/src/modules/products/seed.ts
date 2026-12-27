import { count, eq } from "drizzle-orm";
import type { DB } from "../../db/client";
import { attributeValues, attributes, brands, categories, priceLists, products, suppliers, taxRates, units, variants } from "./schema";
import { rebuildProductSearch, saveProduct } from "./service";
import { normalizeSearch } from "@app/shared";

const isEmpty = (db: DB, table: any) => db.select({ n: count() }).from(table).get()!.n === 0;

/** Reference data required to start (Tunisian TVA rates, units, price lists). */
export function seedProducts(db: DB) {
  // backfill search text for rows created before a search column existed (idempotent)
  const stale = db.selectDistinct({ id: variants.productId }).from(variants).where(eq(variants.search, "")).all();
  if (stale.length) db.transaction(() => stale.forEach((r) => rebuildProductSearch(r.id)));

  if (isEmpty(db, taxRates)) {
    db.insert(taxRates).values([
      { name: "TVA 19 %", rateBp: 1900, isDefault: true },
      { name: "TVA 13 %", rateBp: 1300 },
      { name: "TVA 7 %", rateBp: 700 },
      { name: "Exonéré", rateBp: 0 },
    ]).run();
  }
  if (isEmpty(db, units)) {
    db.insert(units).values([
      { name: "Pièce", symbol: "pc" },
      { name: "Kilogramme", symbol: "kg", allowDecimal: true },
      { name: "Mètre", symbol: "m", allowDecimal: true },
      { name: "Litre", symbol: "L", allowDecimal: true },
      { name: "Boîte", symbol: "bte" },
      { name: "Carton", symbol: "ctn" },
      { name: "Paquet", symbol: "pqt" },
      { name: "Heure", symbol: "h", allowDecimal: true },
    ]).run();
  }
  if (isEmpty(db, priceLists)) {
    const detail = db.insert(priceLists).values({ name: "Détail", code: "DET", pricesIncludeTax: true, isDefault: true, position: 0 }).returning().get();
    db.insert(priceLists).values([
      { name: "Gros", code: "GRO", basis: "cost", adjustmentBp: 2500, floorAtCost: true, position: 1 },
      { name: "Revendeur", code: "REV", pricesIncludeTax: true, basis: "list", baseListId: detail.id, adjustmentBp: -1000, floorAtCost: true, position: 2 },
    ]).run();
  }
  if (isEmpty(db, attributes)) {
    const couleur = db.insert(attributes).values({ name: "Couleur", position: 0 }).returning().get();
    const taille = db.insert(attributes).values({ name: "Taille", position: 1 }).returning().get();
    db.insert(attributeValues).values(
      ["Blanc", "Noir", "Gris", "Rouge", "Bleu"].map((value, position) => ({ attributeId: couleur.id, value, position })),
    ).run();
    db.insert(attributeValues).values(["S", "M", "L", "XL"].map((value, position) => ({ attributeId: taille.id, value, position }))).run();
  }
}

/** Sample catalogue for demos. */
export function seedProductsDemo(db: DB) {
  if (!isEmpty(db, products)) return;
  const tva = (bp: number) => db.select().from(taxRates).where(eq(taxRates.rateBp, bp)).get()!.id;
  const unit = (sym: string) => db.select().from(units).where(eq(units.symbol, sym)).get()!.id;
  const list = (code: string) => db.select().from(priceLists).where(eq(priceLists.code, code)).get()!.id;
  const attr = (name: string) => db.select().from(attributes).where(eq(attributes.name, name)).get()!;
  const val = (attributeId: number, value: string) =>
    db.select().from(attributeValues).where(eq(attributeValues.attributeId, attributeId)).all().find((v) => v.value === value)!.id;

  const sup = (code: string, name: string, city: string, mf: string) =>
    db.insert(suppliers).values({
      code, name, city, matriculeFiscal: mf, address: "Zone industrielle", phone: `71 000 ${code.slice(1)}`, email: `${code.toLowerCase()}@example.com`, withholdingCode: "RS7_000002", search: normalizeSearch(`${code} ${name} ${city}`),
    }).returning().get().id;
  const s1 = sup("F001", "Société Méditerranéenne d'Outillage", "Sfax", "1234567/A/M/000");
  const s2 = sup("F002", "Électro Distribution Tunisie", "Ben Arous", "7654321/B/M/000");
  const s3 = sup("F003", "Peintures du Cap Bon", "Nabeul", "1122334/C/M/000");

  const cat = (name: string, parentId: number | null = null) => db.insert(categories).values({ name, parentId }).returning().get().id;
  const outillage = cat("Outillage");
  const electro = cat("Outillage électroportatif", outillage);
  const main = cat("Outillage à main", outillage);
  const elec = cat("Électricité");
  const peinture = cat("Peinture");
  const textile = cat("Vêtements de travail");

  const brand = (name: string) => db.insert(brands).values({ name }).returning().get().id;
  const [bosch, stanley, legrand, astral, generic] = ["Bosch", "Stanley", "Legrand", "Astral", "Sans marque"].map(brand);

  const det = list("DET");
  const couleur = attr("Couleur");
  const taille = attr("Taille");

  const base = { description: null, type: "stock" as const, fodec: false, specs: {}, tags: [], notes: null, isActive: true, attributes: [] };

  db.transaction((tx) => {
    saveProduct(tx, {
      ...base, sku: "PERC-GSB13", name: "Perceuse à percussion 600 W", categoryId: electro, brandId: bosch, unitId: unit("pc"), taxRateId: tva(1900),
      fodec: true, specs: { Puissance: "600 W", Mandrin: "13 mm", Garantie: "2 ans" }, tags: ["perceuse", "percussion"],
      variants: [{ sku: "PERC-GSB13", name: null, isActive: true, weightGrams: 1800, valueIds: [], barcodes: [{ code: "3165140371711", kind: "EAN13" }] }],
      suppliers: [
        { supplierId: s1, variantSku: null, supplierSku: "BSH-06012271", supplierName: "GSB 13 RE", purchasePrice: 145000, discountBp: 500, minQty: 1000, leadTimeDays: 5, isPreferred: true, notes: null },
        { supplierId: s2, variantSku: null, supplierSku: "EDT-4471", supplierName: null, purchasePrice: 152000, discountBp: 0, minQty: 1000, leadTimeDays: 2, isPreferred: false, notes: null },
      ],
      prices: [
        { priceListId: det, variantSku: null, price: 219000, minQty: 0, validFrom: null, validTo: null },
        { priceListId: det, variantSku: null, price: 209000, minQty: 5000, validFrom: null, validTo: null },
      ],
    });
    saveProduct(tx, {
      ...base, sku: "MART-500", name: "Marteau de menuisier 500 g", categoryId: main, brandId: stanley, unitId: unit("pc"), taxRateId: tva(1900),
      variants: [{ sku: "MART-500", name: null, isActive: true, weightGrams: 650, valueIds: [], barcodes: [{ code: "3253561510527", kind: "EAN13" }] }],
      suppliers: [{ supplierId: s1, variantSku: null, supplierSku: "STN-51-052", supplierName: null, purchasePrice: 18500, discountBp: 0, minQty: 1000, leadTimeDays: 5, isPreferred: true, notes: null }],
      prices: [{ priceListId: det, variantSku: null, price: 32500, minQty: 0, validFrom: null, validTo: null }],
    });
    saveProduct(tx, {
      ...base, sku: "CABLE-H07-25", name: "Câble H07V-U 2,5 mm²", categoryId: elec, brandId: generic, unitId: unit("m"), taxRateId: tva(1900),
      variants: [{ sku: "CABLE-H07-25", name: null, isActive: true, weightGrams: null, valueIds: [], barcodes: [] }],
      suppliers: [{ supplierId: s2, variantSku: null, supplierSku: "H07-2.5", supplierName: null, purchasePrice: 650, discountBp: 0, minQty: 100000, leadTimeDays: 1, isPreferred: true, notes: null }],
      prices: [
        { priceListId: det, variantSku: null, price: 1200, minQty: 0, validFrom: null, validTo: null },
        { priceListId: det, variantSku: null, price: 1050, minQty: 100000, validFrom: null, validTo: null },
      ],
    });
    saveProduct(tx, {
      ...base, sku: "PRISE-MOS", name: "Prise de courant 2P+T Mosaic", categoryId: elec, brandId: legrand, unitId: unit("pc"), taxRateId: tva(1900),
      attributes: [{ attributeId: couleur.id }],
      variants: ["Blanc", "Noir", "Gris"].map((c, i) => ({
        sku: `PRISE-MOS-${c.slice(0, 3).toUpperCase()}`, name: c, isActive: true, weightGrams: 80,
        valueIds: [val(couleur.id, c)], barcodes: [{ code: `30000000${i}0001`.slice(0, 13), kind: "EAN13" }],
      })),
      suppliers: [{ supplierId: s2, variantSku: null, supplierSku: "LEG-077111", supplierName: null, purchasePrice: 7800, discountBp: 0, minQty: 1000, leadTimeDays: 3, isPreferred: true, notes: null }],
      prices: [
        { priceListId: det, variantSku: null, price: 12900, minQty: 0, validFrom: null, validTo: null },
        { priceListId: det, variantSku: "PRISE-MOS-NOI", price: 14900, minQty: 0, validFrom: null, validTo: null },
      ],
    });
    saveProduct(tx, {
      ...base, sku: "PEINT-ACR", name: "Peinture acrylique mate 10 L", categoryId: peinture, brandId: astral, unitId: unit("pc"), taxRateId: tva(1900),
      attributes: [{ attributeId: couleur.id }],
      variants: ["Blanc", "Gris"].map((c) => ({
        sku: `PEINT-ACR-${c.slice(0, 3).toUpperCase()}`, name: c, isActive: true, weightGrams: 14000, valueIds: [val(couleur.id, c)], barcodes: [],
      })),
      suppliers: [{ supplierId: s3, variantSku: null, supplierSku: "AST-MAT10", supplierName: null, purchasePrice: 62000, discountBp: 300, minQty: 1000, leadTimeDays: 7, isPreferred: true, notes: null }],
      prices: [{ priceListId: det, variantSku: null, price: 98000, minQty: 0, validFrom: null, validTo: null }],
    });
    const sizes = ["S", "M", "L", "XL"];
    saveProduct(tx, {
      ...base, sku: "GILET-HV", name: "Gilet haute visibilité", categoryId: textile, brandId: generic, unitId: unit("pc"), taxRateId: tva(700),
      attributes: [{ attributeId: couleur.id }, { attributeId: taille.id }],
      variants: ["Rouge", "Bleu"].flatMap((c) =>
        sizes.map((s) => ({
          sku: `GILET-HV-${c.slice(0, 3).toUpperCase()}-${s}`, name: `${c} / ${s}`, isActive: true, weightGrams: 150,
          valueIds: [val(couleur.id, c), val(taille.id, s)], barcodes: [],
        })),
      ),
      suppliers: [{ supplierId: s1, variantSku: null, supplierSku: null, supplierName: null, purchasePrice: 4500, discountBp: 0, minQty: 10000, leadTimeDays: 10, isPreferred: true, notes: null }],
      prices: [{ priceListId: det, variantSku: null, price: 9500, minQty: 0, validFrom: null, validTo: null }],
    });
    saveProduct(tx, {
      ...base, sku: "SRV-POSE", name: "Main d'œuvre — pose", type: "service", categoryId: null, brandId: null, unitId: unit("h"), taxRateId: tva(1900),
      variants: [], suppliers: [], prices: [{ priceListId: det, variantSku: null, price: 35000, minQty: 0, validFrom: null, validTo: null }],
    });
  });
}
