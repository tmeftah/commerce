import fs from "node:fs";
import { Readable } from "node:stream";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, codesLike, EXPLICIT_PERMISSIONS } from "@app/shared";
import { and, asc, count, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { config } from "../config";
import { db } from "../db/client";
import { backupToSend } from "../lib/backup";
import { conflict, forbidden, fromSqliteError, notFound, validationError } from "../lib/errors";
import { body, idParam, localToday, pageQuery, paged, zOptDate, zOptStr, zStr } from "../lib/http";
import { hasWords } from "../lib/search";
import { byText, sorting } from "../lib/sort";
import { hashPassword, isWeakPassword } from "../lib/password";
import { allPermissionKeys, enabledModules } from "../modules/state";
import type { ApiModule, AppEnv, AuthUser } from "../modules/types";
import { askRoutes } from "./ask";
import { can, loadPermissions, requirePerm } from "./auth";
import { noteRoutes, NOTES, questionRoutes, searchNotes } from "./notes";
import { RADAR, radarRoutes } from "./radar";
import { audit, closingSettings, DEFAULT_COMPANY, getSetting, setSetting, userListFilters } from "./services";
import { appearanceSettings } from "./theme";
import { auditLog, listFilters, rolePermissions, roles, sessions, tableLayouts, userRoles, users } from "./schema";

const P = {
  users: "core.users.manage",
  roles: "core.roles.manage",
  settings: "core.settings.manage",
  audit: "core.audit.view",
  backup: "core.backup.download",
};

/* -------------------------- columns of lists -------------------------- */

const columnKeys = z.array(z.string().min(1).max(60)).max(100);
const layoutInput = z.object({ order: columnKeys, hidden: columnKeys });
const tableIdParam = (id: string) => {
  if (!/^[\w.-]{1,80}$/.test(id)) throw notFound();
  return id;
};

/** Everyone arranges their own lists: no right needed, and nothing for the activity log. */
const layoutRoutes = new Hono<AppEnv>()
  .put("/:id", async (c) => {
    const [userId, tableId] = [c.get("user").id, tableIdParam(c.req.param("id"))];
    const layout = await body(c, layoutInput);
    db.insert(tableLayouts).values({ userId, tableId, layout })
      .onConflictDoUpdate({ target: [tableLayouts.userId, tableLayouts.tableId], set: { layout } }).run();
    return c.json(layout);
  })
  .delete("/:id", (c) => {
    db.delete(tableLayouts).where(and(eq(tableLayouts.userId, c.get("user").id), eq(tableLayouts.tableId, tableIdParam(c.req.param("id"))))).run();
    return c.json({ ok: true });
  });

/** Filters each user saved for their lists. Every answer gives them all, as `/auth/me` does. */
const filterInput = z.object({ name: zStr(60), params: z.string().min(1).max(2000), isDefault: z.boolean().default(false) });
const filterRoutes = new Hono<AppEnv>()
  /** The same name again replaces the filter. */
  .put("/:list", async (c) => {
    const [userId, listId] = [c.get("user").id, tableIdParam(c.req.param("list"))];
    const input = await body(c, filterInput);
    db.transaction((tx) => {
      if (input.isDefault) tx.update(listFilters).set({ isDefault: false }).where(and(eq(listFilters.userId, userId), eq(listFilters.listId, listId))).run();
      tx.insert(listFilters).values({ userId, listId, ...input })
        .onConflictDoUpdate({ target: [listFilters.userId, listFilters.listId, listFilters.name], set: { params: input.params, isDefault: input.isDefault } }).run();
    });
    return c.json(userListFilters(userId));
  })
  .delete("/:id", (c) => {
    const userId = c.get("user").id;
    db.delete(listFilters).where(and(eq(listFilters.userId, userId), eq(listFilters.id, idParam(c)))).run();
    return c.json(userListFilters(userId));
  });

/* ------------------------------ users ------------------------------ */

const userInput = z.object({
  username: zStr(50).transform((s) => s.toLowerCase()).pipe(z.string().regex(/^[a-z0-9._-]+$/, "Lettres, chiffres, . _ - uniquement.")),
  name: zStr(100),
  email: zOptStr(200),
  isActive: z.boolean().default(true),
  isSuperadmin: z.boolean().default(false),
  roleIds: z.array(z.number().int()).default([]),
  password: z.string().min(8, "8 caractères minimum.").max(200, "200 caractères max.").optional().or(z.literal("").transform(() => undefined)),
});

const unique = <R>(fn: () => R): R => {
  try {
    return fn();
  } catch (e) {
    throw fromSqliteError(e) ?? e;
  }
};

function userWithRoles(id: number) {
  const u = db
    .select({
      id: users.id, username: users.username, name: users.name, email: users.email,
      isActive: users.isActive, isSuperadmin: users.isSuperadmin, lastLoginAt: users.lastLoginAt, createdAt: users.createdAt,
    })
    .from(users).where(eq(users.id, id)).get();
  if (!u) throw notFound();
  const roleIds = db.select({ id: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, id)).all().map((r) => r.id);
  return { ...u, roleIds };
}

const holdsAll = (me: AuthUser, perms: Iterable<string>) => [...perms].every((p) => can(me, p));

function assertNotStronger(me: AuthUser, id: number) {
  if (!me.isSuperadmin && !holdsAll(me, loadPermissions(id))) {
    throw forbidden("Ce compte a des droits que vous n'avez pas : seul un administrateur peut changer son identifiant, son mot de passe ou ses rôles, ou le désactiver.");
  }
}

/** Managing users or roles must not be a way to get more rights: nobody gives what they don't have. */
function assertMayManage(me: AuthUser, target: { id: number; isSuperadmin: boolean; username: string; isActive: boolean; roleIds: number[] } | null, input: z.infer<typeof userInput>) {
  if (me.isSuperadmin) return;
  if (target?.isSuperadmin) throw forbidden("Seul un administrateur peut modifier un compte administrateur.");
  if (input.isSuperadmin) throw forbidden("Seul un administrateur peut nommer un administrateur.");
  // without its roles the account would be a weak one, whose password anybody could then change
  const access = !!input.password || !input.isActive || (target && (input.username !== target.username || target.roleIds.some((r) => !input.roleIds.includes(r))));
  if (target && target.id !== me.id && access) assertNotStronger(me, target.id);
  const before = new Set(target?.roleIds);
  for (const roleId of input.roleIds) {
    if (before.has(roleId)) continue;
    const role = roleWithPerms(roleId);
    if (!holdsAll(me, role.permissions)) throw forbidden(`Le rôle « ${role.name} » donne des droits que vous n'avez pas : seul un administrateur peut l'attribuer.`);
  }
}

/** In production, a password that is easy to guess is only good for a first login. */
const mustReplace = (password: string, username: string) => config.isProd && isWeakPassword(password, username);

const usersRoutes = new Hono<AppEnv>()
  .use(requirePerm(P.users))
  .get("/", (c) => {
    const p = pageQuery(c, 100);
    const where = p.q ? hasWords([users.username, users.name], p.q) : undefined;
    const order = sorting(c.req.query("sort"), { name: byText(users.name), username: byText(users.username), last: users.lastLoginAt }, [asc(users.name), asc(users.id)]);
    const items = db
      .select({
        id: users.id, username: users.username, name: users.name, email: users.email, isActive: users.isActive,
        isSuperadmin: users.isSuperadmin, lastLoginAt: users.lastLoginAt,
        // written out: in a select on one table, `${users.id}` becomes a bare "id", which the subquery takes for its own
        roles: sql<string | null>`(select group_concat(r.name, ', ') from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = users.id)`,
      })
      .from(users).where(where).orderBy(...order.orderBy).limit(p.pageSize).offset(p.offset).all();
    const total = db.select({ n: count() }).from(users).where(where).get()!.n;
    return c.json(paged(items, total, p, undefined, order.sorts));
  })
  .get("/:id", (c) => c.json(userWithRoles(idParam(c))))
  .post("/", async (c) => {
    const input = await body(c, userInput);
    if (!input.password) throw validationError({ password: "Requis." });
    const { password, roleIds: _r, ...fields } = input;
    assertMayManage(c.get("user"), null, input);
    const hash = await hashPassword(password!);
    const id = unique(() => db.transaction((tx) => {
      const { id } = tx.insert(users).values({ ...fields, passwordHash: hash, mustChangePassword: mustReplace(password!, input.username) }).returning({ id: users.id }).get();
      if (input.roleIds.length) tx.insert(userRoles).values(input.roleIds.map((roleId) => ({ userId: id, roleId }))).run();
      audit(c.get("user"), "create", "core.user", id, input.username, undefined, tx);
      return id;
    }));
    return c.json(userWithRoles(id), 201);
  })
  .put("/:id", async (c) => {
    const id = idParam(c);
    const input = await body(c, userInput);
    const me = c.get("user");
    if (id === me.id && (!input.isActive || (me.isSuperadmin && !input.isSuperadmin))) {
      throw conflict("Vous ne pouvez pas désactiver votre propre compte ou retirer vos droits administrateur.");
    }
    assertMayManage(me, userWithRoles(id), input);
    const hash = input.password ? await hashPassword(input.password) : undefined;
    unique(() => db.transaction((tx) => {
      const { password, roleIds, ...fields } = input;
      const r = tx.update(users).set({ ...fields, ...(hash ? { passwordHash: hash, mustChangePassword: mustReplace(password!, input.username) } : {}) }).where(eq(users.id, id)).run();
      if (!r.changes) throw notFound();
      tx.delete(userRoles).where(eq(userRoles.userId, id)).run();
      if (roleIds.length) tx.insert(userRoles).values(roleIds.map((roleId) => ({ userId: id, roleId }))).run();
      if (!input.isActive || hash) tx.delete(sessions).where(id === me.id ? and(eq(sessions.userId, id), ne(sessions.id, me.sessionId)) : eq(sessions.userId, id)).run();
      audit(me, "update", "core.user", id, input.username, undefined, tx);
    }));
    return c.json(userWithRoles(id));
  })
  .delete("/:id", (c) => {
    const id = idParam(c);
    if (id === c.get("user").id) throw conflict("Vous ne pouvez pas supprimer votre propre compte.");
    const { isSuperadmin, username } = userWithRoles(id);
    if (isSuperadmin && !c.get("user").isSuperadmin) throw forbidden("Seul un administrateur peut modifier un compte administrateur.");
    assertNotStronger(c.get("user"), id);
    // Users are deactivated, never deleted, to keep the audit trail meaningful.
    db.update(users).set({ isActive: false }).where(eq(users.id, id)).run();
    db.delete(sessions).where(eq(sessions.userId, id)).run();
    audit(c.get("user"), "deactivate", "core.user", id, username);
    return c.json({ ok: true });
  });

/* ------------------------------ roles ------------------------------ */

const roleInput = z.object({
  name: zStr(80),
  description: zOptStr(300),
  permissions: z.array(z.string()).default([]),
});

/** « commercial » next to « Commercial »: nobody could tell which one to give. */
function assertRoleName(name: string, id = 0) {
  const lower = name.toLocaleLowerCase("fr");
  if (db.select({ id: roles.id, name: roles.name }).from(roles).all().some((r) => r.id !== id && r.name.toLocaleLowerCase("fr") === lower)) throw validationError({ name: "Un autre rôle porte déjà ce nom." });
}

function roleWithPerms(id: number) {
  const r = db.select().from(roles).where(eq(roles.id, id)).get();
  if (!r) throw notFound();
  const permissions = db.select({ p: rolePermissions.permission }).from(rolePermissions).where(eq(rolePermissions.roleId, id)).all().map((x) => x.p);
  return { ...r, permissions };
}

function cleanPerms(perms: string[]) {
  const known = allPermissionKeys();
  const modules = new Set(enabledModules().map((m) => m.id));
  // keep known keys and "<module>.*" wildcards
  return [...new Set(perms)].filter((p) => known.has(p) || (p.endsWith(".*") && modules.has(p.split(".")[0])));
}

function assertMayGrant(me: AuthUser, perms: string[], before: string[] = []) {
  // « module.* » already gave its rights, but not those that are ticked one by one
  const had = (p: string) => before.includes(p) || (!EXPLICIT_PERMISSIONS.includes(p) && before.includes(`${p.split(".")[0]}.*`));
  if (!holdsAll(me, perms.filter((p) => !had(p)))) throw forbidden("Vous ne pouvez donner que des droits que vous avez vous-même.");
}

const rolesRoutes = new Hono<AppEnv>()
  .get("/", requirePerm(P.roles, P.users), (c) => {
    const me = c.get("user");
    const items = db
      .select({
        id: roles.id, name: roles.name, description: roles.description,
        userCount: sql<number>`(select count(*) from user_roles where role_id = ${roles.id})`,
        permissionCount: sql<number>`(select count(*) from role_permissions where role_id = ${roles.id})`,
      })
      .from(roles).orderBy(asc(roles.name)).all()
      /** Whether the reader may give this role to someone. */
      .map((r) => ({ ...r, grantable: me.isSuperadmin || holdsAll(me, roleWithPerms(r.id).permissions) }));
    return c.json({ items, total: items.length });
  })
  .get("/:id", requirePerm(P.roles), (c) => c.json(roleWithPerms(idParam(c))))
  .post("/", requirePerm(P.roles), async (c) => {
    const input = await body(c, roleInput);
    const perms = cleanPerms(input.permissions);
    assertMayGrant(c.get("user"), perms);
    assertRoleName(input.name);
    const id = unique(() => db.transaction((tx) => {
      const { id } = tx.insert(roles).values({ name: input.name, description: input.description }).returning({ id: roles.id }).get();
      if (perms.length) tx.insert(rolePermissions).values(perms.map((permission) => ({ roleId: id, permission }))).run();
      audit(c.get("user"), "create", "core.role", id, input.name, { permissions: perms }, tx);
      return id;
    }));
    return c.json(roleWithPerms(id), 201);
  })
  .put("/:id", requirePerm(P.roles), async (c) => {
    const id = idParam(c);
    const input = await body(c, roleInput);
    const { name, permissions: before } = roleWithPerms(id);
    const granted = cleanPerms(input.permissions);
    assertMayGrant(c.get("user"), granted, before);
    if (input.name !== name) assertRoleName(input.name, id);
    // rights of a module that is off are not on the screen: they wait for it to come back
    const modules = new Set(enabledModules().map((m) => m.id));
    const perms = [...new Set([...granted, ...before.filter((p) => p.includes(".") && !modules.has(p.split(".")[0]))])];
    unique(() => db.transaction((tx) => {
      const r = tx.update(roles).set({ name: input.name, description: input.description }).where(eq(roles.id, id)).run();
      if (!r.changes) throw notFound();
      tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id)).run();
      if (perms.length) tx.insert(rolePermissions).values(perms.map((permission) => ({ roleId: id, permission }))).run();
      audit(c.get("user"), "update", "core.role", id, input.name, { permissions: perms }, tx);
    }));
    return c.json(roleWithPerms(id));
  })
  .delete("/:id", requirePerm(P.roles), (c) => {
    const id = idParam(c);
    const used = db.select({ n: count() }).from(userRoles).where(eq(userRoles.roleId, id)).get()!.n;
    if (used) throw conflict(`Ce rôle est attribué à ${used} utilisateur(s).`);
    const { name } = roleWithPerms(id);
    db.delete(roles).where(eq(roles.id, id)).run();
    audit(c.get("user"), "delete", "core.role", id, name);
    return c.json({ ok: true });
  });

/* ----------------------------- settings ----------------------------- */

const companyInput = z.object(
  Object.fromEntries(Object.keys(DEFAULT_COMPANY).map((k) => [k, z.string().trim().max(300).default("")])),
);

const settingsRoutes = new Hono<AppEnv>()
  .route("/appearance", appearanceSettings)
  .get("/company", (c) => c.json(getSetting("company", DEFAULT_COMPANY)))
  .put("/company", requirePerm(P.settings), async (c) => {
    const input = await body(c, companyInput);
    if (!input.name) throw validationError({ name: "Requis." });
    setSetting("company", input);
    audit(c.get("user"), "update", "core.settings", null, "company");
    return c.json(getSetting("company", DEFAULT_COMPANY));
  })
  .get("/closing", (c) => c.json(closingSettings()))
  .put("/closing", requirePerm(P.settings), async (c) => {
    const { closedUntil } = await body(c, z.object({ closedUntil: zOptDate }));
    if (closedUntil && closedUntil > localToday()) throw validationError({ closedUntil: "La date de clôture ne peut pas être dans le futur." });
    const before = closingSettings().closedUntil;
    setSetting("closing", { closedUntil });
    audit(c.get("user"), "update", "core.settings", null, "closing", { before, after: closedUntil });
    return c.json(closingSettings());
  });

/* ------------------------------ module ------------------------------ */

export const coreModule: ApiModule = {
  id: "core",
  name: "Administration",
  description: "Utilisateurs, rôles, permissions, paramètres et journal d'activité.",
  permissions: [
    { key: RADAR.view, label: "Voir les alertes et l'argent attendu du tableau de bord (selon les autres droits)", group: "Pilotage" },
    { key: RADAR.manage, label: "Modifier l'objectif et les seuils d'alerte", group: "Pilotage" },
    { key: NOTES, label: "Écrire des notes pour toute l'équipe et voir les questions sans réponse", group: "Aide" },
    { key: P.users, label: "Gérer les utilisateurs", group: "Utilisateurs" },
    { key: P.roles, label: "Gérer les rôles et permissions", group: "Utilisateurs" },
    { key: P.settings, label: "Modifier les paramètres de la société", group: "Paramètres" },
    { key: P.audit, label: "Consulter le journal d'activité", group: "Sécurité" },
    { key: P.backup, label: "Télécharger une sauvegarde de la base", group: "Sécurité" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/users", usersRoutes)
      .route("/roles", rolesRoutes)
      .route("/settings", settingsRoutes)
      .route("/radar", radarRoutes)
      .route("/ask", askRoutes)
      .route("/notes", noteRoutes)
      .route("/questions", questionRoutes)
      .route("/table-layouts", layoutRoutes)
      .route("/list-filters", filterRoutes)
      .get("/permissions", requirePerm(P.roles), (c) =>
        c.json(
          enabledModules().map((m) => ({ id: m.id, name: m.name, description: m.description, permissions: m.permissions })),
        ),
      )
      .get("/audit", requirePerm(P.audit), (c) => {
        const p = pageQuery(c, 100);
        const entity = c.req.query("entity");
        const entityId = Number(c.req.query("entityId")) || undefined;
        const where = and(
          entity ? eq(auditLog.entity, entity) : undefined,
          entityId ? eq(auditLog.entityId, entityId) : undefined,
          // "facture", a number, a name, or what the codes say on screen: "validation", "utilisateur"
          p.q ? or(hasWords([auditLog.summary, users.name], p.q), inArray(auditLog.action, codesLike(AUDIT_ACTIONS, p.q)), inArray(auditLog.entity, codesLike(AUDIT_ENTITIES, p.q))) : undefined,
        );
        const order = sorting(c.req.query("sort"), { date: auditLog.createdAt, user: byText(users.name), entity: auditLog.entity }, [desc(auditLog.id)]);
        const items = db
          .select({
            id: auditLog.id, action: auditLog.action, entity: auditLog.entity, entityId: auditLog.entityId,
            summary: auditLog.summary, createdAt: auditLog.createdAt, userName: users.name,
          })
          .from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
          .where(where).orderBy(...order.orderBy).limit(p.pageSize).offset(p.offset).all();
        const total = db.select({ n: count() }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId)).where(where).get()!.n;
        return c.json(paged(items, total, p, undefined, order.sorts));
      })
      .get("/backup", requirePerm(P.backup), async (c) => {
        const { fd, size, name } = await backupToSend();
        audit(c.get("user"), "backup", "core.database", null, name);
        return c.body(Readable.toWeb(fs.createReadStream("", { fd })) as ReadableStream, 200, {
          "Content-Type": "application/vnd.sqlite3",
          "Content-Length": String(size),
          "Content-Disposition": `attachment; filename="${name}"`,
        });
      }),
  search: (database, q, user) => {
    const notes = searchNotes(user, q);
    if (!can(user, P.users)) return notes;
    const found = database
      .select({ id: users.id, name: users.name, username: users.username })
      .from(users)
      .where(hasWords([users.name, users.username], q))
      .limit(5).all()
      .map((u) => ({ type: "user", id: u.id, title: u.name, subtitle: `@${u.username}`, url: `/admin/users/${u.id}` }));
    return [...found, ...notes];
  },
};

