import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowRight, Check, CircleAlert, Info, ListTodo, Scale } from "lucide-react";
import { formatAmount, normalizeSearch, periodEnd, periodLabel, type OperationId, type OperationInput } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Card, PageHeader } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { LEDGER, LEDGER_SETTINGS, REFRESH, RIGHTS, useLedgerSettings, useOverview, type Month, type Overview, type Todo } from "./api";
import { PayDeclarationDialog } from "./declaration-payment";
import { EntryDialog } from "./entry";
import { OPERATION_GROUPS, OperationDialog } from "./operation";
import { accountUrl, thisYear, yearsFrom } from "./ui";

type Running = Extract<Overview, { startedOn: string }>;

export function LedgerHomePage() {
  const q = useOverview();
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Accueil comptable" subtitle={q.data?.startedOn ? `Comptabilité tenue depuis le ${formatDate(q.data.startedOn)}${q.data.lockedUntil ? `, validée jusqu'au ${formatDate(q.data.lockedUntil)}` : ""}` : undefined} />
      <div className="min-h-0 flex-1 overflow-auto">
        {loadFailed(q) ? <LoadError query={q} /> : !q.data ? <div className="flex justify-center py-16"><Spinner /></div> : q.data.startedOn ? <Home o={q.data as Running} /> : <Start first={(q.data as { firstDocument: string | null }).firstDocument} />}
      </div>
    </div>
  );
}

/* ───────────────────────────── the first day ───────────────────────────── */

function Start({ first }: { first: string | null }) {
  const { can } = useAuth();
  const [year, setYear] = useState(thisYear());
  const start = useSave(() => api.post(`${LEDGER}/start`, { year }), { once: true, invalidate: [...REFRESH, [LEDGER_SETTINGS]], success: "La comptabilité est démarrée" });
  const points = [
    ["Les écritures se font toutes seules", "Factures, avoirs, règlements, chèques, traites et déclarations déjà dans l'application deviennent des écritures. Vous corrigez un document ? Son écriture suit."],
    ["Le reste se dit avec des mots", "Loyer, salaires, crédit, apport : vous répondez à deux ou trois questions, l'application choisit les comptes et vous montre l'écriture."],
    ["Vous gardez la main", "Chaque compte se change. Rien n'est définitif tant que vous n'avez pas validé le mois."],
  ];
  return (
    <div className="mx-auto max-w-[640px] px-6 py-10">
      <div className="mb-4 flex size-10 items-center justify-center rounded-lg border border-border bg-panel text-fg-muted"><Scale size={18} /></div>
      <h2 className="text-[18px] font-semibold tracking-[-0.015em]">Tenir la comptabilité ici</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">Journal, grand livre, balance, bilan et état de résultat, selon le plan comptable tunisien.</p>
      <ul className="mt-6 flex flex-col gap-4">
        {points.map(([title, text]) => <li key={title} className="flex gap-3"><Check size={15} className="mt-0.5 shrink-0 text-ok" /><span><span className="block text-[13px] font-medium">{title}</span><span className="block text-[12.5px] leading-relaxed text-fg-muted">{text}</span></span></li>)}
      </ul>
      <div className="mt-7 rounded-lg border border-border bg-panel p-4 shadow-soft">
        <Field label="Commencer au 1er janvier" hint={first ? `Votre premier document date du ${formatDate(first)}. Prenez l'année que votre expert-comptable n'a pas encore terminée : les années d'avant se résument à leurs soldes.` : "Les années d'avant se résument à leurs soldes."}>
          <Select value={year} className="w-[120px]" onChange={(e) => setYear(e.target.value)}>{yearsFrom(first ?? `${Number(thisYear()) - 1}-01-01`).map((y) => <option key={y} value={y}>{y}</option>)}</Select>
        </Field>
        <div className="mt-4 flex items-center gap-3">
          <Button variant="primary" loading={start.isPending} disabled={!can(RIGHTS.close)} onClick={() => start.mutate(undefined)}>Démarrer la comptabilité</Button>
          <span className="text-[12px] text-fg-subtle">{can(RIGHTS.close) ? "L'année peut encore changer tant qu'aucun mois n'est validé." : "Demandez à une personne qui a le droit de clôturer la comptabilité."}</span>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── every day ───────────────────────────── */

function Home({ o }: { o: Running }) {
  const { can } = useAuth();
  const settings = useLedgerSettings().data;
  const [operation, setOperation] = useState<{ id: OperationId; inputs?: OperationInput } | null>(null);
  const [pay, setPay] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const A = settings?.accounts;
  const edit = can(RIGHTS.edit);
  const f = o.figures;
  const figures: { label: string; value: number; to?: string; note?: string }[] = [
    { label: f.result < 0 ? "Perte de l'année" : "Bénéfice de l'année", value: f.result, to: "/ledger/statements?tab=income", note: "avant stock, amortissements et impôt s'ils restent à enregistrer" },
    { label: "Banque", value: f.bank, to: "/ledger/bank" },
    { label: "Caisse", value: f.cash, to: A && accountUrl(A.cash) },
    { label: "Les clients vous doivent", value: f.customers, to: A && accountUrl(A.customers) },
    { label: "Vous devez aux fournisseurs", value: f.suppliers, to: A && accountUrl(A.suppliers) },
    f.vat < 0 ? { label: "Crédit de TVA", value: -f.vat, to: "/ledger/accounts?tab=vat" } : { label: "TVA due à ce jour", value: f.vat, to: "/ledger/accounts?tab=vat" },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-5 p-6">
      <div className="flex min-w-0 flex-col gap-5">
        <Card title="À faire" bodyClassName="p-0">
          {o.todo.length ? <ul className="divide-y divide-border">{o.todo.map((t) => <TodoRow key={t.id} todo={t} edit={edit} run={() => (t.action?.kind === "pay-declaration" ? setPay(t.action.period) : t.action && setOperation({ id: t.action.operation, inputs: t.action.inputs }))} />)}</ul>
            : <p className="flex items-center gap-2 p-4 text-[13px] text-fg-muted"><Check size={15} className="text-ok" />Tout est à jour.</p>}
        </Card>
        {edit && <Operations onPick={(id) => setOperation({ id })} onFree={() => setTyping(true)} />}
      </div>
      <div className="flex flex-col gap-5">
        <Card title={`Au ${formatDate(todayISO())}`} bodyClassName="p-0">
          <dl className="divide-y divide-border">
            {figures.map((x) => {
              const row = <><dt className="min-w-0 text-[12.5px] text-fg-muted">{x.label}{x.note && <span className="block text-[11px] text-fg-subtle">{x.note}</span>}</dt><dd className={cn("shrink-0 text-[13.5px] font-medium tnum", x.value < 0 && "text-danger")}>{formatAmount(x.value)}</dd></>;
              const box = "flex items-start justify-between gap-3 px-4 py-2.5";
              return x.to ? <Link key={x.label} to={x.to} className={cn(box, "hover:bg-hover")}>{row}</Link> : <div key={x.label} className={box}>{row}</div>;
            })}
          </dl>
        </Card>
        <MonthsCard months={o.months} />
        <p className="px-1 text-[12px] leading-relaxed text-fg-subtle">{o.entries.auto.toLocaleString("fr-FR")} écritures faites par l'application cette année, {o.entries.typed.toLocaleString("fr-FR")} saisies ici.</p>
      </div>
      {operation && settings && <OperationDialog id={operation.id} initial={operation.inputs} settings={settings} onClose={() => setOperation(null)} />}
      {typing && <EntryDialog id="new" onClose={() => setTyping(false)} />}
      {pay && <PayDeclarationDialog period={pay} onClose={() => setPay(null)} />}
    </div>
  );
}

const ICONS = { act: <CircleAlert size={15} className="text-danger" />, do: <ListTodo size={15} className="text-fg-muted" />, know: <Info size={15} className="text-fg-subtle" /> };
function TodoRow({ todo: t, edit, run }: { todo: Todo; edit: boolean; run: () => void }) {
  const navigate = useNavigate();
  const mayOpen = useMayOpen();
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span className="mt-0.5 shrink-0">{ICONS[t.level]}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{t.title}</div>
        <div className="text-[12.5px] leading-relaxed text-fg-muted">{t.detail}</div>
      </div>
      {t.action && t.url && mayOpen(t.url) && <Button size="sm" variant="ghost" onClick={() => navigate(t.url!)}>Voir</Button>}
      {t.action ? edit && <Button size="sm" onClick={run}>{t.action.label}</Button> : t.url && mayOpen(t.url) && <Button size="sm" onClick={() => navigate(t.url!)}>Ouvrir<ArrowRight size={13} /></Button>}
    </li>
  );
}

function Operations({ onPick, onFree }: { onPick: (id: OperationId) => void; onFree: () => void }) {
  const [q, setQ] = useState("");
  const words = normalizeSearch(q).split(" ").filter(Boolean);
  const groups = OPERATION_GROUPS.map((g) => ({ ...g, items: g.items.filter((o) => { const hay = normalizeSearch(`${o.label} ${o.keywords}`); return words.every((w) => hay.includes(w)); }) })).filter((g) => g.items.length);
  return (
    <Card title="Que s'est-il passé ?" actions={<Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="loyer, salaire, crédit…" aria-label="Chercher une opération" className="h-7 w-[200px]" onKeyDown={(e) => { if (e.key === "Enter" && words.length && groups[0]) onPick(groups[0].items[0].id); }} />}>
      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <div key={g.group}>
            <h4 className="mb-1.5 text-[11.5px] font-medium text-fg-subtle">{g.group}</h4>
            <div className="grid grid-cols-2 gap-2">
              {g.items.map((o) => (
                <button key={o.id} type="button" onClick={() => onPick(o.id)} className="rounded-md border border-border px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-hover">
                  <span className="block text-[13px] font-medium">{o.label}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-fg-muted">{o.hint}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {!groups.length && <p className="text-[12.5px] text-fg-muted">Rien de ce nom : une écriture libre convient à tous les cas.</p>}
        <p className="border-t border-border pt-3 text-[12.5px] text-fg-muted">
          Vous connaissez les comptes ? <button type="button" onClick={onFree} className="font-medium text-fg underline underline-offset-2">Écriture libre</button>. Les ventes, achats et règlements se saisissent dans leurs écrans : leur écriture se fait toute seule.
        </p>
      </div>
    </Card>
  );
}

export const MONTH_STATE: Record<Month["state"], string> = { validated: "validé", running: "en cours", open: "à valider", future: "à venir" };
const SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
function MonthsCard({ months }: { months: Month[] }) {
  return (
    <Card title="Les mois" actions={<Link to="/ledger/closing" className="text-[12px] text-fg-muted underline-offset-2 hover:text-fg hover:underline">Clôture</Link>}>
      <div className="grid grid-cols-6 gap-1.5">
        {months.map((m) => (
          <Link key={m.period} to={`/ledger/entries?from=${m.period}-01&to=${periodEnd(m.period)}`} title={`${periodLabel(m.period)} : ${MONTH_STATE[m.state]}`}
            className={cn("flex h-8 items-center justify-center rounded-md border text-[11.5px]", m.state === "validated" ? "border-transparent bg-accent text-accent-fg" : m.state === "future" ? "border-dashed border-border text-fg-subtle" : "border-border-strong hover:bg-hover")}>
            {SHORT[Number(m.period.slice(5)) - 1]}
          </Link>
        ))}
      </div>
      <p className="mt-2 text-[11.5px] text-fg-subtle">Foncé : validé, plus rien n'y change.</p>
    </Card>
  );
}
