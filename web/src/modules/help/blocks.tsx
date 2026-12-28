import { useState } from "react";
import { ChevronDown, Compass, FlaskConical, Lightbulb, Play, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { AssistantBox } from "./assistant";
import { assistant } from "./content/assistants";
import { RIGHTS } from "./content/rights";
import { tour } from "./content/tours";
import { DEMOS, DemoPlayer } from "./demo";
import { LABS } from "./labs";
import { RichText } from "./rich";
import { startTour } from "./open";
import type { Block, DemoId, LabId } from "./types";

export const headingId = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** `narrow`: in the help panel. Examples and simulators need room: they open in a window. */
export function Blocks({ blocks, onArticle, narrow }: { blocks: Block[]; onArticle: (id: string) => void; narrow?: boolean }) {
  return <div className={cn("flex flex-col", narrow ? "gap-3 text-[13px] leading-relaxed" : "gap-4 text-[14px] leading-[1.65]")}>{blocks.map((b, i) => <BlockView key={i} block={b} onArticle={onArticle} narrow={narrow} />)}</div>;
}

function BlockView({ block: b, onArticle, narrow }: { block: Block; onArticle: (id: string) => void; narrow?: boolean }) {
  const rich = (x: string) => <RichText onArticle={onArticle}>{x}</RichText>;
  switch (b.t) {
    case "p":
      return <p>{rich(b.x)}</p>;
    case "h":
      return <h2 id={narrow ? undefined : headingId(b.x)} className={cn("scroll-mt-4 font-semibold tracking-[-0.015em]", narrow ? "mt-2 text-[13.5px]" : "mt-4 text-[17px]")}>{b.x}</h2>;
    case "steps":
      return (
        <ol className={cn("flex flex-col", narrow ? "gap-2.5" : "gap-3")}>
          {b.items.map((s, i) => (
            <li key={i} className="flex gap-3">
              <span className={cn("flex shrink-0 items-center justify-center rounded-full border border-border bg-subtle font-semibold text-fg-muted tnum", narrow ? "size-5 text-[11px]" : "mt-px size-6 text-[12px]")}>{i + 1}</span>
              <span className="min-w-0">{rich(s)}</span>
            </li>
          ))}
        </ol>
      );
    case "list":
      return <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-fg-subtle">{b.items.map((s, i) => <li key={i}>{rich(s)}</li>)}</ul>;
    case "tip":
    case "warn": {
      const Icon = b.t === "tip" ? Lightbulb : TriangleAlert;
      return (
        <div className={cn("flex gap-2.5 rounded-lg px-3.5 py-3", b.t === "tip" ? "bg-subtle" : "bg-warn/10")}>
          <Icon size={15} className={cn("mt-[3px] shrink-0", b.t === "tip" ? "text-fg-muted" : "text-warn")} />
          <div className="min-w-0">{b.t === "warn" && <span className="sr-only">Attention. </span>}{rich(b.x)}</div>
        </div>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className={cn("w-full text-left", narrow ? "text-[12.5px]" : "text-[13px]")}>
            <thead><tr className="border-b border-border bg-subtle/60 text-[12px] text-fg-muted">{b.head.map((h, i) => <th key={i} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, i) => <tr key={i} className="border-b border-border/60 last:border-0">{r.map((c, k) => <td key={k} className={cn("px-3 py-2 align-top", k === 0 && "font-medium")}>{rich(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case "faq":
      return (
        <div className="divide-y divide-border rounded-lg border border-border">
          {b.items.map((f) => (
            <details key={f.q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] font-medium hover:bg-hover [&::-webkit-details-marker]:hidden">
                {f.q}<ChevronDown size={14} className="shrink-0 text-fg-subtle transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-3.5 pb-3 text-[13px] leading-relaxed text-fg-muted">{rich(f.a)}</div>
            </details>
          ))}
        </div>
      );
    case "demo":
      return narrow ? <DemoButton id={b.id} /> : <div className="my-2"><DemoPlayer demo={DEMOS[b.id]} /></div>;
    case "lab": {
      const { Component } = LABS[b.id];
      return narrow ? <LabButton id={b.id} /> : <div className="my-2 leading-normal"><Component /></div>;
    }
    case "tour":
      return <TourCard id={b.id} />;
    case "assistant": {
      const a = assistant(b.id);
      return a ? <div className="leading-normal"><AssistantBox assistant={a} onArticle={onArticle} /></div> : null;
    }
  }
}

function OpenCard({ icon: Icon, title, note, children }: { icon: typeof Play; title: string; note: string; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-3 rounded-lg border border-border bg-panel p-2.5 text-left shadow-soft transition-colors hover:border-border-strong hover:bg-hover">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-fg"><Icon size={14} /></span>
        <span className="min-w-0"><span className="block text-[13px] font-medium leading-snug">{title}</span><span className="block text-[12px] leading-snug text-fg-muted">{note}</span></span>
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={title} className="top-[5vh] max-h-[90vh] w-[min(980px,calc(100vw-32px))]">{children(() => setOpen(false))}</Dialog>
    </>
  );
}
export const DemoButton = ({ id }: { id: DemoId }) => (
  <OpenCard icon={Play} title={DEMOS[id].title} note={`Exemple à jouer · ${DEMOS[id].steps.length} étapes`}>{(close) => <DemoPlayer demo={DEMOS[id]} compactEnd onLeave={close} />}</OpenCard>
);
export function LabButton({ id }: { id: LabId }) {
  const { title, summary, Component } = LABS[id];
  return <OpenCard icon={FlaskConical} title={title} note={summary}>{() => <Component />}</OpenCard>;
}

/** Starts the guide on the real screens. */
function TourCard({ id }: { id: string }) {
  const { can } = useAuth();
  const t = tour(id);
  if (!t) return null;
  const allowed = can(t.right);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel p-3 leading-normal shadow-soft">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-subtle"><Compass size={15} /></span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">Visite guidée : {t.title.charAt(0).toLowerCase() + t.title.slice(1)}</div>
        <div className="text-[12px] text-fg-muted">{allowed ? "Dans vos vrais écrans. Vous faites chaque geste, l'application vous montre où." : `Il vous faut le droit « ${RIGHTS[t.right]} ».`}</div>
      </div>
      {allowed && <Button size="sm" variant="primary" onClick={() => startTour(t.id)}>Me guider</Button>}
    </div>
  );
}
