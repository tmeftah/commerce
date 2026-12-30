import { useEffect } from "react";
import { FILERS, type Filer, type TaxSettings } from "@app/shared";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { AmountInput, Field, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card, PageHeader } from "@/components/ui/misc";
import { DECLARATIONS, useTaxSettings } from "./api";

export function TaxSettingsPage() {
  const q = useTaxSettings();
  const form = useForm<TaxSettings | null>(null);
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: TaxSettings) => api.put("/accounting/settings", b), { form, invalidate: [["/accounting/settings"], [DECLARATIONS]], success: "Paramètres enregistrés" });
  useHotkey(["mod+s", "mod+enter"], () => form.values && save.mutate(form.values), { inInputs: true });
  const v = form.values;
  if (!v) return loadFailed(q) ? <LoadError query={q} /> : null;
  const set = <K extends keyof TaxSettings>(k: K, x: TaxSettings[K]) => form.setValues((f) => ({ ...f!, [k]: x }));
  const rate = (k: "tfpBp" | "foprolosBp" | "tclBp" | "tclExportBp", label: string, hint: string) => (
    <Field label={label} hint={hint} error={form.errors[k]}><RateInput value={v[k]} suffix="%" onValue={(n) => set(k, n ?? 0)} /></Field>
  );
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Paramètres fiscaux" subtitle="Les déclarations déjà déposées ne changent pas" actions={<Button variant="primary" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(v)} shortcut="mod+s">Enregistrer</Button>} />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[760px] flex-col gap-4">
          <Card title="Déclarant">
            <Field label="Vous déclarez en tant que" hint="Fixe la date limite de la déclaration mensuelle et les obligations annuelles.">
              <Select value={v.filer} onChange={(e) => set("filer", e.target.value as Filer)}>
                {Object.entries(FILERS).map(([k, f]) => <option key={k} value={k}>{f.label} : le {f.day} du mois suivant</option>)}
              </Select>
            </Field>
          </Card>
          <Card title="Taux">
            <div className="grid grid-cols-2 gap-4">
              {rate("tfpBp", "TFP", "2 % des salaires bruts ; 1 % pour l'industrie.")}
              {rate("foprolosBp", "FOPROLOS", "1 % des salaires bruts.")}
              {rate("tclBp", "TCL, ventes locales", "0,2 % du chiffre d'affaires TTC.")}
              {rate("tclExportBp", "TCL, exportations", "0,1 %.")}
            </div>
          </Card>
          <Card title="Seuils">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Minimum à payer par déclaration" hint="30 DT pour une société, 20 DT pour une personne physique au réel." error={form.errors.minimumDue}><AmountInput value={v.minimumDue} suffix="DT" onValue={(n) => set("minimumDue", n ?? 0)} /></Field>
              <Field label="Espèces à signaler à partir de" hint="Seuil légal : 5 000 DT." error={form.errors.cashThreshold}><AmountInput value={v.cashThreshold} suffix="DT" onValue={(n) => set("cashThreshold", n ?? 0)} /></Field>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
