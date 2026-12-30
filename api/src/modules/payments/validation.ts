import { z } from "zod";
import { PAYMENT_METHODS, tejOperation } from "@app/shared";
import { zDate, zId, zInt, zOptDate, zOptStr } from "../../lib/http";
import { zNumberFormat } from "../../lib/numbering";

const allocation = z.object({ documentId: zId, amount: zInt() });

export const paymentInput = z.object({
  partyKind: z.enum(["customer", "supplier"]),
  direction: z.enum(["in", "out"]),
  partyId: zId,
  date: zDate,
  method: z.enum(PAYMENT_METHODS),
  amount: zInt(),
  withholdingBase: zInt().default(0),
  withholdingBp: zInt().max(10000).default(0),
  withholdingRef: zOptStr(60),
  /** TEJ operation (supplier payments). */
  withholdingCode: zOptStr(20),
  instrumentNumber: zOptStr(60),
  bank: zOptStr(100),
  drawer: zOptStr(200),
  dueDate: zOptDate,
  reference: zOptStr(100),
  notes: zOptStr(2000),
  allocations: z.array(allocation).max(500).default([]),
  /** The user confirmed that a cheque number already entered is really another cheque. */
  allowDuplicate: z.boolean().default(false),
});
export type PaymentInput = Omit<z.infer<typeof paymentInput>, "allowDuplicate" | "withholdingCode"> & { allowDuplicate?: boolean; withholdingCode?: string | null };

export const allocationsInput = z.object({ allocations: z.array(allocation).max(500) });

/** The certificate often comes after the payment. */
export const certificateInput = z.object({ withholdingRef: zOptStr(60), /** Left out: unchanged. */ withholdingCode: zOptStr(20).optional() });

export const imputationInput = z.object({
  kind: z.enum(["customer", "supplier"]),
  creditNoteId: zId,
  invoiceId: zId,
  /** Default: as much as possible. */
  amount: zInt(1).nullish(),
});

export const instrumentActionInput = z.object({
  ids: z.array(zId).min(1, "Choisissez au moins un effet.").max(200),
  action: z.enum(["deposit", "paid", "rejected", "pending"]),
  date: zDate,
  bank: zOptStr(100),
  reason: zOptStr(500),
  notes: zOptStr(1000),
});

const prefix = z.string().trim().max(10);
export const paymentSettingsInput = z.object({
  numberFormat: zNumberFormat,
  prefixes: z.object({ customer_in: prefix, customer_out: prefix, supplier_out: prefix, supplier_in: prefix, deposit: prefix }),
  withholdingThreshold: zInt(),
  withholdingRates: z.array(z.object({ label: z.string().trim().min(1, "Libellé requis.").max(100), bp: zInt().min(1).max(10000), code: zOptStr(20) }).refine((r) => !r.code || tejOperation(r.code)?.bp === r.bp, { error: "Cette opération TEJ n'a pas ce taux.", path: ["code"] })).max(20),
  withholdingOnStamp: z.boolean().default(true),
  creditLimitMode: z.enum(["off", "warn", "block"]),
  banks: z.array(z.string().trim().min(1, "Donnez un nom à cette banque, ou retirez la ligne.").max(100)).max(20),
});
