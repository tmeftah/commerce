import { useEffect } from "react";
import { PURCHASE_LABELS, PURCHASE_TYPES } from "@app/shared";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/input";
import { Card, PageHeader } from "@/components/ui/misc";
import { usePurchaseSettings, type PurchaseSettings } from "./api";

function preview(format: string, prefix: string) {
  const y = String(new Date().getFullYear());
  return format.replace("{PREFIX}", prefix).replace("{YYYY}", y).replace("{YY}", y.slice(2)).replace(/\{SEQ(\d)?\}/, (_, n) => "1".padStart(n ? Number(n) : 1, "0"));
}

export function PurchaseSettingsPage() {
  const q = usePurchaseSettings();
  const form = useForm<PurchaseSettings | null>(null);
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: PurchaseSettings) => api.put("/purchases/settings", b), { form, invalidate: [["/purchases/settings"]], success: "Paramètres enregistrés" });
  useHotkey(["mod+s", "mod+enter"], () => form.values && save.mutate(form.values), { inInputs: true });
  const v = form.values;
  if (!v) return loadFailed(q) ? <LoadError query={q} /> : null;
  const set = <K extends keyof PurchaseSettings>(k: K, x: PurchaseSettings[K]) => form.setValues((f) => ({ ...f!, [k]: x }));

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Paramètres des achats"
        actions={<Button variant="primary" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(v)} shortcut="mod+s">Enregistrer</Button>}
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[760px] flex-col gap-4">
          <Card title="Prix fournisseurs">
            <Checkbox
              checked={v.updateSupplierPrices}
              onChange={(b) => set("updateSupplierPrices", b)}
              label="Mettre à jour les prix d'achat à la validation"
              hint="Une réception ou une facture validée enregistre son prix et sa remise comme nouvelles conditions du fournisseur sur la fiche article (et l'ajoute comme fournisseur s'il ne l'était pas)."
            />
          </Card>
          <Card title="Numérotation">
            <Field label="Format" error={form.errors.numberFormat} hint="Jetons : {PREFIX} {YYYY} {YY} {SEQ} {SEQ4} {SEQ5} {SEQ6} — l'année est obligatoire, le compteur repart à 1 en janvier, sans trou.">
              <Input className="font-mono" value={v.numberFormat} onChange={(e) => set("numberFormat", e.target.value)} />
            </Field>
            <div className="mt-4 grid grid-cols-4 gap-3">
              {PURCHASE_TYPES.map((t) => (
                <Field key={t} label={PURCHASE_LABELS[t].one} hint={<span className="font-mono">{preview(v.numberFormat, v.prefixes[t] ?? "")}</span>}>
                  <Input className="font-mono" value={v.prefixes[t] ?? ""} onChange={(e) => set("prefixes", { ...v.prefixes, [t]: e.target.value.toUpperCase() })} />
                </Field>
              ))}
            </div>
          </Card>
          <Card title="Impression">
            <Field label="Conditions (imprimées sur les bons de commande)">
              <Textarea rows={3} value={v.orderFooter} onChange={(e) => set("orderFooter", e.target.value)} placeholder="ex. Merci de rappeler notre numéro de commande sur le BL et la facture." />
            </Field>
          </Card>
        </div>
      </div>
    </div>
  );
}
