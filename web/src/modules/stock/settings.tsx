import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { SimpleCrud } from "@/components/simple-crud";
import { Button } from "@/components/ui/button";
import { Checkbox, Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge, Card, PageHeader, Tabs } from "@/components/ui/misc";
import { useStockSettings, type StockSettings, type Warehouse } from "./api";

type Tab = "warehouses" | "options";

export function StockSettingsPage() {
  const { tab = "warehouses" } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const tabs = [
    { value: "warehouses" as Tab, label: "Dépôts", hidden: !can("stock.warehouses.manage") },
    { value: "options" as Tab, label: "Paramètres", hidden: !can("stock.settings.manage") },
  ];
  const current = (tabs.find((t) => t.value === tab && !t.hidden) ?? tabs.find((t) => !t.hidden))?.value;

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Stock" subtitle="Dépôts et règles de gestion du stock">
        <Tabs value={current ?? "warehouses"} onChange={(t) => navigate(`/stock/settings/${t}`, { replace: true })} tabs={tabs} />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        {current === "warehouses" && (
          <SimpleCrud<Warehouse>
            path="/stock/warehouses"
            title="Dépôt"
            invalidate={[["/stock/warehouses/options"]]}
            empty={{ code: "", name: "", address: null, isDefault: false, isActive: true }}
            columns={[
              { key: "code", header: "Code", width: "120px", cell: (r) => <span className="font-mono text-[12px]">{r.code}</span> },
              { key: "name", header: "Nom", cell: (r) => <span className="font-medium">{r.name}</span> },
              { key: "address", header: "Adresse", cell: (r) => <span className="text-fg-muted">{r.address}</span> },
              {
                key: "flags", header: "", label: "Statut", width: "200px", align: "right",
                cell: (r) => (
                  <span className="inline-flex gap-1.5">
                    {r.isDefault && <Badge tone="solid">Par défaut</Badge>}
                    {!r.isActive && <Badge>Inactif</Badge>}
                  </span>
                ),
              },
            ]}
            fields={[
              { key: "code", label: "Code", type: "text", required: true, upper: true, hint: "Court, ex. PRINC, SOUS" },
              { key: "name", label: "Nom", type: "text", required: true },
              { key: "address", label: "Adresse", type: "text", span: 2 },
              { key: "isDefault", label: "Dépôt par défaut", type: "checkbox", hint: "Utilisé par les documents de vente quand aucun dépôt n'est choisi." },
              { key: "isActive", label: "Actif", type: "checkbox" },
            ]}
          />
        )}
        {current === "options" && <OptionsForm />}
      </div>
    </div>
  );
}

function OptionsForm() {
  const settings = useStockSettings();
  const form = useForm<StockSettings>({ negativeStock: "block", invoiceMovesStock: true, supplierInvoiceMovesStock: true });
  useEffect(() => {
    if (settings.data) form.reset(settings.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.data]);
  const save = useSave((b: StockSettings) => api.put<StockSettings>("/stock/settings", b), {
    invalidate: [["/stock/settings"]],
    success: "Paramètres enregistrés",
    onSuccess: (s) => form.reset(s),
  });
  useHotkey(["mod+s", "mod+enter"], () => save.mutate(form.values), { inInputs: true, enabled: !!settings.data });

  if (loadFailed(settings)) return <LoadError query={settings} />;

  return (
    <div className="mx-auto max-w-[720px] px-6 py-6">
      <Card title="Règles" actions={<Button variant="primary" size="sm" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(form.values)} shortcut="mod+s">Enregistrer</Button>}>
        <div className="flex flex-col gap-4">
          <Field label="Quand une sortie dépasse le stock disponible" hint="La permission « Sortir plus que le stock disponible » permet de passer outre après un avertissement.">
            <Select value={form.values.negativeStock} onChange={(e) => form.set("negativeStock", e.target.value as StockSettings["negativeStock"])}>
              <option value="off">Ne rien faire</option>
              <option value="warn">Avertir avant de valider</option>
              <option value="block">Bloquer (BL, factures, transferts, ajustements)</option>
            </Select>
          </Field>
          <Checkbox
            checked={form.values.invoiceMovesStock}
            onChange={(b) => form.set("invoiceMovesStock", b)}
            label="Les factures directes sortent le stock"
            hint="Pour les ventes facturées sans bon de livraison (comptoir). Une facture issue d'un BL ne sort jamais le stock une seconde fois."
          />
          <Checkbox
            checked={form.values.supplierInvoiceMovesStock}
            onChange={(b) => form.set("supplierInvoiceMovesStock", b)}
            label="Les factures fournisseurs directes entrent le stock"
            hint="Pour les achats facturés sans bon de réception. Une facture issue d'une réception n'entre jamais le stock une seconde fois."
          />
        </div>
      </Card>
      <p className="mt-4 text-[12px] leading-relaxed text-fg-subtle">
        Les bons de livraison sortent toujours le stock à la validation, les avoirs le réintègrent (sauf si « Retour en stock » est décoché sur l'avoir),
        et l'annulation d'un document inverse ses mouvements. Les quantités réservées correspondent aux bons de commande validés non encore livrés ou facturés.
      </p>
    </div>
  );
}
