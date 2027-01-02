import { Navigate } from "react-router";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";

const SettingsHome = page(() => import("./home"), "SettingsHome");
const SettingsPage = page(() => import("./page"), "SettingsPage");

/**
 * Pseudo-module always present: the settings. Each page shows the sections that the modules bring (`settingsSections`)
 * and that the user may change; it says so itself when there is none, hence no `perm` here.
 */
export const settingsModule: WebModule = {
  id: "settings",
  label: "Paramètres",
  nav: [], // opened from the bottom of the sidebar, see <Layout>
  routes: [
    { path: "/settings", element: <SettingsHome /> },
    { path: "/settings/company", element: <SettingsPage page="company" /> },
    { path: "/settings/appearance", element: <SettingsPage page="appearance" /> },
    { path: "/settings/texts", element: <SettingsPage page="texts" /> },
    { path: "/settings/taxes", element: <SettingsPage page="taxes" /> },
    { path: "/settings/controls", element: <SettingsPage page="controls" /> },
    { path: "/settings/automation", element: <SettingsPage page="automation" /> },
    { path: "/settings/numbering", element: <SettingsPage page="numbering" /> },
    { path: "/settings/banks", element: <SettingsPage page="banks" /> },
    { path: "/settings/protection", element: <SettingsPage page="protection" /> },
    // where the settings were before being grouped: bookmarks still lead somewhere
    { path: "/admin/company", element: <Navigate to="/settings/company" replace /> },
    { path: "/sales/settings", element: <Navigate to="/settings" replace /> },
    { path: "/purchases/settings", element: <Navigate to="/settings" replace /> },
    { path: "/payments/settings", element: <Navigate to="/settings" replace /> },
    { path: "/accounting/settings", element: <Navigate to="/settings/taxes" replace /> },
    { path: "/stock/settings", element: <Navigate to="/settings" replace /> },
    { path: "/stock/settings/:tab", element: <Navigate to="/settings" replace /> },
  ],
};
