import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { Slot } from "@/modules/slots";
import { LoadError, loadFailed } from "@/components/load-error";
import { usePartyMenu } from "@/components/party-menu";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, IntInput, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";

interface Row {
  id: number;
  code: string;
  name: string;
  city: string | null;
  phone: string | null;
  email: string | null;
  matriculeFiscal: string | null;
  isActive: boolean;
  productCount: number;
}

export function SuppliersPage() {
  const list = useServerList<Row>("/products/suppliers", { active: "all" });
  const navigate = useNavigate();
  const { id } = useParams();
  const { can } = useAuth();
  const close = useBack("/suppliers");
  const menu = usePartyMenu("supplier");
  return (
    <>
      <ListPage
        title="Fournisseurs"
        list={list}
        rowKey={(r) => r.id}
        onOpen={(r) => navigate(`/suppliers/${r.id}`)}
        menu={(r) => menu(r, `/suppliers/${r.id}`)}
        onCreate={can("products.suppliers.manage") ? () => navigate("/suppliers/new") : undefined}
        createLabel="Nouveau fournisseur"
        emptyIcon={<Truck size={18} />}
        searchPlaceholder="Code, nom, ville, matricule fiscal…"
        columns={[
          { key: "code", header: "Code", width: "110px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.code}</span> },
          { key: "name", header: "Nom", cell: (r) => <span className="flex items-center gap-2 font-medium">{r.name}{!r.isActive && <Badge tone="warn">Inactif</Badge>}</span> },
          { key: "city", header: "Ville", width: "140px", cell: (r) => <span className="text-fg-muted">{r.city}</span> },
          { key: "phone", header: "Téléphone", width: "140px", cell: (r) => <span className="tnum text-fg-muted">{r.phone}</span> },
          { key: "mf", header: "Matricule fiscal", width: "170px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.matriculeFiscal}</span> },
          { key: "products", header: "Articles", width: "90px", align: "right", cell: (r) => r.productCount },
        ]}
      />
      {id && <SupplierDialog id={id === "new" ? null : Number(id)} onClose={close} readOnly={!can("products.suppliers.manage")} />}
    </>
  );
}

const empty = {
  code: "", name: "", matriculeFiscal: "", contactName: "", phone: "", email: "", address: "", city: "", paymentTermsDays: 0, notes: "", isActive: true,
};

/** Also opened over a document, to create the supplier it is for: `initialName` and `onSaved`. */
export function SupplierDialog({ id, onClose, readOnly, initialName = "", onSaved }: {
  id: number | null;
  onClose: () => void;
  readOnly: boolean;
  initialName?: string;
  onSaved?: (saved: { id: number }) => void;
}) {
  const form = useForm({ ...empty, name: initialName });
  const { values: v, set, errors } = form;
  const q = useQuery({ queryKey: ["/products/suppliers", id], queryFn: () => api.get<typeof empty>(`/products/suppliers/${id}`), enabled: !!id });
  useEffect(() => {
    if (q.data) form.reset(Object.fromEntries(Object.entries({ ...empty, ...q.data }).map(([k, x]) => [k, x ?? ""])) as typeof empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  // a new one gets the next free code, which stays editable
  const next = useQuery({ queryKey: ["/products/suppliers", "next-code"], queryFn: () => api.get<{ code: string }>("/products/suppliers/next-code"), enabled: !id && !readOnly, gcTime: 0 });
  useEffect(() => {
    if (!next.data) return;
    const touched = form.dirty;
    form.setValues((f) => (f.code ? f : { ...f, code: next.data.code }));
    form.setDirty(touched); // a suggestion is not a change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next.data]);
  const save = useSave((b: typeof empty) => (id ? api.put<{ id: number }>(`/products/suppliers/${id}`, b) : api.post<{ id: number }>("/products/suppliers", b)), {
    form,
    invalidate: [["/products/suppliers"], ["/products/options"], ["/purchases/suppliers"], ["/payments/parties"]],
    success: "Fournisseur enregistré",
    onSuccess: (saved) => (onSaved ? onSaved(saved) : onClose()),
  });
  const text = (k: keyof typeof empty, label: string, props: { required?: boolean; span?: boolean; mono?: boolean; autoFocus?: boolean } = {}) => (
    <Field label={label} error={errors[k]} required={props.required} className={props.span ? "col-span-2" : undefined}>
      <Input autoFocus={props.autoFocus} className={props.mono ? "font-mono" : undefined} value={String(v[k] ?? "")} onChange={(e) => set(k, e.target.value as never)} invalid={!!errors[k]} />
    </Field>
  );
  if (loadFailed(q)) {
    // never an empty form over a record that exists
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()} title="Fournisseur" footer={<Button variant="ghost" onClick={onClose}>Fermer</Button>}>
        <LoadError query={q} notFound="Fournisseur introuvable" />
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={id ? v.name || "Fournisseur" : "Nouveau fournisseur"}
      onSubmit={() => !readOnly && save.mutate(v)}
      className="w-[min(640px,calc(100vw-32px))]"
      footer={
        <>
          {id && <div className="mr-auto flex items-center gap-4"><Slot name="party.links" kind="supplier" id={id} from="card" /></div>}
          <Button variant="ghost" onClick={onClose}>Fermer</Button>
          {!readOnly && <Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button>}
        </>
      }
    >
      <fieldset disabled={readOnly} className="grid grid-cols-2 gap-3.5">
        {text("name", "Raison sociale", { required: true, autoFocus: true })}
        {text("code", "Code", { required: true, mono: true })}
        {text("matriculeFiscal", "Matricule fiscal", { mono: true })}
        {text("contactName", "Contact")}
        {text("phone", "Téléphone")}
        {text("email", "E-mail")}
        {text("address", "Adresse", { span: true })}
        {text("city", "Ville")}
        <Field label="Délai de paiement" error={errors.paymentTermsDays}>
          <IntInput value={v.paymentTermsDays} onValue={(n) => set("paymentTermsDays", n ?? 0)} suffix="jours" />
        </Field>
        <Field label="Notes" className="col-span-2">
          <Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} rows={2} />
        </Field>
        <div className="col-span-2"><Checkbox checked={v.isActive} onChange={(c) => set("isActive", c)} label="Actif" /></div>
      </fieldset>
    </Dialog>
  );
}
