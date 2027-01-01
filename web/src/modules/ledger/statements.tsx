import { Fragment, useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { ChevronRight, Printer } from "lucide-react";
import { formatAmount, statementRows, type StatementPart, type StatementRow } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Badge, PageHeader, Tabs } from "@/components/ui/misc";
import { useStatements, useTaxResult, type StatementsView } from "./api";
import { PrintTaxResult, TaxResultTab } from "./tax-result";
import { AccountCode, ExportButtons, rememberYear, Started, useDefaultYear } from "./ui";

type Tab = "sheet" | "income" | "cash" | "tax";
const TABS: { value: Tab; label: string }[] = [{ value: "sheet", label: "Bilan" }, { value: "income", label: "État de résultat" }, { value: "cash", label: "Flux de trésorerie" }, { value: "tax", label: "Résultat fiscal" }];
const DAY = /^20\d{2}-\d{2}-\d{2}$/;
const signed = (n: number | null | undefined) => (n == null ? "" : n < 0 ? `(${formatAmount(-n)})` : formatAmount(n));

export const StatementsPage = () => <Started title="États financiers">{(s) => <Statements start={s.startedOn} opened={s.openingDone} />}</Started>;

function Statements({ start, opened }: { start: string; opened: boolean }) {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.value === params.get("tab"))?.value ?? "sheet";
  const asked = params.get("to") ?? "";
  const year = useDefaultYear();
  const to = DAY.test(asked) ? asked : year < todayISO().slice(0, 4) ? `${year}-12-31` : todayISO();
  // the open line stays in the address: still open when coming back from an account
  const open = params.get("open");
  const change = (x: { tab?: Tab; to?: string; open?: string | null }) => {
    if (x.to) rememberYear(x.to.slice(0, 4));
    const line = x.open === undefined ? (x.tab ? null : open) : x.open;
    setParams({ tab: x.tab ?? tab, to: x.to || to, ...(line && { open: line }) }, { replace: true });
  };
  const lines = { open, onOpen: (k: string | null) => change({ open: k }) };
  const q = useStatements(to);
  const s = q.data;
  const last = `${Number(todayISO().slice(0, 4)) - 1}-12-31`;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="États financiers" subtitle="Dans l'ordre de la norme comptable tunisienne"
        actions={
          <>
            <span className="text-[12.5px] text-fg-muted">Au</span><div className="w-[136px]"><DateInput value={to} aria-label="Date des états" onValue={(d) => d && change({ to: d })} /></div>
            {last >= start && to !== last && <Button onClick={() => change({ to: last })}>{formatDate(last)}</Button>}
            {to < todayISO() && <Button onClick={() => change({ to: todayISO() })}>Aujourd'hui</Button>}
            <Button icon={<Printer size={14} />} onClick={() => window.open(`/ledger/statements/print?to=${to}`, "_blank")}>Imprimer</Button>
            <ExportButtons from={`${to.slice(0, 4)}-01-01`} to={to} />
          </>
        }>
        <Tabs<Tab> value={tab} onChange={(t) => change({ tab: t })} tabs={TABS} />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "tax" ? <TaxResultTab year={to.slice(0, 4)} /> : loadFailed(q) ? <LoadError query={q} /> : !s ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <div className="mx-auto max-w-[1180px] p-6">
            <div className="mb-5 flex items-start justify-between gap-6">
              <p className="max-w-[760px] text-[13.5px] leading-relaxed">{tab === "sheet" ? <SheetWords s={s} /> : tab === "income" ? <IncomeWords s={s} /> : <CashWords s={s} />}</p>
              {s.provisional && <Badge tone="warn">Provisoire : des mois ne sont pas validés</Badge>}
            </div>
            {s.gap !== 0 && <p role="alert" className="mb-4 text-[12.5px] text-danger">L'actif et le passif diffèrent de {formatAmount(s.gap)} DT. Signalez-le à votre support : cela ne doit pas arriver.</p>}
            {!opened && tab !== "income" && to.slice(0, 4) === start.slice(0, 4) && <p className="mb-4 text-[12.5px] text-warn">Les soldes de départ ne sont pas enregistrés : ces chiffres sont incomplets. <Link to="/ledger/closing?tab=opening" className="font-medium underline underline-offset-2">Les reprendre</Link></p>}
            {tab === "sheet" ? <div className="grid grid-cols-2 items-start gap-5"><StatementTable {...lines} s={s} part="assets" title="Actif : ce que l'entreprise possède" /><StatementTable {...lines} s={s} part="liabilities" title="Passif : d'où vient l'argent" /></div>
              : <div className="mx-auto max-w-[760px]">{tab === "income" ? <StatementTable {...lines} s={s} part="income" title="Produits et charges" /> : <StatementTable {...lines} s={s} part="cash" title="D'où vient l'argent, où il est allé" />}</div>}
            <p className="mt-4 text-[12px] text-fg-subtle">Cliquez sur une ligne pour voir les comptes qui la composent. Entre parenthèses : un montant en moins.</p>
          </div>
        )}
      </div>
    </div>
  );
}

const pick = (rows: StatementRow[], key: string) => rows.find((r) => r.key === key)?.amount ?? 0;
const B = ({ n }: { n: number }) => <b className="whitespace-nowrap font-semibold tnum">{formatAmount(n)} DT</b>;
/** The same page in two sentences, for who doesn't read a balance sheet. */
function SheetWords({ s }: { s: StatementsView }) {
  const [assets, equity] = [pick(s.assets, "total"), pick(s.liabilities, "totalEquity")];
  const debts = assets - equity;
  return <>L'entreprise possède <B n={assets} /> et doit <B n={debts} /> aux banques, aux fournisseurs, à l'État et aux autres. {equity >= 0 ? <>Il reste <B n={equity} /> aux propriétaires.</> : <>Elle doit <B n={-equity} /> de plus que ce qu'elle possède.</>}</>;
}
function IncomeWords({ s }: { s: StatementsView }) {
  const income = pick(s.income, "totalIncome");
  return <>Depuis le 1er janvier, l'activité a rapporté <B n={income} />. Une fois les charges déduites, il {s.result >= 0 ? "reste un bénéfice" : "manque"} {s.result >= 0 && "de "}<B n={Math.abs(s.result)} />{s.result < 0 && " : c'est une perte"}.{income > 0 && s.result > 0 && ` Sur 100 DT vendus, ${formatAmount(Math.round((s.result / income) * 100_000))} DT sont gagnés.`}</>;
}

/** Why the profit is not in the bank. */
function CashWords({ s }: { s: StatementsView }) {
  const at = (key: string) => pick(s.cash, key);
  const change = at("change");
  const moves = [["l'activité", "totalOperating"], ["les investissements", "totalInvesting"], ["le financement", "totalFinancing"]].filter(([, k]) => at(k!));
  return <>Depuis le 1er janvier, l'argent en caisse et en banque est passé de <B n={at("opening")} /> à <B n={at("closing")} /> : {change === 0 ? "rien n'a bougé" : <>{change > 0 ? "en plus, " : "en moins, "}<B n={Math.abs(change)} /></>}.{moves.length > 0 && <> {moves.map(([label, k], i) => <span key={k}>{i === 0 ? label![0]!.toUpperCase() + label!.slice(1) : label} {at(k!) > 0 ? (label!.startsWith("les") ? "ont apporté" : "a apporté") : label!.startsWith("les") ? "ont coûté" : "a coûté"} <B n={Math.abs(at(k!))} />{i < moves.length - 1 ? ", " : "."}</span>)}</>}</>;
}

export function StatementTable({ s, part, title, print, open = null, onOpen: setOpen = () => {} }: { s: StatementsView; part: StatementPart; title: string; print?: boolean; open?: string | null; onOpen?: (line: string | null) => void }) {
  const year = s.to.slice(0, 4);
  const rows = statementRows(s, part);
  const split = part === "assets" && print;
  const line = print ? "border-b border-neutral-200 py-[3px]" : "border-b border-border/70 py-1.5";
  const amount = `${line} pl-3 text-right tnum whitespace-nowrap`;
  return (
    <section className={print ? undefined : "rounded-lg border border-border bg-panel px-4 py-3 shadow-soft"}>
      <table className={cn("w-full", print ? "text-[10.5px]" : "text-[12.5px]")}>
        <thead><tr className="text-left align-bottom"><th className={cn(line, "font-semibold")}>{title}</th>{split && <><th className={cn(amount, "font-medium")}>Brut</th><th className={cn(amount, "font-medium")}>Amort. et prov.</th></>}<th className={cn(amount, "w-[112px] font-medium")}>{year}</th>{s.previousYear && <th className={cn(amount, "w-[112px] font-medium")}>{s.previousYear}</th>}</tr></thead>
        <tbody>
          {rows.map((r) => {
            const detail = !print && r.accounts.length > 0;
            return (
              <Fragment key={r.key}>
                <tr className={cn(r.bold && "font-semibold", detail && "cursor-pointer hover:bg-hover")} onClick={detail ? () => setOpen(open === r.key ? null : r.key) : undefined}>
                  <td className={cn(line, r.kind === "title" && "pt-3", r.kind === "line" && "pl-3")}>
                    {detail ? <button type="button" aria-expanded={open === r.key} className="flex items-center gap-1 text-left"><ChevronRight size={12} className={cn("shrink-0 text-fg-subtle transition-transform", open === r.key && "rotate-90")} />{r.label}</button> : r.label}
                  </td>
                  {split && <><td className={amount}>{r.kind === "title" ? "" : signed(r.gross)}</td><td className={amount}>{r.kind === "title" || !r.less ? "" : signed(r.less)}</td></>}
                  <td className={amount}>{r.kind === "title" ? "" : signed(r.amount)}</td>
                  {s.previousYear && <td className={cn(amount, !print && "text-fg-muted")}>{r.kind === "title" ? "" : signed(r.previous)}</td>}
                </tr>
                {open === r.key && r.accounts.map((a) => <tr key={a.account} className="text-[12px] text-fg-muted"><td className="border-b border-border/40 py-1 pl-8"><AccountCode code={a.account} days={{ from: `${year}-01-01`, to: s.to }} /> {a.label}</td><td className="border-b border-border/40 py-1 pl-3 text-right tnum">{signed(a.amount)}</td>{s.previousYear && <td className="border-b border-border/40" />}</tr>)}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function PrintStatements() {
  const [params] = useSearchParams();
  const asked = params.get("to") ?? "";
  const to = DAY.test(asked) ? asked : todayISO();
  const { me } = useAuth();
  const q = useStatements(to);
  const s = q.data;
  const taxQuery = useTaxResult(to.slice(0, 4));
  // a whole year only: the tax is not counted on a part of it
  const tax = to.endsWith("-12-31") && taxQuery.data?.saved ? taxQuery.data : null;
  const ready = !!s && !!me && !taxQuery.isPending;
  useEffect(() => {
    if (!ready) return;
    document.title = `États financiers ${to}`;
    const t = setTimeout(() => window.print(), 300);
    return () => clearTimeout(t);
  }, [ready, to]);
  if (loadFailed(q)) return <LoadError query={q} />;
  if (!s || !me) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const c = me.company;
  const head = (title: string) => (
    <div className="mb-5 flex items-start justify-between gap-8">
      <div><div className="text-[16px] font-bold tracking-tight">{c.legalName || c.name}</div>{c.matriculeFiscal && <div>MF : {c.matriculeFiscal}</div>}</div>
      <div className="text-right"><div className="text-[16px] font-semibold">{title}</div><div className="mt-1">{title === "Bilan" ? "Arrêté" : "Du 1er janvier"} au {formatDate(to)}{s.provisional ? " · provisoire" : ""}</div><div>Montants en dinars</div></div>
    </div>
  );
  const page = "mx-auto my-6 min-h-[297mm] w-[210mm] bg-white p-[14mm] text-[10.5px] leading-snug text-black shadow-pop print:m-0 print:min-h-0 print:w-auto print:p-0 print:shadow-none";
  return (
    <div className="h-full overflow-auto bg-muted print:h-auto print:overflow-visible print:bg-white">
      <div className="no-print sticky top-0 flex items-center justify-center gap-3 border-b border-border bg-panel py-2 text-[12.5px]">
        <button className="rounded-md bg-accent px-3 py-1.5 text-accent-fg" onClick={() => window.print()}>Imprimer</button>
        <button className="rounded-md border border-border px-3 py-1.5" onClick={() => window.close()}>Fermer</button>
      </div>
      <div className={cn(page, "print:break-after-page")}>{head("Bilan")}<StatementTable s={s} part="assets" title="Actifs" print /><div className="h-6" /><StatementTable s={s} part="liabilities" title="Capitaux propres et passifs" print /></div>
      <div className={cn(page, "print:break-after-page")}>{head("État de résultat")}<StatementTable s={s} part="income" title="" print /></div>
      <div className={cn(page, tax && "print:break-after-page")}>{head("État des flux de trésorerie")}<StatementTable s={s} part="cash" title="" print /></div>
      {tax && <div className={page}>{head("Détermination du résultat fiscal")}<PrintTaxResult view={tax} /></div>}
    </div>
  );
}
