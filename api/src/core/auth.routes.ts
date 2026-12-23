import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { db } from "../db/client";
import { AppError, unauthorized, validationError } from "../lib/errors";
import { body } from "../lib/http";
import { DEFAULT_PASSWORDS, hashPassword, sha256, verifyPassword } from "../lib/password";
import { enabledModules } from "../modules/state";
import type { AppEnv, AuthUser } from "../modules/types";
import { createSession, destroySession, requireAuth, SESSION_COOKIE } from "./auth";
import { audit, DEFAULT_COMPANY, getSetting } from "./services";
import { users } from "./schema";

/* naive in-memory brute force protection: 8 failures / 10 min per ip+username */
const failures = new Map<string, { count: number; until: number }>();
const WINDOW = 10 * 60_000;

function checkThrottle(key: string) {
  const f = failures.get(key);
  if (f && f.count >= 8 && f.until > Date.now()) {
    throw new AppError(429, "throttled", "Trop de tentatives. Réessayez dans quelques minutes.");
  }
}
function recordFailure(key: string) {
  const f = failures.get(key);
  if (!f || f.until < Date.now()) failures.set(key, { count: 1, until: Date.now() + WINDOW });
  else f.count++;
}

export function meResponse(user: AuthUser) {
  return {
    user: { id: user.id, username: user.username, name: user.name, isSuperadmin: user.isSuperadmin, mustChangePassword: user.mustChangePassword },
    permissions: user.isSuperadmin ? ["*"] : [...user.permissions],
    modules: enabledModules().map((m) => ({ id: m.id, name: m.name })),
    company: getSetting("company", DEFAULT_COMPANY),
  };
}

export const authRoutes = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const input = await body(c, z.object({ username: z.string().trim().min(1), password: z.string().min(1) }));
    const key = `${c.req.header("x-forwarded-for") ?? ""}|${input.username.toLowerCase()}`;
    checkThrottle(key);
    const u = db.select().from(users).where(eq(users.username, input.username.toLowerCase())).get();
    if (!u || !u.isActive || !(await verifyPassword(input.password, u.passwordHash))) {
      recordFailure(key);
      throw unauthorized("Identifiant ou mot de passe incorrect.");
    }
    failures.delete(key);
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
      z.object({ current: z.string().min(1, "Requis."), next: z.string().min(8, "8 caractères minimum.") }),
    );
    const user = c.get("user");
    const u = db.select().from(users).where(eq(users.id, user.id)).get()!;
    if (!(await verifyPassword(input.current, u.passwordHash))) {
      throw validationError({ current: "Mot de passe actuel incorrect." });
    }
    if (DEFAULT_PASSWORDS.includes(input.next) || input.next === input.current) throw validationError({ next: "Choisissez un autre mot de passe." });
    db.update(users).set({ passwordHash: await hashPassword(input.next), mustChangePassword: false }).where(eq(users.id, user.id)).run();
    audit(user, "password", "core.user", user.id);
    return c.json({ ok: true });
  });
