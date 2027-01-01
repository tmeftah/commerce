import { count, eq } from "drizzle-orm";
import { config } from "../config";
import { rolePermissions, roles, users } from "../core/schema";
import { DEFAULT_PASSWORDS, hashPassword, verifyPassword } from "../lib/password";
import { resolveModules } from "../modules/registry";
import { db } from "./client";

/** Default roles, granted by permission prefix. Editable afterwards in the UI. */
const DEFAULT_ROLES: { name: string; description: string; permissions: string[] }[] = [
  {
    name: "Gérant",
    description: "Accès complet aux modules métier (hors administration des utilisateurs).",
    permissions: ["products.*", "sales.*", "stock.*", "purchases.*", "payments.*", "ledger.*", "accounting.*", "printing.*", "core.radar.view", "core.radar.manage", "core.notes.manage", "core.settings.manage", "core.audit.view"],
  },
  {
    name: "Commercial",
    description: "Devis, commandes, bons de livraison et clients. Pas de validation de factures ni d'accès aux prix d'achat.",
    permissions: [
      "products.items.view", "sales.customers.view", "sales.customers.manage",
      ...["quote", "order", "delivery"].flatMap((t) => [`sales.${t}.view`, `sales.${t}.edit`, `sales.${t}.validate`]),
      "sales.invoice.view", "stock.levels.view",
    ],
  },
  {
    name: "Magasinier",
    description: "Catalogue produits, bons de livraison, stock et inventaires.",
    permissions: [
      "products.items.view", "products.items.create", "products.items.edit", "products.suppliers.view", "sales.delivery.view",
      "stock.levels.view", "stock.movements.view", "stock.adjustments.manage", "stock.counts.manage",
      "purchases.order.view", "purchases.receipt.view", "purchases.receipt.edit", "purchases.receipt.validate",
    ],
  },
  {
    name: "Comptable",
    description: "Encaissements, règlements fournisseurs, portefeuille d'effets, soldes et relevés. Consultation des factures.",
    permissions: [
      "payments.*", "ledger.*", "accounting.*", "sales.customers.view", "sales.invoice.view", "sales.credit_note.view", "purchases.invoice.view", "purchases.credit_note.view", "core.radar.view", "core.audit.view",
    ],
  },
];

/** Idempotent: reference data, default roles and the first admin account. */
export async function runSeed() {
  const modules = resolveModules();
  for (const m of modules) await m.seed?.(db);

  if (db.select({ n: count() }).from(roles).get()!.n === 0) {
    for (const r of DEFAULT_ROLES) {
      const role = db.insert(roles).values({ name: r.name, description: r.description }).returning().get();
      db.insert(rolePermissions).values(r.permissions.map((permission) => ({ roleId: role.id, permission }))).run();
    }
  }

  if (db.select({ n: count() }).from(users).get()!.n === 0) {
    const username = (process.env.ADMIN_USERNAME ?? "admin").toLowerCase();
    const password = process.env.ADMIN_PASSWORD ?? "admin1234";
    db.insert(users).values({ username, name: "Administrateur", passwordHash: await hashPassword(password), isSuperadmin: true, mustChangePassword: config.isProd }).run();
    console.log(`Created superadmin "${username}"${process.env.ADMIN_PASSWORD ? "" : ` with default password "${password}" — change it!`}`);
  }
  if (config.isProd) await flagDefaultPasswords();
}

/** Accounts still on a password shipped with the app must replace it at their next visit (production only). */
export async function flagDefaultPasswords() {
  for (const u of db.select().from(users).where(eq(users.isActive, true)).all()) {
    if (u.mustChangePassword) continue;
    for (const p of DEFAULT_PASSWORDS) {
      if (await verifyPassword(p, u.passwordHash)) db.update(users).set({ mustChangePassword: true }).where(eq(users.id, u.id)).run();
    }
  }
}

export async function runDemoSeed() {
  for (const m of resolveModules()) await m.seedDemo?.(db);
}
