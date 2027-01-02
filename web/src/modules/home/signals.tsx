import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ChevronDown, ChevronRight, CircleCheck } from "lucide-react";
import { daysBetween, formatAmount, RADAR_AREAS, type RadarSettings, type RadarSignal, type RadarView } from "@app/shared";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { AmountInput, Field, IntInput, RateInput } from "@/components/ui/input";
import { Card, Dot } from "@/components/ui/misc";
import { caseForSignal } from "@/modules/help/cases/content";
import { openHelp } from "@/modules/help/open";
import { useHelpScope } from "@/modules/help/scope";

export const RADAR = "/core/radar";
const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
export function headline(signals: RadarSignal[]) {
  const [act, watch] = [signals.filter((s) => s.level === "act").length, signals.filter((s) => s.level === "watch").length];
  if (act) return `${count(act, "point demande", "points demandent")} une action${watch ? `, ${watch} à surveiller` : ""}`;
  return watch ? `Rien d'urgent, ${count(watch, "point", "points")} à surveiller` : "Tout va bien";
}

function dueText(due: string) {
  const n = daysBetween(todayISO(), due);
  if (n < 0) return `en retard de ${count(-n, "jour", "jours")}`;
  return n === 0 ? "aujourd'hui" : n === 1 ? "demain" : n <= 31 ? `dans ${n} jours` : `le ${formatDate(due)}`;
}

/** Shown before the user asks for the rest: the heaviest come first. */
const FIRST = 6;

/** What needs someone, then what to watch. What was checked and is fine takes one line. */
export function Signals({ signals, muted }: { signals: RadarSignal[]; muted: boolean }) {
  const navigate = useNavigate();
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [checked, setChecked] = useState(false);
  const rows = signals.filter((s) => s.level !== "ok");
  const ok = signals.filter((s) => s.level === "ok");
  const shown = all ? rows : rows.slice(0, FIRST);
  const at = Math.min(active, shown.length - 1);
  const toggle = (id: string) => setOpen(open === id ? null : id);
  useHotkey(["arrowdown", "j"], () => setActive(Math.min(shown.length - 1, at + 1)), { enabled: !muted && !!rows.length });
  useHotkey(["arrowup", "k"], () => setActive(Math.max(0, at - 1)), { enabled: !muted && !!rows.length });
  useHotkey("enter", () => { const url = shown[at]?.url; if (url) navigate(url); }, { enabled: !muted });
  useHotkey(["space", "x"], () => shown[at]?.items?.length && toggle(shown[at].id), { enabled: !muted && !!rows.length });

  return (
    <Card title="À faire" bodyClassName="p-0">
      {!rows.length && <div className="flex items-center gap-2.5 px-4 py-4 text-[13px]"><CircleCheck size={16} className="text-ok" />Rien à traiter ni à surveiller aujourd'hui.</div>}
      {shown.map((s, i) => <Signal key={s.id} signal={s} active={i === at} open={open === s.id} onToggle={() => toggle(s.id)} onHover={() => setActive(i)} />)}
      {(rows.length > FIRST || ok.length > 0) && (
        <div className="flex items-center justify-between gap-4 border-t border-border/60 px-4 py-2.5 text-[12px] text-fg-muted">
          {ok.length > 0 ? <button type="button" aria-expanded={checked} onClick={() => setChecked(!checked)} className="flex items-center gap-2 hover:text-fg"><CircleCheck size={14} className="text-ok" />{count(ok.length, "contrôle sans problème", "contrôles sans problème")}<ChevronDown size={13} className={cn("transition-transform", checked && "rotate-180")} /></button> : <span />}
          {rows.length > FIRST && <button type="button" onClick={() => setAll(!all)} className="font-medium text-fg hover:underline">{all ? "Voir moins" : `Voir les ${rows.length - FIRST} autres`}</button>}
        </div>
      )}
      {checked && <div className="grid grid-cols-2 gap-x-6 gap-y-1 px-4 pb-3 text-[12px] text-fg-muted">{ok.map((s) => (s.url ? <Link key={s.id} to={s.url} className="truncate hover:text-fg hover:underline" title={s.title}>{s.title}</Link> : <span key={s.id} className="truncate" title={s.title}>{s.title}</span>))}</div>}
    </Card>
  );
}

function Signal({ signal: s, active, open, onToggle, onHover }: { signal: RadarSignal; active: boolean; open: boolean; onToggle: () => void; onHover: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const { hasCase } = useHelpScope();
  const help = s.level === "ok" ? undefined : caseForSignal(s, todayISO());
  useEffect(() => {
    if (active && !first.current) ref.current?.scrollIntoView({ block: "nearest" });
    first.current = false; // opening the page must not scroll it down to the list
  }, [active]);
  return (
    <div ref={ref} onMouseEnter={onHover} className={cn("grid grid-cols-[minmax(0,1fr)_auto_24px] gap-x-4 border-b border-border/60 px-4 py-2.5 last:border-0", active && "bg-hover")}>
      <div className="min-w-0">
        <div className="flex items-start gap-2.5 text-[13px] font-medium">
          <span className="flex h-[20px] items-center" title={s.level === "act" ? "À traiter" : "À surveiller"}><Dot tone={s.level === "act" ? "danger" : "warn"} /><span className="sr-only">{s.level === "act" ? "À traiter" : "À surveiller"}</span></span>
          <span>
            {s.url ? <Link to={s.url} className="hover:underline">{s.title}</Link> : s.title}
            <span className="ml-2 whitespace-nowrap text-[11.5px] font-normal text-fg-subtle">{RADAR_AREAS[s.area]}</span>
            {help && hasCase(help.id) && <button type="button" title={help.title} onClick={() => openHelp({ case: help.id })} className="ml-2 whitespace-nowrap text-[11.5px] font-normal text-fg-muted underline decoration-border-strong underline-offset-2 hover:text-fg">Que faire ?</button>}
          </span>
        </div>
        {s.detail && <p className={cn("pl-4 text-[12px] text-fg-muted", !open && "truncate")} title={open ? undefined : s.detail}>{s.detail}</p>}
        {open && (
          <div className="mt-1.5 flex flex-col gap-0.5 pl-4 text-[12px] text-fg-muted">
            {s.items!.map((i, n) => (
              <div key={n} className="flex justify-between gap-4">
                {i.url ? <Link to={i.url} className="truncate hover:text-fg hover:underline">{i.label}</Link> : <span className="truncate">{i.label}</span>}
                {i.amount != null && <span className="tnum whitespace-nowrap">{formatAmount(i.amount)}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="text-right">
        {s.amount != null && <div className="text-[13px] font-semibold tnum">{formatAmount(s.amount)}</div>}
        {s.due && <div className={cn("text-[11.5px]", s.level === "act" ? "text-danger" : "text-fg-muted")}>{dueText(s.due)}</div>}
      </div>
      {s.items?.length ? (
        <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`Détail : ${s.title}`} title="Détail (Espace)" className="flex size-6 items-center justify-center rounded text-fg-subtle hover:bg-muted hover:text-fg"><ChevronDown size={15} className={cn("transition-transform", open && "rotate-180")} /></button>
      ) : s.url ? <Link to={s.url} tabIndex={-1} aria-label={`Ouvrir : ${s.title}`} className="flex size-6 items-center justify-center text-fg-subtle hover:text-fg"><ChevronRight size={15} /></Link> : <span />}
    </div>
  );
}

/* ───────────────────────────── money expected ───────────────────────────── */

type CashView = NonNullable<RadarView["cash"]>;
const short = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(`${iso}T00:00:00`)).replace(".", "");
/** Dinars only: six amounts side by side have no room for millimes. */
const dinars = (n: number) => `${n < 0 ? "−" : n > 0 ? "+" : ""}${formatAmount(Math.abs(Math.round(n / 1000) * 1000)).split(",")[0]}`;

/** Six weeks at a glance: what comes in beside what goes out, and the difference. The amounts are one click away. */
export function CashCard({ cash, onOpen }: { cash: CashView; onOpen?: () => void }) {
  const max = Math.max(1, ...cash.weeks.flatMap((w) => [w.in, w.out]));
  const bar = (n: number, tone: string) => <div className={cn("w-[14px] rounded-t-[4px]", tone)} style={{ height: n ? Math.max(3, (n / max) * 92) : 0 }} />;
  return (
    <Card title="Argent attendu, 6 semaines" actions={onOpen && <Button size="sm" variant="ghost" onClick={onOpen}>Détail</Button>}>
      <div className="mb-3 flex gap-4 text-[11.5px] text-fg-muted">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-mark/85" />Entrées</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-mark/30 dark:bg-mark/45" />Sorties</span>
      </div>
      <div className="grid grid-cols-6">
        {cash.weeks.map((w) => (
          <div key={w.from} title={`Du ${short(w.from)} au ${short(w.to)}\nEntrées : ${formatAmount(w.in)}\nSorties : ${formatAmount(w.out)}`} className="rounded-md text-center hover:bg-hover">
            <div className="flex h-[96px] items-end justify-center gap-[2px] border-b border-border">{bar(w.in, "bg-mark/85")}{bar(w.out, "bg-mark/30 dark:bg-mark/45")}</div>
            <div className="pt-1 text-[10.5px] text-fg-subtle">{short(w.from)}</div>
            <div className={cn("pb-0.5 text-[11.5px] font-medium tnum", w.in < w.out && "text-danger")}>{w.in || w.out ? dinars(w.in - w.out) : "—"}</div>
          </div>
        ))}
      </div>
      {(cash.late.in > 0 || cash.late.out > 0) && <p className="mt-3 border-t border-border/70 pt-2.5 text-[12px] text-fg-muted">Déjà en retard : <span className="tnum">{formatAmount(cash.late.in)}</span> à recevoir, <span className="tnum">{formatAmount(cash.late.out)}</span> à payer.</p>}
    </Card>
  );
}

export function CashTable({ cash }: { cash: CashView }) {
  const cell = (n: number) => (n ? formatAmount(n) : <span className="text-fg-subtle">—</span>);
  const total = cash.weeks.reduce((t, w) => ({ in: t.in + w.in, out: t.out + w.out }), cash.late);
  return (
    <div>
      <table className="w-full table-fixed text-[12.5px]">
        <thead><tr className="border-b border-border text-[11.5px] text-fg-subtle"><th className="h-8 text-left font-medium">Semaine du</th><th className="text-right font-medium">Entrées</th><th className="text-right font-medium">Sorties</th><th className="text-right font-medium">Écart</th></tr></thead>
        <tbody>
          {cash.weeks.map((w) => (
            <tr key={w.from} className="border-b border-border/60">
              <td className="h-8 text-fg-muted">{short(w.from)} – {short(w.to)}</td><td className="text-right tnum">{cell(w.in)}</td><td className="text-right tnum">{cell(w.out)}</td>
              <td className={cn("text-right font-medium tnum", w.in < w.out && "text-danger")}>{w.in || w.out ? formatAmount(w.in - w.out) : ""}</td>
            </tr>
          ))}
          <tr><td className="h-8 text-fg-muted">Déjà en retard</td><td className="text-right tnum">{cell(cash.late.in)}</td><td className="text-right tnum">{cell(cash.late.out)}</td><td /></tr>
        </tbody>
        <tfoot><tr className="border-t border-border font-semibold"><td className="h-9 font-normal text-fg-muted">Total</td><td className="text-right tnum">{formatAmount(total.in)}</td><td className="text-right tnum">{formatAmount(total.out)}</td><td className={cn("text-right tnum", total.in < total.out && "text-danger")}>{formatAmount(total.in - total.out)}</td></tr></tfoot>
      </table>
      <p className="mt-2 text-[11.5px] text-fg-subtle">D'après les échéances des factures, chèques, traites et impôts saisis. Le solde de la banque, les salaires et les avoirs ou acomptes non lettrés n'y sont pas.</p>
    </div>
  );
}

/* ───────────────────────────── goal and thresholds ───────────────────────────── */

export function RadarSettingsDialog({ settings, onClose }: { settings: RadarSettings; onClose: () => void }) {
  const form = useForm(settings);
  const { values: v, set, errors } = form;
  const save = useSave((b: RadarSettings) => api.put(`${RADAR}/settings`, b), { form, invalidate: [[RADAR]], success: "Objectif et seuils enregistrés", onSuccess: onClose });
  const days = (k: "lateDays" | "uninvoicedDays" | "aheadDays", label: string, hint: string) => (
    <Field label={label} hint={hint} error={errors[k]}><IntInput value={v[k]} onValue={(n) => set(k, n ?? 0)} suffix="jours" /></Field>
  );
  const rate = (k: "turnoverDropBp" | "marginBp", label: string, hint: string) => (
    <Field label={label} hint={hint} error={errors[k]}><RateInput value={v[k]} onValue={(n) => set(k, n ?? 0)} suffix="%" /></Field>
  );
  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title="Objectif et seuils" description="Les mêmes pour tous." onSubmit={() => save.mutate(v)}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}
    >
      <Field label="Objectif de ventes du mois, HT" hint="Vide : pas d'objectif, seulement la prévision de fin de mois." error={errors.monthlyGoal}><AmountInput autoFocus value={v.monthlyGoal || null} onValue={(n) => set("monthlyGoal", n ?? 0)} suffix="DT" /></Field>
      <div className="mb-3 mt-5 border-t border-border pt-4 text-[12.5px] font-semibold">Seuils d'alerte</div>
      <div className="grid grid-cols-2 gap-4">
        {days("lateDays", "Factures en retard", "Au-delà, le retard devient « à traiter ».")}
        {days("uninvoicedDays", "Livré ou reçu sans facture", "Signalé après ce délai.")}
        {rate("turnoverDropBp", "Baisse des ventes", "Sur 30 jours. Le double devient « à traiter ».")}
        {rate("marginBp", "Marge minimale", "En dessous, la marge estimée est signalée.")}
        {days("aheadDays", "Prévenir à l'avance", "Échéances fiscales, règlements, articles bientôt épuisés.")}
      </div>
    </Dialog>
  );
}
