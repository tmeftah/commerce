import { Building2, History, ShieldCheck, UserPlus, Users } from "lucide-react";
import type { WebModule } from "../types";
import { AccountPage } from "./account";
import { AuditPage } from "./audit";
import { CompanyPage } from "./company";
import { RoleEditor, RolesPage } from "./roles";
import { UsersPage } from "./users";

export const coreModule: WebModule = {
  id: "core",
  label: "Administration",
  nav: [],
  settings: [
    { to: "/admin/company", label: "Société", icon: Building2, perm: "core.settings.manage" },
    { to: "/admin/users", label: "Utilisateurs", icon: Users, perm: "core.users.manage", shortcut: "g u" },
    { to: "/admin/roles", label: "Rôles & permissions", icon: ShieldCheck, perm: "core.roles.manage" },
    { to: "/admin/audit", label: "Journal d'activité", icon: History, perm: "core.audit.view" },
  ],
  routes: [
    { path: "/account", element: <AccountPage /> },
    { path: "/admin/company", element: <CompanyPage />, perm: "core.settings.manage" },
    { path: "/admin/users", element: <UsersPage />, perm: "core.users.manage" },
    { path: "/admin/users/:id", element: <UsersPage />, perm: "core.users.manage" },
    { path: "/admin/roles", element: <RolesPage />, perm: "core.roles.manage" },
    { path: "/admin/roles/:id", element: <RoleEditor />, perm: "core.roles.manage" },
    { path: "/admin/audit", element: <AuditPage />, perm: "core.audit.view" },
  ],
  commands: [{ id: "new-user", label: "Nouvel utilisateur", group: "Créer", icon: UserPlus, perm: "core.users.manage", to: "/admin/users/new" }],
};
