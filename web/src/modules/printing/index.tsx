import { LayoutTemplate } from "lucide-react";
import type { WebModule } from "../types";
import { TemplateEditor } from "./editor";
import { TemplatesPage } from "./templates";

const MANAGE = "printing.templates.manage";

export const printingModule: WebModule = {
  id: "printing",
  label: "Impression",
  nav: [],
  settings: [{ to: "/printing", label: "Modèles d'impression", icon: LayoutTemplate, perm: MANAGE }],
  routes: [
    { path: "/printing", element: <TemplatesPage />, perm: MANAGE },
    { path: "/printing/:id", element: <TemplateEditor />, perm: MANAGE },
  ],
};
