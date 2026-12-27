import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { SupplierFiscalFields } from "../products/suppliers";
import { TEJ } from "./api";

const empty = { matriculeFiscal: "", phone: "", email: "", address: "", city: "", withholdingCode: "", taxCategory: "", cin: "", birthDate: "" };
type Fiscal = typeof empty;

/** Completes a supplier for the tax office, for someone who does not manage suppliers. */
export function SupplierFiscalDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const url = `/accounting/suppliers/${id}/fiscal`;
  const q = useQuery({ queryKey: [url], queryFn: () => api.get<Fiscal & { code: string; name: string }>(url), staleTime: 0, gcTime: 0 });
  const form = useForm(empty);
  const { values: v, set, errors } = form;
  useEffect(() => {
    if (q.data) form.reset(Object.fromEntries(Object.keys(empty).map((k) => [k, q.data[k as keyof Fiscal] ?? ""])) as Fiscal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useSave((b: Fiscal) => api.put(url, b), { form, invalidate: [[TEJ], ["/products/suppliers"], ["/payments/parties"]], success: "Fournisseur complété", onSuccess: onClose });
  const text = (k: keyof Fiscal, label: string, props: { span?: boolean; mono?: boolean; autoFocus?: boolean } = {}) => (
    <Field label={label} error={errors[k]} className={props.span ? "col-span-2" : undefined}>
      <Input autoFocus={props.autoFocus} className={props.mono ? "font-mono" : undefined} value={v[k]} onChange={(e) => set(k, e.target.value)} invalid={!!errors[k]} />
    </Field>
  );
  if (loadFailed(q)) return <Dialog open onOpenChange={(o) => !o && onClose()} title="Fournisseur" footer={<Button variant="ghost" onClick={onClose}>Fermer</Button>}><LoadError query={q} notFound="Fournisseur introuvable" /></Dialog>;
  if (!q.data) return null;
  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title={q.data.name} description="Identité fiscale et coordonnées demandées par TEJ" onSubmit={() => save.mutate(v)}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}
    >
      <div className="grid grid-cols-2 gap-3.5">
        {text("matriculeFiscal", "Matricule fiscal", { mono: true, autoFocus: true })}
        {text("phone", "Téléphone")}
        {text("email", "E-mail", { span: true })}
        {text("address", "Adresse")}
        {text("city", "Ville")}
        <SupplierFiscalFields values={v} set={set} errors={errors} />
      </div>
    </Dialog>
  );
}
