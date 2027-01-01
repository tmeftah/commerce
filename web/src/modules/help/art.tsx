import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/* The drawings that open the chapters: lines and two greys, so that they follow the light and dark themes. */

const Sheet = ({ x, y, w = 62, h = 80, lines = 4, total, children }: { x: number; y: number; w?: number; h?: number; lines?: number; total?: boolean; children?: ReactNode }) => (
  <g transform={`translate(${x} ${y})`}>
    <rect width={w} height={h} rx="5" className="fill-panel" />
    <path d={`M10 13h${w * 0.38}`} strokeWidth="3.5" />
    {Array.from({ length: lines }, (_, i) => <path key={i} d={`M10 ${27 + i * 9}h${w - 20 - (i % 2) * 12}`} className="stroke-border-strong" />)}
    {total && <rect x={w - 31} y={h - 17} width="21" height="8" rx="2" className="fill-fg" stroke="none" />}
    {children}
  </g>
);
const Box = ({ x, y, s = 34 }: { x: number; y: number; s?: number }) => (
  <g transform={`translate(${x} ${y})`}><rect width={s} height={s * 0.82} rx="3" className="fill-panel" /><path d={`M${s * 0.38} 0v${s * 0.28}h${s * 0.24}V0`} /></g>
);
const Coin = ({ x, y, r = 11 }: { x: number; y: number; r?: number }) => <g><circle cx={x} cy={y} r={r} className="fill-panel" /><circle cx={x} cy={y} r={r - 4} className="stroke-border-strong" /></g>;
const Tick = ({ x, y, r = 13 }: { x: number; y: number; r?: number }) => <g><circle cx={x} cy={y} r={r} className="fill-fg" stroke="none" /><path d={`M${x - r * 0.42} ${y}l${r * 0.32} ${r * 0.34} ${r * 0.56} -${r * 0.64}`} className="stroke-panel" strokeWidth="2.4" /></g>;
const Person = ({ x, y, dark }: { x: number; y: number; dark?: boolean }) => <g className={dark ? "fill-fg" : "fill-panel"}><path d={`M${x - 19} ${y + 40}c0-14 8-21 19-21s19 7 19 21z`} /><circle cx={x} cy={y} r="12" /></g>;
const Arrow = ({ d }: { d: string }) => <path d={d} strokeDasharray="1 6" />;

const ART: Record<string, ReactNode> = {
  commencer: <>
    <rect x="66" y="30" width="188" height="112" rx="8" className="fill-panel" /><path d="M66 48h188M112 48v94" className="stroke-border-strong" />
    <circle cx="77" cy="39" r="2.5" className="fill-fg" stroke="none" /><path d="M78 62h22M78 74h16M78 86h20M78 98h14" strokeWidth="3" className="stroke-border-strong" />
    <rect x="126" y="60" width="50" height="30" rx="4" className="fill-subtle" /><rect x="186" y="60" width="54" height="30" rx="4" className="fill-fg" stroke="none" />
    <path d="M126 104h114M126 116h96M126 128h104" className="stroke-border-strong" /><path d="M214 78l6 27 7-9 11-2z" className="fill-panel" />
  </>,
  preparer: <>
    <path d="M52 142h150" /><path d="M66 142V74h104v68" className="fill-panel" /><path d="M58 74l10-28h100l10 28z" className="fill-panel" /><path d="M82 46l-5 28M104 46l-2 28M132 46l2 28M154 46l5 28" />
    <rect x="80" y="92" width="34" height="26" rx="2" className="fill-subtle" /><path d="M130 142v-50h26v50" className="fill-fg" />
    <Person x={222} y={82} dark /><Person x={262} y={90} /><path d="M196 142h92" />
  </>,
  acheter: <>
    <path d="M28 142h264" /><path d="M78 62h92v66H78z" className="fill-panel" /><path d="M170 82h30l18 22v24h-48z" className="fill-panel" /><path d="M180 90h17l11 14h-28z" className="fill-subtle" />
    <circle cx="106" cy="130" r="12" className="fill-fg" stroke="none" /><circle cx="194" cy="130" r="12" className="fill-fg" stroke="none" /><circle cx="106" cy="130" r="4" className="fill-panel" stroke="none" /><circle cx="194" cy="130" r="4" className="fill-panel" stroke="none" />
    <Box x={90} y={84} /><Box x={128} y={84} /><path d="M34 76h28M44 92h18M30 108h32" className="stroke-border-strong" /><Box x={240} y={114} /><Box x={247} y={86} s={28} />
  </>,
  vendre: <>
    <Sheet x={36} y={56} /><Arrow d="M106 92h22" /><Sheet x={130} y={46} h={88}><path d="M10 66l9 9 18-20" strokeWidth="3" /></Sheet><Arrow d="M200 92h22" /><Sheet x={224} y={34} h={98} lines={5} total /><Tick x={286} y={36} />
  </>,
  encaisser: <>
    <rect x="52" y="52" width="130" height="66" rx="6" className="fill-panel" /><path d="M66 68h46M66 82h70" className="stroke-border-strong" /><path d="M130 104c8-12 12 6 20-4s8 2 16-2" /><rect x="66" y="97" width="34" height="9" rx="2" className="fill-fg" stroke="none" />
    <Arrow d="M192 84h26" />{[0, 1, 2, 3].map((i) => <ellipse key={i} cx="246" cy={126 - i * 11} rx="24" ry="8" className="fill-panel" />)}<Coin x={246} y={62} r={14} /><path d="M36 142h248" />
  </>,
  stock: <>
    <path d="M52 32v110M268 32v110M52 72h216M52 112h216M40 142h240" /><Box x={66} y={44} /><Box x={104} y={44} /><Box x={196} y={44} /><Box x={80} y={84} /><Box x={150} y={84} /><Box x={188} y={84} />
    <rect x="146" y="40" width="32" height="32" rx="3" strokeDasharray="4 4" className="stroke-border-strong" /><Box x={66} y={114} /><Box x={222} y={114} /><Tick x={240} y={92} r={11} />
  </>,
  compter: <>
    <path d="M160 52c-26-14-62-14-100-8v88c38-6 74-6 100 8 26-14 62-14 100-8V44c-38-6-74-6-100 8z" className="fill-panel" /><path d="M160 52v88" />
    <path d="M76 62c24-3 48-2 68 4M76 78c24-3 48-2 68 4M76 94c24-3 48-2 68 4M76 110c24-3 48-2 68 4" className="stroke-border-strong" /><path d="M176 66c20-6 44-7 68-4M176 82c20-6 44-7 68-4M176 98c20-6 44-7 68-4" className="stroke-border-strong" />
    <path d="M206 116c12-3 24-3 38-2" strokeWidth="5" /><path d="M226 92l44-58 10 8-44 58-13 5z" className="fill-fg" />
  </>,
  declarer: <>
    <rect x="60" y="42" width="112" height="98" rx="7" className="fill-panel" /><path d="M60 64h112" /><path d="M86 34v16M146 34v16" strokeWidth="3" />
    {[0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => <rect key={`${r}${c}`} x={74 + c * 23} y={76 + r * 20} width="14" height="11" rx="2" className={r === 2 && c === 1 ? "fill-fg" : "fill-subtle"} stroke="none" />))}
    <Arrow d="M182 92h18" /><path d="M206 140h72M212 84h60M242 48l34 30H208z" className="fill-panel" /><path d="M218 90v44M234 90v44M250 90v44M266 90v44" strokeWidth="4" />
  </>,
  finir: <>
    <path d="M44 142h232" /><rect x="64" y="104" width="30" height="38" rx="3" className="fill-panel" /><rect x="106" y="86" width="30" height="56" rx="3" className="fill-panel" /><rect x="148" y="94" width="30" height="48" rx="3" className="fill-panel" /><rect x="190" y="58" width="30" height="84" rx="3" className="fill-fg" />
    <path d="M70 84l46-22 44 10 42-38" /><path d="M205 18v24" /><path d="M205 18h34l-8 8 8 8h-34z" className="fill-panel" /><path d="M250 142V92" /><Tick x={250} y={84} />
  </>,
  regler: <>
    <path d="M56 58h90M56 92h90M56 126h90" /><circle cx="112" cy="58" r="9" className="fill-fg" /><circle cx="78" cy="92" r="9" className="fill-panel" /><circle cx="128" cy="126" r="9" className="fill-fg" />
    <path d="M222 30l46 16v34c0 30-20 50-46 62-26-12-46-32-46-62V46z" className="fill-panel" /><rect x="203" y="80" width="38" height="30" rx="4" className="fill-fg" /><path d="M210 80v-9a12 12 0 0 1 24 0v9" strokeWidth="3" />
  </>,
};

export const ChapterArt = ({ id, className }: { id: string; className?: string }) => (
  <div aria-hidden className={cn("bg-subtle", className)}>
    <svg viewBox="0 0 320 170" className="block size-full fill-none stroke-fg-muted" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{ART[id]}</svg>
  </div>
);
