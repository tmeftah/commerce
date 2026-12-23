import type { Hono } from "hono";
import type { DB } from "../db/client";
import type { HookHandlers } from "./hooks";

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  isSuperadmin: boolean;
  mustChangePassword: boolean;
  permissions: Set<string>;
  sessionId: string;
}

export type AppEnv = { Variables: { user: AuthUser } };

export interface PermissionDef {
  key: string; // "<module>.<resource>.<action>"
  label: string;
  group: string; // UI grouping inside the module
}

export interface SearchHit {
  type: string; // e.g. "product", "customer", "invoice"
  id: number;
  title: string;
  subtitle?: string;
  url: string; // web route
}

export interface ApiModule {
  id: string;
  name: string;
  description: string;
  dependsOn?: string[];
  permissions: PermissionDef[];
  /** Mounted under /api/<id>; every route is behind authentication. */
  routes: () => Hono<AppEnv>;
  /** Contributes to the global ⌘K search. Must filter by the user's permissions. */
  search?: (db: DB, q: string, user: AuthUser) => SearchHit[];
  /** Inserts reference data (idempotent). */
  seed?: (db: DB) => void | Promise<void>;
  /** Sample data for demos (`make seed-demo`). */
  seedDemo?: (db: DB) => void | Promise<void>;
  /** Handlers for other modules' extension points (see hooks.ts). */
  hooks?: HookHandlers;
}
