import { Boxes, ChartColumn, House, ListTree, LockKeyhole, NotebookPen, Scale } from "lucide-react";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";
import { RIGHTS } from "./api";
import { DeclarationPayment } from "./declaration-payment";
import { PurchaseAssets } from "./purchase-assets";
import { ledgerSections } from "./settings";

const AccountPage = page(() => import("./accounts"), "AccountPage");
const AccountsPage = page(() => import("./accounts"), "AccountsPage");
const AssetsPage = page(() => import("./assets"), "AssetsPage");
const BankPage = page(() => import("./bank"), "BankPage");
const ClosingPage = page(() => import("./closing"), "ClosingPage");
const EntriesPage = page(() => import("./entries"), "EntriesPage");
const LedgerHomePage = page(() => import("./home"), "LedgerHomePage");
const PrintStatements = page(() => import("./statements"), "PrintStatements");
const StatementsPage = page(() => import("./statements"), "StatementsPage");

const perm = RIGHTS.view;

export const ledgerModule: WebModule = {
  id: "ledger",
  label: "Comptabilité",
  nav: [
    { to: "/ledger", label: "Accueil comptable", icon: House, perm, exact: true },
    { to: "/ledger/entries", label: "Écritures", paletteLabel: "Écritures comptables", icon: NotebookPen, perm },
    { to: "/ledger/accounts", label: "Comptes", paletteLabel: "Comptes : balance et grand livre", icon: ListTree, perm },
    { to: "/ledger/bank", label: "Banque", paletteLabel: "Banque : relevés et rapprochement", icon: Scale, perm },
    { to: "/ledger/assets", label: "Immobilisations", icon: Boxes, perm },
    { to: "/ledger/statements", label: "États financiers", paletteLabel: "États financiers : bilan et résultat", icon: ChartColumn, perm },
    { to: "/ledger/closing", label: "Clôture", paletteLabel: "Clôture comptable des mois et de l'exercice", icon: LockKeyhole, perm },
  ],
  settingsSections: ledgerSections,
  routes: [
    { path: "/ledger", element: <LedgerHomePage />, perm },
    { path: "/ledger/entries", element: <EntriesPage />, perm },
    { path: "/ledger/accounts", element: <AccountsPage />, perm },
    { path: "/ledger/accounts/:code", element: <AccountPage />, perm },
    { path: "/ledger/bank", element: <BankPage />, perm },
    { path: "/ledger/assets", element: <AssetsPage />, perm },
    { path: "/ledger/statements", element: <StatementsPage />, perm },
    { path: "/ledger/statements/print", element: <PrintStatements />, perm, bare: true },
    { path: "/ledger/closing", element: <ClosingPage />, perm },
  ],
  slots: { "declaration.payment": DeclarationPayment, "documents.editor.footer": PurchaseAssets },
};
