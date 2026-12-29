import { FilePlus2, FileText, FileMinus, ClipboardList, Receipt, Settings, Truck as TruckIcon, UserPlus, Users } from "lucide-react";
import { DOCUMENT_LABELS, type DocumentType } from "@app/shared";
import { PartyLink } from "@/components/party-link";
import type { SlotProps } from "../slots";
import type { CommandDef, DocumentMenuEntry, NavItem, WebModule } from "../types";
import { docPerm, TYPE_SLUGS } from "./api";
import { CustomersPage } from "./customers";
import { DocumentEditor } from "./document-editor";
import { DocumentsPage } from "./documents";
import { PrintDocument, salesPrints } from "./print";
import { SalesSettingsPage } from "./settings";

const viewCustomers = ["sales.customers.view", "sales.customers.manage"];

/** "Fiche client" and "Factures" next to a customer. */
function CustomerLinks({ kind, id, from, hotkeys }: SlotProps["party.links"]) {
  if (kind !== "customer") return null;
  return (
    <>
      {from !== "card" && <PartyLink to={`/customers/${id}`} perm={viewCustomers} shortcut="f" hotkeys={hotkeys}>Fiche client</PartyLink>}
      {(from === "card" || from === "statement") && <PartyLink to={`/sales/t/${TYPE_SLUGS.invoice}?customerId=${id}`} perm={docPerm("invoice", "view")}>Ses factures</PartyLink>}
    </>
  );
}

/** `key`: second key of its shortcuts, "g" to open the list and "c" to create. */
const NAV: { type: DocumentType; icon: NavItem["icon"]; key: string }[] = [
  { type: "quote", icon: FileText, key: "d" },
  { type: "order", icon: ClipboardList, key: "k" },
  { type: "delivery", icon: TruckIcon, key: "l" },
  { type: "invoice", icon: Receipt, key: "f" },
  { type: "credit_note", icon: FileMinus, key: "v" },
];

export const salesModule: WebModule = {
  id: "sales",
  label: "Ventes",
  nav: [
    ...NAV.map((n) => ({ to: `/sales/t/${TYPE_SLUGS[n.type]}`, label: DOCUMENT_LABELS[n.type].many, icon: n.icon, shortcut: `g ${n.key}`, perm: docPerm(n.type, "view") })),
    { to: "/customers", label: "Clients", icon: Users, shortcut: "g c", perm: viewCustomers },
  ],
  settings: [{ to: "/sales/settings", label: "Ventes", icon: Settings, perm: "sales.settings.manage" }],
  routes: [
    { path: "/sales/t/:type", element: <DocumentsPage /> },
    { path: "/sales/new/:type", element: <DocumentEditor /> },
    { path: "/sales/:id", element: <DocumentEditor /> },
    { path: "/sales/:id/print", element: <PrintDocument />, bare: true },
    { path: "/sales/settings", element: <SalesSettingsPage />, perm: "sales.settings.manage" },
    { path: "/customers", element: <CustomersPage />, perm: viewCustomers },
    { path: "/customers/:id", element: <CustomersPage />, perm: viewCustomers },
  ],
  prints: salesPrints,
  commands: [
    ...NAV.map<CommandDef>((n) => ({
      id: `new-${n.type}`,
      label: DOCUMENT_LABELS[n.type].create,
      shortcut: `c ${n.key}`,
      group: "Créer",
      icon: FilePlus2,
      perm: docPerm(n.type, "edit"),
      to: `/sales/new/${TYPE_SLUGS[n.type]}`,
      keywords: DOCUMENT_LABELS[n.type].prefix,
    })),
    { id: "new-customer", label: "Nouveau client", group: "Créer", icon: UserPlus, perm: "sales.customers.manage", to: "/customers/new", shortcut: "c c" },
  ],
  slots: { "party.links": CustomerLinks },
  partyMenu: ({ kind, party, can }) => {
    if (kind !== "customer") return [];
    const out: DocumentMenuEntry[] = NAV.filter((n) => (n.type === "quote" || n.type === "invoice") && can(docPerm(n.type, "edit"))).map((n) => ({
      id: `new-${n.type}`, group: "action", label: DOCUMENT_LABELS[n.type].create, icon: FilePlus2, to: `/sales/new/${TYPE_SLUGS[n.type]}?customerId=${party.id}`,
      disabled: party.isActive === false ? "Client inactif : réactivez-le dans sa fiche." : undefined,
    }));
    if (can(viewCustomers)) out.push({ id: "card", group: "party", label: "Fiche du client", icon: Users, shortcut: "f", to: `/customers/${party.id}` });
    if (can(docPerm("invoice", "view"))) out.push({ id: "invoices", group: "party", label: "Ses factures", icon: Receipt, to: `/sales/t/${TYPE_SLUGS.invoice}?customerId=${party.id}` });
    return out;
  },
  documentMenu: ({ module, doc, can }) =>
    module === "sales" && can(viewCustomers) ? [{ id: "card", group: "party", label: "Fiche du client", icon: Users, shortcut: "f", to: `/customers/${doc.partyId}` }] : [],
};
