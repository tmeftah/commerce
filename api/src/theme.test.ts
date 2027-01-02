// The look of the application: chosen by the company, shown before the login too.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contrast, DEFAULT_LOOK, menuShades, shades, THEMES, themeCss } from "@app/shared";
import { app, session, startApp, stopApp, type Client } from "./test-app";

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PATH = "/core/settings/appearance";
const open = (path: string) => app.request(`http://test/api/theme${path}`);

describe("theme of the company", () => {
  let admin: Client;
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
  });
  afterAll(() => stopApp());

  it("starts with the look of the application", async () => {
    expect((await admin.get(PATH)).data).toEqual({ ...DEFAULT_LOOK, logo: null });
    expect(await (await open("/style.css")).text()).toBe(themeCss(DEFAULT_LOOK));
    expect((await open("/logo")).status).toBe(404);
    expect(await (await open("/icon")).text()).toContain("#18181b");
  });

  it("leaves the application as it was for those who choose nothing", () => {
    const css = fs.readFileSync(path.resolve(import.meta.dirname, "../../web/src/styles.css"), "utf8");
    const block = (selector: string) => Object.fromEntries([...css.split(`\n${selector} {`)[1].split("}")[0].matchAll(/--([\w-]+): (#\w+);/g)].map((m) => [m[1], m[2]]));
    expect(block(":root")).toMatchObject(shades(DEFAULT_LOOK, false));
    expect(block(".dark")).toMatchObject(shades(DEFAULT_LOOK, true));
    expect(menuShades(DEFAULT_LOOK, false)).toBeNull();
  });

  it("is served to everyone once saved, without a session", async () => {
    const mine = { color: "#155E9C", tint: "soft", menu: "solid", logo: PIXEL };
    const saved = await admin.put(PATH, mine);
    expect(saved).toMatchObject({ status: 200, data: { ...mine, color: "#155e9c" } });
    const res = await open("/style.css");
    expect(res.headers.get("content-type")).toContain("text/css");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toContain("--accent:#155e9c");
    for (const path of ["/logo", "/icon"]) expect((await open(path)).headers.get("content-type")).toBe("image/png");
    const seen = await (await open("")).json();
    expect(seen).toEqual({ color: "#155e9c", tint: "soft", menu: "solid", logo: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect((await admin.get("/auth/me")).data.appearance).toEqual(seen);
  });

  it("refuses what is not a colour, a style or a picture", async () => {
    const ok = { color: "#155e9c", tint: "soft", menu: "solid", logo: null };
    for (const [bad, field] of [
      [{ ...ok, color: "red;}body{display:none" }, "color"], [{ ...ok, tint: "much" }, "tint"], [{ ...ok, menu: "" }, "menu"],
      [{ ...ok, logo: "data:image/svg+xml;base64,PHN2Zz4=" }, "logo"], [{ ...ok, logo: "data:image/png;base64,PHN2Zz4=" }, "logo"],
    ] as const) {
      const r = await admin.put(PATH, bad);
      expect(r.status).toBe(422);
      expect(Object.keys(r.data.error.fields)).toEqual([field]);
    }
    expect((await admin.get(PATH)).data.logo).toBe(PIXEL);
  });

  it("needs the right to change the settings", async () => {
    await admin.post("/core/users", { username: "vendeur9", name: "Vendeur", password: "un-long-secret-9", roleIds: [] });
    const seller = await session("vendeur9", "un-long-secret-9");
    expect((await seller.put(PATH, { ...DEFAULT_LOOK, logo: null })).status).toBe(403);
    expect((await app.request(`http://test/api${PATH}`)).status).toBe(401);
  });
});

describe("colours of the statuses", () => {
  it("keeps the words of statuses readable, on a page, a row pointed at and a badge, whatever the theme", () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, "../../web/src/styles.css"), "utf8");
    const blocks = { light: /:root \{([^}]*)\}/.exec(css)![1], dark: /\.dark \{([^}]*)\}/.exec(css)![1] };
    const over = (under: string, top: string, share: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(under.slice(i, i + 2), 16) * (1 - share) + parseInt(top.slice(i, i + 2), 16) * share).toString(16).padStart(2, "0")).join("")}`;
    const bad = THEMES.flatMap((look) => (["light", "dark"] as const).flatMap((mode) => Object.entries({ ok: 0.08, warn: 0.1, danger: 0.08 }).flatMap(([name, share]) => {
      const colour = new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(blocks[mode])![1], s = shades(look, mode === "dark");
      return [s.bg, s.panel, s.subtle, s.hover].flatMap((b) => [b, over(b, colour, share)]).filter((b) => contrast(colour, b) < 4.5).map((b) => `${look.id} ${mode} ${name} on ${b}: ${contrast(colour, b).toFixed(2)}`);
    })));
    expect(bad).toEqual([]);
  });
});
