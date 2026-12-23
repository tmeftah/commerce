import { LayoutDashboard } from "lucide-react";
import type { WebModule } from "../types";
import { Dashboard } from "./dashboard";

/** Pseudo-module always present: the home dashboard. */
export const homeModule: WebModule = {
  id: "home",
  label: "Accueil",
  nav: [{ to: "/", label: "Tableau de bord", icon: LayoutDashboard, shortcut: "g h", exact: true }],
  routes: [{ path: "/", element: <Dashboard /> }],
};
