import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, Check, CircleAlert, Info, ListTodo, Scale, Search } from "lucide-react";
import { ASSET_KINDS, EXPENSES, formatAmount, normalizeSearch, operationDef, periodEnd, periodLabel, type OperationId, type OperationInput } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Card, PageHeader } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { LEDGER, LEDGER_SETTINGS, REFRESH, RIGHTS, useLedgerSettings, useOverview, type Month, type Overview, type Todo } from "./api";
import { PayDeclarationDialog } from "./declaration-payment";
import { EntryDialog } from "./entry";
import { OPERATION_GROUPS, OperationDialog, useOwnExpenses } from "./operation";
import { accountUrl, count, rememberedYear, thisYear, wholeYear, yearsFrom, YearSelect } from "./ui";

type Running = Extract<Overview, { startedOn: string }>;

export function LedgerHomePage() {
  const [year, setYear] = useState(rememberedYear);
  const q = useOverview(year);
  const o = q.data?.startedOn ? (q.data as Running) : null;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Accueil comptable" actions={o && <YearSelect value={o.year} onChange={setYear} start={o.startedOn} />} subtitle={q.data?.startedOn ? `Comptabilité tenue depuis le ${formatDate(q.data.startedOn)}${q.data.lockedUntil ? `, validée jusqu'au ${formatDate(q.data.lockedUntil)}` : ""}` : undefined} />
      <div className="min-h-0 flex-1 overflow-auto">
        {loadFailed(q) ? <LoadError query={q} /> : !q.data ? <div className="flex justify-center py-16"><Spinner /></div> : o ? <Home o={o} /> : <Start first={(q.data as { firstDocument: string | null }).firstDocument} />}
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

type Pick = { id: OperationId; inputs?: Partial<OperationInput> };
/** "?operation=expense&kind=energy&amount=240000": an operation prepared elsewhere, by the handbook for example. */
function prepared(params: URLSearchParams): Pick | null {
  const def = operationDef(params.get("operation") ?? "");
  if (!def) return null;
  const inputs: Partial<OperationInput> = {};
  for (const f of [...def.fields, { key: "date", type: "text" }]) {
    const x = params.get(f.key);
    if (!x || f.type === "parts") continue;
    if (f.type !== "amount" && f.type !== "vat") inputs[f.key] = x;
    else if (Number(x) > 0) inputs[f.key] = Math.round(Number(x));
  }
  return { id: def.id, inputs };
}

function Home({ o }: { o: Running }) {
  const { can } = useAuth();
  const settings = useLedgerSettings().data;
  const [params, setParams] = useSearchParams();
  const edit = can(RIGHTS.edit);
  const [operation, setOperation] = useState<Pick | null>(null);
  useEffect(() => { const p = edit && prepared(params); if (p) setOperation(p); }, [params, edit]);
  /** Closed: the address no longer opens it. */
  const closeOperation = () => { setOperation(null); if (params.has("operation")) setParams({}, { replace: true }); };
  const [pay, setPay] = useState<string | null>(null);
  const [typing, setTyping] = useState<{ model?: number; date?: string } | null>(null);
  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-5 p-6">
      <Result o={o} accounts={settings?.accounts} />
      <MonthsStrip months={o.months} />
      <div className={cn("grid items-start gap-5", edit && "grid-cols-[minmax(0,1fr)_minmax(340px,38%)]")}>
        {edit && <Operations habits={o.habits} onPick={setOperation} models={o.models} onModel={(model) => setTyping({ model })} onFree={() => setTyping({})} />}
        <Todos todo={o.todo} edit={edit} run={(t) => (t.action?.kind === "pay-declaration" ? setPay(t.action.period) : t.action?.kind === "model" ? setTyping({ model: t.action.model, date: t.action.date }) : t.action && setOperation({ id: t.action.operation, inputs: t.action.inputs }))} />
      </div>
      {operation && settings && <OperationDialog id={operation.id} initial={operation.inputs} settings={settings} onClose={closeOperation} />}
      {typing && <EntryDialog id="new" {...typing} onClose={() => setTyping(null)} />}
      {pay && <PayDeclarationDialog period={pay} onClose={() => setPay(null)} />}
    </div>
  );
}

/** The year in one sentence, then the few figures an owner asks for. */
function Result({ o, accounts: A }: { o: Running; accounts?: Record<"cash" | "customers" | "suppliers", string> }) {
  const f = o.figures;
  const days = wholeYear(o.year);
  const over = o.day === `${o.year}-12-31`;
  const figures: { label: string; value: number; to?: string }[] = [
    { label: "Banque", value: f.bank, to: "/ledger/bank" },
    { label: "Caisse", value: f.cash, to: A && accountUrl(A.cash, days) },
    { label: "Les clients vous doivent", value: f.customers, to: A && accountUrl(A.customers, days) },
    { label: "Vous devez aux fournisseurs", value: f.suppliers, to: A && accountUrl(A.suppliers, days) },
    { label: f.vat < 0 ? "Crédit de TVA" : "TVA due", value: Math.abs(f.vat), to: `/ledger/accounts?tab=vat&from=${days.from}&to=${days.to}` },
  ];
  return (
    <section className="rounded-lg border border-border bg-panel shadow-soft">
      <p className="px-5 py-4 text-[15px] leading-relaxed">
        {f.income || f.charges ? <>
          {over ? `En ${o.year}` : `Depuis le 1er janvier ${o.year}`}, votre activité a {f.result < 0 ? "perdu" : "gagné"} <Link to={`/ledger/statements?tab=income&to=${o.day}`} className={cn("font-semibold tnum underline decoration-border-strong underline-offset-4 hover:decoration-fg", f.result < 0 && "text-danger")}>{formatAmount(Math.abs(f.result))} DT</Link>
          <span className="text-fg-muted">{o.closed ? "." : ", avant ce qui reste à enregistrer : stock, amortissements, impôt."}</span>
        </> : <span className="text-fg-muted">Aucune vente ni dépense en {o.year} pour l'instant.</span>}
      </p>
      <dl className="grid grid-cols-5 divide-x divide-border border-t border-border">
        {figures.map((x) => {
          const inner = <><dt className="text-[12px] text-fg-muted">{x.label}</dt><dd className={cn("mt-0.5 text-[15px] font-semibold tnum", x.value < 0 && "text-danger")}>{formatAmount(x.value)}</dd></>;
          return x.to ? <Link key={x.label} to={x.to} className="px-5 py-3 first:rounded-bl-lg last:rounded-br-lg hover:bg-hover">{inner}</Link> : <div key={x.label} className="px-5 py-3">{inner}</div>;
        })}
      </dl>
    </section>
  );
}

const ICONS = { act: <CircleAlert size={15} className="text-danger" />, do: <ListTodo size={15} className="text-fg-muted" />, know: <Info size={15} className="text-fg-subtle" /> };
const SHOWN = 4;
function Todos({ todo, edit, run }: { todo: Todo[]; edit: boolean; run: (t: Todo) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? todo : todo.slice(0, SHOWN);
  return (
    <Card title="À faire" bodyClassName="p-0">
      {todo.length ? <ul className="divide-y divide-border">{shown.map((t) => <TodoRow key={t.id} todo={t} edit={edit} run={() => run(t)} />)}</ul>
        : <p className="flex items-center gap-2 p-4 text-[13px] text-fg-muted"><Check size={15} className="text-ok" />Tout est à jour.</p>}
      {todo.length > SHOWN && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="w-full rounded-b-lg border-t border-border px-4 py-2.5 text-left text-[12.5px] text-fg-muted hover:bg-hover hover:text-fg">{all ? "Voir moins" : `Voir ${count(todo.length - SHOWN, "autre")}`}</button>}
    </Card>
  );
}
function TodoRow({ todo: t, edit, run }: { todo: Todo; edit: boolean; run: () => void }) {
  const navigate = useNavigate();
  const mayOpen = useMayOpen();
  const open = t.url && mayOpen(t.url);
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span className="mt-0.5 shrink-0">{ICONS[t.level]}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{t.title}</div>
        <div className="text-[12.5px] leading-relaxed text-fg-muted">{t.detail}</div>
        <div className="mt-2 flex gap-1.5 empty:hidden">
          {t.action ? edit && <Button size="sm" onClick={run}>{t.action.label}</Button> : open && <Button size="sm" onClick={() => navigate(t.url!)}>Ouvrir<ArrowRight size={13} /></Button>}
          {t.action && open && <Button size="sm" variant="ghost" onClick={() => navigate(t.url!)}>Voir</Button>}
        </div>
      </div>
    </li>
  );
}

/** A word of everyday life leads to the operation, and to the kind of expense: « steg », « essence », « ordinateur »… */
function search(q: string, own: { value: string; label: string }[]): (Pick & { label: string; hint: string })[] {
  const text = normalizeSearch(q).trim();
  const words = text.split(" ").filter(Boolean);
  const says = (hay: string) => { const h = normalizeSearch(hay); return words.every((w) => h.includes(w)); };
  const kinds = [
    ...EXPENSES.filter((e) => e.id !== "other" && (says(e.label) || e.match?.test(text))).map((e) => ({ id: "expense" as const, inputs: { kind: e.id }, label: e.label, hint: "Une dépense" })),
    ...own.filter((a) => says(a.label)).map((a) => ({ id: "expense" as const, inputs: { kind: a.value }, label: a.label, hint: `Une dépense, compte ${a.value}` })),
    ...ASSET_KINDS.filter((k) => says(k.label) || k.match?.test(text)).map((k) => ({ id: "asset" as const, inputs: { kind: k.id }, label: k.label, hint: "Un achat qui dure" })),
  ];
  const whole = OPERATION_GROUPS.flatMap((g) => g.items).filter((o) => says(`${o.label} ${o.keywords}`) && !(o.id === "expense" && kinds.some((k) => k.id === "expense"))).map((o) => ({ id: o.id, label: o.label, hint: o.hint }));
  return [...kinds, ...whole];
}

const choice = "rounded-md border border-border px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-hover";
function Operations({ habits, models, onModel, onPick, onFree }: { habits: Running["habits"]; models: Running["models"]; onModel: (id: number) => void; onPick: (p: Pick) => void; onFree: () => void }) {
  const [q, setQ] = useState("");
  const own = useOwnExpenses();
  const found = q.trim() ? search(q, own) : null;
  const mine = q.trim() ? models.filter((m) => normalizeSearch(m.name).includes(normalizeSearch(q).trim())) : models;
  return (
    <Card title="Que s'est-il passé ?" actions={<button type="button" onClick={onFree} className="text-[12px] text-fg-muted underline-offset-2 hover:text-fg hover:underline">Écriture libre</button>}>
      <div className="flex flex-col gap-4">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="steg, loyer, essence, salaire, crédit…" aria-label="Chercher une opération" className="pl-8" onKeyDown={(e) => { if (e.key === "Enter" && found?.[0]) onPick(found[0]); if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />
        </div>
        {mine.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1 text-[11.5px] font-medium text-fg-subtle">Vos modèles</span>{mine.map((m) => <Button key={m.id} size="sm" onClick={() => onModel(m.id)}>{m.name}</Button>)}</div>}
        {found ? (
          found.length ? <div className="grid grid-cols-2 gap-2">{found.map((x, i) => <button key={`${x.id}${x.label}`} type="button" onClick={() => onPick(x)} className={cn(choice, !i && "border-border-strong")}><span className="block text-[13px] font-medium">{x.label}</span><span className="mt-0.5 block truncate text-[11.5px] text-fg-muted">{x.hint}</span></button>)}</div>
            : !mine.length && <p className="text-[12.5px] text-fg-muted">Rien de ce nom : <button type="button" onClick={onFree} className="font-medium text-fg underline underline-offset-2">l'écriture libre</button> convient à tous les cas.</p>
        ) : (
          <>
            {habits.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1 text-[11.5px] font-medium text-fg-subtle">Souvent</span>{habits.map((h) => <Button key={h.label} size="sm" onClick={() => onPick({ id: h.operation, inputs: h.kind ? { kind: h.kind } : undefined })}>{h.label}</Button>)}</div>}
            {OPERATION_GROUPS.filter((g) => g.group !== "Fin d'année").map((g) => (
              <div key={g.group}>
                <h4 className="mb-1.5 text-[11.5px] font-medium text-fg-subtle">{g.group}</h4>
                <div className="grid grid-cols-2 gap-2">{g.items.map((o) => <button key={o.id} type="button" title={o.hint} onClick={() => onPick({ id: o.id })} className={choice}><span className="block text-[13px] font-medium">{o.label}</span><span className="mt-0.5 block truncate text-[11.5px] text-fg-muted">{o.hint}</span></button>)}</div>
              </div>
            ))}
          </>
        )}
        <p className="border-t border-border pt-3 text-[12px] text-fg-subtle">Les ventes, achats et règlements se saisissent dans leurs écrans : leur écriture se fait toute seule.</p>
      </div>
    </Card>
  );
}

export const MONTH_STATE: Record<Month["state"], string> = { validated: "validé", running: "en cours", open: "à valider", future: "à venir" };
const SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
function MonthsStrip({ months }: { months: Month[] }) {
  const open = months.some((m) => m.state === "open");
  return (
    <div className="flex items-center gap-3">
      <div className="grid flex-1 grid-cols-12 gap-1.5">
        {months.map((m) => (
          <Link key={m.period} to={`/ledger/entries?from=${m.period}-01&to=${periodEnd(m.period)}`} title={`${periodLabel(m.period)} : ${MONTH_STATE[m.state]}, ${count(m.entries, "écriture")}`}
            className={cn("flex h-9 items-center justify-center gap-1 rounded-md border text-[12px]", m.state === "future" ? "border-dashed border-border text-fg-subtle" : m.state === "validated" ? "border-border bg-subtle text-fg-muted hover:bg-hover" : "border-border-strong bg-panel font-medium hover:bg-hover")}>
            {m.state === "validated" && <Check size={12} className="text-ok" />}{SHORT[Number(m.period.slice(5)) - 1]}
          </Link>
        ))}
      </div>
      <Link to={`/ledger/closing?year=${months[0].period.slice(0, 4)}`} className="shrink-0 text-[12.5px] text-fg-muted underline-offset-2 hover:text-fg hover:underline">{open ? "Valider les mois" : "Clôture"}</Link>
    </div>
  );
}
