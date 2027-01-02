import { Box, FileUp, PackagePlus, Settings2, Truck } from "lucide-react";
import { page } from "@/lib/pages";
import { PartyLink } from "@/components/party-link";
import type { SlotProps } from "../slots";
import type { WebModule } from "../types";

const CatalogSettingsPage = page(() => import("./catalog"), "CatalogSettingsPage");
const ProductEditor = page(() => import("./editor"), "ProductEditor");
const ProductImportPage = page(() => import("./import"), "ProductImportPage");
const ProductsPage = page(() => import("./list"), "ProductsPage");
const SuppliersPage = page(() => import("./suppliers"), "SuppliersPage");

const viewSuppliers = ["products.suppliers.view", "products.suppliers.manage"];

function SupplierCardLink({ kind, id, from, hotkeys }: SlotProps["party.links"]) {
  if (kind !== "supplier" || from === "card") return null;
  return <PartyLink to={`/suppliers/${id}`} perm={viewSuppliers} shortcut="f" hotkeys={hotkeys}>Fiche fournisseur</PartyLink>;
}

export const productsModule: WebModule = {
  id: "products",
  label: "Catalogue",
  nav: [
    { to: "/products", label: "Produits", icon: Box, shortcut: "g p", perm: "products.items.view" },
    { to: "/suppliers", label: "Fournisseurs", icon: Truck, shortcut: "g o", perm: viewSuppliers },
  ],
  settings: [{
    to: "/catalog", label: "Catalogue", icon: Settings2, perm: "products.catalog.manage", group: "lists", hint: "Catégories, marques, unités, attributs, taux de TVA et listes de prix proposés sur les articles.",
    items: [
      { id: "categories", label: "Catégories", keywords: "famille article", to: "/catalog/categories" },
      { id: "brands", label: "Marques", to: "/catalog/brands" },
      { id: "units", label: "Unités", keywords: "kg mètre pièce sac", to: "/catalog/units" },
      { id: "attributes", label: "Attributs", keywords: "couleur taille variante", to: "/catalog/attributes" },
      { id: "taxes", label: "Taux de TVA", keywords: "19 13 7 taxe", to: "/catalog/taxes" },
      { id: "price-lists", label: "Listes de prix", keywords: "tarif gros détail ttc", to: "/catalog/price-lists" },
    ],
  }],
  routes: [
    { path: "/products", element: <ProductsPage />, perm: "products.items.view" },
    { path: "/products/new", element: <ProductEditor />, perm: "products.items.create" },
    { path: "/products/import", element: <ProductImportPage />, perm: ["products.items.create", "products.items.edit"] },
    { path: "/products/:id", element: <ProductEditor />, perm: "products.items.view" },
    { path: "/suppliers", element: <SuppliersPage />, perm: viewSuppliers },
    { path: "/suppliers/:id", element: <SuppliersPage />, perm: viewSuppliers },
    { path: "/catalog", element: <CatalogSettingsPage />, perm: "products.catalog.manage" },
    { path: "/catalog/:tab", element: <CatalogSettingsPage />, perm: "products.catalog.manage" },
  ],
  documentMenu: ({ module, doc, can }) =>
    module === "purchases" && can(viewSuppliers) ? [{ id: "card", group: "party", label: "Fiche du fournisseur", icon: Truck, shortcut: "f", to: `/suppliers/${doc.partyId}` }] : [],
  partyMenu: ({ kind, party, can }) =>
    kind === "supplier" && can(viewSuppliers) ? [{ id: "card", group: "party", label: "Fiche du fournisseur", icon: Truck, shortcut: "f", to: `/suppliers/${party.id}` }] : [],
  articleMenu: ({ article, can }) =>
    can("products.items.view") ? [{ id: "card", label: "Fiche de l'article", icon: Box, shortcut: "f", to: `/products/${article.productId}` }] : [],
  commands: [
    { id: "new-product", label: "Nouveau produit", group: "Créer", icon: PackagePlus, perm: "products.items.create", to: "/products/new", keywords: "article", shortcut: "c p" },
    { id: "import-products", label: "Importer des produits (CSV, Excel)", group: "Actions", icon: FileUp, perm: ["products.items.create", "products.items.edit"], to: "/products/import", keywords: "import excel csv xlsx tableur catalogue mise à jour prix" },
    { id: "new-supplier", label: "Nouveau fournisseur", group: "Créer", icon: Truck, perm: "products.suppliers.manage", to: "/suppliers/new", shortcut: "c o" },
  ],
  slots: { "party.links": SupplierCardLink },
};
