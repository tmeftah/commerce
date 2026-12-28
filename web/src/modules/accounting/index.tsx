import { BookOpenText, CalendarClock, FileOutput, Landmark, ReceiptText, Send } from "lucide-react";
import type { WebModule } from "../types";
import { DeclarationPage } from "./declaration";
import { DeclarationsPage } from "./declarations";
import { DossierPage } from "./dossier";
import { JournalsPage } from "./journals";
import { ObligationsPage } from "./obligations";
import { PrintDeclaration } from "./print";
import { TaxSettingsPage } from "./settings";
import { TejPage } from "./tej";

const view = "accounting.declaration.view";

export const accountingModule: WebModule = {
  id: "accounting",
  label: "Comptabilité",
  nav: [
    { to: "/accounting/declarations", label: "Déclarations", paletteLabel: "Déclarations mensuelles des impôts", icon: Landmark, shortcut: "g n", perm: view },
    { to: "/accounting/journals", label: "Journaux", paletteLabel: "Journaux des ventes, achats et retenues", icon: BookOpenText, shortcut: "g j", perm: view },
    { to: "/accounting/tej", label: "Certificats TEJ", paletteLabel: "Fichier TEJ des retenues à la source", icon: Send, shortcut: "g q", perm: view },
    { to: "/accounting/dossier", label: "Dossier fiscal", paletteLabel: "Dossier fiscal pour l'expert-comptable (Excel)", icon: FileOutput, shortcut: "g z", perm: "accounting.dossier.export" },
    { to: "/accounting/obligations", label: "Échéances fiscales", icon: CalendarClock, perm: view },
  ],
  settings: [{ to: "/accounting/settings", label: "Fiscalité", icon: ReceiptText, perm: "accounting.settings.manage" }],
  routes: [
    { path: "/accounting/declarations", element: <DeclarationsPage />, perm: view },
    { path: "/accounting/declarations/:period", element: <DeclarationPage />, perm: view },
    { path: "/accounting/declarations/:period/print", element: <PrintDeclaration />, perm: view, bare: true },
    { path: "/accounting/journals", element: <JournalsPage />, perm: view },
    { path: "/accounting/tej", element: <TejPage />, perm: view },
    { path: "/accounting/dossier", element: <DossierPage />, perm: "accounting.dossier.export" },
    { path: "/accounting/obligations", element: <ObligationsPage />, perm: view },
    { path: "/accounting/settings", element: <TaxSettingsPage />, perm: "accounting.settings.manage" },
  ],
};
