import { LayoutDashboard, Radar } from "lucide-react";
import type { WebModule } from "../types";
import { Dashboard } from "./dashboard";
import { RadarPage } from "./radar";

/** Pseudo-module always present: the home dashboard and the radar. */
export const homeModule: WebModule = {
  id: "home",
  label: "Accueil",
  nav: [
    { to: "/", label: "Tableau de bord", icon: LayoutDashboard, shortcut: "g h", exact: true },
    { to: "/radar", label: "Radar", paletteLabel: "Radar : ce qui demande une action", icon: Radar, shortcut: "g g", perm: "core.radar.view" },
  ],
  routes: [{ path: "/", element: <Dashboard /> }, { path: "/radar", element: <RadarPage />, perm: "core.radar.view" }],
};
