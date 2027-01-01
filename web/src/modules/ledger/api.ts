import { useQuery } from "@tanstack/react-query";
import type { AssetPlan, DeclarationInBooks, DeclarationMonth, JournalCode, LedgerRole, ModelLine, OperationId, OperationInput, OwnJournal, Statements, TaxFacts, TaxInput, TaxResult, VatAccounts, VatKind } from "@app/shared";
import { api } from "@/lib/api";

export const LEDGER = "/ledger";
export const ENTRIES = `${LEDGER}/entries`;
export const LEDGER_SETTINGS = `${LEDGER}/settings`;
/** Everything the books show: one entry changes the balance, the bank, the statements… and what the tax declarations say of them. */
export const REFRESH = [[LEDGER], [ENTRIES], ["/accounting/declarations"]];

export const RIGHTS = {
  view: "ledger.books.view", edit: "ledger.entries.edit", bank: "ledger.bank.manage", assets: "ledger.assets.manage",
  accounts: "ledger.accounts.manage", close: "ledger.books.close", export: "ledger.books.export", reopen: "ledger.books.reopen",
};

export interface LedgerSettings { accounts: Record<LedgerRole, string>; startedOn: string | null; lockedUntil: string | null; /** The oldest exercise not closed. */ workYear: string | null; openingDone: boolean; journals: OwnJournal[]; vatByRate: boolean; vatFrom: string | null; vatAccounts: VatAccounts }
export interface Account { code: string; label: string; isCustom: boolean; used: boolean }
export interface Party { id: number; code: string | null; name: string }
export type PartyKind = "customer" | "supplier";

export interface Todo {
  id: string;
  level: "act" | "do" | "know";
  title: string;
  detail: string;
  url?: string;
  action?: { label: string; kind: "pay-declaration"; period: string } | { label: string; kind: "model"; model: number; date: string } | { label: string; kind: "repeat"; operation: OperationId; inputs: OperationInput };
}
export interface Month { period: string; name: string; income: number; charges: number; entries: number; reviews: number; state: "validated" | "open" | "running" | "future" }
export interface BankAccount { code: string; label: string; todo: number }
export type Overview = { startedOn: null; firstDocument: string | null } | {
  startedOn: string; lockedUntil: string | null; /** On screen, and the last day counted. */ year: string; day: string; workYear: string; closed: boolean; months: Month[]; banks: BankAccount[]; todo: Todo[];
  /** What is typed most often here. */
  models: { id: number; name: string }[];
  habits: { operation: OperationId; kind: string | null; label: string }[];
  figures: { income: number; charges: number; result: number; cash: number; bank: number; customers: number; suppliers: number; vat: number };
  entries: { auto: number; typed: number };
};

export interface EntryRow {
  id: number; journal: JournalCode; date: string; label: string; piece: string | null; number: string | null; review: string | null; url: string | null;
  automatic: 0 | 1; reconciled: 0 | 1; amount: number; debits: string | null; credits: string | null;
}
export interface EntryLine { id: number; account: string; accountLabel: string; partyKind: PartyKind | null; partyId: number | null; partyName: string | null; label: string | null; debit: number; credit: number; letter: string | null }
export interface Entry {
  id: number; journal: JournalCode; date: string; label: string; piece: string | null; number: string | null; review: string | null; url: string | null; bankLineId: number | null;
  automatic: boolean; editable: boolean; supplier: { id: number; name: string } | null; lines: EntryLine[];
}

export interface EntryModel { id: number; name: string; monthly: boolean; journal: JournalCode; label: string; lines: ModelLine[] }

export interface TrialRow { account: string; label: string; partyKind: PartyKind | null; partyId: number | null; partyName: string | null; opening: number; debit: number; credit: number; closing: number }
export interface LedgerLine {
  id: number; entryId: number; date: string; journal: JournalCode; number: string | null; piece: string | null; label: string; url: string | null; partyName: string | null;
  debit: number; credit: number; letter: string | null; balance: number; counterpart: string | null;
}
export interface AccountLedger { from: string; to: string; account: Account; partyName: string | null; opening: number; lines: LedgerLine[]; closing: number }
export interface VatRow { account: string; label: string; rateBp: number | null; opening: number; added: number; declared: number; closing: number }
export interface VatReport { from: string; to: string; byRate: boolean; groups: { kind: VatKind; rows: VatRow[] }[] }
export type StatementsView = Statements & { to: string; provisional: boolean; previousYear: string | null };

export type Proposal =
  | { kind: "entries"; sure: boolean; named: boolean; ids: number[]; text: string }
  | { kind: "instruments"; ids: number[]; text: string }
  | { kind: "account"; account: string; accountLabel: string; vatBp: number; vat: number; ask: boolean; text: string; learned: boolean }
  | { kind: "party"; partyKind: PartyKind; partyId: number; name: string; text: string };
export interface BankLine { id: number; date: string; label: string; amount: number; ignored: string | null }
export interface BankView {
  /** Lines from before this day are booked on it. */
  openFrom: string | null;
  account: string; label: string; imported: number; from: string | null; until: string | null; book: number; expected: number;
  todo: (BankLine & { proposal: Proposal | null })[];
  unseen: { id: number; date: string; label: string; piece: string | null; amount: number }[];
  done: (BankLine & { entries: string | null })[];
}

export interface Asset {
  id: number; label: string; account: string; startDate: string; cost: number; rateBp: number; openingDepreciation: number; entryId: number | null; notes: string | null;
  /** Supplier invoice it comes from. */ invoice: { id: number; number: string } | null;
  disposedOn: string | null; salePrice: number | null; plan: AssetPlan["years"]; before: number; amount: number; net: number;
}
export interface ProposedAsset { entryId: number; date: string; label: string; account: string; cost: number; url: string | null; /** From an invoice: its line. */ lineId: number | null; documentId: number | null; quantity: number | null; from: string | null }
/** A line of a supplier invoice. `open`: how much of it may still be entered, for `openCost`. */
export interface PurchaseLineForAssets { id: number; description: string; quantity: number; cost: number; vat: number; account: string; open: number; openCost: number; assets: { id: number; label: string }[]; kind: string | null; small: boolean; stocked: boolean }
export interface PurchaseForAssets { id: number; number: string; reference: string | null; supplier: string; date: string; total: number; correctedOn: string | null; lines: PurchaseLineForAssets[] }

export interface OpeningEntryLine { account: string; partyKind?: PartyKind | null; partyId?: number | null; debit: number; credit: number }
export interface OpeningView { startedOn: string; saved: OpeningEntryLine[]; known: OpeningEntryLine[]; none: boolean; locked: boolean }
export interface YearView {
  year: string; closed: boolean; over: boolean; months: Month[];
  /** Delivered or received and not invoiced. `proposed`, `booked`: what it changes in the result. */
  cutoff: { received: number; delivered: number; late: number; proposed: number; booked: number | null; typed: { id: number; label: string; date: string; amount: number }[] };
  stock: { entryId: number | null; before: number; proposed: number; booked: number | null };
  depreciation: { entryId: number | null; proposed: number; booked: number | null; assets: number };
  tax: { entryId: number | null; booked: number | null; profit: number; taxable: number; loss: number; estimate: number; minimum: boolean; solidarity: number };
  result: number; balanced: boolean;
  /** What would make the figures wrong. */
  checks: { id: string; text: string; url: string }[];
}

// documents change the books from other screens: always ask again
const fresh = { staleTime: 0 };
const read = <T,>(path: string, query?: Record<string, string | number | null | undefined>, enabled = true) => ({ queryKey: [LEDGER, path, query ?? {}], queryFn: () => api.get<T>(`${LEDGER}${path}`, query), enabled, ...fresh });

export const useLedgerSettings = () => useQuery({ queryKey: [LEDGER_SETTINGS], queryFn: () => api.get<LedgerSettings>(LEDGER_SETTINGS) });
export const useOverview = (year: string | null) => useQuery(read<Overview>("/overview", { year }));
export const useAccounts = () => useQuery(read<Account[]>("/accounts"));
export interface TaxView { facts: TaxFacts; input: TaxInput; first: boolean; saved: boolean; receptions: number; vehicles: number; result: TaxResult }
export const useTaxResult = (year: string, enabled = true) => useQuery(read<TaxView>(`/closing/years/${year}/tax-result`, undefined, enabled));
export const useModels = (enabled = true) => useQuery(read<EntryModel[]>("/models", undefined, enabled));
export const useParties = (enabled: boolean) => useQuery(read<Record<PartyKind, Party[]>>("/parties", undefined, enabled));
export const useEntry = (id: number | null) => useQuery(read<Entry>(`/entries/${id}`, undefined, id != null));
export const useBalance = (from: string, to: string, parties: boolean) => useQuery(read<{ items: TrialRow[] }>("/balance", { from, to, parties: parties ? "1" : undefined }));
export const useVat = (from: string, to: string) => useQuery(read<VatReport>("/vat", { from, to }));
export const useAccountLedger = (code: string, from: string, to: string, partyKind: string | null, partyId: string | null) => useQuery(read<AccountLedger>(`/account/${code}`, { from, to, partyKind, partyId }));
export const useStatements = (to: string) => useQuery(read<StatementsView>("/statements", { to }));
export interface PartyInvoice { id: number; number: string; date: string; remaining: number; chosen: boolean }
export const usePartyInvoices = (line: number, party: number | null) => useQuery(read<PartyInvoice[]>(`/bank/lines/${line}/party/${party}`, undefined, party != null));
export const useBanks = () => useQuery(read<BankAccount[]>("/bank"));
export const useBank = (account: string | undefined) => useQuery(read<BankView>(`/bank/${account}`, undefined, !!account));
export const useAssets = (year: string) => useQuery(read<{ year: string; items: Asset[]; proposed: ProposedAsset[] }>("/assets", { year }));
export const useMonths = (year: string) => useQuery(read<{ year: string; openingDone: boolean; startedOn: string; lockedUntil: string | null; months: Month[]; declarations: (DeclarationMonth & { books: DeclarationInBooks | null })[] | null }>("/closing/months", { year }));
export const useOpening = () => useQuery(read<OpeningView>("/closing/opening"));
export const useYear = (year: string) => useQuery(read<YearView>(`/closing/years/${year}`));
export const usePurchasesForAssets = ({ q = "", document, enabled = true }: { q?: string; document?: number; enabled?: boolean }) =>
  useQuery({ ...read<{ items: PurchaseForAssets[] }>("/assets/purchases", { q, document }), enabled, placeholderData: (old) => old });
