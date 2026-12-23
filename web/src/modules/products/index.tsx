import { Box, FileUp, PackagePlus, Settings2, Truck } from "lucide-react";
import type { WebModule } from "../types";
import { CatalogSettingsPage } from "./catalog";
import { ProductEditor } from "./editor";
import { ProductImportPage } from "./import";
import { ProductsPage } from "./list";
import { SuppliersPage } from "./suppliers";

export const productsModule: WebModule = {
  id: "products",
  label: "Catalogue",
  nav: [
    { to: "/products", label: "Produits", icon: Box, shortcut: "g p", perm: "products.items.view" },
    { to: "/suppliers", label: "Fournisseurs", icon: Truck, shortcut: "g o", perm: ["products.suppliers.view", "products.suppliers.manage"] },
  ],
  settings: [{ to: "/catalog", label: "Catalogue", icon: Settings2, perm: "products.catalog.manage" }],
  routes: [
    { path: "/products", element: <ProductsPage />, perm: "products.items.view" },
    { path: "/products/new", element: <ProductEditor />, perm: "products.items.create" },
    { path: "/products/import", element: <ProductImportPage />, perm: ["products.items.create", "products.items.edit"] },
    { path: "/products/:id", element: <ProductEditor />, perm: "products.items.view" },
    { path: "/suppliers", element: <SuppliersPage />, perm: ["products.suppliers.view", "products.suppliers.manage"] },
    { path: "/suppliers/:id", element: <SuppliersPage />, perm: ["products.suppliers.view", "products.suppliers.manage"] },
    { path: "/catalog", element: <CatalogSettingsPage />, perm: "products.catalog.manage" },
    { path: "/catalog/:tab", element: <CatalogSettingsPage />, perm: "products.catalog.manage" },
  ],
  commands: [
    { id: "new-product", label: "Nouveau produit", group: "Créer", icon: PackagePlus, perm: "products.items.create", to: "/products/new", keywords: "article" },
    { id: "import-products", label: "Importer des produits (CSV, Excel)", group: "Actions", icon: FileUp, perm: ["products.items.create", "products.items.edit"], to: "/products/import", keywords: "import excel csv xlsx tableur catalogue mise à jour prix" },
    { id: "new-supplier", label: "Nouveau fournisseur", group: "Créer", icon: Truck, perm: "products.suppliers.manage", to: "/suppliers/new" },
  ],
};
