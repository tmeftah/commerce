import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, BookOpenCheck, ChevronDown, ChevronRight, CircleHelp, Package, RotateCcw, TriangleAlert, UserRoundPen } from "lucide-react";
import { formatAmount } from "@app/shared";
import { Button } from "@/components/ui/button";
import { AmountInput, Checkbox, Field, IntInput, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { article } from "../content";
import { RichText } from "../rich";
import { useHelpScope } from "../scope";
import { entriesOf, impact, METERS, type CaseEntry, type MeterId } from "./book";
import { caseOf, valuesOf } from "./content";
import type { Case, CaseInput, CaseValues, Moment } from "./types";

interface Props {
  case: Case;
  /** Figures the question gave. */
  from?: CaseValues;
  narrow?: boolean;
  onCase: (id: string) => void;
  onArticle: (id: string) => void;
}

/** A situation from its first day to its last: what to do, what gets written, and what it changes for the company. */
export function CaseView({ case: c, from, narrow, onCase, onArticle }: Props) {
  const { hasCase, inScope } = useHelpScope();
  const start = useMemo(() => valuesOf(c, from), [c, from]);
  const [v, setV] = useState(start);
  const [at, setAt] = useState(0);
  const [asked, setAsked] = useState<number | null>(null);
  useEffect(() => { setV(start); setAt(0); setAsked(null); }, [start]);
  const moments = useMemo(() => c.play(v), [c, v]);
  const now = Math.min(at, moments.length - 1);
  const changed = JSON.stringify(v) !== JSON.stringify(valuesOf(c));
  const rich = (x: string) => <RichText onArticle={onArticle}>{x}</RichText>;
  const play = (set: CaseValues) => { setV({ ...v, ...set }); setAt(0); };
  const questions = (c.whatIf ?? []).filter((w) => !w.case || hasCase(w.case));
  const others = (c.cases ?? []).map(caseOf).filter((x) => x && hasCase(x.id) && !questions.some((w) => w.case === x.id));
  const read = (c.articles ?? []).map(article).filter((a) => a && inScope(a));

  return (
    <div className={cn("flex flex-col", narrow ? "gap-4 text-[13px]" : "gap-6 text-[14px]")}>
      <p className={cn("leading-relaxed", narrow ? "text-fg-muted" : "text-[14.5px] text-fg-muted")}>{rich(c.story)}</p>
      <div className={cn("rounded-xl border border-border-strong bg-panel shadow-soft", narrow ? "px-3.5 py-3 text-[13px] leading-relaxed" : "px-5 py-4 text-[15px] leading-relaxed")} aria-live="polite">{rich(typeof c.answer === "function" ? c.answer(v) : c.answer)}</div>

      {!!c.inputs?.length && (
        <section aria-label="Vos chiffres" className={cn("rounded-xl bg-subtle/70", narrow ? "p-3" : "px-5 py-4")}>
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <h3 className="text-[12.5px] font-semibold">Mettez vos chiffres</h3>
            {changed && <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => { setV(valuesOf(c)); setAt(0); }}>Revenir à l'exemple</Button>}
          </div>
          <div className={cn("grid items-end gap-3", narrow ? "grid-cols-2" : "sm:grid-cols-3")}>
            {c.inputs.map((i) => <CaseField key={i.key} input={i} value={v[i.key]} onChange={(n) => setV({ ...v, [i.key]: n })} />)}
          </div>
        </section>
      )}

      <div className={cn("grid items-start gap-8", !narrow && "lg:grid-cols-[minmax(0,1fr)_264px]")}>
        <Timeline moments={moments} at={now} onAt={setAt} narrow={narrow} onArticle={onArticle} />
        {!narrow && <Meters moments={moments} at={now} />}
      </div>

      {questions.length > 0 && (
        <section>
          <h3 className={cn("mb-2 font-semibold tracking-[-0.015em]", narrow ? "text-[13.5px]" : "text-[16px]")}>Et si…</h3>
          <div className="divide-y divide-border rounded-xl border border-border bg-panel">
            {questions.map((w, i) => {
              const open = asked === i;
              const to = !w.a && !w.set && w.case;
              return (
                <div key={w.q}>
                  <button type="button" aria-expanded={w.a ? open : undefined} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] font-medium hover:bg-hover"
                    onClick={() => { if (to) return onCase(w.case!); if (w.a) setAsked(open ? null : i); if (w.set && !(w.a && open)) play(w.set); }}>
                    {w.q}
                    {w.a ? <ChevronDown size={14} className={cn("shrink-0 text-fg-subtle transition-transform", open && "rotate-180")} /> : w.set ? <span className="shrink-0 text-[12px] font-normal text-fg-muted">{Object.entries(w.set).every(([k, n]) => v[k] === n) ? "Affiché ci-dessus" : "Rejouer"}</span> : <ArrowRight size={14} className="shrink-0 text-fg-subtle" />}
                  </button>
                  {open && w.a && <div className="px-4 pb-3 text-[13px] leading-relaxed text-fg-muted">{rich(w.a)}{w.case && <button type="button" onClick={() => onCase(w.case!)} className="mt-2 flex items-center gap-1 font-medium text-fg hover:underline">{caseOf(w.case)!.title}<ArrowRight size={13} /></button>}</div>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!!c.traps?.length && (
        <section className="flex gap-2.5 rounded-xl bg-warn/10 px-4 py-3">
          <TriangleAlert size={15} className="mt-[3px] shrink-0 text-warn" />
          <div className="text-[13px] leading-relaxed"><h3 className="font-semibold">À éviter</h3><ul className="mt-1 flex list-disc flex-col gap-1 pl-4 marker:text-fg-subtle">{c.traps.map((t) => <li key={t}>{rich(t)}</li>)}</ul></div>
        </section>
      )}
      {(c.confirm || !!c.sources?.length) && (
        <div className="text-[12.5px] leading-relaxed text-fg-muted">
          {c.confirm && <p>{rich(c.confirm)}</p>}
          {!!c.sources?.length && <p className={cn(c.confirm && "mt-1.5")}>D'après : {c.sources.join(" ; ")}.</p>}
        </div>
      )}
      {(read.length > 0 || others.length > 0) && (
        <section className="border-t border-border pt-4">
          <h3 className="mb-1 text-[12px] font-medium text-fg-muted">Pour aller plus loin</h3>
          <ul className={cn("grid gap-x-8", !narrow && "sm:grid-cols-2")}>
            {others.map((x) => <li key={x!.id}><button type="button" onClick={() => onCase(x!.id)} className="py-1 text-left text-[13px] font-medium hover:underline">{x!.title}</button></li>)}
            {read.map((a) => <li key={a!.id}><button type="button" onClick={() => onArticle(a!.id)} className="py-1 text-left text-[13px] text-fg-muted hover:text-fg hover:underline">{a!.title}</button></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

function CaseField({ input: i, value, onChange }: { input: CaseInput; value: number; onChange: (n: number) => void }) {
  if (i.type === "check") return <div className="flex min-h-8 items-center"><Checkbox checked={!!value} onChange={(b) => onChange(b ? 1 : 0)} label={i.label} /></div>;
  return (
    <Field label={i.label}>
      {i.type === "choice" ? <Select value={value} onChange={(e) => onChange(Number(e.target.value))}>{i.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
        : i.type === "rate" ? <RateInput value={value} suffix="%" onValue={(n) => onChange(Math.min(10_000, Math.max(0, n ?? 0)))} />
          : i.type === "count" ? <IntInput value={value} suffix={i.suffix} onValue={(n) => onChange(Math.max(0, n ?? 0))} />
            : <AmountInput value={value} suffix="DT" onValue={(n) => onChange(Math.max(0, n ?? 0))} />}
    </Field>
  );
}

const BY = {
  app: { icon: BookOpenCheck, text: "L'application l'écrit toute seule" },
  you: { icon: UserRoundPen, text: "Vous répondez, l'application trouve les comptes" },
  accountant: { icon: UserRoundPen, text: "Votre comptable la saisit en écriture libre" },
};

function Timeline({ moments, at, onAt, narrow, onArticle }: { moments: Moment[]; at: number; onAt: (i: number) => void; narrow?: boolean; onArticle: (id: string) => void }) {
  const rich = (x: string) => <RichText onArticle={onArticle}>{x}</RichText>;
  return (
    <ol className="min-w-0">
      {moments.map((m, i) => {
        const open = i === at;
        const change = impact(entriesOf(m));
        return (
          <li key={i} className="relative flex gap-3.5 pb-1.5 last:pb-0">
            {i < moments.length - 1 && <span aria-hidden className={cn("absolute bottom-[-10px] left-[9px] top-[22px] w-px", i < at ? "bg-fg-subtle" : "bg-border-strong")} />}
            <span aria-hidden className={cn("relative z-10 mt-[10px] flex size-[19px] shrink-0 items-center justify-center rounded-full border text-[10.5px] font-semibold tnum",
              open ? (m.tone === "warn" ? "border-warn bg-warn text-white dark:text-bg" : "border-accent bg-accent text-accent-fg") : i < at ? "border-fg-subtle bg-panel text-fg-muted" : "border-border-strong bg-panel text-fg-subtle")}>{i + 1}</span>
            <div className="min-w-0 flex-1">
              <button type="button" aria-expanded={open} onClick={() => onAt(i)} className={cn("-mx-2 w-[calc(100%+16px)] rounded-lg px-2 py-1.5 text-left", !open && "hover:bg-hover")}>
                <span className="block text-[11.5px] text-fg-muted">{m.when}</span>
                <span className={cn("block tracking-[-0.01em]", narrow ? "text-[13.5px]" : "text-[14.5px]", open ? "font-semibold" : "font-medium text-fg-muted")}>{m.title}</span>
              </button>
              {open && (
                <div className={cn("flex flex-col gap-3 pb-4 pt-1 animate-in leading-relaxed", narrow ? "text-[13px]" : "text-[13.5px]")}>
                  {m.text && <p>{rich(m.text)}</p>}
                  {!!m.steps?.length && <ul className="flex flex-col gap-1.5">{m.steps.map((s, n) => <li key={n} className="flex gap-2"><ChevronRight size={14} className="mt-[4px] shrink-0 text-fg-subtle" /><span className="min-w-0">{rich(s)}</span></li>)}</ul>}
                  <OpenScreen open={m.open} />
                  {!!m.stock && <p className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Package size={14} />Stock : {m.stock > 0 ? "+" : "−"}{Math.abs(m.stock)}</p>}
                  {narrow && <div className="flex flex-wrap gap-1.5">{METERS.filter((x) => change[x.id]).map((x) => <span key={x.id} className="rounded-md bg-subtle px-2 py-0.5 text-[12px]">{x.short} <Delta id={x.id} n={change[x.id]!} /></span>)}</div>}
                  {entriesOf(m).map((e) => <EntryBox key={e.title} entry={e} by={m.by} />)}
                  {i < moments.length - 1 && <div><Button size="sm" onClick={() => onAt(i + 1)}>Et ensuite ?<ArrowRight size={12} /></Button></div>}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The real screen, for who may use it. */
function OpenScreen({ open }: { open: Moment["open"] }) {
  const { can, hasModule } = useAuth();
  const { screenOn } = useHelpScope();
  if (!open || !screenOn(open.to, hasModule) || (open.right && !can(open.right))) return null;
  return <div><Link to={open.to} className="inline-flex h-8 items-center gap-2 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-fg shadow-soft hover:opacity-90">{open.label}<ArrowRight size={13} /></Link></div>;
}

function EntryBox({ entry: e, by }: { entry: CaseEntry; by?: Moment["by"] }) {
  const [open, setOpen] = useState(true);
  const Who = BY[by ?? "app"];
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-panel">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover">
        <span className="min-w-0 flex-1"><span className="block truncate text-[12.5px] font-medium">En comptabilité : {e.title}</span><span className="flex items-center gap-1.5 text-[11.5px] text-fg-muted"><Who.icon size={12} />{Who.text}</span></span>
        <ChevronDown size={14} className={cn("shrink-0 text-fg-subtle transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <table className="w-full border-t border-border text-[12.5px]">
          <thead className="sr-only"><tr><th>Compte</th><th>Débit</th><th>Crédit</th></tr></thead>
          <tbody>
            {e.lines.map((l, i) => (
              <tr key={i} className="border-b border-border/60 last:border-0">
                <td className={cn("py-1.5 pl-3 pr-2", !!l.credit && "pl-7")}><span className="mr-2 font-mono text-[11.5px] text-fg-muted">{l.account}</span>{l.label}</td>
                <td className="w-[88px] py-1.5 pr-2 text-right tnum">{l.debit ? formatAmount(l.debit) : ""}</td>
                <td className="w-[88px] py-1.5 pr-3 text-right tnum">{l.credit ? formatAmount(l.credit) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Delta({ id, n }: { id: MeterId; n: number }) {
  const good = METERS.find((m) => m.id === id)!.good * Math.sign(n);
  return <span className={cn("font-medium tnum", good > 0 ? "text-ok" : good < 0 ? "text-danger" : "text-fg-muted")}>{n > 0 ? "+" : "−"}{formatAmount(Math.abs(n))}</span>;
}

/** What the situation has changed up to this moment, without one word of accounting. */
function Meters({ moments, at }: { moments: Moment[]; at: number }) {
  const all = moments.map((m) => impact(entriesOf(m)));
  const shown = METERS.filter((m) => all.some((x) => x[m.id]));
  const pieces = moments.slice(0, at + 1).reduce((n, m) => n + (m.stock ?? 0), 0);
  const moved = moments.some((m) => m.stock);
  if (!shown.length && !moved) return null;
  return (
    <aside className="sticky top-0 rounded-xl border border-border bg-panel p-4 shadow-soft" aria-live="polite">
      <h3 className="text-[13px] font-semibold">Ce que cela change pour vous</h3>
      <p className="text-[12px] text-fg-muted">{moments[at].when}</p>
      <dl className="mt-2">
        {shown.map((m) => {
          const total = all.slice(0, at + 1).reduce((n, x) => n + (x[m.id] ?? 0), 0);
          const change = all[at][m.id] ?? 0;
          return (
            <div key={m.id} className="border-t border-border/70 py-2 first:border-0">
              <dt className="text-[12px] text-fg-muted">{m.label}</dt>
              <dd className="flex items-baseline justify-between gap-2"><span className={cn("text-[15px] font-semibold tnum", !total && "text-fg-subtle")}>{total > 0 ? "+" : total < 0 ? "−" : ""}{formatAmount(Math.abs(total))}</span>{change !== 0 && at > 0 && change !== total && <span className="text-[12px]"><Delta id={m.id} n={change} /></span>}</dd>
            </div>
          );
        })}
        {moved && <div className="border-t border-border/70 py-2 first:border-0"><dt className="text-[12px] text-fg-muted">Pièces en stock</dt><dd className={cn("text-[15px] font-semibold tnum", !pieces && "text-fg-subtle")}>{pieces > 0 ? "+" : pieces < 0 ? "−" : ""}{Math.abs(pieces)}</dd></div>}
      </dl>
      <p className="mt-1 flex gap-1.5 text-[11.5px] leading-snug text-fg-subtle"><CircleHelp size={12} className="mt-px shrink-0" />Seulement l'effet de cette situation, en dinars.</p>
    </aside>
  );
}
