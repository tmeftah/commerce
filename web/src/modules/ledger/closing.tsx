import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Check, FileUp, LockKeyhole, LockKeyholeOpen, Plus, X } from "lucide-react";
import { CUTOFFS, formatAmount, nearestAccount, operationDef, periodLabel, readTrialBalance, type OperationId, type DeclarationInBooks, type DeclarationMonth, type DeclarationStatus } from "@app/shared";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toastRefusal, useForm, useSave } from "@/lib/form";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { AmountInput } from "@/components/ui/input";
import { Badge, Card, PageHeader, Tabs } from "@/components/ui/misc";
import { FileFormatError, readImportFile } from "@/modules/products/import-file";
import { LEDGER, LEDGER_SETTINGS, REFRESH, RIGHTS, useAccounts, useLedgerSettings, useMonths, useOpening, useParties, useYear, type OpeningView, type YearView } from "./api";
import { DeclarationPayment } from "./declaration-payment";
import { EntryDialog } from "./entry";
import { MONTH_STATE } from "./home";
import { OperationDialog } from "./operation";
import { AccountPicker, capital, count, ExportButtons, Money, rememberYear, Started, useDefaultYear, YearSelect } from "./ui";

type Tab = "months" | "year" | "opening";
const LOCKED = [...REFRESH, [LEDGER_SETTINGS]];

export const ClosingPage = () => <Started title="Clôture">{(s) => <Closing start={s.startedOn} />}</Started>;

function Closing({ start }: { start: string }) {
  const [params, setParams] = useSearchParams();
  const tab = (["months", "year", "opening"] as const).find((t) => t === params.get("tab")) ?? "months";
  const usual = useDefaultYear();
  const year = /^20\d{2}$/.test(params.get("year") ?? "") ? params.get("year")! : usual;
  const change = (x: { tab?: Tab; year?: string }) => setParams({ tab: x.tab ?? tab, year: x.year ?? year }, { replace: true });
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Clôture" subtitle="Valider les mois terminés, puis l'exercice" actions={tab !== "opening" && <><YearSelect value={year} onChange={(y) => change({ year: y })} start={start} />{tab === "year" && <ExportButtons from={`${year}-01-01`} to={`${year}-12-31`} />}</>}>
        <Tabs<Tab> value={tab} onChange={(t) => change({ tab: t })} tabs={[{ value: "months", label: "Mois" }, { value: "year", label: "Fin d'exercice" }, { value: "opening", label: "Soldes de départ" }]} />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto"><div className={cn("mx-auto p-6", tab === "months" ? "max-w-[1040px]" : "max-w-[860px]")}>{tab === "months" ? <Months year={year} /> : tab === "year" ? <Year key={year} year={year} /> : <Opening />}</div></div>
    </div>
  );
}

const Loading = ({ q }: { q: Parameters<typeof LoadError>[0]["query"] }) => (loadFailed(q) ? <LoadError query={q} /> : <div className="flex justify-center py-16"><Spinner /></div>);

/* ───────────────────────────── months ───────────────────────────── */

function Months({ year }: { year: string }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const q = useMonths(year);
  const validate = useSave((p: string) => api.post<{ validated: number }>(`${LEDGER}/closing/months/${p}/validate`), { once: true, invalidate: LOCKED, success: (r) => (r.validated > 1 ? `${r.validated} écritures validées` : `${r.validated} écriture validée`) });
  const navigate = useNavigate();
  const reopen = useSave((x: { period: string; reason: string }) => api.post(`${LEDGER}/closing/months/${x.period}/reopen`, { reason: x.reason }), { once: true, invalidate: LOCKED, success: "Mois rouvert" });
  if (!q.data) return <Loading q={q} />;
  const { months, startedOn, declarations, openingDone } = q.data;
  /** This month and the open ones before it. */
  const ask = async (m: (typeof months)[number]) => {
    const part = months.filter((x) => x.state === "open" && x.period >= startedOn.slice(0, 7) && x.period <= m.period);
    const [n, reviews] = [part.reduce((s, x) => s + x.entries, 0), part.reduce((s, x) => s + x.reviews, 0)];
    const answer = await confirm({
      title: part.length > 1 ? `Valider de ${periodLabel(part[0].period)} à ${periodLabel(m.period)} ?` : `Valider ${periodLabel(m.period)} ?`, confirmLabel: "Valider",
      message: <>
        {n > 1 ? `${n} écritures seront numérotées et ne changeront plus.` : n ? "Une écriture sera numérotée et ne changera plus." : "Aucune écriture : le mois sera seulement fermé."}
        {reviews > 0 && <> <b className="text-warn">{count(reviews, "reste", "restent")} à confirmer</b> : leur compte ne pourra plus être changé.</>}
        {!openingDone && <b className="mt-2 block text-warn">Les soldes de départ ne sont pas enregistrés. Après la validation, ils ne pourront plus l'être.</b>}
      </>,
      ...(!openingDone && { danger: true, other: { label: "Ouvrir les soldes de départ" } }),
    });
    if (answer === "other") navigate("/ledger/closing?tab=opening");
    else if (answer !== false) validate.mutate(m.period);
  };
  const next = months.find((m) => m.state === "open" && m.period >= startedOn.slice(0, 7));
  const last = [...months].reverse().find((m) => m.state === "validated");
  const cell = "border-b border-border/70 px-4 py-2.5";
  return (
    <>
      <p className="mb-4 text-[13px] leading-relaxed text-fg-muted">Valider un mois donne leur numéro définitif à ses écritures et les protège. Si un document change ensuite, l'application inscrit la correction dans le premier mois ouvert.</p>
      <div className="rounded-lg border border-border bg-panel shadow-soft">
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-[11px] uppercase tracking-[0.04em] text-fg-subtle">{["Mois", "Écritures", "Produits", "Charges", ...(declarations ? ["Déclaration"] : []), ""].map((h, i) => <th key={i} className={cn(cell, "font-medium", i > 0 && i < 4 && "text-right")}>{h}</th>)}</tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.period} className={cn(m.state === "future" && "text-fg-subtle")}>
                <td className={cn(cell, "font-medium")}><Link className="underline-offset-2 hover:underline" to={`/ledger/entries?from=${m.period}-01&to=${m.period}-${new Date(Number(year), Number(m.period.slice(5)), 0).getDate()}`}>{capital(m.name)}</Link></td>
                <td className={cn(cell, "text-right tnum")}>{m.entries || "—"}</td>
                <td className={cn(cell, "text-right")}><Money value={m.income} /></td>
                <td className={cn(cell, "text-right")}><Money value={m.charges} /></td>
                {declarations && <td className={cn(cell, "py-1.5")}><Declared d={declarations.find((d) => d.period === m.period)} /></td>}
                <td className={cell}>
                  <span className="flex h-7 items-center justify-end gap-2">
                    {m.reviews > 0 && m.state !== "validated" && <Link to={`/ledger/entries?review=1&from=${year}-01-01&to=${year}-12-31`}><Badge tone="warn">{m.reviews} à confirmer</Badge></Link>}
                    {m === next && can(RIGHTS.close) ? <Button size="sm" variant="primary" icon={<LockKeyhole size={13} />} loading={validate.isPending} onClick={() => void ask(m)}>Valider</Button>
                      : m.state === "open" && next && m.period > next.period && can(RIGHTS.close) ? <Button size="sm" variant="ghost" disabled={validate.isPending} title={`Valide aussi les mois d'avant, depuis ${periodLabel(next.period)}`} onClick={() => void ask(m)}>Valider jusqu'ici</Button>
                      : m === last && can(RIGHTS.reopen) ? <Button size="sm" variant="ghost" icon={<LockKeyholeOpen size={13} />} onClick={async () => { const reason = await confirm({ title: `Rouvrir ${periodLabel(m.period)} ?`, message: "Ses écritures perdent leur numéro. Ne le faites pas si les livres ou les états ont déjà été remis à quelqu'un.", danger: true, confirmLabel: "Rouvrir", prompt: { label: "Motif", required: true } }); if (reason) reopen.mutate({ period: m.period, reason }); }}>Rouvrir</Button> : null}
                    <Badge tone={m.state === "validated" ? "ok" : "neutral"}>{m.period < startedOn.slice(0, 7) ? "avant le départ" : MONTH_STATE[m.state]}</Badge>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const DECLARED: Record<DeclarationStatus, string> = { filed: "Déposée", running: "En cours", due: "À déposer", late: "Non déposée" };
/** Where the tax declaration of the month stands, and its payment: no need to go and look. */
function Declared({ d }: { d: (DeclarationMonth & { books: DeclarationInBooks | null }) | undefined }) {
  const mayOpen = useMayOpen();
  if (!d) return <span className="text-fg-subtle">—</span>;
  const url = `/accounting/declarations/${d.period}`;
  const label = <Badge tone={d.state === "late" ? "danger" : d.state === "due" ? "warn" : d.state === "filed" ? "ok" : "neutral"}>{DECLARED[d.state]}</Badge>;
  return (
    <span className="flex min-h-7 items-center gap-2 whitespace-nowrap">
      {mayOpen(url) ? <Link to={url} title={`${formatAmount(d.total)} DT${d.filedOn ? `, déposée le ${formatDate(d.filedOn)}` : `, à déposer avant le ${formatDate(d.deadline)}`}`}>{label}</Link> : label}
      {d.books && <DeclarationPayment period={d.period} books={d.books} compact />}
    </span>
  );
}

/* ───────────────────────────── the year ───────────────────────────── */

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-4 px-4 py-4">
      <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border text-[12px] font-medium", done ? "border-transparent bg-accent text-accent-fg" : "border-border-strong text-fg-muted")}>{done ? <Check size={13} /> : n}</span>
      <div className="min-w-0 flex-1"><h3 className="text-[13.5px] font-medium">{title}</h3><div className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">{children}</div></div>
    </li>
  );
}

function Year({ year }: { year: string }) {
  const q = useYear(year);
  return q.data ? <YearSteps y={q.data} /> : <Loading q={q} />;
}
function YearSteps({ y }: { y: YearView }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const edit = can(RIGHTS.close) && !y.closed;
  // until something is typed, the fields follow the figures: the stock and the depreciation change the tax
  const [typed, setTyped] = useState<{ stock?: number | null; tax?: number | null }>({});
  const stock = typed.stock === undefined ? y.stock.booked ?? y.stock.proposed : typed.stock;
  const tax = typed.tax === undefined ? y.tax.booked ?? y.tax.estimate : typed.tax;
  const put = useSave((x: { step: "cutoff" | "stock" | "depreciation" | "tax"; amount?: number; remove?: boolean }) => api.put<YearView>(`${LEDGER}/closing/years/${y.year}/${x.step}`, { amount: x.amount, remove: x.remove }), { once: true, invalidate: REFRESH, success: "C'est enregistré", onSuccess: () => setTyped({}) });
  const close = useSave(() => api.post(`${LEDGER}/closing/years/${y.year}/close`), { once: true, invalidate: LOCKED, success: `L'exercice ${y.year} est clôturé`, onSuccess: () => rememberYear(null) });
  const mayOpen = useMayOpen();
  const points = y.checks.length;
  const row = "mt-2.5 flex items-center gap-2";
  const undo = (step: "cutoff" | "stock" | "depreciation" | "tax") => edit && <Button variant="ghost" onClick={() => put.mutate({ step, remove: true })}>Retirer</Button>;
  return (
    <>
      {y.closed ? <p className="mb-4 flex items-center gap-2 text-[13px]"><LockKeyhole size={14} className="text-ok" />L'exercice {y.year} est clôturé, avec {y.result < 0 ? "une perte" : "un bénéfice"} de {formatAmount(Math.abs(y.result))} DT. Ses soldes sont repris au 1er janvier {Number(y.year) + 1}.</p>
        : <p className="mb-4 text-[13px] leading-relaxed text-fg-muted">{y.over ? "Six étapes, dans l'ordre. Chacune se refait tant que l'exercice n'est pas clôturé." : `L'année ${y.year} n'est pas terminée : vous pouvez préparer ces étapes, la clôture viendra en janvier.`}</p>}
      <ol className="divide-y divide-border rounded-lg border border-border bg-panel shadow-soft">
        <Step n={1} title="Vérifier" done={!points}>
          {points ? <>
            {points > 1 ? `${points} points peuvent fausser` : "Un point peut fausser"} le résultat ou le bilan.
            <ul className="mt-2 flex flex-col gap-1.5">{y.checks.map((c) => <li key={c.id} className="flex items-baseline justify-between gap-4"><span className="text-warn">{c.text}</span>{mayOpen(c.url) && <Link to={c.url} className="shrink-0 text-fg underline underline-offset-2">Ouvrir</Link>}</li>)}</ul>
          </> : "Soldes de départ, relevés de banque, caisse, déclarations : rien ne manque."}
        </Step>
        <Step n={2} title="Rattacher à l'année" done={y.cutoff.booked != null || (!y.cutoff.proposed && !y.cutoff.received)}>
          <Cutoff y={y} edit={edit}>
            {edit && (y.cutoff.proposed !== 0 || y.cutoff.received > 0 || y.cutoff.booked != null) && <div className={row}><Button variant={y.cutoff.booked == null ? "primary" : "secondary"} disabled={y.cutoff.booked === y.cutoff.proposed} loading={put.isPending} onClick={() => put.mutate({ step: "cutoff" })}>Enregistrer le rattachement</Button>{y.cutoff.booked != null && undo("cutoff")}</div>}
          </Cutoff>
        </Step>
        <Step n={3} title="Compter le stock" done={y.stock.booked != null}>
          Au départ de l'année : <span className="tnum">{formatAmount(y.stock.before)}</span> DT. L'application évalue le stock du 31 décembre à <span className="tnum text-fg">{formatAmount(y.stock.proposed)}</span> DT, au coût moyen. Remplacez par la valeur de votre inventaire si elle diffère.
          {edit && <div className={row}><div className="w-[180px]"><AmountInput aria-label="Valeur du stock" value={stock} suffix="DT" onValue={(n) => setTyped((t) => ({ ...t, stock: n }))} /></div><Button variant={y.stock.booked == null ? "primary" : "secondary"} disabled={stock == null || stock === y.stock.booked} loading={put.isPending} onClick={() => put.mutate({ step: "stock", amount: stock ?? 0 })}>Enregistrer le stock</Button>{y.stock.booked != null && undo("stock")}</div>}
        </Step>
        <Step n={4} title="Amortir les immobilisations" done={y.depreciation.booked != null || !y.depreciation.assets}>
          {y.depreciation.assets ? <>{y.depreciation.assets} bien{y.depreciation.assets > 1 ? "s" : ""} : <span className="tnum text-fg">{formatAmount(y.depreciation.proposed)}</span> DT de charge pour l'année.{y.depreciation.booked != null && y.depreciation.booked !== y.depreciation.proposed && <span className="text-warn"> Enregistré : {formatAmount(y.depreciation.booked)}. La liste a changé depuis.</span>}</> : "Aucun bien à amortir cette année."} <Link to="/ledger/assets" className="text-fg underline underline-offset-2">Voir la liste</Link>
          {edit && y.depreciation.assets > 0 && <div className={row}><Button variant={y.depreciation.booked == null ? "primary" : "secondary"} disabled={y.depreciation.booked === y.depreciation.proposed} loading={put.isPending} onClick={() => put.mutate({ step: "depreciation" })}>Enregistrer les amortissements</Button>{y.depreciation.booked != null && undo("depreciation")}</div>}
        </Step>
        <Step n={5} title="Compter l'impôt sur les bénéfices" done={y.tax.booked != null}>
          {y.tax.profit < 0 ? "Perte" : "Bénéfice"} avant impôt : <span className="tnum text-fg">{formatAmount(Math.abs(y.tax.profit))}</span> DT. {y.tax.loss > 0 ? <>Déficit fiscal : <span className="tnum text-fg">{formatAmount(y.tax.loss)}</span></> : <>Résultat imposable : <span className="tnum text-fg">{formatAmount(y.tax.taxable)}</span></>} DT (<Link to={`/ledger/statements?tab=tax&to=${y.year}-12-31`} className="text-fg underline underline-offset-2">voir et compléter le calcul</Link>). Impôt estimé : <span className="tnum text-fg">{formatAmount(y.tax.estimate)}</span> DT{y.tax.minimum && ", c'est l'impôt minimum"}, dont {formatAmount(y.tax.solidarity)} de contribution sociale de solidarité. Faites-le confirmer par votre expert-comptable.
          {!y.closed && y.tax.booked != null && y.tax.booked !== y.tax.estimate && <span className="block text-warn">Enregistré : {formatAmount(y.tax.booked)}. L'estimation d'aujourd'hui est différente : vérifiez si le résultat a changé depuis.</span>}
          {edit && <div className={row}><div className="w-[180px]"><AmountInput aria-label="Impôt de l'année" value={tax} suffix="DT" onValue={(n) => setTyped((t) => ({ ...t, tax: n }))} /></div><Button variant={y.tax.booked == null ? "primary" : "secondary"} disabled={tax == null || tax === y.tax.booked} loading={put.isPending} onClick={() => put.mutate({ step: "tax", amount: tax ?? 0 })}>Enregistrer l'impôt</Button>{y.tax.booked != null && undo("tax")}</div>}
        </Step>
        <Step n={6} title="Clôturer l'exercice" done={y.closed}>
          Résultat : <span className={cn("font-medium tnum", y.result < 0 ? "text-danger" : "text-fg")}>{formatAmount(y.result)}</span> DT. <Link to={`/ledger/statements?to=${y.year}-12-31`} className="text-fg underline underline-offset-2">Relire le bilan et le résultat</Link> avant de clôturer.
          {edit && y.over && <div className={row}><Button variant={points ? "secondary" : "primary"} icon={<LockKeyhole size={14} />} loading={close.isPending} onClick={async () => {
            const missing = [(y.cutoff.proposed !== 0 || y.cutoff.received > 0) && y.cutoff.booked == null && "le rattachement", y.stock.booked == null && "le stock", y.depreciation.assets > 0 && y.depreciation.booked == null && "les amortissements", y.tax.booked == null && "l'impôt"].filter(Boolean).join(", ");
            if (await confirm({ title: `Clôturer l'exercice ${y.year} ?`, message: <>Les douze mois seront validés et les soldes repris au 1er janvier {Number(y.year) + 1}. Seul un administrateur pourra revenir en arrière.{missing && <b className="mt-2 block text-warn">Pas encore enregistré : {missing}.</b>}{y.checks.length > 0 && <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-warn">{y.checks.map((c) => <li key={c.id}>{c.text}</li>)}</ul>}</>, danger: true, confirmLabel: "Clôturer" })) close.mutate(undefined);
          }}>{points ? `Clôturer ${y.year} malgré ${count(points, "point")}` : `Clôturer ${y.year}`}</Button></div>}
        </Step>
      </ol>
    </>
  );
}

/** Delivered, received, paid in advance: what the invoices alone would put in the wrong year. */
function Cutoff({ y, edit, children }: { y: YearView; edit: boolean; children: ReactNode }) {
  const settings = useLedgerSettings().data;
  const { can } = useAuth();
  const [operation, setOperation] = useState<OperationId | null>(null);
  const [entry, setEntry] = useState<number | null>(null);
  const c = y.cutoff;
  const found = [
    c.received > 0 && ["Reçu de vos fournisseurs, pas encore facturé", -c.received], c.late > 0 && [`Factures de ${y.year} arrivées après l'année`, -c.late], c.delivered > 0 && ["Livré à vos clients, pas encore facturé", c.delivered],
  ].filter(Boolean) as [string, number][];
  return (
    <>
      Une dépense ou une vente compte l'année où elle a lieu, même si sa facture vient après. Montants hors taxes ; l'écriture contraire se fait toute seule au 1er janvier.
      {found.length > 0 ? <ul className="mt-2 flex max-w-[480px] flex-col gap-1">{found.map(([label, n]) => <li key={label} className="flex justify-between gap-4"><span>{label}</span><span className="text-fg tnum">{n > 0 ? "+" : "−"}{formatAmount(Math.abs(n))}</span></li>)}</ul> : <span className="mt-1 block">D'après vos bons et factures, rien à rattacher.</span>}
      {c.booked != null && c.booked !== c.proposed && <span className="mt-1 block text-warn">Enregistré : {formatAmount(c.booked)}. Des documents ont changé depuis.</span>}
      {children}
      {c.typed.length > 0 && <ul className="mt-2 flex max-w-[480px] flex-col gap-1">{c.typed.map((t) => <li key={t.id} className="flex justify-between gap-4"><button type="button" className="text-left text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg" onClick={() => setEntry(t.id)}>{t.label}</button><span className="tnum">{formatAmount(t.amount)}</span></li>)}</ul>}
      {edit && can(RIGHTS.edit) && <div className="mt-2.5 flex flex-wrap items-center gap-1.5"><span className="mr-1">Ajouter à la main :</span>{CUTOFFS.map((id) => <Button key={id} size="sm" title={operationDef(id)!.hint} onClick={() => setOperation(id)}>{operationDef(id)!.label}</Button>)}</div>}
      {operation && settings && <OperationDialog id={operation} initial={{ date: `${y.year}-12-31` }} settings={settings} onClose={() => setOperation(null)} />}
      {entry && <EntryDialog id={entry} onClose={() => setEntry(null)} />}
    </>
  );
}

/* ───────────────────────────── opening balances ───────────────────────────── */

interface Line { key: number; account: string | null; partyKind: "customer" | "supplier" | null; partyId: number | null; debit: number | null; credit: number | null; note?: string }
let keys = 0;
const toLine = (l: OpeningView["known"][number]): Line => ({ key: ++keys, account: l.account, partyKind: l.partyKind ?? null, partyId: l.partyId ?? null, debit: l.debit || null, credit: l.credit || null });

function Opening() {
  const q = useOpening();
  const accounts = useAccounts();
  const settings = useLedgerSettings().data;
  return q.data && accounts.data && settings ? <OpeningEditor key={JSON.stringify([q.data.saved, q.data.none])} o={q.data} codes={new Set(accounts.data.map((a) => a.code))} suspense={settings.accounts.suspense} /> : <Loading q={loadFailed(accounts) ? accounts : q} />;
}
function OpeningEditor({ o, codes, suspense }: { o: OpeningView; codes: Set<string>; suspense: string }) {
  const { can } = useAuth();
  const edit = can(RIGHTS.close) && !o.locked;
  const f = useForm({ lines: (o.saved.length ? o.saved : o.known).map(toLine) });
  const { lines } = f.values;
  const setLines = (l: Line[]) => f.set("lines", l);
  const [notes, setNotes] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const parties = useParties(lines.some((l) => l.partyId)).data;
  const [debit, credit] = [lines.reduce((n, l) => n + (l.debit ?? 0), 0), lines.reduce((n, l) => n + (l.credit ?? 0), 0)];
  const gap = debit - credit;
  const knownTotals = useMemo(() => { const m = new Map<string, number>(); for (const l of o.known) m.set(l.account, (m.get(l.account) ?? 0) + l.debit - l.credit); return m; }, [o]);
  const save = useSave(() => api.put<OpeningView>(`${LEDGER}/closing/opening`, { lines: lines.filter((l) => l.account && (l.debit || l.credit)).map((l) => ({ account: l.account, partyKind: l.partyKind, partyId: l.partyId, label: null, debit: l.debit ?? 0, credit: l.credit ?? 0 })) }), { form: f, invalidate: REFRESH, success: "Soldes de départ enregistrés" });

  /** What the application knows in detail (each customer, each supplier) stays; the rest comes from the file. */
  const nothing = useSave(() => api.put<OpeningView>(`${LEDGER}/closing/opening`, { lines: [] }), { once: true, invalidate: REFRESH, success: "Noté : rien à reprendre" });
  const read = async (file: File | undefined) => {
    if (!file) return;
    try {
      const best = (await readImportFile(file)).map((s) => readTrialBalance(s.rows)).sort((a, b) => b.lines.length - a.lines.length)[0];
      if (!best || best.error) return toastRefusal("Balance illisible", best?.error);
      const totals = new Map<string, number>();
      const unknown: string[] = [];
      for (const l of best.lines) {
        const code = nearestAccount(l.code, (c) => codes.has(c));
        if (!code) unknown.push(`${l.code} ${l.label} (${formatAmount(l.debit - l.credit)})`);
        else totals.set(code, (totals.get(code) ?? 0) + l.debit - l.credit);
      }
      const out = [...knownTotals].filter(([c, n]) => totals.has(c) && totals.get(c) !== n).map(([c, n]) => `Compte ${c} : ${formatAmount(totals.get(c)!)} dans le fichier, ${formatAmount(n)} d'après vos documents. Le détail de l'application est gardé.`);
      if (unknown.length) out.push(`Comptes sans équivalent ici, à ajouter à la main : ${unknown.join(", ")}.`);
      const kept = o.known.map(toLine);
      const read = [...totals].filter(([c, n]) => n && !knownTotals.has(c)).map(([account, n]) => toLine({ account, debit: Math.max(0, n), credit: Math.max(0, -n) }));
      setLines([...kept, ...read].sort((a, b) => a.account!.localeCompare(b.account!)));
      setNotes([`${best.lines.length} comptes lus dans ${file.name}.`, ...out]);
    } catch (e) {
      toastRefusal("Balance illisible", e instanceof FileFormatError ? e.message : errorMessage(e));
    }
  };
  const change = (key: number, patch: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const error = f.errors.lines ?? f.errors.account;
  return (
    <>
      <p className="text-[13px] leading-relaxed text-fg-muted">Ce que l'entreprise possédait et devait le {formatDate(o.startedOn)} au matin. Demandez la balance de clôture de l'année d'avant à votre expert-comptable, ou exportez-la de votre ancien logiciel (Ciel, Sage…) en Excel ou CSV. {o.saved.length === 0 && o.known.length > 0 && "Les lignes déjà remplies viennent de vos documents."}</p>
      {o.locked && <p className="mt-2 text-[12.5px] text-warn">Des mois sont validés : ces soldes ne changent plus.</p>}
      {o.none && <p className="mt-2 flex items-center gap-2 text-[12.5px]"><Check size={13} className="text-ok" />Société neuve : rien à reprendre. Vous pouvez encore ajouter des soldes tant qu'aucun mois n'est validé.</p>}
      {edit && <div className="mt-4 flex gap-2"><Button icon={<FileUp size={14} />} onClick={() => picker.current?.click()}>Importer une balance</Button>{!o.saved.length && !o.known.length && !o.none && !lines.length && <Button loading={nothing.isPending} onClick={() => nothing.mutate(undefined)}>Société neuve, rien à reprendre</Button>}<input ref={picker} type="file" accept=".csv,.txt,.xlsx" className="hidden" aria-label="Balance de l'ancien logiciel" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ""; }} /></div>}
      {notes.length > 0 && <ul className="mt-3 flex flex-col gap-1 rounded-md border border-border bg-panel px-4 py-3 text-[12.5px]">{notes.map((n, i) => <li key={i} className={i ? "text-warn" : undefined}>{n}</li>)}</ul>}
      <Card className="mt-4">
        <div className="grid grid-cols-[minmax(0,1fr)_140px_140px_24px] items-center gap-2">
          {["Compte", "Débit (possède)", "Crédit (doit)"].map((h, i) => <span key={h} className={cn("text-[11px] font-medium text-fg-subtle", i && "text-right")}>{h}</span>)}<span />
          {lines.map((l, i) => {
            const party = l.partyId && l.partyKind ? parties?.[l.partyKind].find((p) => p.id === l.partyId)?.name ?? "…" : null;
            return (
              <div key={l.key} className="contents">
                {party ? <span className="flex items-center gap-2 px-2.5 text-[13px]"><span className="font-mono text-[12px] text-fg-muted">{l.account}</span>{party}</span> : <AccountPicker value={l.account} only={/^[1-5]/} disabled={!edit} onChange={(account) => change(l.key, { account })} />}
                <AmountInput aria-label={`Débit, ligne ${i + 1}`} disabled={!edit} value={l.debit} onValue={(n) => change(l.key, { debit: n, ...(n && { credit: null }) })} />
                <AmountInput aria-label={`Crédit, ligne ${i + 1}`} disabled={!edit} value={l.credit} onValue={(n) => change(l.key, { credit: n, ...(n && { debit: null }) })} />
                {edit ? <button type="button" tabIndex={-1} aria-label={`Retirer la ligne ${i + 1}`} className="flex h-8 items-center justify-center text-fg-subtle hover:text-fg" onClick={() => setLines(lines.filter((x) => x !== l))}><X size={14} /></button> : <span />}
              </div>
            );
          })}
          <span className="pt-2 text-[12.5px] font-medium text-fg-muted">Total</span><span className="pt-2 pr-2.5 text-right text-[12.5px] font-medium tnum">{formatAmount(debit)}</span><span className="pt-2 pr-2.5 text-right text-[12.5px] font-medium tnum">{formatAmount(credit)}</span><span />
        </div>
        {edit && <Button size="sm" variant="ghost" className="mt-2" icon={<Plus size={13} />} onClick={() => setLines([...lines, { key: ++keys, account: null, partyKind: null, partyId: null, debit: null, credit: null }])}>Ajouter une ligne</Button>}
      </Card>
      {error && <p role="alert" className="mt-3 text-[12.5px] text-danger">{error}</p>}
      {edit && (
        <div className="mt-4 flex items-center gap-3">
          <Button variant="primary" disabled={!!gap || !lines.length || (!f.dirty && o.saved.length > 0)} loading={save.isPending} onClick={() => (lines.some((l) => !l.account && (l.debit || l.credit)) ? f.setErrors({ lines: "Une ligne avec un montant n'a pas de compte." }) : save.mutate(undefined))}>Enregistrer les soldes</Button>
          {gap ? <span className="flex items-center gap-2 text-[12.5px] text-warn">Il manque {formatAmount(Math.abs(gap))} au {gap > 0 ? "crédit" : "débit"}. Souvent : le capital ou les bénéfices gardés.<Button size="sm" title="À classer plus tard, avec votre expert-comptable" onClick={() => setLines([...lines, toLine({ account: suspense, debit: gap < 0 ? -gap : 0, credit: gap > 0 ? gap : 0 })])}>Mettre en attente</Button></span> : debit > 0 && <span className="text-[12.5px] text-ok">Équilibrés</span>}
        </div>
      )}
    </>
  );
}
