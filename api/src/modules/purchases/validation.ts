import { z } from "zod";
import { PURCHASE_TYPES } from "@app/shared";
import { zDate, zId, zInt, zOptDate, zOptId, zOptStr } from "../../lib/http";
import { zNumberFormat } from "../../lib/numbering";

export const purchaseLineInput = z.object({
  sourceLineId: zOptId,
  variantId: zOptId,
  sku: zOptStr(64),
  supplierSku: zOptStr(64),
  description: z.string().trim().max(1000).default(""),
  unit: zOptStr(10),
  quantity: z.number({ error: "Quantité requise." }).int().positive("La quantité doit être positive (pour un retour, faites un avoir fournisseur)."),
  unitPrice: zInt(),
  discountBp: zInt().max(10000).default(0),
  taxBp: zInt().max(10000).default(0),
  fodec: z.boolean().default(false),
});

export const purchaseInput = z.object({
  type: z.enum(PURCHASE_TYPES),
  supplierId: zId,
  date: zDate,
  dueDate: zOptDate,
  /** Invoices only: the day it arrived, when later than its date. */
  receivedOn: zOptDate,
  supplierReference: zOptStr(100),
  notes: zOptStr(5000),
  internalNotes: zOptStr(5000),
  /** Invoices only: whether the supplier charged the timbre fiscal. */
  applyStamp: z.boolean().default(true),
  lines: z.array(purchaseLineInput).max(500).default([]),
  /** Version the draft was loaded at (its updatedAt). */
  updatedAt: z.string().max(40).nullish(),
  ext: z
    .record(z.string(), z.unknown())
    .refine((v) => JSON.stringify(v).length <= 4000, "Données d'extension trop volumineuses.")
    .optional(),
});
export type PurchaseInput = z.infer<typeof purchaseInput>;

export const purchaseConvertInput = z.object({
  type: z.enum(PURCHASE_TYPES),
  sourceIds: z.array(zId).min(1, "Choisissez au moins un document.").max(100),
  date: zOptDate,
});

export const purchaseSettingsInput = z.object({
  updateSupplierPrices: z.boolean(),
  numberFormat: zNumberFormat,
  prefixes: z.object(Object.fromEntries(PURCHASE_TYPES.map((t) => [t, z.string().trim().max(10)])) as Record<(typeof PURCHASE_TYPES)[number], z.ZodString>),
  orderFooter: z.string().max(2000).default(""),
});

export const replenishInput = z.object({
  warehouseId: zOptId,
  variantIds: z.array(zId).max(500).optional(),
});
