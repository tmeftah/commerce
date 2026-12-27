import { useQuery } from "@tanstack/react-query";
import type { Declaration, DeclarationInputs, MonthFigures, TaxGroup, TaxSettings } from "@app/shared";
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

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
