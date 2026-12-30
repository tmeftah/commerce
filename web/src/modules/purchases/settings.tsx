import { PURCHASE_LABELS, PURCHASE_TYPES } from "@app/shared";
import { Textarea } from "@/components/ui/input";
import { WithSettings, type SettingsSource } from "../settings/form";
import { exampleNumber, NumberingSettings } from "../settings/numbering";
import { SettingRow, Switch } from "../settings/ui";
import type { SettingsSection } from "../types";
import { usePurchaseSettings, type PurchaseSettings } from "./api";

export const PURCHASE_SETTINGS: SettingsSource<PurchaseSettings> = { path: "/purchases/settings" };
const perm = "purchases.settings.manage";

function Texts() {
  return (
    <WithSettings source={PURCHASE_SETTINGS}>
      {({ v, set, changed }) => (
        <SettingRow id="order-terms" hint="Imprimées sur les bons de commande envoyés à vos fournisseurs." changed={changed("orderFooter")} wide>
          <Textarea rows={3} maxLength={2000} value={v.orderFooter} onChange={(e) => set("orderFooter", e.target.value)} placeholder="ex. Merci de rappeler notre numéro de commande sur le BL et la facture." />
        </SettingRow>
      )}
    </WithSettings>
  );
}

function Prices() {
  return (
    <WithSettings source={PURCHASE_SETTINGS}>
      {({ v, set, changed }) => (
        <SettingRow id="supplier-prices" hint="Une réception ou une facture validée enregistre son prix et sa remise comme nouvelles conditions du fournisseur sur la fiche article (et l'ajoute comme fournisseur s'il ne l'était pas)." changed={changed("updateSupplierPrices")}>
          <Switch checked={v.updateSupplierPrices} onChange={(b) => set("updateSupplierPrices", b)} />
        </SettingRow>
      )}
    </WithSettings>
  );
}

const Numbering = () => <NumberingSettings source={PURCHASE_SETTINGS} ids={["purchase-format", "purchase-prefixes"]} types={PURCHASE_TYPES.map((t) => ({ key: t, label: PURCHASE_LABELS[t].one }))} />;

export const purchaseSections: SettingsSection[] = [
  {
    id: "purchase-texts", page: "texts", title: "Commandes aux fournisseurs", perm, Component: Texts,
    items: [{ id: "order-terms", label: "Conditions des bons de commande", keywords: "achats fournisseur impression mentions" }],
  },
  {
    id: "purchase-prices", page: "automation", title: "Prix d'achat", perm, Component: Prices, order: 2,
    items: [{ id: "supplier-prices", label: "Mettre à jour les prix d'achat à la validation", keywords: "fournisseur prix achat fiche article réception automatique" }],
    useFacts: () => {
      const s = usePurchaseSettings().data;
      return s && [{ label: "Prix d'achat", value: s.updateSupplierPrices ? "mis à jour" : "à la main" }];
    },
  },
  {
    id: "purchase-numbering", page: "numbering", title: "Achats", perm, Component: Numbering,
    items: [
      { id: "purchase-format", label: "Forme des numéros d'achat", keywords: "numérotation format numéro commande réception compteur année" },
      { id: "purchase-prefixes", label: "Préfixes des documents d'achat", keywords: "numérotation préfixe commande réception fournisseur" },
    ],
    useFacts: () => {
      const s = usePurchaseSettings().data;
      return s && [{ label: "Commande fournisseur", value: exampleNumber(s.numberFormat, s.prefixes.order) }];
    },
  },
];
