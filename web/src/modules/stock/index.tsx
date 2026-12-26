import { ArrowLeftRight, Boxes, ClipboardCheck, ClipboardList, PackageSearch, Shuffle, SlidersHorizontal, Warehouse } from "lucide-react";
import type { ModuleMenuEntry, WebModule } from "../types";
import { MovementsPage } from "./movements";
import { OperationEditor } from "./operation-editor";
import { OperationsPage } from "./operations";
import { StockSettingsPage } from "./settings";
import { ProductStockCard, PurchaseDocumentStock, SalesDocumentStock } from "./slots";
import { StockPage } from "./levels";

const viewOps = ["stock.movements.view", "stock.adjustments.manage", "stock.counts.manage", "stock.operations.validate"];
const settingsPerm = ["stock.warehouses.manage", "stock.settings.manage"];

export const stockModule: WebModule = {
  id: "stock",
  label: "Stock",
  nav: [
    { to: "/stock", label: "État du stock", icon: Boxes, shortcut: "g s", perm: "stock.levels.view", exact: true },
    { to: "/stock/movements", label: "Mouvements", icon: ArrowLeftRight, shortcut: "g m", perm: "stock.movements.view" },
    { to: "/stock/operations", label: "Opérations", icon: ClipboardList, shortcut: "g i", perm: viewOps },
  ],
  settings: [{ to: "/stock/settings", label: "Stock", icon: Warehouse, perm: settingsPerm }],
  routes: [
    { path: "/stock", element: <StockPage />, perm: "stock.levels.view" },
    { path: "/stock/movements", element: <MovementsPage />, perm: "stock.movements.view" },
    { path: "/stock/operations", element: <OperationsPage />, perm: viewOps },
    { path: "/stock/operations/new/:type", element: <OperationEditor />, perm: ["stock.adjustments.manage", "stock.counts.manage"] },
    { path: "/stock/operations/:id", element: <OperationEditor />, perm: viewOps },
    { path: "/stock/settings", element: <StockSettingsPage />, perm: settingsPerm },
    { path: "/stock/settings/:tab", element: <StockSettingsPage />, perm: settingsPerm },
  ],
  commands: [
    { id: "new-adjustment", label: "Nouvel ajustement de stock", group: "Créer", icon: SlidersHorizontal, perm: "stock.adjustments.manage", to: "/stock/operations/new/adjustment", keywords: "correction casse perte stock initial" },
    { id: "new-transfer", label: "Nouveau transfert de stock", group: "Créer", icon: Shuffle, perm: "stock.adjustments.manage", to: "/stock/operations/new/transfer", keywords: "dépôt magasin réassort" },
    { id: "new-count", label: "Nouvel inventaire", group: "Créer", icon: ClipboardCheck, perm: "stock.counts.manage", to: "/stock/operations/new/count", keywords: "comptage stock" },
    { id: "stock-low", label: "Articles sous le seuil d'alerte", group: "Aller à", icon: PackageSearch, perm: "stock.levels.view", to: "/stock?filter=low", keywords: "rupture réapprovisionnement" },
  ],
  articleMenu: ({ article: { variantId, name, stocked, warehouseId }, can }) => {
    if (!stocked) return [];
    const at = warehouseId ? `&warehouseId=${warehouseId}` : "";
    const out: ModuleMenuEntry[] = [];
    if (variantId && can("stock.movements.view")) out.push({ id: "movements", label: "Mouvements de stock", icon: ArrowLeftRight, shortcut: "m", to: `/stock/movements?variantId=${variantId}${at}` });
    // several variants: each has its own stock
    if (!variantId && can("stock.levels.view")) out.push({ id: "levels", label: "Stock des variantes", icon: Boxes, shortcut: "m", to: `/stock?q=${encodeURIComponent(name)}` });
    if (variantId && can("stock.adjustments.manage") && can("stock.levels.view")) out.push({ id: "adjust", label: "Ajuster le stock", icon: SlidersHorizontal, to: `/stock/operations/new/adjustment?variantId=${variantId}${at}` });
    return out;
  },
  slots: {
    "sales.document.header": SalesDocumentStock,
    "purchases.document.header": PurchaseDocumentStock,
    "products.editor.aside": ProductStockCard,
  },
};
