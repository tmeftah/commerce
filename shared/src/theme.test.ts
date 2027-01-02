import { describe, expect, it } from "vitest";
import { contrast, DEFAULT_LOOK, looksLikeAlert, mainColors, MENU_STYLES, menuShades, parseHexColor, shades, THEMES, themeCss, themeOf, TINTS, type Look, type Shades } from "./theme";

// any colour a company may bring, the awkward ones included
const COLORS = [...THEMES.map((t) => t.color), "#000000", "#ffffff", "#808080", "#ffff00", "#facc15", "#ff0000", "#00ff00", "#0000ff", "#00ffff", "#ff00ff", "#0ea5e9", "#f97316", "#fde68a", "#1e3a5f", "#3b0764"];
for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) COLORS.push(`#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`);
const LOOKS: Look[] = COLORS.flatMap((color) => TINTS.flatMap((tint) => MENU_STYLES.map((menu) => ({ color, tint, menu }))));

/** What is too hard to read: text under 4.5, a shape under 3. */
function faults(s: Shades): string[] {
  const text: [keyof Shades, keyof Shades][] = [["fg", "bg"], ["fg", "panel"], ["fg", "hover"], ["fg-muted", "bg"], ["fg-muted", "panel"], ["fg-muted", "hover"], ["fg-subtle", "bg"], ["fg-subtle", "panel"], ["accent-fg", "accent"]];
  const shape: [keyof Shades, keyof Shades][] = [["mark", "bg"], ["mark", "panel"], ["ring", "bg"]];
  return [...text.filter(([a, b]) => contrast(s[a], s[b]) < 4.5), ...shape.filter(([a, b]) => contrast(s[a], s[b]) < 3)].map(([a, b]) => `${a} on ${b}: ${contrast(s[a], s[b]).toFixed(2)}`);
}

describe("theme", () => {
  it("stays readable whatever the colour, light and dark, in the page and in the menu", () => {
    const bad = LOOKS.flatMap((l) => [false, true].flatMap((dark) => [shades(l, dark), menuShades(l, dark)].flatMap((s, i) => (s ? faults(s).map((f) => `${l.color} ${l.tint} ${l.menu} ${dark ? "dark" : "light"} ${i ? "menu" : "page"}: ${f}`) : []))));
    expect(bad).toEqual([]);
  }, 30_000); // every colour, in every look: long on a busy machine

  it("keeps the company's own colour on the buttons when it can be read", () => {
    for (const color of ["#155e9c", "#4d6b2c", "#facc15", "#1e3a5f"]) expect(shades({ color, tint: "none", menu: "plain" }, false).accent).toBe(color);
    expect(shades({ color: "#facc15", tint: "none", menu: "plain" }, false)["accent-fg"]).toBe("#000000");
  });

  it("finds a template from its values, and none once they are changed", () => {
    for (const t of THEMES) expect(themeOf({ color: t.color, tint: t.tint, menu: t.menu })?.id).toBe(t.id);
    expect(themeOf({ ...DEFAULT_LOOK, tint: "soft" })).toBeUndefined();
  });

  it("writes only colours in the style sheet, and not for paper", () => {
    const css = themeCss(THEMES[1]);
    expect(css).toMatch(/^@media screen\{html:root\{/);
    expect(css).toContain("html.dark .app-menu{");
    expect(css.replace(/#[0-9a-f]{6}|@media screen|html(:root|\.dark)?|\.app-menu|--[a-z-]+|color-scheme|light|dark|[{}:; ]/g, "")).toBe("");
  });

  it("reads a colour as people type it", () => {
    expect([" 1D4ED8", "#1d4ed8", "#14d", "bleu", "#12345"].map(parseHexColor)).toEqual(["#1d4ed8", "#1d4ed8", "#1144dd", null, null]);
  });

  it("warns about colours that look like an alert", () => {
    expect(["#ea580c", "#dc2626", "#d97706"].map(looksLikeAlert)).toEqual([true, true, true]);
    expect(THEMES.map((t) => looksLikeAlert(t.color))).toEqual([false, false, false, false]);
  });

  it("finds the colours of a logo, without its white, its black and its edges", () => {
    const px = (n: number, ...c: number[]) => Array.from({ length: n }, () => c).flat();
    const logo = [...px(500, 255, 255, 255, 255), ...px(200, 10, 10, 10, 255), ...px(90, 21, 94, 156, 255), ...px(10, 40, 105, 165, 255), ...px(40, 230, 120, 20, 255), ...px(300, 0, 200, 0, 0)];
    const found = mainColors(logo);
    expect(found).toHaveLength(2);
    expect(found[0]).toBe("#155e9c");
    expect(mainColors(px(50, 120, 120, 120, 255))).toEqual([]);
  });
});
