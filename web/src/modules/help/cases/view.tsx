import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, ArrowRight, BookOpenCheck, ChevronDown, Package, RotateCcw, TriangleAlert, UserRoundPen } from "lucide-react";
import { formatAmount } from "@app/shared";
import { Button } from "@/components/ui/button";
import { AmountInput, Checkbox, Field, IntInput, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Chip } from "../results";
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

/** A situation played scene by scene: what to do, what gets written, and what it changes for the company. */
export function CaseView({ case: c, from, narrow, onCase, onArticle }: Props) {
  const { hasCase } = useHelpScope();
  const start = useMemo(() => valuesOf(c, from), [c, from]);
  const [v, setV] = useState(start);
  const [at, setAt] = useState(0);
  const [asked, setAsked] = useState<number | null>(null);
  useEffect(() => { setV(start); setAt(0); setAsked(null); }, [start]);
  const moments = useMemo(() => c.play(v), [c, v]);
  const now = Math.min(at, moments.length - 1);
  const changed = JSON.stringify(v) !== JSON.stringify(valuesOf(c));
  const rich = (x: string) => <RichText onArticle={onArticle}>{x}</RichText>;
  const questions = (c.whatIf ?? []).filter((w) => !w.case || hasCase(w.case));
  const reply = asked != null ? questions[asked] : undefined;

  return (
    <div className={cn("flex flex-col leading-relaxed", narrow ? "gap-4 text-[13px]" : "gap-6 text-[14px]")}>
      <p className={cn("text-fg-muted", !narrow && "text-[15px]")}>{rich(c.story)}</p>
      <p className={narrow ? "text-[13.5px] font-medium" : "text-[18px] leading-[1.55] tracking-[-0.01em]"} aria-live="polite">{rich(typeof c.answer === "function" ? c.answer(v) : c.answer)}</p>

      <div className={cn("rounded-2xl border border-border bg-panel shadow-soft", narrow ? "p-3.5" : "p-6")}>
        {!!c.inputs?.length && (
          <div role="group" aria-label="Vos chiffres" className={cn("flex flex-wrap items-end gap-x-4 gap-y-3 border-b border-border", narrow ? "mb-3.5 pb-3.5" : "mb-5 pb-5")}>
            {c.inputs.map((i) => <div key={i.key} className={i.type === "check" ? "" : narrow ? "w-[calc(50%-8px)]" : i.type === "choice" ? "min-w-[190px]" : "w-[170px]"}><CaseField input={i} value={v[i.key]} onChange={(n) => setV({ ...v, [i.key]: n })} /></div>)}
            {changed && <button type="button" aria-label="Revenir à l'exemple" title="Revenir à l'exemple" onClick={() => { setV(valuesOf(c)); setAt(0); setAsked(null); }} className="flex size-8 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-fg"><RotateCcw size={14} /></button>}
          </div>
        )}
        <Scenes moments={moments} at={now} onAt={setAt} narrow={narrow} onArticle={onArticle} />
      </div>

      {questions.length > 0 && (
        <div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Et si…">
            {questions.map((w, i) => (
              <Chip key={w.q} narrow={narrow} on={asked === i} go={!w.a && !w.set} onClick={() => {
                if (!w.a && !w.set) return onCase(w.case!);
                if (asked === i) { setAsked(null); if (w.set) { setV(start); setAt(0); } return; }
                setAsked(i);
                if (w.set) { setV({ ...start, ...w.set }); setAt(0); }
              }}>{w.q}</Chip>
            ))}
          </div>
          {reply && (
            <div className={cn("mt-3 border-l-2 border-border-strong pl-4 animate-in", !narrow && "text-[14.5px]")} aria-live="polite">
              {reply.a ? rich(reply.a) : "C'est rejoué au-dessus avec ce changement."}
              {reply.case && <button type="button" onClick={() => onCase(reply.case!)} className="mt-1.5 flex items-center gap-1 font-medium hover:underline">{caseOf(reply.case)!.title}<ArrowRight size={13} /></button>}
            </div>
          )}
        </div>
      )}

      {!!c.traps?.length && <ul className="flex flex-col gap-2" aria-label="À éviter">{c.traps.map((t) => <li key={t} className="flex gap-2.5"><TriangleAlert size={14} className="mt-1 shrink-0 text-warn" /><span>{rich(t)}</span></li>)}</ul>}
      {(c.confirm || !!c.sources?.length) && (
        <div className="text-[12.5px] text-fg-muted">
          {c.confirm && <p>{rich(c.confirm)}</p>}
          {!!c.sources?.length && <details className={cn(c.confirm && "mt-1")}><summary className="w-fit cursor-pointer hover:text-fg">Textes officiels</summary><p className="mt-1">{c.sources.join(" ; ")}.</p></details>}
        </div>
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

function Scenes({ moments, at, onAt, narrow, onArticle }: { moments: Moment[]; at: number; onAt: (i: number) => void; narrow?: boolean; onArticle: (id: string) => void }) {
  const rich = (x: string) => <RichText onArticle={onArticle}>{x}</RichText>;
  const m = moments[at];
  const change = impact(entriesOf(m));
  const last = at === moments.length - 1;
  return (
    <div>
      <div className="flex gap-1.5" role="group" aria-label="Les étapes">
        {moments.map((x, i) => (
          <button key={i} type="button" aria-current={i === at ? "step" : undefined} aria-label={`${x.when} : ${x.title}`} title={x.title} onClick={() => onAt(i)} className="group min-w-0 flex-1 py-1 text-left">
            <span className={cn("block h-1 rounded-full transition-colors", i <= at ? (x.tone === "warn" && i === at ? "bg-warn" : "bg-accent") : "bg-border group-hover:bg-border-strong")} />
            {!narrow && <span className={cn("mt-1.5 block truncate text-[11.5px]", i === at ? "font-medium text-fg" : "text-fg-subtle group-hover:text-fg-muted")}>{x.when}</span>}
          </button>
        ))}
      </div>
      <div className={cn("grid items-start gap-8", narrow ? "mt-2.5" : "mt-5 lg:grid-cols-[minmax(0,1fr)_230px]")}>
        <div key={at} className={cn("flex min-w-0 flex-col gap-3.5 animate-in", !narrow && "min-h-[200px]")} aria-live="polite">
          <div>
            {narrow && <p className="text-[11.5px] text-fg-muted">{m.when}</p>}
            <h3 className={cn("font-semibold tracking-[-0.02em]", narrow ? "text-[14px]" : "text-[19px]")}>{m.title}</h3>
          </div>
          {m.text && <p>{rich(m.text)}</p>}
          {!!m.steps?.length && <ol className="flex flex-col gap-2">{m.steps.map((s, n) => <li key={n} className="flex gap-2.5"><span aria-hidden className="mt-[2px] flex size-[18px] shrink-0 items-center justify-center rounded-full bg-subtle text-[11px] font-medium text-fg-muted tnum">{n + 1}</span><span className="min-w-0">{rich(s)}</span></li>)}</ol>}
          <OpenScreen open={m.open} />
          {!!m.stock && <p className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Package size={14} />Stock : {m.stock > 0 ? "+" : "−"}{Math.abs(m.stock)}</p>}
          {narrow && <div className="flex flex-wrap gap-1.5">{METERS.filter((x) => change[x.id]).map((x) => <span key={x.id} className="rounded-md bg-subtle px-2 py-0.5 text-[12px]">{x.short} <Delta id={x.id} n={change[x.id]!} /></span>)}</div>}
          {entriesOf(m).map((e) => <EntryBox key={e.title} entry={e} by={m.by} />)}
        </div>
        {!narrow && <Meters moments={moments} at={at} />}
      </div>
      {moments.length > 1 && (
        <div className={cn("flex items-center justify-between gap-3", narrow ? "mt-4" : "mt-6")}>
          <Button variant="ghost" size={narrow ? "sm" : "md"} className={at ? "-ml-2" : "invisible"} icon={<ArrowLeft size={13} />} onClick={() => onAt(at - 1)}>Avant</Button>
          <Button variant={last ? "secondary" : "primary"} size={narrow ? "sm" : "md"} onClick={() => onAt(last ? 0 : at + 1)}>{last ? <><RotateCcw size={13} />Revoir</> : <>Et ensuite ?<ArrowRight size={13} /></>}</Button>
        </div>
      )}
    </div>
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

/** What the situation has changed up to this moment, without one word of accounting. Each bar grows from zero: left is less, right is more. */
function Meters({ moments, at }: { moments: Moment[]; at: number }) {
  const all = moments.map((m) => impact(entriesOf(m)));
  const shown = METERS.filter((m) => all.some((x) => x[m.id]));
  const upTo = (id: MeterId, i: number) => all.slice(0, i + 1).reduce((n, x) => n + (x[id] ?? 0), 0);
  const most = Math.max(1, ...shown.flatMap((m) => moments.map((_, i) => Math.abs(upTo(m.id, i)))));
  const pieces = moments.slice(0, at + 1).reduce((n, m) => n + (m.stock ?? 0), 0);
  const moved = moments.some((m) => m.stock);
  if (!shown.length && !moved) return null;
  return (
    <aside aria-label="Ce que cela change pour vous, en dinars" title="Seulement l'effet de cette situation, en dinars">
      <dl className="flex flex-col gap-3.5">
        {shown.map((m) => {
          const n = upTo(m.id, at);
          const good = m.good * Math.sign(n);
          return (
            <div key={m.id}>
              <dt className="text-[12px] leading-snug text-fg-muted">{m.label}</dt>
              <dd className={cn("text-[16px] font-semibold tracking-[-0.01em] tnum", !n && "text-fg-subtle")}>{n > 0 ? "+" : n < 0 ? "−" : ""}{formatAmount(Math.abs(n))}</dd>
              <div aria-hidden className="relative mt-1 h-1 rounded-full bg-subtle">
                <span className={cn("absolute inset-y-0 rounded-full transition-[width,left] duration-500 ease-out", good > 0 ? "bg-ok" : good < 0 ? "bg-danger" : "bg-fg-subtle")} style={{ width: `${(Math.abs(n) / most) * 50}%`, left: n < 0 ? `${50 - (Math.abs(n) / most) * 50}%` : "50%" }} />
                <span className="absolute inset-y-[-2px] left-1/2 w-px bg-border-strong" />
              </div>
            </div>
          );
        })}
        {moved && <div><dt className="text-[12px] text-fg-muted">Pièces en stock</dt><dd className={cn("text-[16px] font-semibold tnum", !pieces && "text-fg-subtle")}>{pieces > 0 ? "+" : pieces < 0 ? "−" : ""}{Math.abs(pieces)}</dd></div>}
      </dl>
    </aside>
  );
}
