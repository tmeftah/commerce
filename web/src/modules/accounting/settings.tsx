import { FILERS, type Filer, type TaxSettings } from "@app/shared";
import { AmountInput, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { WithSettings, type SettingsSource } from "../settings/form";
import { SettingRow } from "../settings/ui";
import type { SettingsSection } from "../types";
import { DECLARATIONS, useTaxSettings } from "./api";

export const TAX_SETTINGS: SettingsSource<TaxSettings> = { path: "/accounting/settings", invalidate: [[DECLARATIONS]] };

function Declaration() {
  return (
    <WithSettings source={TAX_SETTINGS}>
      {({ v, set, errors, changed }) => {
        const rate = (id: string, key: "tfpBp" | "foprolosBp" | "tclBp" | "tclExportBp", hint: string) => (
          <SettingRow id={id} hint={hint} error={errors[key]} changed={changed(key)}>
            <span className="block w-[140px]"><RateInput value={v[key]} suffix="%" onValue={(n) => set(key, n ?? 0)} /></span>
          </SettingRow>
        );
        const amount = (id: string, key: "minimumDue" | "cashThreshold", hint: string) => (
          <SettingRow id={id} hint={hint} error={errors[key]} changed={changed(key)}>
            <span className="block w-[140px]"><AmountInput value={v[key]} suffix="DT" onValue={(n) => set(key, n ?? 0)} /></span>
          </SettingRow>
        );
        return (
          <>
            <SettingRow id="filer" hint="Fixe la date limite de la déclaration mensuelle et les obligations annuelles." error={errors.filer} changed={changed("filer")} wide>
              <Select className="max-w-[420px]" value={v.filer} onChange={(e) => set("filer", e.target.value as Filer)}>
                {Object.entries(FILERS).map(([k, f]) => <option key={k} value={k}>{f.label} : le {f.day} du mois suivant</option>)}
              </Select>
            </SettingRow>
            {rate("tfp", "tfpBp", "2 % des salaires bruts ; 1 % pour l'industrie.")}
            {rate("foprolos", "foprolosBp", "1 % des salaires bruts.")}
            {rate("tcl", "tclBp", "0,2 % du chiffre d'affaires TTC.")}
            {rate("tcl-export", "tclExportBp", "0,1 % du chiffre d'affaires à l'export.")}
            {amount("minimum-due", "minimumDue", "30 DT pour une société, 20 DT pour une personne physique au réel.")}
            {amount("cash-threshold", "cashThreshold", "Seuil légal : 5 000 DT.")}
          </>
        );
      }}
    </WithSettings>
  );
}

export const taxSections: SettingsSection[] = [
  {
    id: "declaration", page: "taxes", title: "Déclaration mensuelle", hint: "Les déclarations déjà déposées ne changent pas.", perm: "accounting.settings.manage", Component: Declaration,
    items: [
      { id: "filer", label: "Vous déclarez en tant que", keywords: "déclarant société personne physique échéance date limite impôt" },
      { id: "tfp", label: "TFP", keywords: "taxe formation professionnelle salaires" },
      { id: "foprolos", label: "FOPROLOS", keywords: "logement salaires" },
      { id: "tcl", label: "TCL, ventes locales", keywords: "taxe établissements collectivités" },
      { id: "tcl-export", label: "TCL, exportations", keywords: "taxe établissements export" },
      { id: "minimum-due", label: "Minimum à payer par déclaration", keywords: "impôt minimum néant" },
      { id: "cash-threshold", label: "Espèces à signaler à partir de", keywords: "espèces cash 5000 seuil" },
    ],
    useFacts: () => {
      const s = useTaxSettings().data;
      return s && [{ label: "Déclaration", value: `le ${FILERS[s.filer].day} du mois` }];
    },
  },
];
