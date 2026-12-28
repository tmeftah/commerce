import { z } from "zod";
import { zControlMode } from "../issues";
import { zDate, zId, zOptId, zOptStr, zQuantity, zStr } from "../../lib/http";

export const operationInput = z.object({
  type: z.enum(["adjustment", "transfer", "count"]),
  date: zDate,
  warehouseId: zId,
  targetWarehouseId: zOptId,
  reason: zOptStr(200),
  notes: zOptStr(5000),
  fullCount: z.boolean().default(false),
  updatedAt: z.string().max(40).nullish(),
  lines: z
    .array(z.object({
      variantId: zId,
      quantity: zQuantity,
      /** count: how long ago the quantity was entered (ms). An age, so that the clock of the computer doesn't matter. */
      countedAgo: z.number().int().min(0).max(30 * 86_400_000).nullish(),
    }))
    .max(5000)
    .default([]),
});
export type OperationInput = z.infer<typeof operationInput>;

export const warehouseInput = z.object({
  code: zStr(16).transform((s) => s.toUpperCase()),
  name: zStr(100),
  address: zOptStr(500),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const settingsInput = z.object({
  negativeStock: zControlMode.default("block"),
  invoiceMovesStock: z.boolean(),
  supplierInvoiceMovesStock: z.boolean().default(true),
});

export const minQtyInput = z.object({
  variantId: zId,
  warehouseId: zId,
  minQty: z.number().int().min(0).nullable(),
});
