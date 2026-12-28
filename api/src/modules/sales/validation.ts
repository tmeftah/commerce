import { z } from "zod";
import { DOCUMENT_TYPES } from "@app/shared";
import { zDate, zId, zInt, zOptDate, zOptId, zOptStr, zStr, zQuantity, zUnitPrice } from "../../lib/http";

export const customerInput = z.object({
  code: zStr(32).transform((s) => s.toUpperCase()),
  name: zStr(200),
  kind: z.enum(["company", "individual"]).default("company"),
  matriculeFiscal: zOptStr(32),
  contactName: zOptStr(100),
  phone: zOptStr(50),
  email: zOptStr(200),
  address: zOptStr(500),
  city: zOptStr(100),
  postalCode: zOptStr(10),
  priceListId: zOptId,
  paymentTermsDays: zInt().max(365).default(0),
  discountBp: zInt().max(10000).default(0),
  creditLimit: zInt().nullish().transform((v) => v ?? null),
  vatExempt: z.boolean().default(false),
  exemptionRef: zOptStr(100),
  stampExempt: z.boolean().default(false),
  notes: zOptStr(5000),
  isActive: z.boolean().default(true),
});

export const lineInput = z.object({
  sourceLineId: zOptId,
  variantId: zOptId,
  sku: zOptStr(64),
  description: z.string().trim().max(1000).default(""),
  unit: zOptStr(10),
  quantity: zQuantity.positive("La quantité doit être positive (pour un retour, faites un avoir)."),
  unitPrice: zUnitPrice,
  discountBp: zInt().max(10000).default(0),
  taxBp: zInt().max(10000).default(0),
  fodec: z.boolean().default(false),
  /** Kept only while it matches the HT price (see exactTtc). */
  priceTtc: zUnitPrice.nullish(),
});

export const documentInput = z.object({
  type: z.enum(DOCUMENT_TYPES),
  customerId: zId,
  date: zDate,
  dueDate: zOptDate,
  reference: zOptStr(100),
  priceListId: zOptId,
  notes: zOptStr(5000),
  internalNotes: zOptStr(5000),
  lines: z.array(lineInput).max(500).default([]),
  /** Version the draft was loaded at (its updatedAt): refuses to overwrite someone else's save. */
  updatedAt: z.string().max(40).nullish(),
  /** Other modules' data (see hooks.ts). Omitted = keep the stored value. */
  ext: z
    .record(z.string(), z.unknown())
    .refine((v) => JSON.stringify(v).length <= 4000, "Données d'extension trop volumineuses.")
    .optional(),
});

export type DocumentInput = z.infer<typeof documentInput>;

/** Correcting a validated invoice: only one that the customer never received. */
export const correctInput = documentInput.extend({
  received: z.literal(false, { error: "Le client a déjà cette facture : faites un avoir." }),
  reason: zStr(500),
});

export const convertInput = z.object({
  type: z.enum(DOCUMENT_TYPES),
  sourceIds: z.array(zId).min(1, "Choisissez au moins un document.").max(100),
  date: zOptDate,
});
