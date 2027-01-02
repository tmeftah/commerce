import { createHash } from "node:crypto";
import { DEFAULT_LOOK, isHexColor, MENU_STYLES, shades, themeCss, TINTS, type Look } from "@app/shared";
import { Hono } from "hono";
import { z } from "zod";
import { db } from "../db/client";
import { validationError } from "../lib/errors";
import { body } from "../lib/http";
import type { AppEnv } from "../modules/types";
import { requirePerm } from "./auth";
import { audit, getSetting, setSetting } from "./services";

const look = (): Look => getSetting("appearance", DEFAULT_LOOK);
/** The logo of the application, apart from the look: read on its own, and far heavier. `data` in base64. */
const logo = () => getSetting<{ data: string | null; version: string }>("appearance.logo", { data: null, version: "" });

/** What the web app draws. `logo`: the version of the picture, for its address; null when there is none. */
export const appearance = () => {
  const l = logo();
  return { ...look(), logo: l.data ? l.version : null };
};

/* ─────────── settings ─────────── */

const PNG = "data:image/png;base64,";
/** The web app sends a small PNG, whatever the file chosen. */
const LOGO_CHARS = 400_000;
const input = z.object({
  color: z.string().trim().toLowerCase().refine(isHexColor, "Couleur inconnue. Exemple : #155e9c."),
  tint: z.enum(TINTS),
  menu: z.enum(MENU_STYLES),
  logo: z.string().max(LOGO_CHARS, "Image trop lourde.").nullable(),
});
const record = () => {
  const { data } = logo();
  return { ...look(), logo: data && PNG + data };
};
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const appearanceSettings = new Hono<AppEnv>()
  .get("/", (c) => c.json(record()))
  .put("/", requirePerm("core.settings.manage"), async (c) => {
    const { logo: picture, ...chosen } = await body(c, input);
    const bytes = picture === null ? null : Buffer.from(picture.startsWith(PNG) ? picture.slice(PNG.length) : "", "base64");
    if (bytes && !bytes.subarray(0, 8).equals(PNG_START)) throw validationError({ logo: "Cette image ne peut pas être lue." });
    db.transaction((tx) => {
      setSetting("appearance", chosen, tx);
      setSetting("appearance.logo", { data: bytes && bytes.toString("base64"), version: bytes ? createHash("sha256").update(bytes).digest("hex").slice(0, 12) : "" }, tx);
      audit(c.get("user"), "update", "core.settings", null, "appearance", chosen, tx);
    });
    return c.json(record());
  });

/* ─────────── what the page loads ─────────── */

const icon = (fill: string, letter: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${fill}"/><path d="M9 21.5V10.5h6.2c2.6 0 4.3 1.4 4.3 3.6 0 1.4-.8 2.5-2 3l2.6 4.4h-2.9l-2.2-3.9H11.6v3.9zm2.6-6.1h3.4c1.2 0 1.9-.6 1.9-1.5s-.7-1.5-1.9-1.5h-3.4z" fill="${letter}"/><circle cx="23" cy="20" r="1.6" fill="${letter}"/></svg>`;

/** Without a session: the login page has the colours and the logo of the company too. Nothing else of it is told. */
export const themeRoutes = new Hono<AppEnv>()
  // asked again at every opening: a new theme must show at once
  .use(async (c, next) => { c.header("Cache-Control", "no-cache"); await next(); })
  .get("/", (c) => c.json(appearance()))
  .get("/style.css", (c) => c.body(themeCss(look()), 200, { "Content-Type": "text/css; charset=utf-8" }))
  .get("/logo", (c) => {
    const { data } = logo();
    return data ? c.body(new Uint8Array(Buffer.from(data, "base64")), 200, { "Content-Type": "image/png" }) : c.body(null, 404);
  })
  /** The icon of the browser tab: the logo, or the one of the application in the company's colour. */
  .get("/icon", (c) => {
    const { data } = logo();
    if (data) return c.body(new Uint8Array(Buffer.from(data, "base64")), 200, { "Content-Type": "image/png" });
    const s = shades(look(), false);
    return c.body(icon(s.accent, s["accent-fg"]), 200, { "Content-Type": "image/svg+xml" });
  });
