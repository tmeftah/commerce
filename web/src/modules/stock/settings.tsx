import { WithSettings, type SettingsSource } from "../settings/form";
import { MODE_FACT, ModeRow, SettingRow, Switch } from "../settings/ui";
import type { SettingsSection } from "../types";
import { useStockSettings, type StockSettings } from "./api";

export const STOCK_SETTINGS: SettingsSource<StockSettings> = { path: "/stock/settings" };
const perm = "stock.settings.manage";

function Controls() {
  return (
    <WithSettings source={STOCK_SETTINGS}>
      {({ v, set, changed }) => (
        <ModeRow id="negative-stock" hint="Vaut pour les bons de livraison, les factures, les transferts et les ajustements." mode={v.negativeStock} onMode={(m) => set("negativeStock", m)} right="Sortir plus que le stock disponible" changed={changed("negativeStock")} />
      )}
    </WithSettings>
  );
}

function Movements() {
  return (
    <WithSettings source={STOCK_SETTINGS}>
      {({ v, set, changed }) => (
        <>
          <SettingRow id="invoice-moves" hint="Pour les ventes facturées sans bon de livraison (comptoir). Une facture issue d'un BL ne sort jamais le stock une seconde fois." changed={changed("invoiceMovesStock")}>
            <Switch checked={v.invoiceMovesStock} onChange={(b) => set("invoiceMovesStock", b)} />
          </SettingRow>
          <SettingRow id="supplier-invoice-moves" hint="Pour les achats facturés sans bon de réception. Une facture issue d'une réception n'entre jamais le stock une seconde fois." changed={changed("supplierInvoiceMovesStock")}>
            <Switch checked={v.supplierInvoiceMovesStock} onChange={(b) => set("supplierInvoiceMovesStock", b)} />
          </SettingRow>
          <p className="px-4 py-3 text-[12px] leading-relaxed text-fg-muted">
            Toujours actif : un bon de livraison validé sort le stock, un avoir le réintègre (sauf si « Retour en stock » est décoché), et annuler un document inverse ses mouvements.
          </p>
        </>
      )}
    </WithSettings>
  );
}

export const stockSections: SettingsSection[] = [
  {
    id: "stock-controls", page: "controls", title: "Stock", perm, Component: Controls,
    items: [{ id: "negative-stock", label: "Quand une sortie dépasse le stock disponible", keywords: "stock négatif insuffisant rupture bloquer avertir contrôle" }],
    useFacts: () => {
      const s = useStockSettings().data;
      return s && [{ label: "Stock insuffisant", value: MODE_FACT[s.negativeStock] }];
    },
  },
  {
    id: "stock-movements", page: "automation", title: "Mouvements de stock", perm, Component: Movements, order: 1,
    items: [
      { id: "invoice-moves", label: "Les factures directes sortent le stock", keywords: "mouvement comptoir facture sans livraison" },
      { id: "supplier-invoice-moves", label: "Les factures fournisseurs directes entrent le stock", keywords: "mouvement achat facture sans réception" },
    ],
    useFacts: () => {
      const s = useStockSettings().data;
      return s && [{ label: "Facture directe", value: s.invoiceMovesStock ? "sort le stock" : "ne touche pas au stock" }];
    },
  },
];
