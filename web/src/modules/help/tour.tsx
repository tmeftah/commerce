import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { tour as tourById } from "./content/tours";
import { RichText } from "./rich";
import { onTourStart, windowOpen } from "./open";
import { useHelpState } from "./state";
import type { TourTarget } from "./types";

const visible = (el: Element | null | undefined): el is HTMLElement => {
  const r = el?.getBoundingClientRect();
  return !!r && r.width > 0 && r.height > 0;
};
const text = (el: Element) => (el.textContent ?? "").trim();

/** The element a step talks about, on the screen as it is now. */
export function findTarget(t: TourTarget): HTMLElement | null {
  if ("nav" in t) return [...document.querySelectorAll(`aside a[href="${t.nav}"]`)].find(visible) ?? null;
  if ("css" in t) return [...document.querySelectorAll(t.css)].find(visible) ?? null;
  if ("button" in t) return [...document.querySelectorAll("main button, main a, main [role=tab]")].filter(visible).find((b) => text(b).startsWith(t.button)) as HTMLElement ?? null;
  const label = [...document.querySelectorAll("main label")].filter(visible).find((l) => text(l.firstElementChild ?? l).startsWith(t.field));
  return (label?.querySelector<HTMLElement>("input, select, textarea, button") ?? label ?? null) as HTMLElement | null;
}

const CARD = 320;
const GAP = 14;
interface Box { left: number; top: number; width: number; height: number }

/** Next to the target, where there is room; in a corner when there is no target. */
function place(r: Box | null, height: number, field: boolean): { left: number; top: number } {
  const { innerWidth: w, innerHeight: h } = window;
  const clampX = (x: number) => Math.max(12, Math.min(x, w - CARD - 12));
  const clampY = (y: number) => Math.max(12, Math.min(y, h - height - 12));
  if (!r) return { left: w - CARD - 20, top: h - height - 20 };
  if (r.left < 260 && r.left + r.width + GAP + CARD < w) return { left: r.left + r.width + GAP, top: clampY(r.top - 8) };
  // a list opens under a field: beside it, or above
  if (field && r.left + r.width + GAP + CARD < w) return { left: r.left + r.width + GAP, top: clampY(r.top - 8) };
  if (field && r.top - GAP - height > 0) return { left: clampX(r.left), top: r.top - GAP - height };
  if (r.top + r.height + GAP + height < h) return { left: clampX(r.left + r.width / 2 - CARD / 2), top: r.top + r.height + GAP };
  if (r.top - GAP - height > 0) return { left: clampX(r.left + r.width / 2 - CARD / 2), top: r.top - GAP - height };
  return { left: clampX(r.left - CARD - GAP), top: clampY(r.top) };
}

/** Guided tour: a ring around what to click, a card that says why. The user does everything. */
export function TourCoach() {
  const { pathname } = useLocation();
  const { setDone } = useHelpState();
  const [run, setRun] = useState<{ id: string; i: number } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [missing, setMissing] = useState(false);
  const [covered, setCovered] = useState(false);
  const [height, setHeight] = useState(150);
  const card = useRef<HTMLDivElement>(null);
  const t = run ? tourById(run.id) : undefined;
  const step = t?.steps[run!.i];
  const over = !!t && !step;

  useEffect(() => onTourStart((id) => setRun({ id, i: 0 })), []);
  const next = () => setRun((r) => r && { ...r, i: r.i + 1 });

  // the address says that the step is done, or already was
  useEffect(() => {
    if (step?.until?.test(pathname)) next();
  }, [step, pathname]);

  useEffect(() => {
    if (over) setDone(`tour:${run!.id}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  // the page loads, scrolls and changes under the ring: look again, often enough to follow
  useEffect(() => {
    setBox(null);
    setMissing(false);
    if (!step) return;
    const since = Date.now();
    let shown: HTMLElement | null = null;
    const look = () => {
      setCovered(windowOpen());
      const el = step.target ? findTarget(step.target) : null;
      if (el && el !== shown) {
        shown = el;
        const r = el.getBoundingClientRect();
        // out of sight, or under something else (the menu scrolls behind the bottom of the sidebar)
        const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!over || !(el.contains(over) || over.contains(el))) el.scrollIntoView({ block: "center" });
      }
      const r = el?.getBoundingClientRect();
      setBox((b) => (r ? (b && b.left === r.left && b.top === r.top && b.width === r.width && b.height === r.height ? b : { left: r.left, top: r.top, width: r.width, height: r.height }) : null));
      setMissing(!el && !!step.target && Date.now() - since > 1500);
      if (card.current) setHeight(card.current.offsetHeight);
    };
    look();
    const timer = setInterval(look, 150);
    // a click on the target is the step done, unless its page tells
    const onClick = (e: MouseEvent) => {
      if (step.until || !step.target || !("button" in step.target)) return;
      if (shown?.contains(e.target as Node)) setTimeout(next, 250);
    };
    document.addEventListener("click", onClick, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener("click", onClick, true);
    };
  }, [step]);

  if (!run || !t || covered) return null;
  const at = place(over ? null : box, height, !!step?.target && ("css" in step.target || "field" in step.target));
  return (
    <div className="no-print">
      {box && step && <div aria-hidden className="help-spot pointer-events-none fixed rounded-md" style={{ left: box.left - 3, top: box.top - 3, width: box.width + 6, height: box.height + 6, zIndex: 30 }} />}
      <div ref={card} role="status" aria-label={`Visite guidée : ${t.title}`} style={{ left: at.left, top: at.top, width: CARD, zIndex: 31 }}
        className={cn("fixed rounded-xl border border-border bg-panel p-3.5 shadow-pop transition-[left,top] duration-200 motion-reduce:transition-none")}>
        <div className="flex items-start justify-between gap-3">
          <span className="text-[12px] font-medium text-fg-muted">{t.title}{step && <span className="ml-1.5 text-fg-subtle tnum">{run.i + 1}/{t.steps.length}</span>}</span>
          <button type="button" aria-label="Quitter la visite" title="Quitter la visite" onClick={() => setRun(null)} className="-mr-1 -mt-1 rounded p-1 text-fg-subtle hover:bg-hover hover:text-fg"><X size={14} /></button>
        </div>
        {step ? (
          <>
            <p className="mt-1 text-[13.5px] leading-relaxed"><RichText>{step.say}</RichText></p>
            {missing && <p className="mt-2 rounded-md bg-subtle px-2.5 py-1.5 text-[12px] text-fg-muted">Je ne trouve pas cet élément. Terminez d'abord l'étape précédente ; sinon, il vous manque peut-être un droit.</p>}
            <div className="mt-3 flex items-center justify-between">
              <Button size="sm" variant="ghost" disabled={run.i === 0} onClick={() => setRun({ ...run, i: run.i - 1 })}>Retour</Button>
              <Button size="sm" variant={step.until && !missing ? "ghost" : "primary"} onClick={next}>{step.until && !missing ? "Passer" : run.i === t.steps.length - 1 ? "Terminer" : "Suivant"}</Button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 flex items-center gap-2 text-[13.5px] font-medium"><Check size={15} className="text-ok" strokeWidth={2.5} />C'est fini. Vous savez le faire.</p>
            <div className="mt-3 flex justify-end"><Button size="sm" variant="primary" onClick={() => setRun(null)}>Fermer</Button></div>
          </>
        )}
      </div>
    </div>
  );
}
