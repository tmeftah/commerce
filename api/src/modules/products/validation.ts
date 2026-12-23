import { z } from "zod";
import { IMPORT_MODES } from "@app/shared";
import { zId, zInt, zOptDate, zOptId, zOptStr, zStr } from "../../lib/http";

const sku = zStr(64).transform((s) => s.toUpperCase().replace(/\s+/g, "-"));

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
        variantSku: z.string().nullish(),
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
        variantSku: z.string().nullish(),
        price: zInt(),
        minQty: zInt().default(0),
        validFrom: zOptDate,
        validTo: zOptDate,
      }),
    )
    .optional(),
});

export type ProductInput = z.infer<typeof productInput>;

const cell = z.union([z.string().max(5000), z.number(), z.boolean(), z.null()]);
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
