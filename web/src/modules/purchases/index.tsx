import { ClipboardList, FileMinus, FilePlus2, PackageCheck, Receipt, ShoppingCart } from "lucide-react";
import { PURCHASE_LABELS, type PurchaseType } from "@app/shared";
import type { CommandDef, NavItem, WebModule } from "../types";
import { PURCHASE_SLUGS, purchasePerm } from "./api";
import { PurchaseEditor } from "./document-editor";
import { PurchasesPage } from "./documents";
import { PrintPurchase } from "./print";
import { PurchaseSettingsPage } from "./settings";
import { ReplenishButton } from "./slots";

const NAV: { type: PurchaseType; icon: NavItem["icon"]; shortcut?: string; navLabel: string; newLabel: string }[] = [
  { type: "order", icon: ClipboardList, shortcut: "g a", navLabel: "Commandes", newLabel: "Nouvelle commande fournisseur" },
  { type: "receipt", icon: PackageCheck, shortcut: "g r", navLabel: "Réceptions", newLabel: "Nouvelle réception" },
  { type: "invoice", icon: Receipt, navLabel: "Factures", newLabel: "Nouvelle facture fournisseur" },
  { type: "credit_note", icon: FileMinus, navLabel: "Avoirs", newLabel: "Nouvel avoir fournisseur" },
];

export const purchasesModule: WebModule = {
  id: "purchases",
  label: "Achats",
  // short labels in the sidebar's "Achats" section; full names in the command palette
  nav: NAV.map((n) => ({ to: `/purchases/t/${PURCHASE_SLUGS[n.type]}`, label: n.navLabel, paletteLabel: PURCHASE_LABELS[n.type].many, icon: n.icon, shortcut: n.shortcut, perm: purchasePerm(n.type, "view") })),
  settings: [{ to: "/purchases/settings", label: "Achats", icon: ShoppingCart, perm: "purchases.settings.manage" }],
  routes: [
    { path: "/purchases/t/:type", element: <PurchasesPage /> },
    { path: "/purchases/new/:type", element: <PurchaseEditor /> },
    { path: "/purchases/:id", element: <PurchaseEditor /> },
    { path: "/purchases/:id/print", element: <PrintPurchase />, bare: true },
    { path: "/purchases/settings", element: <PurchaseSettingsPage />, perm: "purchases.settings.manage" },
  ],
  commands: NAV.map<CommandDef>((n) => ({
    id: `new-purchase-${n.type}`,
    label: n.newLabel,
    group: "Créer",
    icon: FilePlus2,
    perm: purchasePerm(n.type, "edit"),
    to: `/purchases/new/${PURCHASE_SLUGS[n.type]}`,
    keywords: `${PURCHASE_LABELS[n.type].prefix} achat fournisseur`,
  })),
  slots: {
    "stock.levels.actions": ReplenishButton,
  },
};
