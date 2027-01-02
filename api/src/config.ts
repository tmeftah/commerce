import path from "node:path";

const env = process.env;

export const config = {
  env: env.NODE_ENV ?? "development",
  isProd: env.NODE_ENV === "production",
  port: Number(env.PORT ?? 3000),
  // defaults for development; the production image sets its own paths
  databasePath: path.resolve(env.DATABASE_PATH ?? "../data/dev/commerce.db"),
  backupDir: path.resolve(env.BACKUP_DIR ?? "../backups/dev"),
  /** Second place for automatic backups, off this disk. */
  backupCopyDir: env.BACKUP_COPY_DIR ? path.resolve(env.BACKUP_COPY_DIR) : null,
  migrationsDir: path.resolve(env.MIGRATIONS_DIR ?? "./drizzle"),
  /** Static web build served by the API in production. */
  webDir: env.WEB_DIR ? path.resolve(env.WEB_DIR) : null,
  /** Comma separated module ids, or "all"; "-<id>" leaves one out ("all,-ledger"). */
  modules: (env.MODULES ?? "all").split(",").map((s) => s.trim()).filter(Boolean),
  sessionDays: Number(env.SESSION_DAYS ?? 14),
  cookieSecure: env.COOKIE_SECURE === "true",
  /** A proxy in front of the app writes the visitor's address in X-Forwarded-For. Without one, visitors could write anything there. */
  trustProxy: env.TRUST_PROXY === "true",
};
