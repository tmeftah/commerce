import { useEffect } from "react";
import { DOCUMENT_LABELS, DOCUMENT_TYPES } from "@app/shared";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { AmountInput, Checkbox, Field, Input, IntInput, RateInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card, PageHeader } from "@/components/ui/misc";
import { useSalesSettings, type ControlMode, type SalesSettings } from "./api";

function preview(format: string, prefix: string) {
  const y = String(new Date().getFullYear());
  return format.replace("{PREFIX}", prefix).replace("{YYYY}", y).replace("{YY}", y.slice(2)).replace(/\{SEQ(\d)?\}/, (_, n) => "1".padStart(n ? Number(n) : 1, "0"));
}

export function SalesSettingsPage() {
  const q = useSalesSettings();
  const form = useForm<SalesSettings | null>(null);
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: SalesSettings) => api.put("/sales/settings", b), { form, invalidate: [["/sales/settings"]], success: "Paramètres enregistrés" });
  useHotkey(["mod+s", "mod+enter"], () => form.values && save.mutate(form.values), { inInputs: true });
  const v = form.values;
  if (!v) return loadFailed(q) ? <LoadError query={q} /> : null;
  const set = <K extends keyof SalesSettings>(k: K, x: SalesSettings[K]) => form.setValues((f) => ({ ...f!, [k]: x }));

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Paramètres des ventes"
        actions={<Button variant="primary" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(v)} shortcut="mod+s">Enregistrer</Button>}
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[760px] flex-col gap-4">
          <Card title="Fiscalité">
            <div className="grid grid-cols-3 gap-3.5">
              <Field label="Timbre fiscal (factures)" error={form.errors.stampMillimes}>
                <AmountInput value={v.stampMillimes} onValue={(n) => set("stampMillimes", n ?? 0)} suffix="DT" />
              </Field>
              <Field label="Taux FODEC" error={form.errors.fodecBp}>
                <RateInput value={v.fodecBp} onValue={(n) => set("fodecBp", n ?? 0)} suffix="%" />
              </Field>
              <Field label="Validité des devis" error={form.errors.quoteValidityDays}>
                <IntInput value={v.quoteValidityDays} onValue={(n) => set("quoteValidityDays", n ?? 0)} suffix="jours" />
              </Field>
            </div>
            <div className="mt-4">
              <Checkbox
                checked={v.exactTtc}
                onChange={(x) => set("exactTtc", x)}
                label="Garder exacts les prix des listes TTC"
                hint="100 articles à 10,000 TTC font 1 000,000 et non 999,957 : la TVA est la différence entre le TTC et le HT. Décoché : tout est calculé depuis le prix HT arrondi."
              />
            </div>
          </Card>
          <Card title="Contrôles à la validation">
            <div className="grid grid-cols-2 gap-3.5">
              {([["belowCostMode", "Vente sous le prix de revient", "CMP, sinon prix fournisseur. Dérogation : « Valider une vente sous le prix de revient »."], ["freeMode", "Prix à 0 ou remise de 100 %", "Dérogation : « Valider un article à prix 0 ou remisé à 100 % »."]] as const).map(([k, label, hint]) => (
                <Field key={k} label={label} hint={hint}>
                  <Select value={v[k]} onChange={(e) => set(k, e.target.value as ControlMode)}>
                    <option value="off">Ne rien faire</option>
                    <option value="warn">Avertir avant de valider</option>
                    <option value="block">Bloquer</option>
                  </Select>
                </Field>
              ))}
            </div>
          </Card>
          <Card title="Numérotation">
            <Field label="Format" error={form.errors.numberFormat} hint="Jetons : {PREFIX} {YYYY} {YY} {SEQ} {SEQ4} {SEQ5} {SEQ6} — l'année est obligatoire, le compteur repart à 1 en janvier, sans trou.">
              <Input className="font-mono" value={v.numberFormat} onChange={(e) => set("numberFormat", e.target.value)} />
            </Field>
            <div className="mt-4 grid grid-cols-5 gap-3">
              {DOCUMENT_TYPES.map((t) => (
                <Field key={t} label={DOCUMENT_LABELS[t].one} hint={<span className="font-mono">{preview(v.numberFormat, v.prefixes[t] ?? "")}</span>}>
                  <Input className="font-mono" value={v.prefixes[t] ?? ""} onChange={(e) => set("prefixes", { ...v.prefixes, [t]: e.target.value.toUpperCase() })} />
                </Field>
              ))}
            </div>
          </Card>
          <Card title="Impression">
            <div className="flex flex-col gap-3.5">
              <Field label="Conditions (imprimées sur les factures)">
                <Textarea rows={3} value={v.invoiceTerms} onChange={(e) => set("invoiceTerms", e.target.value)} placeholder="ex. Paiement à 30 jours fin de mois. Pénalités de retard…" />
              </Field>
              <Field label="Pied de page" hint="Vide = raison sociale, MF et RIB de la société">
                <Textarea rows={2} value={v.footer} onChange={(e) => set("footer", e.target.value)} />
              </Field>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
