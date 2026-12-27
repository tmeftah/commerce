import { useQuery } from "@tanstack/react-query";
import type { Declaration, DeclarationInputs, MonthFigures, TaxGroup, TaxSettings } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export const DECLARATIONS = "/accounting/declarations";

export interface TaxCheck {
  level: "block" | "warn" | "info";
  title: string;
  detail: string;
  items: { label: string; url: string }[];
}

export interface DeclarationView {
  period: string;
  status: "draft" | "filed";
  inputs: DeclarationInputs;
  settings: TaxSettings;
  figures: MonthFigures;
  previousCredit: number;
  declaration: Declaration;
  checks: TaxCheck[];
  drift: { key: string; label: string; filed: number; now: number }[];
  deadline: string;
  penalty: number;
  filedOn: string | null;
  filedByName: string | null;
  reference: string | null;
  reopened: number;
  updatedAt: string | null;
}

export type MonthState = "filed" | "running" | "late" | "due";
export interface MonthRow {
  period: string;
  deadline: string;
  state: MonthState;
  vatDue: number;
  vatCredit: number;
  total: number;
  filedOn: string | null;
  reference: string | null;
}

export type JournalKind = "sales" | "purchases" | "withheld" | "suffered";
export interface JournalRow {
  id: number;
  type: "invoice" | "credit_note";
  number: string;
  date: string;
  partyName: string;
  matriculeFiscal: string | null;
  supplierReference: string | null;
  receivedOn: string | null;
  vatExempt: boolean;
  exemptionRef: string | null;
  taxGroups: TaxGroup[];
  fodec: number;
  tax: number;
  stamp: number;
  total: number;
}
export interface WithholdingRow {
  id: number;
  number: string;
  date: string;
  partyName: string;
  matriculeFiscal: string | null;
  documents: string | null;
  certificate: string | null;
  rateBp: number;
  base: number;
  amount: number;
}

// documents and payments change these figures from other screens: always ask again
export const useDeclaration = (period: string) => useQuery({ queryKey: [DECLARATIONS, period], queryFn: () => api.get<DeclarationView>(`${DECLARATIONS}/${period}`), staleTime: 0 });
export const useYear = (year: string) => useQuery({ queryKey: [DECLARATIONS, "year", year], queryFn: () => api.get<{ year: string; items: MonthRow[] }>(DECLARATIONS, { year }), staleTime: 0 });
export const useTaxSettings = () => useQuery({ queryKey: ["/accounting/settings"], queryFn: () => api.get<TaxSettings>("/accounting/settings") });
export const useJournal = <T,>(kind: JournalKind, period: string) =>
  useQuery({ queryKey: ["/accounting/journal", kind, period], queryFn: () => api.get<{ period: string; items: T[] }>(`/accounting/journal/${kind}`, { period }), staleTime: 0 });

export interface TejRow {
  paymentId: number;
  number: string;
  date: string;
  partyId: number;
  partyName: string;
  matriculeFiscal: string | null;
  documents: string | null;
  code: string | null;
  rateBp: number;
  base: number;
  amount: number;
  issues: { level: "block" | "warn"; message: string; fix: "supplier" | "payment" }[];
  state: "incomplete" | "new" | "changed" | "prepared" | "declared";
}
export interface TejFile {
  id: number;
  act: 0 | 1;
  name: string;
  status: "prepared" | "accepted";
  acceptedOn: string | null;
  reference: string | null;
  createdAt: string;
  createdByName: string | null;
  counts: { add: number; modify: number; cancel: number };
}
export interface TejMonth {
  period: string;
  deadline: string;
  declarantIssue: string | null;
  rows: TejRow[];
  cancelled: { ref: string; date: string; name: string; label: string; amount: number }[];
  total: number;
  filedTotal: number | null;
  next: { act: 0 | 1; changes: { add: unknown[]; modify: unknown[]; cancel: string[] }; version: string } | null;
  pending: boolean;
  files: TejFile[];
}
export const TEJ = "/accounting/tej";
export const useTejMonth = (period: string) => useQuery({ queryKey: [TEJ, period], queryFn: () => api.get<TejMonth>(`${TEJ}/${period}`), staleTime: 0 });

export interface DossierPreview {
  from: string;
  to: string;
  months: { period: string; status: "draft" | "filed"; deadline: string; filedOn: string | null; total: number; checks: number }[];
  checks: (TaxCheck & { period: string })[];
  sheets: { name: string; rows: number; totals: { label: string; amount: number }[] }[];
}
export const DOSSIER = "/accounting/dossier";
export const useDossier = (from: string, to: string) => useQuery({ queryKey: [DOSSIER, from, to], queryFn: () => api.get<DossierPreview>(DOSSIER, { from, to }), staleTime: 0 });

const OPENED_BY: [string, string[]][] = [
  ["/sales/", ["sales.invoice.view", "sales.credit_note.view", "sales.delivery.view"]],
  ["/purchases/", ["purchases.invoice.view", "purchases.credit_note.view"]],
  ["/payments/", ["payments.customer.view", "payments.customer.edit", "payments.supplier.view", "payments.supplier.edit"]],
  ["/suppliers/", ["products.suppliers.view", "products.suppliers.manage"]],
  ["/accounting/", ["accounting.declaration.view"]],
];
/** Whether the user may open this screen: someone who only follows the taxes sees names, not dead links. */
export function useMayOpen() {
  const { can } = useAuth();
  return (url: string) => can(OPENED_BY.find(([start]) => url.startsWith(start))?.[1] ?? []);
}

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
