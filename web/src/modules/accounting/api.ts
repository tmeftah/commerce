import { useQuery } from "@tanstack/react-query";
import type { Declaration, DeclarationInBooks, DeclarationInputs, DeclarationMonth, MonthFigures, TaxGroup, TaxSettings, TypedInBooks } from "@app/shared";
import { api } from "@/lib/api";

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
  /** The month before is not filed: its credit can still change. */
  previousProvisional: boolean;
  declaration: Declaration;
  checks: TaxCheck[];
  drift: { key: string; label: string; filed: number; now: number }[];
  deadline: string;
  penalty: number;
  filedOn: string | null;
  filedByName: string | null;
  reference: string | null;
  reopened: number;
  /** Reopened: what was filed before, and what is left to pay. */
  earlier: { filedOn: string; reference: string | null; total: number; left: number } | null;
  updatedAt: string | null;
  books: DeclarationInBooks | null;
  /** What the accounts have for this month and no document of the application has. */
  typedInBooks: TypedInBooks | null;
}

/** `books`: once filed, its payment in the accounts, when they are kept here. */
export type MonthRow = DeclarationMonth & { books: DeclarationInBooks | null };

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
  outdated: boolean;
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

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
