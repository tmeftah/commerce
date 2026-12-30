import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/utils";
import { DateInput } from "@/components/ui/date-input";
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

/** Nothing dated on or before the closing date can be validated or cancelled any more. */
function ClosingCard() {
  const q = useQuery({ queryKey: ["/core/settings/closing"], queryFn: () => api.get<{ closedUntil: string | null }>("/core/settings/closing") });
  const form = useForm<{ closedUntil: string | null }>({ closedUntil: null });
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: { closedUntil: string | null }) => api.put<{ closedUntil: string | null }>("/core/settings/closing", b), {
    form, invalidate: [["/core/settings/closing"]], onSuccess: form.reset,
    success: (r) => (r.closedUntil ? `Période clôturée jusqu'au ${formatDate(r.closedUntil)}` : "Aucune période clôturée"),
  });
  if (loadFailed(q)) return <Card className="mx-auto mt-4 max-w-[760px]" title="Clôture de période"><LoadError query={q} compact /></Card>;
  return (
    <Card
      className="mx-auto mt-4 max-w-[760px]"
      title="Clôture de période"
      actions={<Button variant="secondary" size="sm" loading={save.isPending} disabled={!form.dirty} onClick={() => save.mutate(form.values)}>Enregistrer la clôture</Button>}
    >
      <Field label="Clôturé jusqu'au (inclus)" error={form.errors.closedUntil} hint="Plus aucun document, règlement ou mouvement daté de cette période ne peut être validé ou annulé. Vide = rien n'est clôturé.">
        <DateInput value={form.values.closedUntil} onValue={(d) => form.set("closedUntil", d || null)} clearable />
      </Field>
    </Card>
  );
}

export function CompanyPage() {
  const { can, refresh } = useAuth();
  const q = useQuery({ queryKey: ["/core/settings/company"], queryFn: () => api.get<Record<string, string>>("/core/settings/company") });
  const form = useForm<Record<string, string>>({});
  useEffect(() => {
    if (q.data) form.reset(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: Record<string, string>) => api.put("/core/settings/company", b), {
    form,
    invalidate: [["/core/settings/company"]],
    success: "Informations enregistrées",
    onSuccess: refresh,
  });
  useHotkey(["mod+s", "mod+enter"], () => save.mutate(form.values), { inInputs: true, enabled: !!q.data });

  if (loadFailed(q)) return <LoadError query={q} />;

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
        <ClosingCard />
      </div>
    </div>
  );
}
