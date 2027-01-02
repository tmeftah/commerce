import { useState, type DragEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, GripVertical, Maximize2, Plus, X } from "lucide-react";
import { ABC_GROUPS, changeOf, formatAmount, formatRate, MAX_FIGURES, signedAmount, signedRate, type AbcFilter, type AbcGroup, type RadarDrivers, type RadarFigure, type RadarRange } from "@app/shared";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { AbcMark } from "@/components/abc-mark";

/** Below this change, in basis points, nothing is coloured: business is never flat. */
const NOTABLE = 500;
const tenth = (bp: number) => Math.round(bp / 10) * 10;
const monthOf = (m: string, month: "short" | "long") => new Intl.DateTimeFormat("fr-FR", month === "long" ? { month, year: "numeric" } : { month }).format(new Date(`${m}-01T00:00:00`)).replace(".", "");

/** The number, with what matters least (millimes, unit) in small. */
function Value({ figure: f, large }: { figure: RadarFigure; large?: boolean }) {
  const sign = f.value < 0 ? "−" : "";
  const small = cn("font-normal text-fg-subtle", large ? "text-[18px]" : "text-[13px]");
  const [whole, millimes] = formatAmount(Math.abs(f.value)).split(",");
  return (
    <span className={cn("whitespace-nowrap font-semibold tracking-[-0.025em] tnum", large ? "text-[36px] leading-[1.15]" : "text-[21px] leading-[1.25]")}>
      {f.unit === "amount" ? <>{sign}{whole}<span className={small}>,{millimes} DT</span></> : f.unit === "rate" ? `${sign}${formatRate(tenth(Math.abs(f.value)))}` : f.value}
    </span>
  );
}

/** `short`: the compared period only in the tooltip, it is the same for all and written on the large figure. */
function Change({ figure: f, range, short }: { figure: RadarFigure; range: RadarRange; short?: boolean }) {
  if (f.previous === undefined) return null;
  const bp = changeOf(f.value, f.previous);
  if (bp === null) return <span className="text-fg-subtle">Rien à comparer : {range.beforeLabel}</span>;
  const good = f.better && Math.abs(bp) >= NOTABLE ? (bp > 0) === (f.better === "up") : null;
  const Icon = bp >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className={cn("flex items-center gap-0.5 whitespace-nowrap font-medium tnum", good === null ? "text-fg-muted" : good ? "text-ok" : "text-danger")}><Icon size={13} />{signedRate(tenth(bp))}</span>
      <span className="truncate text-fg-subtle" title={`Contre ${formatAmount(f.previous)}, ${range.beforeLabel}`}>contre {formatAmount(f.previous)}{!short && `, ${range.beforeLabel}`}</span>
    </span>
  );
}

/** Reached so far, and in light where the month should end. */
function Progress({ progress: p }: { progress: NonNullable<RadarFigure["progress"]> }) {
  const width = (bp: number) => `${Math.max(0, Math.min(100, bp / 100))}%`;
  return (
    <div className="relative h-2 overflow-hidden rounded-full bg-subtle" role="img" aria-label={`${formatRate(p.done)} atteints, ${formatRate(p.expected)} prévus`}>
      <div className="absolute inset-y-0 left-0 rounded-full bg-mark/25 dark:bg-mark/40" style={{ width: width(p.expected) }} />
      <div className="absolute inset-y-0 left-0 rounded-full bg-mark/85" style={{ width: width(p.done) }} />
    </div>
  );
}

/** Twelve months in bars, the current one in dark. The amount shows on hover. */
function Trend({ trend, height }: { trend: NonNullable<RadarFigure["trend"]>; height: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...trend.map((m) => m.value));
  const room = height - 18;
  return (
    <div className="flex gap-[3px]" style={{ height }} onMouseLeave={() => setHover(null)}>
      {trend.map((m, i) => {
        const h = m.value > 0 ? Math.max(3, (m.value / max) * room) : 0;
        return (
          <div key={m.month} className="relative flex flex-1 flex-col justify-end" onMouseEnter={() => setHover(i)}>
            <div className="flex justify-center border-b border-border"><div className={cn("w-[70%] max-w-[26px] rounded-t-[4px] transition-colors", i === hover ? "bg-mark/60" : i === trend.length - 1 ? "bg-mark/85" : "bg-mark/25 dark:bg-mark/40")} style={{ height: h }} /></div>
            <div className="h-[17px] pt-0.5 text-center text-[10px] leading-[15px] text-fg-subtle">{monthOf(m.month, "short")}</div>
            {hover === i && (
              <div className={cn("pointer-events-none absolute z-10 whitespace-nowrap rounded-md border border-border bg-panel px-2 py-1 text-left text-[11.5px] shadow-pop", i < 2 ? "left-0" : i > 9 ? "right-0" : "left-1/2 -translate-x-1/2")} style={{ bottom: Math.min(h + 22, height - 20) }}>
                <div className="text-fg-muted">{monthOf(m.month, "long")}</div>
                <div className="font-medium tnum">{formatAmount(m.value)} DT</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Drivers({ group, count, links }: { group: RadarDrivers; count?: number; links?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[11.5px] text-fg-subtle">{group.title}</div>
      {group.items.slice(0, count).map((i, n) => (
        <div key={n} className="flex h-[26px] items-center justify-between gap-3 text-[12.5px]">
          {links && i.url ? <Link to={i.url} className="truncate hover:underline" title={i.label}>{i.label}</Link> : <span className="truncate" title={i.label}>{i.label}</span>}
          <span className={cn("whitespace-nowrap tnum", group.signed ? (i.amount < 0 ? "text-danger" : "text-ok") : "text-fg-muted")}>{group.count ? i.amount : group.signed ? signedAmount(i.amount) : formatAmount(i.amount)}</span>
        </div>
      ))}
    </div>
  );
}
const articles = (n: number) => `${n} ${n > 1 ? "articles" : "article"}`;
const percent = (bp: number) => `${Math.round(bp / 100)} %`;

/** The classes in plain words, each a way into its list, with what to do about it. */
function AbcLarge({ figure: f, onOpen }: { figure: RadarFigure; onOpen?: () => void }) {
  const groups = f.abc!;
  const total = groups.reduce((n, g) => n + g.count, 0);
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-[13px] text-fg-muted">
        {f.label}
        {onOpen && <button type="button" onClick={onOpen} className="text-[12px] hover:text-fg hover:underline">Voir le détail</button>}
      </div>
      <p className="mt-1 text-[19px] leading-snug tracking-[-0.015em] text-fg-muted"><strong className="font-semibold text-fg">{articles(f.value)}</strong> sur {total} {f.value > 1 ? "font" : "fait"} <strong className="font-semibold text-fg">{percent(groups[0].sold)}</strong> de vos ventes.</p>
      <div className="-mx-2 mt-auto pt-3">
        {groups.filter((g) => g.count).map((g) => (
          <div key={g.key} className="group relative grid grid-cols-[22px_minmax(0,1fr)_minmax(0,150px)_96px] items-center gap-x-3 rounded-md px-2 py-[5px] hover:bg-hover">
            <AbcMark group={g.key} />
            <div className={cn("min-w-0 leading-tight", g.key === "none" && "col-span-2")}>
              <Link to={abcUrl(g.key)} className="text-[12.5px] font-medium after:absolute after:inset-0 after:rounded-md">{ABC_GROUPS[g.key].name}</Link>
              <div className="truncate text-[11.5px] text-fg-subtle" title={ABC_GROUPS[g.key].advice}>{ABC_GROUPS[g.key].advice}</div>
            </div>
            {g.key !== "none" && <div className="text-[11.5px] text-fg-muted"><Bar bp={g.sold} /><span className="tnum">{percent(g.sold)}</span> des ventes</div>}
            <div className="text-right text-[12px]">
              {g.low > 0 && g.key !== "none"
                ? <Link to={`${abcUrl(g.key)}&filter=low`} title="Sous leur seuil" className={cn("relative z-10 whitespace-nowrap font-medium hover:underline", g.key === "A" ? "text-danger" : "text-warn")}>{g.low} à commander</Link>
                : <span className="whitespace-nowrap text-fg-subtle tnum">{articles(g.count)}</span>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
const abcUrl = (key: AbcFilter) => `/stock?abc=${key}`;
const Bar = ({ bp, light }: { bp: number; light?: boolean }) => <span className="mb-1 block h-1.5 rounded-full bg-subtle"><span className={cn("block h-1.5 rounded-full", light ? "bg-mark/30 dark:bg-mark/45" : "bg-mark/80")} style={{ width: `${bp ? Math.max(2, bp / 100) : 0}%` }} /></span>;

/** The same with the money in stock beside the sales, and what the two say together. */
function AbcDetail({ groups }: { groups: AbcGroup[] }) {
  const known = groups[0].tied !== undefined;
  const slow = groups.filter((g) => g.key === "C" || g.key === "none");
  const [sold, tied] = [slow.reduce((n, g) => n + g.sold, 0), slow.reduce((n, g) => n + (g.tied ?? 0), 0)];
  return (
    <div>
      <div className={cn("grid items-center gap-x-6 gap-y-2.5 text-[12.5px]", known ? "grid-cols-[minmax(0,1fr)_150px_150px]" : "grid-cols-[minmax(0,1fr)_220px]")}>
        <span /><span className="text-[11.5px] text-fg-subtle">Part des ventes</span>{known && <span className="text-[11.5px] text-fg-subtle">Part de l'argent en stock</span>}
        {groups.filter((g) => g.count).map((g) => (
          <div key={g.key} className="contents">
            <div className="flex min-w-0 items-center gap-3"><AbcMark group={g.key} /><span className="min-w-0"><Link to={abcUrl(g.key)} className="font-medium hover:underline">{ABC_GROUPS[g.key].name}</Link><span className="ml-2 text-fg-subtle">{articles(g.count)}</span><span className="block text-[11.5px] text-fg-subtle">{ABC_GROUPS[g.key].advice}</span></span></div>
            <div className="tnum"><Bar bp={g.sold} />{percent(g.sold)}</div>
            {known && <div className="tnum"><Bar bp={g.tied!} light />{percent(g.tied!)}</div>}
          </div>
        ))}
      </div>
      {known && tied > sold && <p className="mt-3 text-[13px]">Les petites ventes et les articles sans vente font {percent(sold)} des ventes, mais retiennent {percent(tied)} de l'argent en stock : c'est là que vous pouvez réduire en perdant peu de ventes.</p>}
      <p className="mt-3 text-[11.5px] text-fg-subtle">C'est l'analyse ABC, sur un an et au coût d'achat. A : les articles qui font les premiers 80 % des ventes. B : jusqu'à 95 %. C : le reste.</p>
    </div>
  );
}
const groupsOf = (f: RadarFigure) => (f.drivers ?? []).filter((g) => g.items.length);

function Tile({ figure: f, range, large }: { figure: RadarFigure; range: RadarRange; large: boolean }) {
  const group = groupsOf(f)[0];
  return (
    <>
      <div className={cn("truncate text-fg-muted", large ? "text-[13px]" : "text-[12px]")}>{f.label}</div>
      <div className={large ? "mt-1" : "mt-0.5"}><Value figure={f} large={large} /></div>
      <div className="mt-0.5 flex min-w-0 flex-col gap-0.5 text-[11.5px] text-fg-subtle">
        <Change figure={f} range={range} short={!large} />
        {f.note && (large || f.previous === undefined) && <span className={large ? "" : "line-clamp-2"} title={f.note}>{f.note}</span>}
      </div>
      {f.progress && <div className="mt-2"><Progress progress={f.progress} /></div>}
      {large && (f.trend ? <div className="mt-auto pt-3"><Trend trend={f.trend} height={112} /></div> : group && <div className="mt-auto pt-3"><Drivers group={group} count={4} /></div>)}
    </>
  );
}

interface Editing {
  /** Figures that could be added. */
  others: RadarFigure[];
  onChange: (ids: string[]) => void;
}

/** The figures, the first one in large. `editing`: they move and come off, and the others wait below. */
export function Figures({ figures, range, onOpen, editing }: { figures: RadarFigure[]; range: RadarRange; onOpen: (f: RadarFigure) => void; editing?: Editing }) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const ids = figures.map((f) => f.id);
  const place = (id: string, at: number) => {
    const rest = ids.filter((x) => x !== id);
    rest.splice(at, 0, id);
    editing!.onChange(rest);
  };
  const full = ids.length >= MAX_FIGURES;
  const few = figures.length <= 3;
  const frame = (i: number) => cn(
    "relative flex min-w-0 flex-col rounded-lg border border-border bg-panel text-left shadow-soft",
    i === 0 ? cn("px-5 py-4", figures.length === 1 ? "col-span-4" : "col-span-2 row-span-2") : cn("min-h-[108px] px-4 py-3", few && "col-span-2", figures.length === 2 && "row-span-2"),
  );
  const drop = (f: RadarFigure, i: number) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", f.id); setDrag(f.id); },
    onDragOver: (e: DragEvent) => { if (drag) { e.preventDefault(); setOver(f.id); } },
    onDrop: (e: DragEvent) => { e.preventDefault(); if (drag && drag !== f.id) place(drag, i); },
    onDragEnd: () => { setDrag(null); setOver(null); },
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-4 gap-3">
        {figures.map((f, i) => editing ? (
          <div key={f.id} {...drop(f, i)} className={cn(frame(i), "cursor-grab border-dashed border-border-strong pt-9", drag === f.id && "opacity-40", over === f.id && drag !== f.id && "border-solid border-fg")}>
            <div className="absolute inset-x-2 top-1.5 flex items-center gap-0.5 text-fg-subtle">
              <GripVertical size={14} className="mr-auto" />
              {i > 0 && <Tool label="Afficher en grand" onClick={() => place(f.id, 0)}><Maximize2 size={12} /></Tool>}
              <Tool label="Avancer" disabled={i === 0} onClick={() => place(f.id, i - 1)}><ArrowLeft size={13} /></Tool>
              <Tool label="Reculer" disabled={i === ids.length - 1} onClick={() => place(f.id, i + 1)}><ArrowRight size={13} /></Tool>
              <Tool label="Retirer" disabled={ids.length === 1} onClick={() => editing.onChange(ids.filter((x) => x !== f.id))}><X size={13} /></Tool>
            </div>
            {i === 0 && f.abc ? <div className="pointer-events-none"><AbcLarge figure={f} /></div> : <Tile figure={f} range={range} large={i === 0} />}
          </div>
        ) : i === 0 && f.abc ? (
          <div key={f.id} className={frame(i)}><AbcLarge figure={f} onOpen={() => onOpen(f)} /></div>
        ) : (
          <button key={f.id} type="button" onClick={() => onOpen(f)} aria-label={`${f.label} : voir le détail`} className={cn(frame(i), "transition-colors hover:border-border-strong")}>
            <Tile figure={f} range={range} large={i === 0} />
          </button>
        ))}
      </div>
      {editing && editing.others.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="mr-1 text-fg-muted">{full ? `${MAX_FIGURES} chiffres au plus : retirez-en un pour en ajouter.` : "Ajouter :"}</span>
          {editing.others.map((f) => <Button key={f.id} size="sm" disabled={full} icon={<Plus size={12} />} onClick={() => editing.onChange([...ids, f.id])}>{f.label}</Button>)}
        </div>
      )}
    </div>
  );
}

function Tool({ label, children, ...props }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <button type="button" title={label} aria-label={label} className="flex size-6 items-center justify-center rounded hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-30" {...props}>{children}</button>;
}

/** What is behind a figure: its year, and who or what makes it. `extra`: more from the page (weeks, goal). */
export function FigureDetail({ figure: f, range, onClose, extra, actions }: { figure: RadarFigure; range: RadarRange; onClose: () => void; extra?: ReactNode; actions?: ReactNode }) {
  const navigate = useNavigate();
  const [table, setTable] = useState(false);
  const groups = groupsOf(f);
  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title={f.label} className="w-[min(720px,calc(100vw-32px))]"
      footer={(actions || f.url) && <>{actions}{f.url && <Button variant="primary" autoFocus onClick={() => navigate(f.url!)}>Ouvrir la liste</Button>}</>}
    >
      <div className="flex flex-col gap-5">
        <div>
          <Value figure={f} large />
          <div className="mt-1 flex flex-col gap-0.5 text-[12.5px] text-fg-muted">
            <Change figure={f} range={range} />
            {f.note && <span>{f.note}</span>}
          </div>
          {f.progress && <div className="mt-3"><Progress progress={f.progress} /></div>}
          {f.insight && <p className="mt-3 text-[13px]">{f.insight.text}</p>}
        </div>
        {extra}
        {f.abc && <AbcDetail groups={f.abc} />}
        {f.trend && (
          <div>
            <div className="mb-2 flex items-center justify-between text-[11.5px] text-fg-subtle">Les 12 derniers mois<button type="button" className="hover:text-fg hover:underline" onClick={() => setTable(!table)}>{table ? "Voir le graphique" : "Voir les chiffres"}</button></div>
            {table ? (
              <div className="grid grid-cols-3 gap-x-6 text-[12.5px]">{f.trend.map((m) => <div key={m.month} className="flex h-7 items-center justify-between border-b border-border/60"><span className="text-fg-muted">{monthOf(m.month, "long")}</span><span className="tnum">{formatAmount(m.value)}</span></div>)}</div>
            ) : <Trend trend={f.trend} height={130} />}
          </div>
        )}
        {groups.length > 0 && <div className={cn("grid gap-x-8 gap-y-4", groups.length > 1 && "grid-cols-2")}>{groups.map((g) => <Drivers key={g.title} group={g} links />)}</div>}
      </div>
    </Dialog>
  );
}
