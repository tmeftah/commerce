import { z } from "zod";
import { IMPORT_MODES } from "@app/shared";
import { zId, zInt, zOptDate, zOptId, zOptStr, zStr } from "../../lib/http";

const toSku = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "-");
const sku = zStr(64).transform(toSku);
/** The variant a price or a supplier is for, by its reference as typed. */
const variantSku = z.string().nullish().transform((s) => (s ? toSku(s) : null));

export const productInput = z.object({
  sku,
  name: zStr(200),
  description: zOptStr(5000),
  type: z.enum(["stock", "service", "consumable"]).default("stock"),
  categoryId: zOptId,
  brandId: zOptId,
  unitId: zOptId,
  taxRateId: zOptId,
  fodec: z.boolean().default(false),
  specs: z.record(z.string(), z.string().max(500)).default({}),
  tags: z.array(z.string().trim().min(1).max(50)).max(30).default([]),
  notes: zOptStr(5000),
  isActive: z.boolean().default(true),
  attributes: z.array(z.object({ attributeId: zId })).default([]),
  variants: z
    .array(
      z.object({
        id: z.number().int().optional(),
        sku,
        name: zOptStr(200),
        isActive: z.boolean().default(true),
        weightGrams: zInt().nullish().transform((v) => v ?? null),
        valueIds: z.array(zId).default([]),
        barcodes: z
          .array(z.object({ code: zStr(64), kind: z.string().max(20).default("EAN13") }))
          .default([]),
      }),
    )
    .default([]),
  suppliers: z
    .array(
      z.object({
        supplierId: zId,
        variantSku,
        supplierSku: zOptStr(64),
        supplierName: zOptStr(200),
        purchasePrice: zInt(),
        discountBp: zInt().max(10000).default(0),
        minQty: zInt().default(1000),
        leadTimeDays: zInt().nullish().transform((v) => v ?? null),
        isPreferred: z.boolean().default(false),
        notes: zOptStr(500),
      }),
    )
    .optional(),
  prices: z
    .array(
      z.object({
        priceListId: zId,
        variantSku,
        price: zInt(),
        minQty: zInt().default(0),
        validFrom: zOptDate,
        validTo: zOptDate,
      }).refine((p) => !p.validFrom || !p.validTo || p.validFrom <= p.validTo, { message: "Cette date est avant le début du prix : il ne s'appliquerait jamais.", path: ["validTo"] }),
    )
    .optional(),
  /** The version the sheet was opened with (absent: no check, e.g. scripts). */
  updatedAt: z.string().nullish(),
});

export type ProductInput = z.infer<typeof productInput>;

const cell = z.union([z.string().max(100_000), z.number(), z.boolean(), z.null()]);
export const importInput = z.object({
  fileName: z.string().max(255).nullish(),
  options: z.object({ mode: z.enum(IMPORT_MODES), createMissing: z.boolean(), dryRun: z.boolean() }),
  rows: z
    .array(z.object({ line: z.number().int().min(1), values: z.record(z.string().max(120), cell) }))
    .min(1, "Le fichier ne contient aucune ligne."),
});

export const unitCostsInput = z.object({
  variantIds: z.array(zInt(1)).max(2000),
});

export const resolvePricesInput = z.object({
  priceListId: zInt(1),
  date: zOptDate,
  items: z.array(z.object({ variantId: zInt(1), qty: zInt() })).max(2000),
});
