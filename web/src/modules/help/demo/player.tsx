import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Hand, MousePointer2, Pause, Play, RotateCcw } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { useAuth } from "@/lib/auth";
import { cn, isMac } from "@/lib/utils";
import { plain } from "../search";
import { RichText } from "../rich";
import { startTour } from "../open";
import { useHelpState } from "../state";
import type { DemoId, Rich, TourId } from "../types";

/**
 * Playable example: a replica of a screen, driven by a script. The user watches it being played, or does each
 * step alone. Nothing leaves the page: no request, no data of the company.
 */
export interface DemoStep {
  say: Rich;
  /** <Spot id> to act on. */
  on: string;
  /** The text this step types into the field. */
  type?: string;
  /** Keys that do the same as the click. */
  keys?: string;
}
export interface Demo {
  id: DemoId;
  title: string;
  summary: string;
  steps: DemoStep[];
  end: { text: Rich; to?: string; label?: string; right?: string; tour?: TourId; article: string };
  view: (v: DemoView) => ReactNode;
}
export interface DemoView {
  /** Steps already done: the screen is a function of it. */
  n: number;
  /** What has been typed so far by step `i`. */
  typed: (i: number) => string;
}

export const STAGE = { w: 900, h: 506 };

interface PlayerCtx { current: string | null; hit: (id: string) => void }
const Ctx = createContext<PlayerCtx>({ current: null, hit: () => {} });

/** A place of the replica that a step can act on. */
export function Spot({ id, children, className, block }: { id: string; children: ReactNode; className?: string; block?: boolean }) {
  const { current, hit } = useContext(Ctx);
  const active = current === id;
  const Tag = block ? "div" : "span";
  return (
    <Tag
      data-spot={id}
      data-current={active || undefined}
      role={active ? "button" : undefined}
      tabIndex={active ? 0 : undefined}
      onClick={(e) => {
        if (!active) return;
        e.stopPropagation();
        hit(id);
      }}
      className={cn("relative rounded-md outline-none", !block && "inline-flex", active && "help-spot cursor-pointer", className)}
    >
      {children}
    </Tag>
  );
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** "mod+enter" pressed in the example, whatever the application does with it. */
function pressed(keys: string, e: KeyboardEvent) {
  const parts = keys.split("+");
  const key = parts.pop()!;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  return e.key.toLowerCase() === key && mod === parts.includes("mod") && e.shiftKey === parts.includes("shift") && !e.altKey;
}

/** `compactEnd`: in a window over the user's work, no link to another screen. `onLeave` closes that window. */
export function DemoPlayer({ demo, compactEnd, onLeave }: { demo: Demo; compactEnd?: boolean; onLeave?: () => void }) {
  const { can } = useAuth();
  const { setDone } = useHelpState();
  const [n, setN] = useState(0);
  const [mode, setMode] = useState<"idle" | "watch" | "try">("idle");
  const [paused, setPaused] = useState(false);
  const [chars, setChars] = useState(0);
  const [typing, setTyping] = useState(false);
  const [miss, setMiss] = useState(0);
  const [cursor, setCursor] = useState<{ x: number; y: number; down: boolean } | null>(null);
  const [scale, setScale] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const step = demo.steps[n] as DemoStep | undefined;
  const over = n >= demo.steps.length;

  useLayoutEffect(() => {
    const el = box.current!;
    const fit = () => setScale(el.clientWidth / STAGE.w);
    fit();
    const o = new ResizeObserver(fit);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  const goTo = useCallback((i: number) => {
    setN(i);
    setChars(0);
    setTyping(false);
    setMiss(0);
  }, []);
  const start = (m: "watch" | "try") => {
    if (over) goTo(0);
    setMode(m);
    setPaused(false);
    setCursor(m === "watch" ? { x: STAGE.w * 0.6, y: STAGE.h * 0.75, down: false } : null);
    root.current?.focus({ preventScroll: true });
  };

  /** Does the current step. A text is typed first, then the script goes on by itself. */
  const act = useCallback(() => {
    if (!step) return;
    if (step.type && !typing) setTyping(true);
    else if (!step.type) goTo(n + 1);
  }, [step, typing, n, goTo]);

  // text appearing letter by letter
  useEffect(() => {
    if (!typing || !step?.type || (paused && mode === "watch")) return;
    if (chars >= step.type.length) {
      const t = setTimeout(() => goTo(n + 1), 380);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setChars((c) => c + 1), reducedMotion() ? 0 : 62);
    return () => clearTimeout(t);
  }, [typing, chars, step, n, paused, mode, goTo]);

  // watching: time to read, the pointer goes there, then clicks
  useEffect(() => {
    if (mode !== "watch" || paused || !step || typing) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const read = Math.min(4200, 900 + plain(step.say).length * 32);
    timers.push(setTimeout(() => {
      const stage = box.current;
      const el = stage?.querySelector<HTMLElement>(`[data-spot="${step.on}"]`);
      if (!stage || !el) return;
      const s = stage.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const k = s.width / STAGE.w;
      setCursor({ x: (r.left - s.left + Math.min(r.width / 2, 120 * k)) / k, y: (r.top - s.top + r.height / 2) / k, down: false });
      timers.push(setTimeout(() => setCursor((c) => c && { ...c, down: true }), 720));
      timers.push(setTimeout(() => {
        setCursor((c) => c && { ...c, down: false });
        act();
      }, 920));
    }, read));
    return () => timers.forEach(clearTimeout);
  }, [mode, paused, step, typing, act]);

  useEffect(() => {
    if (over) setDone(`demo:${demo.id}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  // the example takes the keys while it has the focus, so that the application doesn't act on them
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (mode !== "try" || !step || !root.current?.contains(document.activeElement)) return;
    if (["Tab", "Shift", "Control", "Alt", "Meta", "Escape"].includes(e.key)) return;
    const target = document.activeElement as HTMLElement;
    const onSpot = target.hasAttribute("data-current");
    const onControl = !onSpot && target !== root.current && target.tagName === "BUTTON";
    if (onControl && (e.key === "Enter" || e.key === " ")) return;
    const typed = !!step.type && e.key.length === 1 && !e.ctrlKey && !e.metaKey;
    if ((step.keys && pressed(step.keys, e)) || (onSpot && (e.key === "Enter" || e.key === " ")) || typed) {
      e.preventDefault();
      e.stopImmediatePropagation();
      act();
    }
  };
  useEffect(() => {
    const l = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", l, true);
    return () => window.removeEventListener("keydown", l, true);
  }, []);

  const typed = (i: number) => {
    const text = demo.steps[i]?.type ?? "";
    return i < n ? text : i === n ? text.slice(0, chars) : "";
  };
  const mayOpen = demo.end.to && (!demo.end.right || can(demo.end.right));

  return (
    <div ref={root} tabIndex={-1} role="group" aria-label={`Exemple : ${demo.title}`} className="overflow-hidden rounded-xl border border-border bg-panel shadow-soft outline-none">
      <div ref={box} className="relative overflow-hidden bg-bg" style={{ height: STAGE.h * scale }}>
        <Ctx.Provider value={{ current: mode === "try" && step ? step.on : null, hit: act }}>
          <div
            className="absolute left-0 top-0 origin-top-left select-none"
            style={{ width: STAGE.w, height: STAGE.h, transform: `scale(${scale})` }}
            onClick={() => mode === "try" && step && setMiss((m) => m + 1)}
          >
            {demo.view({ n, typed })}
            {mode === "watch" && cursor && !over && (
              <div className="pointer-events-none absolute left-0 top-0 z-50 transition-transform duration-[650ms] ease-[cubic-bezier(.3,.7,.2,1)] motion-reduce:transition-none" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }} aria-hidden>
                {cursor.down && <span className="help-ripple absolute -left-4 -top-4 size-8 rounded-full bg-fg/25" />}
                <MousePointer2 size={22} className={cn("fill-fg text-panel drop-shadow transition-transform", cursor.down && "scale-90")} strokeWidth={1.5} />
              </div>
            )}
          </div>
        </Ctx.Provider>

        {mode === "idle" && (
          <div className="absolute inset-0 z-[60] flex items-center justify-center bg-bg/70 backdrop-blur-[2px]">
            <div className="flex flex-col items-center gap-4 px-6 text-center">
              <div>
                <div className="text-[17px] font-semibold tracking-[-0.02em]">{demo.title}</div>
                <div className="mt-1 text-[12.5px] text-fg-muted">{demo.steps.length} étapes · données fictives, rien n'est enregistré</div>
              </div>
              <div className="flex gap-2">
                <Button variant="primary" icon={<Play size={13} />} onClick={() => start("watch")}>Regarder</Button>
                <Button icon={<Hand size={13} />} onClick={() => start("try")}>Essayer moi-même</Button>
              </div>
            </div>
          </div>
        )}
        {over && (
          <div className="absolute inset-0 z-[60] flex items-center justify-center bg-bg/80 backdrop-blur-[2px] animate-in" role="status">
            <div className="flex max-w-[440px] flex-col items-center gap-3 px-6 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-ok text-white animate-pop"><Check size={20} strokeWidth={2.5} /></span>
              <p className="text-[14px] leading-relaxed"><RichText>{demo.end.text}</RichText></p>
              <div className="mt-1 flex flex-wrap justify-center gap-2">
                {mode === "watch"
                  ? <Button variant="primary" icon={<Hand size={13} />} onClick={() => start("try")}>À moi d'essayer</Button>
                  : mayOpen && demo.end.tour
                    ? <Button variant="primary" onClick={() => { onLeave?.(); startTour(demo.end.tour!); }}>Me guider dans l'application</Button>
                    : mayOpen && !compactEnd && <Link to={demo.end.to!} className="inline-flex h-8 items-center rounded-md bg-accent px-3 font-medium text-accent-fg shadow-soft hover:opacity-90">{demo.end.label}</Link>}
                <Button variant="ghost" icon={<RotateCcw size={13} />} onClick={() => start(mode === "try" ? "try" : "watch")}>Recommencer</Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-border">
        <div className="flex h-[3px] bg-muted" aria-hidden><div className="bg-accent transition-[width] duration-300" style={{ width: `${(Math.min(n, demo.steps.length) / demo.steps.length) * 100}%` }} /></div>
        <div className="flex min-h-[60px] items-center gap-3 px-4 py-2.5">
          <div className="min-w-0 flex-1 text-[13.5px] leading-snug" aria-live="polite">
            {mode === "idle" ? <span className="text-fg-muted">{demo.summary}</span> : over ? <span className="text-fg-muted">Terminé.</span> : step && (
              <div key={`${n}-${miss}`} className={cn(miss > 0 && "help-shake")}>
                <span className="mr-2 text-[11.5px] font-medium text-fg-subtle tnum">{n + 1}/{demo.steps.length}</span>
                <RichText>{step.say}</RichText>
                {mode === "try" && step.keys && <span className="ml-2 whitespace-nowrap text-[12px] text-fg-subtle">ou <Kbd>{step.keys}</Kbd></span>}
                {miss > 0 && <span className="ml-2 text-[12px] font-medium text-warn">C'est la zone entourée.</span>}
              </div>
            )}
          </div>
          {mode !== "idle" && (
            <div className="flex shrink-0 items-center gap-0.5">
              <Button size="icon" variant="ghost" disabled={n === 0} onClick={() => goTo(Math.min(n, demo.steps.length) - 1)} aria-label="Étape précédente" title="Étape précédente"><ChevronLeft size={15} /></Button>
              {mode === "watch" && !over && (
                <Button size="icon" variant="ghost" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Reprendre" : "Pause"} title={paused ? "Reprendre" : "Pause"}>{paused ? <Play size={14} /> : <Pause size={14} />}</Button>
              )}
              <Button size="icon" variant="ghost" disabled={over} onClick={() => goTo(n + 1)} aria-label="Étape suivante" title="Étape suivante"><ChevronRight size={15} /></Button>
              {!over && <Button size="sm" variant="ghost" className="ml-1" onClick={() => start(mode === "watch" ? "try" : "watch")}>{mode === "watch" ? "Essayer" : "Regarder"}</Button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
