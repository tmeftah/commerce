import { FilePlus2, FileText, FileMinus, ClipboardList, Receipt, Settings, Truck as TruckIcon, UserPlus, Users } from "lucide-react";
import { DOCUMENT_LABELS, type DocumentType } from "@app/shared";
import type { CommandDef, NavItem, WebModule } from "../types";
import { docPerm, TYPE_SLUGS } from "./api";
import { CustomersPage } from "./customers";
import { DocumentEditor } from "./document-editor";
import { DocumentsPage } from "./documents";
import { PrintDocument } from "./print";
import { SalesSettingsPage } from "./settings";

const NAV: { type: DocumentType; icon: NavItem["icon"]; shortcut?: string }[] = [
  { type: "quote", icon: FileText, shortcut: "g d" },
  { type: "order", icon: ClipboardList },
  { type: "delivery", icon: TruckIcon, shortcut: "g l" },
  { type: "invoice", icon: Receipt, shortcut: "g f" },
  { type: "credit_note", icon: FileMinus },
];

export const salesModule: WebModule = {
  id: "sales",
  label: "Ventes",
  nav: [
    ...NAV.map((n) => ({ to: `/sales/t/${TYPE_SLUGS[n.type]}`, label: DOCUMENT_LABELS[n.type].many, icon: n.icon, shortcut: n.shortcut, perm: docPerm(n.type, "view") })),
    { to: "/customers", label: "Clients", icon: Users, shortcut: "g c", perm: ["sales.customers.view", "sales.customers.manage"] },
  ],
  settings: [{ to: "/sales/settings", label: "Ventes", icon: Settings, perm: "sales.settings.manage" }],
  routes: [
    { path: "/sales/t/:type", element: <DocumentsPage /> },
    { path: "/sales/new/:type", element: <DocumentEditor /> },
    { path: "/sales/:id", element: <DocumentEditor /> },
    { path: "/sales/:id/print", element: <PrintDocument />, bare: true },
    { path: "/sales/settings", element: <SalesSettingsPage />, perm: "sales.settings.manage" },
    { path: "/customers", element: <CustomersPage />, perm: ["sales.customers.view", "sales.customers.manage"] },
    { path: "/customers/:id", element: <CustomersPage />, perm: ["sales.customers.view", "sales.customers.manage"] },
  ],
  commands: [
    ...NAV.map<CommandDef>((n) => ({
      id: `new-${n.type}`,
      label: `Nouveau ${DOCUMENT_LABELS[n.type].one.toLowerCase()}`,
      group: "Créer",
      icon: FilePlus2,
      perm: docPerm(n.type, "edit"),
      to: `/sales/new/${TYPE_SLUGS[n.type]}`,
      keywords: DOCUMENT_LABELS[n.type].prefix,
    })),
    { id: "new-customer", label: "Nouveau client", group: "Créer", icon: UserPlus, perm: "sales.customers.manage", to: "/customers/new" },
  ],
};
