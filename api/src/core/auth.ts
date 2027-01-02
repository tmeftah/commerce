import { EXPLICIT_PERMISSIONS } from "@app/shared";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { config } from "../config";
import { db } from "../db/client";
import { AppError, forbidden, unauthorized } from "../lib/errors";
import { newToken, sha256 } from "../lib/password";
import type { AppEnv, AuthUser } from "../modules/types";
import { rolePermissions, sessions, userRoles, users } from "./schema";

export const SESSION_COOKIE = "sid";

/**
 * Address of the visitor. Behind a proxy it is the last one of X-Forwarded-For, added by the proxy itself:
 * the ones before it are whatever the visitor sent.
 */
export function clientIp(c: Context): string | null {
  const forwarded = config.trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : null;
  return forwarded || ((c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? null);
}

/** Closes the other sessions of an account (password changed: whoever knew the old one is out). */
export const destroyOtherSessions = (userId: number, keepId: string) => db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, keepId))).run();

export function createSession(c: Context, userId: number) {
  db.delete(sessions).where(lt(sessions.expiresAt, new Date())).run();
  const token = newToken();
  const expiresAt = new Date(Date.now() + config.sessionDays * 86400_000);
  db.insert(sessions)
    .values({
      id: sha256(token),
      userId,
      expiresAt,
      ip: clientIp(c),
      userAgent: c.req.header("user-agent")?.slice(0, 300) ?? null,
    })
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: config.cookieSecure,
    path: "/",
    expires: expiresAt,
  });
}

export function destroySession(c: Context, sessionId: string) {
  db.delete(sessions).where(eq(sessions.id, sessionId)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function loadPermissions(userId: number): Set<string> {
  const rows = db
    .selectDistinct({ p: rolePermissions.permission })
    .from(userRoles)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .where(eq(userRoles.userId, userId))
    .all();
  return new Set(rows.map((r) => r.p));
}

/** Resolves the session cookie into c.var.user, or rejects with 401. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) throw unauthorized();
  const sid = sha256(token);
  const row = db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sid), gt(sessions.expiresAt, new Date())))
    .get();
  if (!row || !row.user.isActive) throw unauthorized("Session expirée. Veuillez vous reconnecter.");
  const u = row.user;
  const user: AuthUser = {
    id: u.id,
    username: u.username,
    name: u.name,
    isSuperadmin: u.isSuperadmin,
    mustChangePassword: u.mustChangePassword,
    permissions: u.isSuperadmin ? new Set() : loadPermissions(u.id),
    sessionId: sid,
  };
  c.set("user", user);
  await next();
};

/** Keeps an account that still has the installation's default password out of everything else. */
export const requireOwnPassword: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("user").mustChangePassword) throw new AppError(403, "password_change_required", "Choisissez d'abord votre propre mot de passe.");
  await next();
};

/** Superadmins pass everything; "products.*" grants every products permission. */
export function can(user: AuthUser, permission: string): boolean {
  if (user.isSuperadmin) return true;
  if (user.permissions.has(permission)) return true;
  if (EXPLICIT_PERMISSIONS.includes(permission)) return false; // not part of "<module>.*"
  const parts = permission.split(".");
  for (let i = parts.length - 1; i > 0; i--) {
    if (user.permissions.has(parts.slice(0, i).join(".") + ".*")) return true;
  }
  return false;
}

export function assertCan(user: AuthUser, permission: string) {
  if (!can(user, permission)) throw forbidden();
}

/** Route guard: the user needs at least one of the given permissions. */
export const requirePerm =
  (...perms: string[]): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const user = c.get("user");
    if (!perms.some((p) => can(user, p))) throw forbidden();
    await next();
  };
