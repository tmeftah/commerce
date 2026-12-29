import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, CircleCheck, SlidersHorizontal } from "lucide-react";
import { daysBetween, formatAmount, formatRate, RADAR_AREAS, type RadarFigure, type RadarSettings, type RadarSignal, type RadarView } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, IntInput, RateInput } from "@/components/ui/input";
import { Card, Dot, EmptyState, PageHeader } from "@/components/ui/misc";

const RADAR = "/core/radar";
// other screens change it all the time: always ask again, and keep a screen left open up to date
const useRadar = (enabled = true) => useQuery({ queryKey: [RADAR], queryFn: () => api.get<RadarView>(RADAR), staleTime: 0, refetchInterval: 5 * 60_000, enabled });

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
function headline(signals: RadarSignal[]) {
  const [act, watch] = [signals.filter((s) => s.level === "act").length, signals.filter((s) => s.level === "watch").length];
  if (act) return `${count(act, "point demande", "points demandent")} une action${watch ? `, ${watch} à surveiller` : ""}`;
  return watch ? `Rien d'urgent, ${count(watch, "point", "points")} à surveiller` : "Tout va bien";
}

function dueText(due: string) {
  const n = daysBetween(todayISO(), due);
  if (n < 0) return `en retard de ${count(-n, "jour", "jours")}`;
  return n === 0 ? "aujourd'hui" : n === 1 ? "demain" : n <= 31 ? `dans ${n} jours` : `le ${formatDate(due)}`;
}

/** Where the business stands, and where someone has to step in. Each module reports what the user may see. */
export function RadarPage() {
  const q = useRadar();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState(0);
  const d = q.data;
  const [act, watch, ok] = useMemo(() => (["act", "watch", "ok"] as const).map((l) => d?.signals.filter((s) => s.level === l) ?? []), [d]);
  const rows = [...act, ...watch];
  const move = (n: number) => setActive((a) => Math.max(0, Math.min(rows.length - 1, a + n)));
  useHotkey(["arrowdown", "j"], () => move(1), { enabled: !editing });
  useHotkey(["arrowup", "k"], () => move(-1), { enabled: !editing });
  useHotkey("enter", () => { const url = rows[active]?.url; if (url) navigate(url); }, { enabled: !editing });

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Radar"
        subtitle={d ? headline(d.signals) : " "}
        actions={can("core.radar.manage") && d && <Button icon={<SlidersHorizontal size={14} />} onClick={() => setEditing(true)}>Seuils d'alerte</Button>}
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {loadFailed(q) ? <LoadError query={q} /> : d && (!d.signals.length ? (
          <EmptyState title="Rien à afficher">Le radar ne montre que ce que vos autres droits permettent de voir. Demandez à un administrateur de les compléter.</EmptyState>
        ) : (
          <div className="mx-auto flex max-w-[1240px] flex-col gap-4">
            {d.figures.length > 0 && <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-3">{d.figures.map((f) => <Figure key={f.id} figure={f} />)}</div>}
            <div className={cn("grid items-start gap-4", d.cash || ok.length ? "grid-cols-[minmax(0,1fr)_minmax(0,430px)]" : "")}>
              <div className="flex flex-col gap-4">
                {!rows.length && <Card><div className="flex items-center gap-2.5 text-[13px]"><CircleCheck size={16} className="text-ok" />Rien à traiter ni à surveiller aujourd'hui.</div></Card>}
                {act.length > 0 && <Card title={`À traiter (${act.length})`} bodyClassName="p-0">{act.map((s, i) => <Signal key={s.id} signal={s} active={i === active} onHover={() => setActive(i)} />)}</Card>}
                {watch.length > 0 && <Card title={`À surveiller (${watch.length})`} bodyClassName="p-0">{watch.map((s, i) => <Signal key={s.id} signal={s} active={act.length + i === active} onHover={() => setActive(act.length + i)} />)}</Card>}
              </div>
              <div className="flex flex-col gap-4">
                {d.cash && <Cash cash={d.cash} />}
                {ok.length > 0 && (
                  <Card title={`Tout va bien (${ok.length})`} bodyClassName="px-4 py-2">
                    {ok.map((s) => (
                      <div key={s.id} className="flex items-start gap-2.5 py-1.5 text-[12.5px] text-fg-muted">
                        <CircleCheck size={14} className="mt-0.5 shrink-0 text-ok" />
                        {s.url ? <Link to={s.url} className="hover:text-fg hover:underline">{s.title}</Link> : s.title}
                      </div>
                    ))}
                  </Card>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      {editing && d && <Thresholds settings={d.settings} onClose={() => setEditing(false)} />}
    </div>
  );
}

function Figure({ figure: f }: { figure: RadarFigure }) {
  const body = (
    <>
      <div className="text-[12px] text-fg-muted">{f.label}</div>
      <div className="mt-1 text-[20px] font-semibold tracking-[-0.02em] tnum">
        {f.unit === "rate" ? `${f.value < 0 ? "−" : ""}${formatRate(Math.abs(f.value))}` : <>{formatAmount(f.value)}<span className="ml-1 text-[12px] font-normal text-fg-subtle">DT</span></>}
      </div>
      {f.note && <div className="mt-0.5 text-[11.5px] text-fg-subtle">{f.note}</div>}
    </>
  );
  const box = "block rounded-lg border border-border bg-panel px-4 py-3 shadow-soft";
  return f.url ? <Link to={f.url} className={cn(box, "transition-colors hover:border-border-strong")}>{body}</Link> : <div className={box}>{body}</div>;
}

function Signal({ signal: s, active, onHover }: { signal: RadarSignal; active: boolean; onHover: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: "nearest" }); }, [active]);
  return (
    <div ref={ref} onMouseEnter={onHover} className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 border-b border-border/60 px-4 py-3 last:border-0", active && "bg-hover")}>
      <div className="min-w-0">
        <div className="flex items-start gap-2.5 text-[13px] font-medium">
          <span className="flex h-[20px] items-center"><Dot tone={s.level === "act" ? "danger" : "warn"} /></span>
          <span>
            {s.url ? <Link to={s.url} className="hover:underline">{s.title}</Link> : s.title}
            <span className="ml-2 whitespace-nowrap text-[11.5px] font-normal text-fg-subtle">{RADAR_AREAS[s.area]}</span>
          </span>
        </div>
        {s.detail && <p className="mt-0.5 pl-4 text-[12.5px] text-fg-muted">{s.detail}</p>}
        {!!s.items?.length && (
          <div className="mt-1.5 flex flex-col gap-0.5 pl-4 text-[12px] text-fg-muted">
            {s.items.map((i, n) => (
              <div key={n} className="flex justify-between gap-4">
                {i.url ? <Link to={i.url} className="truncate hover:text-fg hover:underline">{i.label}</Link> : <span className="truncate">{i.label}</span>}
                {i.amount != null && <span className="tnum whitespace-nowrap">{formatAmount(i.amount)}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex items-start gap-2 text-right">
        <div>
          {s.amount != null && <div className="text-[13px] font-semibold tnum">{formatAmount(s.amount)}</div>}
          {s.due && <div className={cn("text-[11.5px]", s.level === "act" ? "text-danger" : "text-fg-muted")}>{dueText(s.due)}</div>}
        </div>
        {s.url && <Link to={s.url} tabIndex={-1} aria-label={`Ouvrir : ${s.title}`} className="mt-0.5 text-fg-subtle hover:text-fg"><ChevronRight size={15} /></Link>}
      </div>
    </div>
  );
}

const short = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(`${iso}T00:00:00`));

/** What is due to come in and go out, week by week. */
function Cash({ cash }: { cash: NonNullable<RadarView["cash"]> }) {
  const max = Math.max(1, ...cash.weeks.flatMap((w) => [w.in, w.out]));
  const bar = (n: number, tone: string) => <div className="mt-1 h-1 rounded-full bg-subtle"><div className={cn("h-1 rounded-full", tone)} style={{ width: `${n ? Math.max(2, (n / max) * 100) : 0}%` }} /></div>;
  const cell = (n: number) => (n ? formatAmount(n) : <span className="text-fg-subtle">—</span>);
  const total = cash.weeks.reduce((t, w) => ({ in: t.in + w.in, out: t.out + w.out }), cash.late);
  return (
    <Card title="Argent attendu, 6 prochaines semaines" bodyClassName="p-0">
      <table className="w-full table-fixed text-[12px]">
        <thead>
          <tr className="border-b border-border/70 text-left text-[11px] text-fg-subtle">
            <th className="h-8 w-[122px] pl-4 font-medium">Semaine du</th><th className="text-right font-medium">Entrées</th><th className="text-right font-medium">Sorties</th><th className="pr-4 text-right font-medium">Écart</th>
          </tr>
        </thead>
        <tbody>
          {cash.weeks.map((w) => (
            <tr key={w.from} className="border-b border-border/60">
              <td className="h-10 pl-4 text-fg-muted">{short(w.from)} – {short(w.to)}</td>
              <td className="pl-3 text-right tnum">{cell(w.in)}{bar(w.in, "bg-fg/80")}</td>
              <td className="pl-3 text-right tnum">{cell(w.out)}{bar(w.out, "bg-fg/35")}</td>
              <td className={cn("pr-4 text-right font-medium tnum", w.in < w.out && "text-danger")}>{w.in || w.out ? formatAmount(w.in - w.out) : ""}</td>
            </tr>
          ))}
          <tr>
            <td className="h-10 pl-4 text-fg-muted">Déjà en retard</td>
            <td className="text-right tnum">{cell(cash.late.in)}</td>
            <td className="text-right tnum">{cell(cash.late.out)}</td>
            <td />
          </tr>
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-subtle font-semibold">
            <td className="h-9 pl-4 font-normal text-fg-muted">Total</td>
            <td className="text-right tnum">{formatAmount(total.in)}</td>
            <td className="text-right tnum">{formatAmount(total.out)}</td>
            <td className={cn("pr-4 text-right tnum", total.in < total.out && "text-danger")}>{formatAmount(total.in - total.out)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="border-t border-border/70 px-4 py-2.5 text-[11.5px] text-fg-subtle">D'après les échéances des factures, chèques, traites et impôts saisis. Le solde de la banque, les salaires et les avoirs ou acomptes non lettrés n'y sont pas.</p>
    </Card>
  );
}

function Thresholds({ settings, onClose }: { settings: RadarSettings; onClose: () => void }) {
  const form = useForm(settings);
  const { values: v, set, errors } = form;
  const save = useSave((b: RadarSettings) => api.put(`${RADAR}/settings`, b), { form, invalidate: [[RADAR]], success: "Seuils enregistrés", onSuccess: onClose });
  const days = (k: "lateDays" | "uninvoicedDays" | "aheadDays", label: string, hint: string) => (
    <Field label={label} hint={hint} error={errors[k]}><IntInput value={v[k]} onValue={(n) => set(k, n ?? 0)} suffix="jours" /></Field>
  );
  const rate = (k: "turnoverDropBp" | "marginBp", label: string, hint: string) => (
    <Field label={label} hint={hint} error={errors[k]}><RateInput value={v[k]} onValue={(n) => set(k, n ?? 0)} suffix="%" /></Field>
  );
  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title="Seuils d'alerte" description="Les mêmes pour tous ceux qui voient le radar." onSubmit={() => save.mutate(v)}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}
    >
      <div className="grid grid-cols-2 gap-4">
        {days("lateDays", "Factures en retard", "Au-delà, la facture passe dans « À traiter ».")}
        {days("uninvoicedDays", "Livré ou reçu sans facture", "Signalé après ce délai.")}
        {rate("turnoverDropBp", "Baisse des ventes", "Sur 30 jours. Le double passe dans « À traiter ».")}
        {rate("marginBp", "Marge minimale", "En dessous, la marge estimée est signalée.")}
        {days("aheadDays", "Prévenir à l'avance", "Pour les échéances fiscales et les règlements.")}
      </div>
    </Dialog>
  );
}

/** On the dashboard: whether the radar is worth opening. */
export function RadarStrip() {
  const { can } = useAuth();
  const d = useRadar(can("core.radar.view")).data;
  if (!d?.signals.length) return null;
  const act = d.signals.filter((s) => s.level === "act");
  const tone = act.length ? "danger" : d.signals.some((s) => s.level === "watch") ? "warn" : "ok";
  return (
    <Link to="/radar" className="flex items-center gap-3 rounded-lg border border-border bg-panel px-4 py-3 text-[12.5px] shadow-soft transition-colors hover:border-border-strong">
      <Dot tone={tone} />
      <span className="whitespace-nowrap font-medium">{headline(d.signals)}</span>
      <span className="min-w-0 flex-1 truncate text-fg-muted">{act.slice(0, 3).map((s) => s.title).join(" · ")}</span>
      <span className="flex items-center gap-1 whitespace-nowrap text-fg-muted">Ouvrir le radar <ChevronRight size={14} /></span>
    </Link>
  );
}
