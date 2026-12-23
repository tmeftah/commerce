import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Card, PageHeader } from "@/components/ui/misc";

const FIELDS: { key: string; label: string; span?: 2 }[] = [
  { key: "name", label: "Nom commercial" },
  { key: "legalName", label: "Raison sociale" },
  { key: "matriculeFiscal", label: "Matricule fiscal" },
  { key: "registreCommerce", label: "Registre du commerce" },
  { key: "address", label: "Adresse", span: 2 },
  { key: "postalCode", label: "Code postal" },
  { key: "city", label: "Ville" },
  { key: "phone", label: "Téléphone" },
  { key: "email", label: "E-mail" },
  { key: "website", label: "Site web" },
  { key: "bank", label: "Banque" },
  { key: "rib", label: "RIB", span: 2 },
];

export function CompanyPage() {
  const { can, refresh } = useAuth();
  const q = useQuery({ queryKey: ["/core/settings/company"], queryFn: () => api.get<Record<string, string>>("/core/settings/company") });
  const form = useForm<Record<string, string>>({});
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: Record<string, string>) => api.put("/core/settings/company", b), {
    setErrors: form.setErrors,
    invalidate: [["/core/settings/company"]],
    success: "Informations enregistrées",
    onSuccess: refresh,
  });
  useHotkey(["mod+s", "mod+enter"], () => save.mutate(form.values), { inInputs: true });

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Société"
        subtitle="Ces informations apparaissent sur les documents imprimés."
        actions={
          <>
            {can("core.backup.download") && (
              <Button variant="ghost" icon={<Download size={14} />} onClick={() => (window.location.href = "/api/core/backup")}>
                Télécharger une sauvegarde
              </Button>
            )}
            <Button variant="primary" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(form.values)} shortcut="mod+s">
              Enregistrer
            </Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <Card className="mx-auto max-w-[760px]">
          <div className="grid grid-cols-2 gap-3.5">
            {FIELDS.map((f, i) => (
              <Field key={f.key} label={f.label} error={form.errors[f.key]} className={f.span === 2 ? "col-span-2" : undefined}>
                <Input autoFocus={i === 0} value={form.values[f.key] ?? ""} onChange={(e) => form.set(f.key, e.target.value)} />
              </Field>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
