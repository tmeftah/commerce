import { useMemo, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { FileSpreadsheet, FileText, Scale } from "lucide-react";
import { formatAmount, journalLabel, JOURNALS, MONTH_NAMES, periodEnd } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { cn, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { LEDGER, RIGHTS, useAccounts, useLedgerSettings, type LedgerSettings } from "./api";

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
/** With the days on screen: the account opens on the same figures. */
export const accountUrl = (code: string, days?: { from: string; to: string }) => `/ledger/accounts/${code}${days ? `?from=${days.from}&to=${days.to}` : ""}`;
export const wholeYear = (y: string) => ({ from: `${y}-01-01`, to: `${y}-12-31` });
export const count = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("fr-FR")} ${n > 1 ? more : one}`;

/** Amount of a column: nothing when there is none. */
export const Money = ({ value, className }: { value: number | null | undefined; className?: string }) =>
  <span className={cn("whitespace-nowrap tnum", className)}>{value ? formatAmount(value) : <span className="text-fg-subtle">—</span>}</span>;

export function AccountCode({ code, link = true, days }: { code: string; link?: boolean; days?: { from: string; to: string } }) {
  const box = "font-mono text-[12px]";
  return link ? <Link to={accountUrl(code, days)} onClick={(e) => e.stopPropagation()} className={cn(box, "underline-offset-2 hover:underline")}>{code}</Link> : <span className={box}>{code}</span>;
}

/** The journals of everyone, then those of the company. */
export function useJournals() {
  const own = useLedgerSettings().data?.journals ?? [];
  return { label: (code: string) => journalLabel(code, own), all: [...Object.entries(JOURNALS).map(([code, label]) => ({ code, label: label as string })), ...own] };
}

/** Found by its number or by its name. `only`: accounts that make sense here. */
export function AccountPicker({ value, onChange, only, ...rest }: { value: string | null | undefined; onChange: (code: string | null) => void; only?: RegExp; placeholder?: string; invalid?: boolean; autoFocus?: boolean; disabled?: boolean; allowClear?: boolean; className?: string }) {
  const accounts = useAccounts().data;
  const options = useMemo(() => (accounts ?? []).filter((a) => a.code.length > 1 && (!only || only.test(a.code))).map((a) => ({ value: a.code, label: `${a.code} · ${a.label}` })), [accounts, only]);
  return <Combobox value={value} onChange={onChange} options={options} placeholder="N° ou nom du compte" emptyLabel="Aucun compte de ce nom" {...rest} />;
}

/** Where money really is: the cash box and the banks, not the headings of the chart. */
export function useTreasury() {
  const accounts = useAccounts().data;
  const settings = useLedgerSettings().data;
  return useMemo(() => {
    if (!accounts || !settings) return [];
    const { cash, bank } = settings.accounts;
    return accounts.filter((a) => a.code === cash || a.code === bank || (/^(532|54)/.test(a.code) && (a.isCustom || a.used)))
      .sort((a, b) => Number(b.code === bank) - Number(a.code === bank) || Number(b.code === cash) - Number(a.code === cash));
  }, [accounts, settings]);
}
export function TreasurySelect({ value, onChange, empty, invalid }: { value: string | null | undefined; onChange: (code: string | null) => void; empty?: string; invalid?: boolean }) {
  const list = useTreasury();
  return (
    <Select value={value ?? ""} invalid={invalid} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{empty ?? "Choisir…"}</option>
      {list.map((a) => <option key={a.code} value={a.code}>{a.label} ({a.code})</option>)}
    </Select>
  );
}

/** An entry as the accountant reads it. */
export function EntryLines({ lines, link, year }: { /** Where the accounts open. */ year?: string; lines: { account: string; accountLabel?: string; partyName?: string | null; label?: string | null; debit: number; credit: number; letter?: string | null }[]; link?: boolean }) {
  const accounts = useAccounts().data;
  const total = (k: "debit" | "credit") => lines.reduce((n, l) => n + l[k], 0);
  const cell = "border-b border-border/70 py-1.5";
  return (
    <table className="w-full text-[12.5px]">
      <thead>
        <tr className="text-left text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
          <th className="pb-1 font-medium">Compte</th><th className="w-[108px] pb-1 text-right font-medium">Débit</th><th className="w-[108px] pb-1 text-right font-medium">Crédit</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className="align-top">
            <td className={cell}>
              <span className={cn("flex min-w-0 gap-2", !!l.credit && "pl-5")}>
                <AccountCode code={l.account} link={!!link} days={year ? wholeYear(year) : undefined} />
                <span className="min-w-0">
                  <span>{l.accountLabel ?? accounts?.find((a) => a.code === l.account)?.label}</span>
                  {(l.partyName || l.label || l.letter) && <span className="block text-[11.5px] text-fg-subtle">{[l.partyName, l.label, l.letter && `lettre ${l.letter}`].filter(Boolean).join(" · ")}</span>}
                </span>
              </span>
            </td>
            <td className={cn(cell, "text-right")}><Money value={l.debit} /></td>
            <td className={cn(cell, "text-right")}><Money value={l.credit} /></td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-medium"><td className="pt-1.5 text-fg-muted">Total</td><td className="pt-1.5 text-right"><Money value={total("debit")} /></td><td className="pt-1.5 text-right"><Money value={total("credit")} /></td></tr>
      </tfoot>
    </table>
  );
}

/* ───────────────────────────── periods ───────────────────────────── */

export const thisYear = () => todayISO().slice(0, 4);
/**
 * The exercise on screen: the oldest one not closed, until another is chosen. The choice follows from screen to
 * screen, until the browser is closed.
 */
const YEAR_KEY = "ledger.year";
export const rememberYear = (y: string | null) => (y ? sessionStorage.setItem(YEAR_KEY, y) : sessionStorage.removeItem(YEAR_KEY));
export const rememberedYear = () => sessionStorage.getItem(YEAR_KEY);
export function useDefaultYear() {
  const settings = useLedgerSettings().data;
  return rememberedYear() ?? settings?.workYear ?? thisYear();
}
export function yearsFrom(start: string | null | undefined): string[] {
  const out: string[] = [];
  for (let y = Number(thisYear()); y >= Number((start ?? thisYear()).slice(0, 4)); y--) out.push(String(y));
  return out;
}
export const YearSelect = ({ value, onChange, start }: { value: string; onChange: (y: string) => void; start: string | null | undefined }) => (
  <Select value={value} aria-label="Exercice" className="w-[88px]" onChange={(e) => { rememberYear(e.target.value); onChange(e.target.value); }}>
    {[...new Set([...yearsFrom(start), value])].sort().reverse().map((y) => <option key={y} value={y}>{y}</option>)}
  </Select>
);

const PARTS = [
  { value: "01-12", label: "Toute l'année" },
  ...[1, 2, 3, 4].map((t) => ({ value: `${String(t * 3 - 2).padStart(2, "0")}-${String(t * 3).padStart(2, "0")}`, label: `${t === 1 ? "1er" : `${t}e`} trimestre` })),
  ...MONTH_NAMES.map((m, i) => { const n = String(i + 1).padStart(2, "0"); return { value: `${n}-${n}`, label: capital(m) }; }),
];
const DAY = /^20\d{2}-\d{2}-\d{2}$/;
/** The days in the address (`from`, `to`), a whole year by default. `all`: no dates means every date. */
export function usePeriod(all = false) {
  const [params, setParams] = useSearchParams();
  const year = useDefaultYear();
  const [a, b] = [params.get("from") ?? "", params.get("to") ?? ""];
  const given = DAY.test(a) && DAY.test(b) && a.slice(0, 4) === b.slice(0, 4);
  const [from, to] = given ? [a, b] : all ? ["", ""] : [`${year}-01-01`, `${year}-12-31`];
  const set = (from: string, to: string) => {
    const next = new URLSearchParams(params);
    if (from) rememberYear(from.slice(0, 4));
    if (from) { next.set("from", from); next.set("to", to); } else { next.delete("from"); next.delete("to"); }
    setParams(next, { replace: true });
  };
  return { from, to, set };
}
export function PeriodPicker({ period: p, start, all }: { period: ReturnType<typeof usePeriod>; start: string | null | undefined; all?: boolean }) {
  const year = p.from.slice(0, 4);
  const part = PARTS.find((x) => p.from === `${year}-${x.value.slice(0, 2)}-01` && p.to === periodEnd(`${year}-${x.value.slice(3)}`))?.value ?? "";
  const go = (y: string, x: string) => (y ? p.set(`${y}-${x.slice(0, 2)}-01`, periodEnd(`${y}-${x.slice(3)}`)) : p.set("", ""));
  return (
    <div className="flex items-center gap-1.5">
      <Select value={year} aria-label="Exercice" className={all && !year ? "w-[150px]" : "w-[88px]"} onChange={(e) => go(e.target.value, part || "01-12")}>
        {all && <option value="">Toutes les dates</option>}
        {[...new Set([...yearsFrom(start), ...(year ? [year] : [])])].sort().reverse().map((y) => <option key={y} value={y}>{y}</option>)}
      </Select>
      {year && (
        <Select value={part} aria-label="Période" className="w-[140px]" onChange={(e) => go(year, e.target.value)}>
          {!part && <option value="">Dates choisies</option>}
          {PARTS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </Select>
      )}
    </div>
  );
}

/* ───────────────────────────── files ───────────────────────────── */

export function ExportButtons({ from, to }: { from: string; to: string }) {
  const { can } = useAuth();
  const workbook = useSave(() => api.download(`${LEDGER}/export/workbook`, { from, to }), { once: true, success: "Classeur Excel téléchargé" });
  const csv = useSave(() => api.download(`${LEDGER}/export/entries`, { from, to }), { once: true, success: "Fichier des écritures téléchargé" });
  if (!can(RIGHTS.export)) return null;
  return (
    <>
      <Button icon={<FileText size={14} />} loading={csv.isPending} title="Une ligne par ligne d'écriture, à importer dans Ciel, Sage…" onClick={() => csv.mutate(undefined)}>Écritures (CSV)</Button>
      <Button icon={<FileSpreadsheet size={14} />} loading={workbook.isPending} title="Journal, grand livre, balances, bilan et résultat" onClick={() => workbook.mutate(undefined)}>Livres (Excel)</Button>
    </>
  );
}

/* ───────────────────────────── frame of the screens ───────────────────────────── */

/** The screens of the books only make sense once they are started. */
export function Started({ title, children }: { title: string; children: (s: LedgerSettings & { startedOn: string }) => ReactNode }) {
  const q = useLedgerSettings();
  const navigate = useNavigate();
  if (q.data?.startedOn) return children(q.data as LedgerSettings & { startedOn: string });
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={title} />
      {loadFailed(q) ? <LoadError query={q} /> : !q.data ? <div className="flex justify-center py-16"><Spinner /></div> : (
        <EmptyState icon={<Scale size={18} />} title="La comptabilité n'est pas encore démarrée" action={<Button variant="primary" onClick={() => navigate("/ledger")}>Ouvrir l'accueil comptable</Button>}>
          Une seule question à répondre, et les écritures de vos factures et règlements se font toutes seules.
        </EmptyState>
      )}
    </div>
  );
}
