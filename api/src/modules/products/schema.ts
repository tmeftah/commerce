import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, id, timestamps } from "../../db/columns";

/*
 * Product model
 * ─────────────
 * product ──< variant ──< barcode
 *    │           └──< variant_attribute_value >── attribute_value >── attribute
 *    ├──< product_supplier >── supplier      (optionally per variant)
 *    └──< product_price    >── price_list    (optionally per variant, with qty breaks & validity)
 *
 * Every product has at least one variant (the default one), so prices, stock and
 * document lines always reference a variant id.
 */

export const taxRates = sqliteTable("tax_rates", {
  id: id(),
  name: text("name").notNull(),
  rateBp: integer("rate_bp").notNull(), // 1900 = 19 %
  isDefault: bool("is_default").notNull().default(false),
  isActive: bool("is_active").notNull().default(true),
  ...timestamps(),
});

export const units = sqliteTable("units", {
  id: id(),
  name: text("name").notNull().unique(), // Pièce, Kilogramme
  symbol: text("symbol").notNull(), // pc, kg
  allowDecimal: bool("allow_decimal").notNull().default(false),
  ...timestamps(),
});

export const categories = sqliteTable(
  "categories",
  {
    id: id(),
    name: text("name").notNull(),
    parentId: integer("parent_id").references((): any => categories.id, { onDelete: "restrict" }),
    code: text("code"),
    ...timestamps(),
  },
  (t) => [index("categories_parent_idx").on(t.parentId)],
);

export const brands = sqliteTable("brands", {
  id: id(),
  name: text("name").notNull().unique(),
  ...timestamps(),
});

export const attributes = sqliteTable("attributes", {
  id: id(),
  name: text("name").notNull().unique(), // Couleur, Taille, Diamètre
  position: integer("position").notNull().default(0),
  ...timestamps(),
});

export const attributeValues = sqliteTable(
  "attribute_values",
  {
    id: id(),
    attributeId: integer("attribute_id").notNull().references(() => attributes.id, { onDelete: "cascade" }),
    value: text("value").notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [uniqueIndex("attribute_values_uq").on(t.attributeId, t.value)],
);

export const suppliers = sqliteTable("suppliers", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  matriculeFiscal: text("matricule_fiscal"),
  contactName: text("contact_name"),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  city: text("city"),
  /** What is usually withheld from them: a TEJ operation, or "none". Null: not said. */
  withholdingCode: text("withholding_code"),
  /** Company or individual, when the matricule does not tell. */
  taxCategory: text("tax_category", { enum: ["PM", "PP"] }),
  /** Individuals without a matricule fiscal. */
  cin: text("cin"),
  birthDate: text("birth_date"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(0),
  notes: text("notes"),
  isActive: bool("is_active").notNull().default(true),
  search: text("search").notNull().default(""),
  ...timestamps(),
});

/**
 * Price lists: "Détail", "Gros", "Revendeur"...
 *  basis = manual → only explicit prices
 *  basis = list   → fallback: price of base list × (1 + adjustment)
 *  basis = cost   → fallback: preferred supplier cost × (1 + adjustment), adjustment ≥ 0
 * With floorAtCost, a calculated price never goes below the cost price (CMP, else supplier
 * cost) × (1 + floorMarginBp). Prices typed by hand are never changed.
 */
export const priceLists = sqliteTable("price_lists", {
  id: id(),
  name: text("name").notNull().unique(),
  code: text("code").notNull().unique(),
  pricesIncludeTax: bool("prices_include_tax").notNull().default(false),
  basis: text("basis", { enum: ["manual", "list", "cost"] }).notNull().default("manual"),
  baseListId: integer("base_list_id").references((): any => priceLists.id, { onDelete: "set null" }),
  adjustmentBp: integer("adjustment_bp").notNull().default(0), // -1000 = -10 %, 3000 = +30 %
  /** Existing lists keep 0 (prices unchanged); new lists get it from the form, on by default. */
  floorAtCost: bool("floor_at_cost").notNull().default(false),
  floorMarginBp: integer("floor_margin_bp").notNull().default(0),
  isDefault: bool("is_default").notNull().default(false),
  isActive: bool("is_active").notNull().default(true),
  position: integer("position").notNull().default(0),
  ...timestamps(),
});

export const products = sqliteTable(
  "products",
  {
    id: id(),
    sku: text("sku").notNull().unique(), // reference / code article
    name: text("name").notNull(),
    description: text("description"),
    type: text("type", { enum: ["stock", "service", "consumable"] }).notNull().default("stock"),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    brandId: integer("brand_id").references(() => brands.id, { onDelete: "set null" }),
    unitId: integer("unit_id").references(() => units.id, { onDelete: "set null" }),
    taxRateId: integer("tax_rate_id").references(() => taxRates.id, { onDelete: "restrict" }),
    fodec: bool("fodec").notNull().default(false),
    hasVariants: bool("has_variants").notNull().default(false),
    /** Free-form technical specs: { "Puissance": "1200 W", "Garantie": "2 ans" } */
    specs: text("specs", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default([]),
    notes: text("notes"),
    isActive: bool("is_active").notNull().default(true),
    /** Normalized text used for accent-insensitive search (name, refs, barcodes, supplier refs). */
    search: text("search").notNull().default(""),
    ...timestamps(),
  },
  (t) => [
    index("products_category_idx").on(t.categoryId),
    index("products_brand_idx").on(t.brandId),
    index("products_active_idx").on(t.isActive),
  ],
);

/** Which attributes (and which of their values) a product uses for its variants. */
export const productAttributes = sqliteTable(
  "product_attributes",
  {
    productId: integer("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    attributeId: integer("attribute_id").notNull().references(() => attributes.id, { onDelete: "restrict" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.productId, t.attributeId] })],
);

export const variants = sqliteTable(
  "product_variants",
  {
    id: id(),
    productId: integer("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull().unique(),
    name: text("name"), // e.g. "Rouge / XL" — generated from attribute values when empty
    isDefault: bool("is_default").notNull().default(false),
    isActive: bool("is_active").notNull().default(true),
    weightGrams: integer("weight_grams"),
    position: integer("position").notNull().default(0),
    /** Normalized text of the product + this variant only (line entry lookup). */
    search: text("search").notNull().default(""),
    ...timestamps(),
  },
  (t) => [index("variants_product_idx").on(t.productId)],
);

export const variantAttributeValues = sqliteTable(
  "variant_attribute_values",
  {
    variantId: integer("variant_id").notNull().references(() => variants.id, { onDelete: "cascade" }),
    attributeValueId: integer("attribute_value_id").notNull().references(() => attributeValues.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.variantId, t.attributeValueId] })],
);

export const barcodes = sqliteTable(
  "product_barcodes",
  {
    id: id(),
    variantId: integer("variant_id").notNull().references(() => variants.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    kind: text("kind").notNull().default("EAN13"), // EAN13, EAN8, UPC, CODE128, INTERNAL
  },
  (t) => [index("barcodes_variant_idx").on(t.variantId)],
);

export const productSuppliers = sqliteTable(
  "product_suppliers",
  {
    id: id(),
    productId: integer("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "cascade" }), // null = all variants
    supplierId: integer("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
    supplierSku: text("supplier_sku"),
    supplierName: text("supplier_name"), // designation at the supplier
    purchasePrice: integer("purchase_price").notNull().default(0), // millimes HT
    discountBp: integer("discount_bp").notNull().default(0),
    minQty: integer("min_qty").notNull().default(1000), // thousandths
    leadTimeDays: integer("lead_time_days"),
    isPreferred: bool("is_preferred").notNull().default(false),
    notes: text("notes"),
    ...timestamps(),
  },
  (t) => [index("product_suppliers_product_idx").on(t.productId), index("product_suppliers_supplier_idx").on(t.supplierId)],
);

export const productPrices = sqliteTable(
  "product_prices",
  {
    id: id(),
    productId: integer("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "cascade" }), // null = all variants
    priceListId: integer("price_list_id").notNull().references(() => priceLists.id, { onDelete: "cascade" }),
    price: integer("price").notNull(), // millimes (HT or TTC depending on the price list)
    minQty: integer("min_qty").notNull().default(0), // quantity break, thousandths
    validFrom: text("valid_from"), // YYYY-MM-DD
    validTo: text("valid_to"),
    ...timestamps(),
  },
  (t) => [index("product_prices_lookup_idx").on(t.productId, t.priceListId)],
);
