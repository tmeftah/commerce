import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { db } from "../db/client";
import { AppError, unauthorized, validationError } from "../lib/errors";
import { body } from "../lib/http";
import { hashPassword, isWeakPassword, sha256, verifyNothing, verifyPassword } from "../lib/password";
import { enabledModules } from "../modules/state";
import type { AppEnv, AuthUser } from "../modules/types";
import { clientIp, createSession, destroyOtherSessions, destroySession, requireAuth, SESSION_COOKIE } from "./auth";
import { audit, DEFAULT_COMPANY, getSetting, userListFilters } from "./services";
import { appearance } from "./theme";
import { tableLayouts, users } from "./schema";

/*
 * Brute force protection, in memory: attempts per 10 minutes. The limit per account holds whatever
 * address the visitor claims; the lower one per address keeps a stranger from locking the account quickly.
 */
const WINDOW = 10 * 60_000;
const PER_ADDRESS = 8;
const PER_ACCOUNT = 30;
const attempts = new Map<string, { count: number; until: number }>();

/** Counts an attempt before the password is checked, so that parallel ones are counted too. */
function attempt(limits: [key: string, max: number][]) {
  const now = Date.now();
  if (attempts.size > 5_000) for (const [k, a] of attempts) if (a.until <= now) attempts.delete(k);
  const current = limits.map(([key, max]) => {
    const a = attempts.get(key);
    return { key, max, a: a && a.until > now ? a : { count: 0, until: now + WINDOW } };
  });
  if (current.some(({ a, max }) => a.count >= max)) throw new AppError(429, "throttled", "Trop de tentatives. Réessayez dans quelques minutes.");
  for (const { key, a } of current) attempts.set(key, { ...a, count: a.count + 1 });
  /** The password was right. */
  return () => limits.forEach(([key]) => attempts.delete(key));
}

export function meResponse(user: AuthUser) {
  const layouts = db.select({ id: tableLayouts.tableId, layout: tableLayouts.layout }).from(tableLayouts).where(eq(tableLayouts.userId, user.id)).all();
  return {
    user: { id: user.id, username: user.username, name: user.name, isSuperadmin: user.isSuperadmin, mustChangePassword: user.mustChangePassword },
    permissions: user.isSuperadmin ? ["*"] : [...user.permissions],
    modules: enabledModules().map((m) => ({ id: m.id, name: m.name })),
    company: getSetting("company", DEFAULT_COMPANY),
    appearance: appearance(),
    // here rather than in a request of their own: the lists open with the right columns at once
    tableLayouts: Object.fromEntries(layouts.map((l) => [l.id, l.layout])),
    listFilters: userListFilters(user.id),
  };
}

export const authRoutes = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const input = await body(c, z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(200) }));
    const username = input.username.toLowerCase();
    const succeeded = attempt([[`${clientIp(c) ?? ""}|${username}`, PER_ADDRESS], [`account|${username}`, PER_ACCOUNT]]);
    const u = db.select().from(users).where(eq(users.username, username)).get();
    if (!u?.isActive) await verifyNothing(input.password);
    if (!u?.isActive || !(await verifyPassword(input.password, u.passwordHash))) throw unauthorized("Identifiant ou mot de passe incorrect.");
    succeeded();
    createSession(c, u.id);
    db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id)).run();
    audit({ id: u.id } as AuthUser, "login", "core.user", u.id);
    return c.json({ ok: true });
  })
  .post("/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) destroySession(c, sha256(token));
    return c.json({ ok: true });
  })
  .get("/me", requireAuth, (c) => c.json(meResponse(c.get("user"))))
  .put("/password", requireAuth, async (c) => {
    const input = await body(
      c,
      z.object({ current: z.string().min(1, "Requis."), next: z.string().min(8, "8 caractères minimum.").max(200, "200 caractères max.") }),
    );
    const user = c.get("user");
    const succeeded = attempt([[`password|${user.id}`, PER_ADDRESS]]);
    const u = db.select().from(users).where(eq(users.id, user.id)).get()!;
    if (!(await verifyPassword(input.current, u.passwordHash))) {
      throw validationError({ current: "Mot de passe actuel incorrect." });
    }
    succeeded();
    if (input.next === input.current) throw validationError({ next: "Choisissez un autre mot de passe." });
    if (isWeakPassword(input.next, user.username)) throw validationError({ next: "Trop facile à deviner : choisissez un autre mot de passe." });
    db.update(users).set({ passwordHash: await hashPassword(input.next), mustChangePassword: false }).where(eq(users.id, user.id)).run();
    destroyOtherSessions(user.id, user.sessionId);
    audit(user, "password", "core.user", user.id);
    return c.json({ ok: true });
  });
