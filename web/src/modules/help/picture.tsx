import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { PICTURE_FRAME } from "@/lib/picture";
import { cn } from "@/lib/utils";
import { textsOf } from "./search";
import type { Article } from "./types";

/** Size at which the screen is drawn, before it is reduced to the width of the page. */
const W = 1060, H = 610;

interface Mark { n?: number; x: number; y: number; w: number; h: number }
const names = (x: string) => [...x.matchAll(/\{\{(.+?)\}\}/g)].map((m) => m[1]);

const CONTROLS = ":is(button, a, label, th, summary, [role=tab], input)";
/** Where a button, a tab, a field or else a title is on the picture. Nothing when it isn't there: the text is enough. */
function find(doc: Document, name: string): Omit<Mark, "n"> | null {
  const seen = (list: Iterable<HTMLElement>) => [...list].flatMap((el) => {
    const said = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.textContent || "").trim();
    if (!said.startsWith(name)) return [];
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= H && r.left >= 0 && r.right <= W ? [{ said, r }] : [];
  }).sort((x, y) => x.said.length - y.said.length)[0]?.r;
  // the title of the screen is no news to the reader
  const r = seen(doc.querySelectorAll<HTMLElement>(`main ${CONTROLS}`)) ?? seen([...doc.querySelectorAll<HTMLElement>("main *")].filter((el) => !el.children.length && el.tagName !== "H1"));
  return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}

/**
 * The real screen of this user, as it is today: a picture that never gets old. What the steps of the page name is
 * numbered on it, and a name pointed at in the text (`around`) lights up.
 */
export function Picture({ article: a, to, label, around }: { article: Article; to: string; label: string; around: RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<"wait" | "ready" | "none">("wait");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [lit, setLit] = useState<Omit<Mark, "n"> | null>(null);

  useLayoutEffect(() => {
    const el = box.current!;
    const size = new ResizeObserver(() => setScale(el.clientWidth / W));
    size.observe(el);
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "300px" });
    seen.observe(el);
    return () => { size.disconnect(); seen.disconnect(); };
  }, []);

  // the screen asks for its data: looked at again until it has stopped moving
  useEffect(() => {
    if (!near) return;
    const first = a.blocks.find((b) => b.t === "steps");
    const steps = first?.t === "steps" ? first.items.map(names) : [];
    let last = "", still = 0, turns = 0;
    const timer = setInterval(() => {
      const doc = frame.current?.contentDocument;
      const main = doc?.querySelector("main");
      if (++turns > 50) { clearInterval(timer); setState((s) => (s === "ready" ? s : "none")); return; }
      if (!doc || !main?.textContent) return;
      if (/Accès refusé|Page introuvable/.test(main.textContent)) { clearInterval(timer); setState("none"); return; }
      const now = main.innerHTML;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still < 2) return;
      clearInterval(timer);
      const found: Mark[] = [];
      steps.forEach((list, i) => {
        const at = list.map((x) => find(doc, x)).find((m) => m && !found.some((f) => f.x === m.x && f.y === m.y));
        if (at) found.push({ n: i + 1, ...at });
      });
      // what the rest of the text names is outlined, without a number
      for (const x of [...new Set(textsOf(a).flatMap(names))]) {
        const at = found.length < 6 ? find(doc, x) : null;
        if (at && !found.some((f) => f.x === at.x && f.y === at.y)) found.push(at);
      }
      setMarks(found);
      setState("ready");
    }, 200);
    return () => clearInterval(timer);
  }, [near, a]);

  useEffect(() => {
    const el = around.current;
    if (!el || state !== "ready") return;
    const over = (e: Event) => {
      const name = (e.target as HTMLElement).closest?.("[data-ui]")?.textContent;
      const doc = frame.current?.contentDocument;
      setLit(name && doc ? find(doc, name) : null);
    };
    el.addEventListener("mouseover", over);
    return () => el.removeEventListener("mouseover", over);
  }, [around, state]);

  if (state === "none") return null;
  // drawn in the size of the screen: what must stay readable is made bigger by as much
  const px = (n: number) => n / (scale || 1);
  return (
    <figure className="my-7">
      <Link to={to} aria-label={`Ouvrir l'écran ${label}`} className="group block overflow-hidden rounded-xl border border-border-strong shadow-pop">
        <div ref={box} className="relative overflow-hidden bg-bg" style={{ aspectRatio: `${W} / ${H}` }}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: W, height: H, transform: `scale(${scale})` }}>
            {near && <iframe ref={frame} name={PICTURE_FRAME} src={to} title={`Image de l'écran ${label}`} aria-hidden inert tabIndex={-1} className={cn("pointer-events-none size-full border-0 transition-opacity duration-300", state === "ready" ? "opacity-100" : "opacity-0")} />}
            {marks.map((m, i) => (
              <span key={i} aria-hidden>
                <span className="absolute rounded-lg border-fg" style={{ left: m.x - px(3), top: m.y - px(3), width: m.w + px(6), height: m.h + px(6), borderWidth: px(1.5) }} />
                {m.n && <span className="absolute flex items-center justify-center rounded-full bg-accent font-semibold text-accent-fg shadow-pop tnum" style={{ width: px(20), height: px(20), fontSize: px(11.5), left: Math.min(W - px(22), m.x + m.w - px(6)), top: Math.max(px(2), m.y - px(13)) }}>{m.n}</span>}
              </span>
            ))}
            {lit && <span aria-hidden className="absolute rounded-lg border-promo bg-promo/15 animate-in" style={{ left: lit.x - px(4), top: lit.y - px(4), width: lit.w + px(8), height: lit.h + px(8), borderWidth: px(2) }} />}
          </div>
        </div>
      </Link>
      <figcaption className="mt-2.5 flex items-baseline justify-between gap-4 text-[12.5px] text-fg-muted">
        <span>Votre écran, tel qu'il est aujourd'hui.{marks.some((m) => m.n) ? " Les numéros sont ceux des étapes." : marks.length > 0 && " Ce que nomme le texte est entouré."}</span>
        <Link to={to} className="inline-flex shrink-0 items-center gap-1 font-medium text-fg hover:underline">{label}<ArrowRight size={12} /></Link>
      </figcaption>
    </figure>
  );
}
