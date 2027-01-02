import { BookOpenText, CalendarClock, FileOutput, Landmark, Send } from "lucide-react";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";
import { taxSections } from "./settings";

const DeclarationPage = page(() => import("./declaration"), "DeclarationPage");
const DeclarationsPage = page(() => import("./declarations"), "DeclarationsPage");
const DossierPage = page(() => import("./dossier"), "DossierPage");
const JournalsPage = page(() => import("./journals"), "JournalsPage");
const ObligationsPage = page(() => import("./obligations"), "ObligationsPage");
const PrintDeclaration = page(() => import("./print"), "PrintDeclaration");
const TejPage = page(() => import("./tej"), "TejPage");

const view = "accounting.declaration.view";

export const accountingModule: WebModule = {
  id: "accounting",
  label: "Impôts",
  nav: [
    { to: "/accounting/declarations", label: "Déclarations", paletteLabel: "Déclarations mensuelles des impôts", icon: Landmark, shortcut: "g n", perm: view },
    { to: "/accounting/journals", label: "Journaux fiscaux", paletteLabel: "Journaux fiscaux des ventes, achats et retenues", icon: BookOpenText, shortcut: "g j", perm: view },
    { to: "/accounting/tej", label: "Certificats TEJ", paletteLabel: "Fichier TEJ des retenues à la source", icon: Send, shortcut: "g q", perm: view },
    { to: "/accounting/dossier", label: "Dossier fiscal", paletteLabel: "Dossier fiscal pour l'expert-comptable (Excel)", icon: FileOutput, shortcut: "g z", perm: "accounting.dossier.export" },
    { to: "/accounting/obligations", label: "Échéances fiscales", icon: CalendarClock, perm: view },
  ],
  settingsSections: taxSections,
  routes: [
    { path: "/accounting/declarations", element: <DeclarationsPage />, perm: view },
    { path: "/accounting/declarations/:period", element: <DeclarationPage />, perm: view },
    { path: "/accounting/declarations/:period/print", element: <PrintDeclaration />, perm: view, bare: true },
    { path: "/accounting/journals", element: <JournalsPage />, perm: view },
    { path: "/accounting/tej", element: <TejPage />, perm: view },
    { path: "/accounting/dossier", element: <DossierPage />, perm: "accounting.dossier.export" },
    { path: "/accounting/obligations", element: <ObligationsPage />, perm: view },
  ],
};
