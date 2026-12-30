import { useState } from "react";
import { Link } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, FileClock, LayoutGrid, SlidersHorizontal, Target } from "lucide-react";
import { briefing, figuresOf, RADAR_COMPARES, RADAR_PERIODS, RADAR_VIEWS, type RadarCompare, type RadarFigure, type RadarPeriod, type RadarView, type RadarViewId } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { useTableLayout } from "@/lib/table-layout";
import { cn } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Card, Dot, EmptyState, PageHeader, Tabs } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { FigureDetail, Figures } from "./figures";
import { CashCard, CashTable, headline, RADAR, RadarSettingsDialog, Signals } from "./signals";

interface Choice { view: RadarViewId; period: RadarPeriod; compare: RadarCompare }

/** What was last looked at, kept in this browser for each user: a shop's computer is shared. */
function useChoice(userId: number | undefined): [Choice, (c: Partial<Choice>) => void] {
  const key = `dashboard.${userId}`;
  const [choice, setChoice] = useState<Choice>(() => {
    let saved: Partial<Choice> = {};
    try { saved = JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}; } catch { /* unreadable: start afresh */ }
    return {
      view: RADAR_VIEWS.find((v) => v.id === saved.view)?.id ?? "all",
      period: Object.hasOwn(RADAR_PERIODS, saved.period ?? "") ? saved.period! : "30d",
      compare: Object.hasOwn(RADAR_COMPARES, saved.compare ?? "") ? saved.compare! : "previous",
    };
  });
  return [choice, (c) => {
    const next = { ...choice, ...c };
    setChoice(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private browsing: for this visit only */ }
  }];
}

/** The start page: what matters most in a sentence or two, a few figures, and what to do about it. */
export function Dashboard() {
  const { me, can } = useAuth();
  const [choice, choose] = useChoice(me?.user.id);
  const { period, compare } = choice;
  // other screens change it all the time: always ask again, and keep a screen left open up to date
  const q = useQuery({ queryKey: [RADAR, { period, compare }], queryFn: () => api.get<RadarView>(RADAR, { period, compare }), staleTime: 0, refetchInterval: 5 * 60_000, placeholderData: keepPreviousData });
  const d = q.data;

  const views = RADAR_VIEWS.filter((v) => v.id === "all" || (d?.figures.filter((f) => v.areas.includes(f.area)).length ?? 0) > 1);
  // one job, one view: the overview would only repeat it
  const several = views.length > 2;
  const view = (several && views.find((v) => v.id === choice.view)) || RADAR_VIEWS[0];
  const { layout, setLayout } = useTableLayout(`home.${view.id}`);
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);

  const figures = d ? figuresOf(view, d.figures, layout?.order) : [];
  const signals = d?.signals.filter((s) => view.areas.includes(s.area)) ?? [];
  const news = d ? briefing(d.figures.filter((f) => view.areas.includes(f.area))) : [];
  const drafts = view.id === "all" || view.id === "sales" ? d?.drafts ?? [] : [];
  const hidden = layout?.hidden ?? [];
  const cash = view.areas.includes("money") && d?.cash ? d.cash : null;
  const showCash = cash && !hidden.includes("cash");
  const opened = d?.figures.find((f) => f.id === detail);
  const manage = can("core.radar.manage") && !!d?.settings;
  // a storekeeper's figures are all of today: a period would change nothing
  const dated = d?.figures.some((f) => f.previous !== undefined) ?? false;
  const busy = editing || settings || !!opened;

  const save = (order: string[], hide = hidden) =>
    // figures that a right or a module hides today keep their place for the day they come back
    setLayout({ order: [...order, ...(layout?.order ?? []).filter((id) => !d!.figures.some((f) => f.id === id))], hidden: hide });
  const go = (id: RadarViewId) => { choose({ view: id }); setEditing(false); };
  useHotkey(["1", "2", "3", "4"], (e) => { const v = views[Number(e.code.slice(-1)) - 1]; if (v) go(v.id); }, { enabled: several && !busy });
  useHotkey("escape", () => setEditing(false), { enabled: editing });

  const hour = new Date().getHours();
  const nothing = d && !d.figures.length && !d.signals.length && !d.drafts.length;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={`${hour < 18 ? "Bonjour" : "Bonsoir"}, ${me?.user.name.split(" ")[0]}`}
        subtitle={d?.signals.length ? headline(d.signals) : new Intl.DateTimeFormat("fr-FR", { dateStyle: "full" }).format(new Date())}
        actions={d && !nothing && (editing ? <>
          {layout && <Button variant="ghost" onClick={() => setLayout(null)}>Revenir au choix d'origine</Button>}
          <Button variant="primary" icon={<Check size={14} />} onClick={() => setEditing(false)}>Terminé</Button>
        </> : <>
          {manage && <Button icon={<SlidersHorizontal size={14} />} onClick={() => setSettings(true)}>Objectif et seuils</Button>}
          {d.figures.length > 0 && <Button icon={<LayoutGrid size={14} />} onClick={() => setEditing(true)}>Personnaliser</Button>}
        </>)}
      >
        {d && (several || dated) && (
          <div className="flex min-h-10 items-end justify-between gap-4">
            {several ? <Tabs value={view.id} onChange={go} tabs={views.map((v) => ({ value: v.id, label: <>{v.label}{v.id !== "all" && d.signals.some((s) => s.level === "act" && v.areas.includes(s.area)) && <span title="Demande une action"><Dot tone="danger" /></span>}</> }))} /> : <span />}
            {dated && <div className="flex items-center gap-2 pb-1.5 pr-6">
              <div role="group" aria-label="Période" className="flex rounded-md border border-border p-0.5">
                {(Object.keys(RADAR_PERIODS) as RadarPeriod[]).map((p) => <button key={p} type="button" aria-pressed={period === p} onClick={() => choose({ period: p })} className={cn("h-6 whitespace-nowrap rounded px-2 text-[12px] text-fg-muted hover:text-fg", period === p && "bg-subtle font-medium text-fg")}>{RADAR_PERIODS[p]}</button>)}
              </div>
              <Select aria-label="Comparer à" title="Comparer à" className="h-7 w-[136px] text-[12px]" value={period === "year" ? "year" : compare} disabled={period === "year"} onChange={(e) => choose({ compare: e.target.value as RadarCompare })}>
                {Object.entries(RADAR_COMPARES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </Select>
            </div>}
          </div>
        )}
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
        {loadFailed(q) ? <LoadError query={q} /> : nothing ? <EmptyState title="Bienvenue">Utilisez <Kbd>mod+k</Kbd> pour naviguer.</EmptyState> : d && (
          <div className={cn("mx-auto flex max-w-[1240px] flex-col gap-3 transition-opacity", q.isPlaceholderData && "opacity-60")}>
            {news.length > 0 && !editing && <News figures={news} onOpen={(f) => setDetail(f.id)} />}
            {figures.length > 0 && (
              <Figures figures={figures} range={d.range} onOpen={(f) => setDetail(f.id)} editing={editing ? { others: d.figures.filter((f) => !figures.includes(f)), onChange: (ids) => save(ids) } : undefined} />
            )}
            {editing && cash && <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" className="accent-[var(--accent)]" checked={!!showCash} onChange={() => save(figures.map((f) => f.id), showCash ? [...hidden, "cash"] : hidden.filter((h) => h !== "cash"))} />Afficher l'argent attendu sur 6 semaines</label>}
            {!editing && (
              <div className={cn("grid items-start gap-3", showCash && signals.length > 0 && "grid-cols-[minmax(0,1fr)_minmax(0,390px)]")}>
                {signals.length > 0 && <Signals key={view.id} signals={signals} muted={busy} />}
                {(showCash || drafts.length > 0) && (
                  <div className="flex flex-col gap-3">
                    {showCash && <CashCard cash={cash} onOpen={d.figures.some((f) => f.id === "cash.net") ? () => setDetail("cash.net") : undefined} />}
                    {drafts.length > 0 && (
                      <Card bodyClassName="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[12.5px]">
                        <span className="flex items-center gap-2 text-fg-muted"><FileClock size={14} />Brouillons à finir</span>
                        {drafts.map((x) => <Link key={x.url} to={x.url} className="hover:underline">{x.label} <span className="font-medium tnum">{x.count}</span></Link>)}
                      </Card>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {opened && d && (
        <FigureDetail
          figure={opened} range={d.range} onClose={() => setDetail(null)}
          extra={opened.id === "cash.net" && d.cash ? <CashTable cash={d.cash} /> : undefined}
          actions={opened.id === "sales.goal" && manage ? <Button icon={<Target size={14} />} onClick={() => { setDetail(null); setSettings(true); }}>{d.settings!.monthlyGoal ? "Changer l'objectif" : "Fixer un objectif"}</Button> : undefined}
        />
      )}
      {settings && d?.settings && <RadarSettingsDialog settings={d.settings} onClose={() => setSettings(false)} />}
    </div>
  );
}

/** The heaviest news in plain words, each leading to its figure. */
function News({ figures, onOpen }: { figures: RadarFigure[]; onOpen: (f: RadarFigure) => void }) {
  return (
    <section aria-label="L'essentiel" className={cn("grid overflow-hidden rounded-lg border border-border bg-panel shadow-soft", { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" }[figures.length])}>
      {figures.map((f) => (
        <button key={f.id} type="button" onClick={() => onOpen(f)} className="flex items-start gap-2.5 border-l border-border px-4 py-3 text-left text-[13px] leading-snug transition-colors first:border-l-0 hover:bg-hover">
          <span className="flex h-[18px] items-center"><Dot tone={{ good: "ok", bad: "danger", info: "neutral" }[f.insight!.tone] as "ok" | "danger" | "neutral"} /></span>
          <span>{f.insight!.text}</span>
        </button>
      ))}
    </section>
  );
}
