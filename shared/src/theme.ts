/**
 * The look of the application, chosen by each company: a colour, how much of it the backgrounds take, and the style of
 * the menu. Every shade comes from these three, for the light and the dark display, and stays readable whatever the
 * colour. Status colours (fine, warning, danger) never change: they carry a meaning.
 */
export const TINTS = ["none", "soft", "strong"] as const;
export const MENU_STYLES = ["plain", "tinted", "solid"] as const;
export type Tint = (typeof TINTS)[number];
export type MenuStyle = (typeof MENU_STYLES)[number];

export interface Look {
  /** #rrggbb, as the company gave it. */
  color: string;
  tint: Tint;
  menu: MenuStyle;
}

/** Starting points. Choosing one sets the three values, which can then be changed one by one. */
export const THEMES: (Look & { id: string; name: string; hint: string })[] = [
  { id: "encre", name: "Encre", hint: "Noir et blanc, sobre", color: "#18181b", tint: "none", menu: "plain" },
  { id: "mediterranee", name: "Méditerranée", hint: "Bleu profond, menu plein", color: "#155e9c", tint: "soft", menu: "solid" },
  { id: "olivier", name: "Olivier", hint: "Vert doux, menu teinté", color: "#4d6b2c", tint: "soft", menu: "tinted" },
  { id: "dune", name: "Dune", hint: "Brun chaud, fonds sable", color: "#6f5527", tint: "strong", menu: "tinted" },
];
export const DEFAULT_LOOK: Look = { color: THEMES[0].color, tint: THEMES[0].tint, menu: THEMES[0].menu };
export const themeOf = (l: Look) => THEMES.find((t) => t.color === l.color && t.tint === l.tint && t.menu === l.menu);

export const isHexColor = (s: string) => /^#[0-9a-f]{6}$/.test(s);
/** "1D4ED8", "#1d4ed8" or "#14d" → "#1d4ed8"; null when it isn't a colour. */
export function parseHexColor(s: string): string | null {
  const x = s.trim().toLowerCase().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/.test(x)) return `#${[...x].map((c) => c + c).join("")}`;
  return /^[0-9a-f]{6}$/.test(x) ? `#${x}` : null;
}

/* ─────────── colours ─────────── */

type Triple = [number, number, number];
/** Lightness 0–1, chroma, hue in radians. Equal steps of OKLCH look equal, which HSL doesn't give. */
interface Lch { l: number; c: number; h: number }

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Triple;
const toHex = (c: Triple) => `#${c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("")}`;
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const gamma = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);

function toLch(hex: string): Lch {
  const [r, g, b] = rgb(hex).map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, bb), h: Math.atan2(bb, a) };
}

function lchToRgb({ l, c, h }: Lch): Triple {
  const [a, b] = [c * Math.cos(h), c * Math.sin(h)];
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
}

/** The hue and lightness asked for, with as much chroma as the screen can show. */
function fromLch({ l, c, h }: Lch): string {
  const shown = (chroma: number) => lchToRgb({ l, c: chroma, h }).every((x) => x >= -0.0005 && x <= 1.0005);
  let [low, high] = [0, c];
  if (shown(c)) low = c;
  else for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2;
    if (shown(mid)) low = mid;
    else high = mid;
  }
  return toHex(lchToRgb({ l, c: low, h }).map((x) => gamma(Math.max(0, x))) as Triple);
}

const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast, from 1 to 21. Text asks for 4.5, a shape for 3. */
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The colour itself, or the nearest lighter (`up`) or darker one with that contrast against every background. */
function readable(hex: string, on: string[], min: number, up: boolean): string {
  const ok = (x: string) => on.every((b) => contrast(x, b) >= min);
  if (ok(hex)) return hex;
  const from = toLch(hex);
  for (let l = from.l; l > 0 && l < 1; l += up ? 0.005 : -0.005) {
    const x = fromLch({ ...from, l });
    if (ok(x)) return x;
  }
  return up ? "#ffffff" : "#000000";
}

/** `share` of `top` painted over `under`. */
const mix = (under: string, top: string, share: number) => {
  const [a, b] = [rgb(under), rgb(top)];
  return toHex(a.map((x, i) => x + (b[i] - x) * share) as Triple);
};

const TEXT = 4.5;
const inkOn = (fill: string) => (contrast("#ffffff", fill) >= TEXT ? "#ffffff" : "#000000");
export const isGrey = (hex: string) => toLch(hex).c < 0.02;

/** Too close to the colours of warnings and dangers: a button could be taken for an alert. */
export function looksLikeAlert(hex: string) {
  const { c, h } = toLch(hex);
  return c > 0.1 && ["#c2410c", "#b7791f"].some((x) => Math.abs(Math.atan2(Math.sin(h - toLch(x).h), Math.cos(h - toLch(x).h))) < 0.26);
}

/* ─────────── shades ─────────── */

export const SHADES = ["bg", "panel", "subtle", "muted", "hover", "border", "border-strong", "fg", "fg-muted", "fg-subtle", "accent", "accent-fg", "mark", "ring", "promo"] as const;
export type Shades = Record<(typeof SHADES)[number], string>;

/** Greys of the application before any tint. The same as in web/src/styles.css, which shows when the theme can't load. */
const LIGHT = { bg: "#fafafa", panel: "#ffffff", subtle: "#f4f4f5", muted: "#ececee", hover: "#f1f1f3", border: "#e6e6e9", "border-strong": "#d4d4d8", fg: "#18181b", "fg-muted": "#5c5c66", "fg-subtle": "#6b6b75" };
const DARK = { bg: "#0c0c0e", panel: "#131316", subtle: "#1a1a1e", muted: "#232328", hover: "#1d1d22", border: "#26262c", "border-strong": "#35353d", fg: "#ededf0", "fg-muted": "#a1a1aa", "fg-subtle": "#8b8b95" };
type Greys = typeof LIGHT;
const PROMO = { light: "#6d4fc4", dark: "#b3a0f5" };

/** Chroma given to each grey: little under the text, more on the lines. */
const CHROMA: Record<keyof Greys, number> = { bg: 0.006, panel: 0.004, subtle: 0.009, muted: 0.012, hover: 0.01, border: 0.012, "border-strong": 0.018, fg: 0.012, "fg-muted": 0.016, "fg-subtle": 0.016 };

function greys(look: Look, dark: boolean): Greys {
  const base = dark ? DARK : LIGHT;
  if (look.tint === "none" || isGrey(look.color)) return base;
  const { h } = toLch(look.color);
  const k = look.tint === "strong" ? 2.4 : 1;
  const out = Object.fromEntries((Object.keys(base) as (keyof Greys)[]).map((key) => {
    // sheets stay white in the light display: figures are read on them all day
    if (key === "panel" && !dark) return [key, base[key]];
    const { l } = toLch(base[key]);
    // a background can hold more of a colour when it is a little darker than near-white
    const lower = !dark && look.tint === "strong" && !key.startsWith("fg") ? 0.012 : 0;
    return [key, fromLch({ l: l - lower, c: CHROMA[key] * k, h })];
  })) as Greys;
  const under = [out.bg, out.panel, out.subtle, out.hover];
  return { ...out, "fg-muted": readable(out["fg-muted"], under, TEXT, dark), "fg-subtle": readable(out["fg-subtle"], [out.bg, out.panel, out.subtle], TEXT, dark) };
}

/** Fill of the main buttons: the company's own colour whenever it can be read. */
function fillOf(color: string, panel: string, dark: boolean) {
  if (dark) return readable(color, [panel], 3, true);
  const white = contrast(color, "#ffffff");
  // white letters are what one expects on a medium colour: a touch darker gives them. A light one keeps its shade, with black letters.
  if (white >= 3) return readable(color, ["#ffffff"], TEXT, false);
  return readable(color, [panel], 1.3, false);
}

export function shades(look: Look, dark: boolean): Shades {
  const g = greys(look, dark);
  if (isGrey(look.color)) {
    // black in the light display is white in the dark one
    const accent = dark ? g.fg : readable(look.color, [g.panel], TEXT, false);
    return { ...g, accent, "accent-fg": dark ? g.bg : "#ffffff", mark: accent, ring: accent, promo: dark ? PROMO.dark : PROMO.light };
  }
  const accent = fillOf(look.color, g.panel, dark);
  // bars, switches, outlines: no letters inside, so the shape itself must be seen
  const mark = readable(accent, [g.bg, g.panel, g.subtle], dark ? TEXT : 4, dark);
  return { ...g, accent, "accent-fg": inkOn(accent), mark, ring: mark, promo: dark ? PROMO.dark : PROMO.light };
}

/** The menu on the left. null: it looks like the rest. */
export function menuShades(look: Look, dark: boolean): Shades | null {
  if (look.menu === "plain") return null;
  const all = shades(look, dark);
  const base = toLch(look.color);
  const grey = isGrey(look.color);
  if (look.menu === "tinted") {
    const c = (x: number) => (grey ? 0 : x);
    const at = (l: number, chroma: number) => fromLch({ l, c: c(chroma), h: base.h });
    const t = dark
      ? { bg: at(0.2, 0.03), panel: at(0.27, 0.04), subtle: at(0.24, 0.035), muted: at(0.3, 0.04), hover: at(0.245, 0.037), border: at(0.31, 0.04), "border-strong": at(0.39, 0.045) }
      : { bg: at(0.948, 0.025), panel: "#ffffff", subtle: at(0.925, 0.03), muted: at(0.905, 0.034), hover: at(0.915, 0.034), border: at(0.885, 0.034), "border-strong": at(0.82, 0.04) };
    const on = [t.bg, t.hover, t.panel];
    return { ...all, ...t, "fg-muted": readable(all["fg-muted"], on, TEXT, dark), "fg-subtle": readable(all["fg-subtle"], on, TEXT, dark), promo: readable(all.promo, [t.bg, t.hover], 3, dark) };
  }
  // the company's colour itself. Deep in the dark display, where a bright column would dazzle
  const start = dark && base.l > 0.32 ? fromLch({ ...base, l: 0.32 }) : look.color;
  const light = contrast(start, "#000000") > contrast(start, "#ffffff") * 1.6;
  const fg = light ? "#000000" : "#ffffff";
  const bg = readable(start, [fg], 7, light);
  const over = (share: number) => mix(bg, fg, share);
  const t = { bg, panel: over(0.14), subtle: over(0.06), muted: over(0.18), hover: over(0.08), border: over(0.18), "border-strong": over(0.32) };
  const on = [t.bg, t.panel, t.hover];
  return {
    ...t, fg, "fg-muted": readable(over(0.82), on, TEXT, !light), "fg-subtle": readable(over(0.68), on, TEXT, !light),
    accent: fg, "accent-fg": bg, mark: fg, ring: fg, promo: fg,
  };
}

/** Whether the letters of the menu are light: its scrollbar follows. */
const isDeep = (s: Shades) => contrast(s.bg, "#ffffff") > contrast(s.bg, "#000000");

/**
 * The shades as CSS variables. `--color-x` too: Tailwind works them out once, at the root, so a part of the page with
 * shades of its own (the menu, a preview) has to give both.
 */
export const shadeVars = (s: Shades): Record<string, string> => ({
  ...Object.fromEntries(SHADES.flatMap((k) => [[`--${k}`, s[k]], [`--color-${k}`, s[k]]])),
  "color-scheme": isDeep(s) ? "dark" : "light",
});

/** The style sheet of a company. Only for the screen: paper keeps the black and white of the application. */
export function themeCss(look: Look): string {
  const rule = (selector: string, s: Shades | null) => (s ? `${selector}{${Object.entries(shadeVars(s)).map(([k, v]) => `${k}:${v}`).join(";")}}` : "");
  return `@media screen{${rule("html:root", shades(look, false))}${rule("html.dark", shades(look, true))}${rule("html .app-menu", menuShades(look, false))}${rule("html.dark .app-menu", menuShades(look, true))}}`;
}

/* ─────────── colours of a logo ─────────── */

/** The main colours of a picture (RGBA bytes), the most present first. White, black and greys are left out. */
export function mainColors(pixels: ArrayLike<number>, max = 4): string[] {
  const groups = new Map<number, { n: number; sum: Triple }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const p: Triple = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const spread = Math.max(...p) - Math.min(...p);
    if (spread < 36) continue;
    const key = p.reduce((k, x) => k * 8 + (x >> 5), 0);
    const g = groups.get(key) ?? { n: 0, sum: [0, 0, 0] as Triple };
    g.n++;
    p.forEach((x, k) => (g.sum[k] += x));
    groups.set(key, g);
  }
  const total = [...groups.values()].reduce((n, g) => n + g.n, 0);
  const found: { hex: string; lch: Lch }[] = [];
  for (const g of [...groups.values()].sort((a, b) => b.n - a.n)) {
    if (found.length === max || g.n < total * 0.02) break;
    const hex = toHex(g.sum.map((x) => x / g.n / 255) as Triple);
    const lch = toLch(hex);
    // shades of a colour already there, such as the edges of its letters
    const far = (o: Lch) => Math.hypot(o.l - lch.l, o.c * Math.cos(o.h) - lch.c * Math.cos(lch.h), o.c * Math.sin(o.h) - lch.c * Math.sin(lch.h));
    if (found.every((f) => far(f.lch) > 0.13)) found.push({ hex, lch });
  }
  return found.map((f) => f.hex);
}
