import { BookOpenText, CalendarClock, Landmark, ReceiptText } from "lucide-react";
import type { WebModule } from "../types";
import { DeclarationPage } from "./declaration";
import { DeclarationsPage } from "./declarations";
import { JournalsPage } from "./journals";
import { ObligationsPage } from "./obligations";
import { PrintDeclaration } from "./print";
import { TaxSettingsPage } from "./settings";

const view = "accounting.declaration.view";

export const accountingModule: WebModule = {
  id: "accounting",
  label: "Comptabilité",
  nav: [
    { to: "/accounting/declarations", label: "Déclarations", paletteLabel: "Déclarations mensuelles des impôts", icon: Landmark, shortcut: "g n", perm: view },
    { to: "/accounting/journals", label: "Journaux", paletteLabel: "Journaux des ventes, achats et retenues", icon: BookOpenText, shortcut: "g j", perm: view },
    { to: "/accounting/obligations", label: "Échéances fiscales", icon: CalendarClock, perm: view },
  ],
  settings: [{ to: "/accounting/settings", label: "Fiscalité", icon: ReceiptText, perm: "accounting.settings.manage" }],
  routes: [
    { path: "/accounting/declarations", element: <DeclarationsPage />, perm: view },
    { path: "/accounting/declarations/:period", element: <DeclarationPage />, perm: view },
    { path: "/accounting/declarations/:period/print", element: <PrintDeclaration />, perm: view, bare: true },
    { path: "/accounting/journals", element: <JournalsPage />, perm: view },
    { path: "/accounting/obligations", element: <ObligationsPage />, perm: view },
    { path: "/accounting/settings", element: <TaxSettingsPage />, perm: "accounting.settings.manage" },
  ],
};
