import { Printer } from "lucide-react";
import type { WebModule } from "../types";
import { TemplateEditor } from "./editor";
import { TemplatesPage } from "./templates";

const MANAGE = "printing.templates.manage";

export const printingModule: WebModule = {
  id: "printing",
  label: "Impression",
  nav: [],
  settings: [{ to: "/printing", label: "Modèles d'impression", icon: Printer, perm: MANAGE, group: "company", hint: "La mise en page de vos devis, factures, bons et reçus, avec votre logo." }],
  routes: [
    { path: "/printing", element: <TemplatesPage />, perm: MANAGE },
    { path: "/printing/:id", element: <TemplateEditor />, perm: MANAGE, focus: true },
  ],
};
