import { useEffect } from "react";
import { Plus, X } from "lucide-react";
import { operationOf, tejOperationsAt } from "@app/shared";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { AmountInput, Checkbox, Field, Input, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card, PageHeader } from "@/components/ui/misc";
import { usePaymentSettings, type PaymentSettings } from "./api";

const PREFIXES: { key: keyof PaymentSettings["prefixes"]; label: string }[] = [
  { key: "customer_in", label: "Encaissement" },
  { key: "supplier_out", label: "Règlement fournisseur" },
  { key: "customer_out", label: "Remboursement client" },
  { key: "supplier_in", label: "Remboursement fournisseur" },
  { key: "deposit", label: "Bordereau de remise" },
];

function preview(format: string, prefix: string) {
  const y = String(new Date().getFullYear());
  return format.replace("{PREFIX}", prefix).replace("{YYYY}", y).replace("{YY}", y.slice(2)).replace(/\{SEQ(\d)?\}/, (_, n) => "1".padStart(n ? Number(n) : 1, "0"));
}

export function PaymentSettingsPage() {
  const q = usePaymentSettings();
  const form = useForm<PaymentSettings | null>(null);
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: PaymentSettings) => api.put("/payments/settings", b), { form, invalidate: [["/payments/settings"]], success: "Paramètres enregistrés" });
  useHotkey(["mod+s", "mod+enter"], () => form.values && save.mutate(form.values), { inInputs: true });
  const v = form.values;
  if (!v) return loadFailed(q) ? <LoadError query={q} /> : null;
  const set = <K extends keyof PaymentSettings>(k: K, x: PaymentSettings[K]) => form.setValues((f) => ({ ...f!, [k]: x }));
  const e = form.errors;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Paramètres des règlements"
        actions={<Button variant="primary" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(v)} shortcut="mod+s">Enregistrer</Button>}
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[760px] flex-col gap-4">
          <Card title="Plafond de crédit client">
            <Field label="Quand une vente dépasse le plafond du client" hint="L'encours compte le solde, les effets non encaissés et les BL non facturés. Le plafond se règle sur la fiche client. La permission « Valider au-delà du plafond » permet de passer outre.">
              <Select value={v.creditLimitMode} onChange={(ev) => set("creditLimitMode", ev.target.value as PaymentSettings["creditLimitMode"])}>
                <option value="off">Ne rien faire</option>
                <option value="warn">Avertir</option>
                <option value="block">Bloquer la validation (commandes, BL, factures)</option>
              </Select>
            </Field>
          </Card>

          <Card title="Retenue à la source">
            <Field label="Proposée sur les règlements fournisseurs à partir de (TTC)" hint="Seuil légal habituel : 1 000 DT. Vérifiez les taux avec votre expert-comptable.">
              <div className="w-[180px]"><AmountInput value={v.withholdingThreshold} onValue={(n) => set("withholdingThreshold", n ?? 0)} suffix="DT" /></div>
            </Field>
            <div className="mt-4">
              <Checkbox
                checked={v.withholdingOnStamp}
                onChange={(b) => set("withholdingOnStamp", b)}
                label="Inclure le timbre fiscal dans la base de la retenue"
                hint="Vaut aussi pour le seuil. Les règlements déjà enregistrés ne changent pas. À décider avec votre expert-comptable."
              />
            </div>
            <div className="mt-4 flex flex-col gap-2">
              <span className="text-[12px] font-medium text-fg-muted">Taux proposés (le premier sert quand la fiche du fournisseur ne précise rien)</span>
              {v.withholdingRates.map((r, i) => (
                <div key={i} className="grid grid-cols-[1fr_96px_1fr_32px] gap-2">
                  <Input value={r.label} invalid={!!e[`withholdingRates.${i}.label`]} onChange={(ev) => set("withholdingRates", v.withholdingRates.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)))} />
                  <RateInput value={r.bp} suffix="%" onValue={(n) => set("withholdingRates", v.withholdingRates.map((x, j) => (j === i ? { ...x, bp: n ?? 0, code: null } : x)))} />
                  <Select aria-label="Nature pour TEJ" value={operationOf(r.code, r.bp) ?? ""} onChange={(ev) => set("withholdingRates", v.withholdingRates.map((x, j) => (j === i ? { ...x, code: ev.target.value || null } : x)))}>
                    <option value="">Nature TEJ à préciser</option>
                    {tejOperationsAt(r.bp).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </Select>
                  <Button size="icon" variant="ghost" onClick={() => set("withholdingRates", v.withholdingRates.filter((_, j) => j !== i))} title="Retirer"><X size={14} /></Button>
                </div>
              ))}
              <div><Button variant="ghost" icon={<Plus size={13} />} onClick={() => set("withholdingRates", [...v.withholdingRates, { label: "", bp: 100 }])}>Ajouter un taux</Button></div>
            </div>
          </Card>

          <Card title="Banques de la société">
            <div className="flex flex-col gap-2">
              <span className="text-[12px] text-fg-subtle">Proposées pour les bordereaux de remise (ex. « BIAT — agence Lac, RIB 08 … »).</span>
              {v.banks.map((b, i) => (
                <div key={i} className="grid grid-cols-[1fr_32px] gap-2">
                  <Input value={b} onChange={(ev) => set("banks", v.banks.map((x, j) => (j === i ? ev.target.value : x)))} />
                  <Button size="icon" variant="ghost" onClick={() => set("banks", v.banks.filter((_, j) => j !== i))} title="Retirer"><X size={14} /></Button>
                </div>
              ))}
              <div><Button variant="ghost" icon={<Plus size={13} />} onClick={() => set("banks", [...v.banks, ""])}>Ajouter une banque</Button></div>
            </div>
          </Card>

          <Card title="Numérotation">
            <Field label="Format" error={e.numberFormat} hint="Jetons : {PREFIX} {YYYY} {YY} {SEQ} {SEQ4} {SEQ5} {SEQ6} — l'année est obligatoire, le compteur repart à 1 en janvier.">
              <Input className="font-mono" value={v.numberFormat} onChange={(ev) => set("numberFormat", ev.target.value)} />
            </Field>
            <div className="mt-4 grid grid-cols-3 gap-3">
              {PREFIXES.map((p) => (
                <Field key={p.key} label={p.label} hint={<span className="font-mono">{preview(v.numberFormat, v.prefixes[p.key] ?? "")}</span>}>
                  <Input className="font-mono" value={v.prefixes[p.key] ?? ""} onChange={(ev) => set("prefixes", { ...v.prefixes, [p.key]: ev.target.value.toUpperCase() })} />
                </Field>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
