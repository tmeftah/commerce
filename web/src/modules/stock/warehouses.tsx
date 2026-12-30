import { SimpleCrud } from "@/components/simple-crud";
import { Badge, PageHeader } from "@/components/ui/misc";
import type { Warehouse } from "./api";

export function WarehousesPage() {
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Dépôts" subtitle="Les endroits où vous gardez du stock" />
      <div className="min-h-0 flex-1 overflow-auto">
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
      </div>
    </div>
  );
}
