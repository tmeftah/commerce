import { ArrowDownToLine, ArrowUpFromLine, FileStack, HandCoins, Percent, Scale, ScrollText } from "lucide-react";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";
import { paymentPrints } from "./print-data";
import { paymentSections } from "./settings";
import { AccountLink, CustomerExposure, DocumentListPayment, DocumentPayments, partyMenu, paymentMenu } from "./slots";

const BalancesPage = page(() => import("./balances"), "BalancesPage");
const PaymentNew = page(() => import("./payment-editor"), "PaymentNew");
const PaymentView = page(() => import("./payment-editor"), "PaymentView");
const PaymentsPage = page(() => import("./payments"), "PaymentsPage");
const PortfolioPage = page(() => import("./portfolio"), "PortfolioPage");
const PrintDeposit = page(() => import("./print"), "PrintDeposit");
const PrintPayment = page(() => import("./print"), "PrintPayment");
const PrintStatement = page(() => import("./print"), "PrintStatement");
const StatementPage = page(() => import("./statement"), "StatementPage");
const WithholdingsPage = page(() => import("./withholdings"), "WithholdingsPage");

const customer = ["payments.customer.view", "payments.customer.edit"];
const supplier = ["payments.supplier.view", "payments.supplier.edit"];
const any = [...customer, ...supplier];

export const paymentsModule: WebModule = {
  id: "payments",
  label: "Règlements",
  nav: [
    { to: "/payments/t/clients", label: "Encaissements", icon: ArrowDownToLine, shortcut: "g e", perm: customer },
    { to: "/payments/t/fournisseurs", label: "Décaissements", icon: ArrowUpFromLine, perm: supplier },
    { to: "/payments/portfolio", label: "Effets", paletteLabel: "Effets — chèques et traites", icon: FileStack, shortcut: "g t", perm: any },
    { to: "/payments/balances/clients", label: "Soldes clients", icon: Scale, shortcut: "g b", perm: customer },
    { to: "/payments/balances/fournisseurs", label: "Soldes fournisseurs", icon: Scale, perm: supplier },
    { to: "/payments/withholdings", label: "Retenues à la source", icon: Percent, shortcut: "g w", perm: any },
  ],
  settingsSections: paymentSections,
  routes: [
    { path: "/payments/t/:kind", element: <PaymentsPage />, perm: any },
    { path: "/payments/new/:kind", element: <PaymentNew />, perm: ["payments.customer.edit", "payments.supplier.edit"] },
    { path: "/payments/portfolio", element: <PortfolioPage />, perm: any },
    { path: "/payments/balances/:kind", element: <BalancesPage />, perm: any },
    { path: "/payments/withholdings", element: <WithholdingsPage />, perm: any },
    { path: "/payments/statement/:kind/:id", element: <StatementPage />, perm: any },
    { path: "/payments/statement/:kind/:id/print", element: <PrintStatement />, perm: any, bare: true },
    { path: "/payments/deposits/:id/print", element: <PrintDeposit />, perm: customer, bare: true },
    { path: "/payments/:id", element: <PaymentView />, perm: any },
    { path: "/payments/:id/print", element: <PrintPayment />, perm: any, bare: true },
  ],
  prints: paymentPrints,
  commands: [
    { id: "new-payment-in", label: "Nouvel encaissement", group: "Créer", icon: HandCoins, perm: "payments.customer.edit", to: "/payments/new/clients", shortcut: "c e", keywords: "règlement client paiement chèque espèces virement traite" },
    { id: "new-payment-out", label: "Nouveau règlement fournisseur", group: "Créer", icon: HandCoins, perm: "payments.supplier.edit", to: "/payments/new/fournisseurs", keywords: "décaissement paiement fournisseur retenue à la source" },
    { id: "payments-overdue", label: "Clients en retard de paiement", group: "Aller à", icon: ScrollText, perm: customer, to: "/payments/balances/clients?filter=overdue", keywords: "impayés échus relance balance âgée" },
    { id: "payments-deposit", label: "Chèques à remettre en banque", group: "Aller à", icon: FileStack, perm: customer, to: "/payments/portfolio?tab=receivable", keywords: "portefeuille bordereau remise" },
  ],
  documentMenu: paymentMenu,
  partyMenu,
  slots: {
    "documents.list.status": DocumentListPayment,
    "documents.editor.footer": DocumentPayments,
    "sales.document.customer": CustomerExposure,
    "party.links": AccountLink,
  },
};
