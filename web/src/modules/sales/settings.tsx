import { Link } from "react-router";
import { DOCUMENT_LABELS, DOCUMENT_TYPES, formatAmount, formatRate } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { AmountInput, IntInput, RateInput, Textarea } from "@/components/ui/input";
import { WithSettings, type SettingsSource } from "../settings/form";
import { exampleNumber, NumberingSettings } from "../settings/numbering";
import { MODE_FACT, ModeRow, SettingRow, Switch } from "../settings/ui";
import type { SettingsSection } from "../types";
import { useSalesSettings, type SalesSettings } from "./api";

export const SALES_SETTINGS: SettingsSource<SalesSettings> = { path: "/sales/settings" };
const perm = "sales.settings.manage";

function Texts() {
  return (
    <WithSettings source={SALES_SETTINGS}>
      {({ v, set, changed }) => (
        <>
          <SettingRow id="invoice-terms" hint="Imprimées sur les factures : délai de paiement, pénalités, retours…" changed={changed("invoiceTerms")} wide>
            <Textarea rows={3} maxLength={2000} value={v.invoiceTerms} onChange={(e) => set("invoiceTerms", e.target.value)} placeholder="ex. Paiement à 30 jours fin de mois. Pénalités de retard…" />
          </SettingRow>
          <SettingRow id="footer" hint="En bas de tous les documents de vente. Laissé vide, il reprend votre raison sociale, votre matricule fiscal et votre RIB." changed={changed("footer")} wide>
            <Textarea rows={2} maxLength={2000} value={v.footer} onChange={(e) => set("footer", e.target.value)} />
          </SettingRow>
        </>
      )}
    </WithSettings>
  );
}

function Taxes() {
  const { can } = useAuth();
  return (
    <WithSettings source={SALES_SETTINGS}>
      {({ v, set, errors, changed }) => (
        <>
          <SettingRow id="stamp" hint="Ajouté à chaque facture, sauf pour les clients exonérés. Montant habituel : 1,000 DT." error={errors.stampMillimes} changed={changed("stampMillimes")}>
            <span className="block w-[140px]"><AmountInput value={v.stampMillimes} onValue={(n) => set("stampMillimes", n ?? 0)} suffix="DT" /></span>
          </SettingRow>
          <SettingRow id="fodec" hint="Calculé sur le HT, avant la TVA, pour les articles qui y sont soumis. Taux habituel : 1 %." error={errors.fodecBp} changed={changed("fodecBp")}>
            <span className="block w-[140px]"><RateInput value={v.fodecBp} onValue={(n) => set("fodecBp", n ?? 0)} suffix="%" /></span>
          </SettingRow>
          <SettingRow id="exact-ttc" hint="100 articles à 10,000 TTC font 1 000,000 et non 999,957 : la TVA est la différence entre le TTC et le HT. Désactivé : tout est calculé depuis le prix HT arrondi." changed={changed("exactTtc")}>
            <Switch checked={v.exactTtc} onChange={(x) => set("exactTtc", x)} />
          </SettingRow>
          {can("products.catalog.manage") && (
            <p className="px-4 py-3 text-[12px] text-fg-muted">Les taux de TVA proposés sur les articles se règlent dans le <Link to="/catalog/taxes" className="font-medium text-fg underline underline-offset-2">Catalogue</Link>.</p>
          )}
        </>
      )}
    </WithSettings>
  );
}

function Controls() {
  return (
    <WithSettings source={SALES_SETTINGS}>
      {({ v, set, changed }) => (
        <>
          <ModeRow id="below-cost" hint="Le prix de revient est le coût moyen du stock, sinon le prix du fournisseur." mode={v.belowCostMode} onMode={(m) => set("belowCostMode", m)} right="Valider une vente sous le prix de revient" changed={changed("belowCostMode")} />
          <ModeRow id="free" hint="Un cadeau voulu, ou un prix oublié." mode={v.freeMode} onMode={(m) => set("freeMode", m)} right="Valider un article à prix 0 ou remisé à 100 %" changed={changed("freeMode")} />
        </>
      )}
    </WithSettings>
  );
}

function Quotes() {
  return (
    <WithSettings source={SALES_SETTINGS}>
      {({ v, set, errors, changed }) => (
        <SettingRow id="quote-validity" hint="La date de fin de validité d'un nouveau devis se remplit avec ce délai. Elle reste modifiable sur le devis." error={errors.quoteValidityDays} changed={changed("quoteValidityDays")}>
          <span className="block w-[140px]"><IntInput value={v.quoteValidityDays} onValue={(n) => set("quoteValidityDays", n ?? 0)} suffix="jours" /></span>
        </SettingRow>
      )}
    </WithSettings>
  );
}

const Numbering = () => <NumberingSettings source={SALES_SETTINGS} ids={["sales-format", "sales-prefixes"]} types={DOCUMENT_TYPES.map((t) => ({ key: t, label: DOCUMENT_LABELS[t].one }))} />;

export const salesSections: SettingsSection[] = [
  {
    id: "sales-texts", page: "texts", title: "Documents de vente", perm, Component: Texts,
    items: [
      { id: "invoice-terms", label: "Conditions des factures", keywords: "conditions paiement pénalités retard mentions impression" },
      { id: "footer", label: "Pied de page", keywords: "bas de page mentions impression rib" },
    ],
    useFacts: () => {
      const s = useSalesSettings().data;
      return s && [{ label: "Conditions", value: s.invoiceTerms || "Aucune" }, { label: "Pied de page", value: s.footer || "Automatique" }];
    },
  },
  {
    id: "sales-taxes", page: "taxes", title: "Sur vos factures", perm, Component: Taxes,
    items: [
      { id: "stamp", label: "Timbre fiscal", keywords: "taxe facture 1 dinar" },
      { id: "fodec", label: "Taux FODEC", keywords: "taxe industrie 1 %" },
      { id: "exact-ttc", label: "Garder exacts les prix des listes TTC", keywords: "arrondi millime prix ttc total" },
    ],
    useFacts: () => {
      const s = useSalesSettings().data;
      return s && [{ label: "Timbre", value: `${formatAmount(s.stampMillimes)} DT` }, { label: "FODEC", value: formatRate(s.fodecBp) }];
    },
  },
  {
    id: "sales-controls", page: "controls", title: "Prix de vente", perm, Component: Controls,
    items: [
      { id: "below-cost", label: "Vente sous le prix de revient", keywords: "perte marge coût bloquer avertir contrôle" },
      { id: "free", label: "Prix à 0 ou remise de 100 %", keywords: "gratuit cadeau offert bloquer avertir contrôle" },
    ],
    useFacts: () => {
      const s = useSalesSettings().data;
      return s && [{ label: "Vente à perte", value: MODE_FACT[s.belowCostMode] }, { label: "Article gratuit", value: MODE_FACT[s.freeMode] }];
    },
  },
  {
    id: "sales-quotes", page: "automation", title: "Devis", perm, Component: Quotes, order: 3,
    items: [{ id: "quote-validity", label: "Validité des devis", keywords: "durée jours expiration date" }],
    useFacts: () => {
      const s = useSalesSettings().data;
      return s && [{ label: "Validité des devis", value: `${s.quoteValidityDays} jours` }];
    },
  },
  {
    id: "sales-numbering", page: "numbering", title: "Ventes", perm, Component: Numbering,
    items: [
      { id: "sales-format", label: "Forme des numéros de vente", keywords: "numérotation format numéro facture devis compteur année" },
      { id: "sales-prefixes", label: "Préfixes des documents de vente", keywords: "numérotation préfixe facture devis FA DV BL" },
    ],
    useFacts: () => {
      const s = useSalesSettings().data;
      return s && [{ label: "Facture", value: exampleNumber(s.numberFormat, s.prefixes.invoice) }];
    },
  },
];
