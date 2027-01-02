import { ClipboardList, FileMinus, FilePlus2, PackageCheck, Receipt } from "lucide-react";
import { PURCHASE_LABELS, type PurchaseType } from "@app/shared";
import { page } from "@/lib/pages";
import { PartyLink } from "@/components/party-link";
import type { SlotProps } from "../slots";
import type { CommandDef, DocumentMenuEntry, NavItem, WebModule } from "../types";
import { PURCHASE_SLUGS, purchasePerm } from "./api";
import { PrintPurchase, purchasePrints } from "./print";
import { purchaseSections } from "./settings";
import { ReplenishButton } from "./slots";

const PurchaseEditor = page(() => import("./document-editor"), "PurchaseEditor");
const PurchasesPage = page(() => import("./documents"), "PurchasesPage");

/** "Factures" next to a supplier. */
function SupplierInvoicesLink({ kind, id, from }: SlotProps["party.links"]) {
  if (kind !== "supplier" || from === "document" || from === "payment") return null;
  return <PartyLink to={`/purchases/t/${PURCHASE_SLUGS.invoice}?supplierId=${id}`} perm={purchasePerm("invoice", "view")}>Ses factures</PartyLink>;
}

/** `key`: second key of its shortcuts, "g" to open the list and "c" to create. */
const NAV: { type: PurchaseType; icon: NavItem["icon"]; key: string; navLabel: string }[] = [
  { type: "order", icon: ClipboardList, key: "a", navLabel: "Commandes" },
  { type: "receipt", icon: PackageCheck, key: "r", navLabel: "Réceptions" },
  { type: "invoice", icon: Receipt, key: "x", navLabel: "Factures" },
  { type: "credit_note", icon: FileMinus, key: "y", navLabel: "Avoirs" },
];

export const purchasesModule: WebModule = {
  id: "purchases",
  label: "Achats",
  // short labels in the sidebar's "Achats" section; full names in the command palette
  nav: NAV.map((n) => ({ to: `/purchases/t/${PURCHASE_SLUGS[n.type]}`, label: n.navLabel, paletteLabel: PURCHASE_LABELS[n.type].many, icon: n.icon, shortcut: `g ${n.key}`, perm: purchasePerm(n.type, "view") })),
  settingsSections: purchaseSections,
  prints: purchasePrints,
  routes: [
    { path: "/purchases/t/:type", element: <PurchasesPage /> },
    { path: "/purchases/new/:type", element: <PurchaseEditor /> },
    { path: "/purchases/:id", element: <PurchaseEditor /> },
    { path: "/purchases/:id/print", element: <PrintPurchase />, bare: true },
  ],
  commands: NAV.map<CommandDef>((n) => ({
    id: `new-purchase-${n.type}`,
    label: PURCHASE_LABELS[n.type].create,
    shortcut: `c ${n.key}`,
    group: "Créer",
    icon: FilePlus2,
    perm: purchasePerm(n.type, "edit"),
    to: `/purchases/new/${PURCHASE_SLUGS[n.type]}`,
    keywords: `${PURCHASE_LABELS[n.type].prefix} achat fournisseur`,
  })),
  partyMenu: ({ kind, party, can }) => {
    if (kind !== "supplier") return [];
    const out: DocumentMenuEntry[] = NAV.filter((n) => (n.type === "order" || n.type === "invoice") && can(purchasePerm(n.type, "edit"))).map((n) => ({
      id: `new-${n.type}`, group: "action", label: `Nouvelle ${PURCHASE_LABELS[n.type].short.toLowerCase()}`, icon: FilePlus2, to: `/purchases/new/${PURCHASE_SLUGS[n.type]}?supplierId=${party.id}`,
      disabled: party.isActive === false ? "Fournisseur inactif : réactivez-le dans sa fiche." : undefined,
    }));
    if (can(purchasePerm("invoice", "view"))) out.push({ id: "invoices", group: "party", label: "Ses factures", icon: Receipt, to: `/purchases/t/${PURCHASE_SLUGS.invoice}?supplierId=${party.id}` });
    return out;
  },
  slots: {
    "stock.levels.selection": ReplenishButton,
    "party.links": SupplierInvoicesLink,
  },
};
