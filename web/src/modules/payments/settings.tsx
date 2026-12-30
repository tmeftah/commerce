import { Plus, X } from "lucide-react";
import { formatAmount, operationOf, tejOperationsAt } from "@app/shared";
import { Button } from "@/components/ui/button";
import { AmountInput, Input, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { WithSettings, type SettingsSource } from "../settings/form";
import { exampleNumber, NumberingSettings } from "../settings/numbering";
import { MODE_FACT, ModeRow, SettingRow, Switch } from "../settings/ui";
import type { SettingsSection } from "../types";
import { usePaymentSettings, type PaymentSettings } from "./api";

export const PAYMENT_SETTINGS: SettingsSource<PaymentSettings> = { path: "/payments/settings" };
const perm = "payments.settings.manage";

function Credit() {
  return (
    <WithSettings source={PAYMENT_SETTINGS}>
      {({ v, set, changed }) => (
        <ModeRow id="credit-limit" hint="Le plafond se fixe sur la fiche du client. Il est comparé à son solde, plus les effets non encaissés et les BL non facturés." mode={v.creditLimitMode} onMode={(m) => set("creditLimitMode", m)} right="Valider au-delà du plafond de crédit" changed={changed("creditLimitMode")} />
      )}
    </WithSettings>
  );
}

function Withholding() {
  return (
    <WithSettings source={PAYMENT_SETTINGS}>
      {({ v, set, errors, changed }) => {
        const rates = v.withholdingRates;
        const edit = (i: number, change: Partial<(typeof rates)[number]>) => set("withholdingRates", rates.map((x, j) => (j === i ? { ...x, ...change } : x)));
        return (
          <>
            <SettingRow id="withholding-threshold" hint="À partir de ce montant TTC, la retenue est proposée sur un règlement fournisseur. Seuil légal habituel : 1 000 DT." error={errors.withholdingThreshold} changed={changed("withholdingThreshold")}>
              <span className="block w-[140px]"><AmountInput value={v.withholdingThreshold} onValue={(n) => set("withholdingThreshold", n ?? 0)} suffix="DT" /></span>
            </SettingRow>
            <SettingRow id="withholding-stamp" hint="Vaut aussi pour le seuil. Les règlements déjà enregistrés ne changent pas. À décider avec votre expert-comptable." changed={changed("withholdingOnStamp")}>
              <Switch checked={v.withholdingOnStamp} onChange={(b) => set("withholdingOnStamp", b)} />
            </SettingRow>
            <SettingRow id="withholding-rates" hint="Le premier sert quand la fiche du fournisseur ne précise rien. Vérifiez les taux avec votre expert-comptable." changed={changed("withholdingRates")} wide group>
              <span className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,1fr)_32px] gap-2">
                <span className="text-[11.5px] text-fg-muted">Nom</span><span className="text-[11.5px] text-fg-muted">Taux</span><span className="col-span-2 text-[11.5px] text-fg-muted">Nature pour TEJ</span>
                {rates.map((r, i) => (
                  <span key={i} className="contents">
                    <Input autoFocus={!r.label} aria-label="Nom du taux" value={r.label} invalid={!!errors[`withholdingRates.${i}.label`]} onChange={(e) => edit(i, { label: e.target.value })} />
                    <RateInput aria-label="Taux" value={r.bp} suffix="%" onValue={(n) => edit(i, { bp: n ?? 0, code: null })} />
                    <Select aria-label="Nature pour TEJ" value={operationOf(r.code, r.bp) ?? ""} onChange={(e) => edit(i, { code: e.target.value || null })}>
                      <option value="">Nature TEJ à préciser</option>
                      {tejOperationsAt(r.bp).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </Select>
                    <Button size="icon" variant="ghost" onClick={() => set("withholdingRates", rates.filter((_, j) => j !== i))} title="Retirer" aria-label={`Retirer ${r.label}`}><X size={14} /></Button>
                  </span>
                ))}
              </span>
              <Button className="mt-2" variant="ghost" size="sm" icon={<Plus size={13} />} onClick={() => set("withholdingRates", [...rates, { label: "", bp: 100 }])}>Ajouter un taux</Button>
            </SettingRow>
          </>
        );
      }}
    </WithSettings>
  );
}

function Banks() {
  return (
    <WithSettings source={PAYMENT_SETTINGS}>
      {({ v, set, errors, changed }) => (
        <SettingRow id="banks" hint="Proposées quand vous remettez des chèques ou des traites. Par exemple « BIAT, agence Lac »." changed={changed("banks")} wide group>
          <span className="flex max-w-[480px] flex-col gap-2">
            {v.banks.map((b, i) => (
              <span key={i} className="flex gap-2">
                <Input autoFocus={!b} aria-label={`Banque ${i + 1}`} value={b} invalid={!!errors[`banks.${i}`]} onChange={(e) => set("banks", v.banks.map((x, j) => (j === i ? e.target.value : x)))} />
                <Button size="icon" variant="ghost" onClick={() => set("banks", v.banks.filter((_, j) => j !== i))} title="Retirer" aria-label={`Retirer ${b}`}><X size={14} /></Button>
              </span>
            ))}
            <span><Button variant="ghost" size="sm" icon={<Plus size={13} />} onClick={() => set("banks", [...v.banks, ""])}>Ajouter une banque</Button></span>
          </span>
        </SettingRow>
      )}
    </WithSettings>
  );
}

const TYPES: { key: keyof PaymentSettings["prefixes"]; label: string }[] = [
  { key: "customer_in", label: "Encaissement" },
  { key: "supplier_out", label: "Règlement fournisseur" },
  { key: "customer_out", label: "Remboursement client" },
  { key: "supplier_in", label: "Remboursement fournisseur" },
  { key: "deposit", label: "Bordereau de remise" },
];
const Numbering = () => <NumberingSettings source={PAYMENT_SETTINGS} ids={["payment-format", "payment-prefixes"]} types={TYPES} />;

export const paymentSections: SettingsSection[] = [
  {
    id: "banks", page: "banks", title: "Remises en banque", perm, Component: Banks,
    items: [{ id: "banks", label: "Banques de la société", keywords: "banque agence bordereau remise chèque compte" }],
    useFacts: () => {
      const s = usePaymentSettings().data;
      return s && [{ label: s.banks.length > 1 ? `${s.banks.length} banques` : "Banque", value: s.banks.join(", ") || "Aucune" }];
    },
  },
  {
    id: "withholding", page: "taxes", title: "Retenue à la source", perm, Component: Withholding,
    items: [
      { id: "withholding-threshold", label: "Seuil de la retenue", keywords: "retenue source rs 1000 fournisseur" },
      { id: "withholding-stamp", label: "Inclure le timbre fiscal dans la base de la retenue", keywords: "retenue source base" },
      { id: "withholding-rates", label: "Taux proposés", keywords: "retenue source taux honoraires loyer tej nature" },
    ],
    useFacts: () => {
      const s = usePaymentSettings().data;
      return s && [{ label: "Retenue dès", value: `${formatAmount(s.withholdingThreshold)} DT` }];
    },
  },
  {
    id: "credit", page: "controls", title: "Crédit client", perm, Component: Credit,
    items: [{ id: "credit-limit", label: "Quand une vente dépasse le plafond du client", keywords: "crédit plafond encours dépassement bloquer avertir contrôle" }],
    useFacts: () => {
      const s = usePaymentSettings().data;
      return s && [{ label: "Plafond dépassé", value: MODE_FACT[s.creditLimitMode] }];
    },
  },
  {
    id: "payment-numbering", page: "numbering", title: "Règlements", perm, Component: Numbering,
    items: [
      { id: "payment-format", label: "Forme des numéros de règlement", keywords: "numérotation format numéro reçu encaissement compteur année" },
      { id: "payment-prefixes", label: "Préfixes des règlements", keywords: "numérotation préfixe reçu encaissement bordereau" },
    ],
    useFacts: () => {
      const s = usePaymentSettings().data;
      return s && [{ label: "Encaissement", value: exampleNumber(s.numberFormat, s.prefixes.customer_in) }];
    },
  },
];
