import { History, ShieldCheck, UserPlus, Users } from "lucide-react";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";
import { coreSections } from "./settings";

const AccountPage = page(() => import("./account"), "AccountPage");
const AuditPage = page(() => import("./audit"), "AuditPage");
const RoleEditor = page(() => import("./roles"), "RoleEditor");
const RolesPage = page(() => import("./roles"), "RolesPage");
const UsersPage = page(() => import("./users"), "UsersPage");

export const coreModule: WebModule = {
  id: "core",
  label: "Administration",
  nav: [],
  settings: [
    { to: "/admin/users", label: "Utilisateurs", icon: Users, perm: "core.users.manage", shortcut: "g u", group: "team", hint: "Un compte par personne, avec un ou plusieurs rôles." },
    { to: "/admin/roles", label: "Rôles & permissions", icon: ShieldCheck, perm: "core.roles.manage", group: "team", hint: "Ce que chacun peut voir et faire." },
    { to: "/admin/audit", label: "Journal d'activité", icon: History, perm: "core.audit.view", group: "team", hint: "Qui a fait quoi, et quand." },
  ],
  settingsSections: coreSections,
  routes: [
    { path: "/account", element: <AccountPage /> },
    { path: "/admin/users", element: <UsersPage />, perm: "core.users.manage" },
    { path: "/admin/users/:id", element: <UsersPage />, perm: "core.users.manage" },
    { path: "/admin/roles", element: <RolesPage />, perm: "core.roles.manage" },
    { path: "/admin/roles/:id", element: <RoleEditor />, perm: "core.roles.manage" },
    { path: "/admin/audit", element: <AuditPage />, perm: "core.audit.view" },
  ],
  commands: [{ id: "new-user", label: "Nouvel utilisateur", group: "Créer", icon: UserPlus, perm: "core.users.manage", to: "/admin/users/new" }],
};
