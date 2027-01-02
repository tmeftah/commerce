import { LayoutDashboard, Radar } from "lucide-react";
import { Navigate } from "react-router";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";

const Dashboard = page(() => import("./dashboard"), "Dashboard");

/** Pseudo-module always present: the start page. It took in the radar, whose address and shortcut still lead there. */
export const homeModule: WebModule = {
  id: "home",
  label: "Accueil",
  nav: [{ to: "/", label: "Tableau de bord", icon: LayoutDashboard, shortcut: "g h", exact: true }],
  routes: [{ path: "/", element: <Dashboard /> }, { path: "/radar", element: <Navigate to="/" replace /> }],
  commands: [{ id: "home.radar", label: "Radar : ce qui demande une action", group: "Aller à", icon: Radar, shortcut: "g g", keywords: "alertes à faire chiffres objectif", to: "/" }],
};
