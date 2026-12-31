import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { formatAmount, formatRate, MATRICULE_FISCAL_RE } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { Slot } from "@/modules/slots";
import { useCatalogOptions } from "@/modules/products/api";
import { LoadError, loadFailed } from "@/components/load-error";
import { usePartyMenu } from "@/components/party-menu";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { AmountInput, Checkbox, Field, Input, IntInput, RateInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/misc";
import type { CustomerRow } from "./api";

export function CustomersPage() {
  const list = useServerList<CustomerRow>("/sales/customers", { active: "all" });
  const navigate = useNavigate();
  const { id } = useParams();
  const { can } = useAuth();
  const close = useBack("/customers");
  const menu = usePartyMenu("customer");
  return (
    <>
      <ListPage
        title="Clients"
        tableId="sales.customers"
        list={list}
        rowKey={(r) => r.id}
        onOpen={(r) => navigate(`/customers/${r.id}`)}
        menu={(r) => menu(r, `/customers/${r.id}`)}
        onCreate={can("sales.customers.manage") ? () => navigate("/customers/new") : undefined}
        createLabel="Nouveau client"
        emptyIcon={<Users size={18} />}
        searchPlaceholder="Code, nom, ville, téléphone, matricule fiscal…"
        columns={[
          { key: "code", header: "Code", width: "100px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.code}</span> },
          {
            key: "name",
            header: "Nom",
            cell: (r) => (
              <span className="flex items-center gap-2 font-medium">
                {r.name}
                {r.vatExempt && <Badge tone="warn">Exonéré</Badge>}
                {!r.isActive && <Badge>Inactif</Badge>}
              </span>
            ),
          },
          { key: "city", header: "Ville", width: "140px", cell: (r) => <span className="text-fg-muted">{r.city}</span> },
          { key: "phone", header: "Téléphone", width: "130px", cell: (r) => <span className="tnum text-fg-muted">{r.phone}</span> },
          { key: "mf", header: "Matricule fiscal", width: "170px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.matriculeFiscal}</span> },
          { key: "disc", header: "Remise", width: "80px", align: "right", cell: (r) => <span className="text-fg-muted">{r.discountBp ? formatRate(r.discountBp) : ""}</span> },
          { key: "ca", header: "Facturé TTC", width: "130px", align: "right", cell: (r) => (r.invoiced ? formatAmount(r.invoiced) : <span className="text-fg-subtle">—</span>) },
        ]}
      />
      {id && <CustomerDialog id={id === "new" ? null : Number(id)} onClose={close} readOnly={!can("sales.customers.manage")} />}
    </>
  );
}

const empty = {
  code: "", name: "", kind: "company" as "company" | "individual", matriculeFiscal: "", contactName: "", phone: "", email: "", address: "", city: "", postalCode: "",
  priceListId: null as number | null, paymentTermsDays: 0, discountBp: 0, creditLimit: null as number | null, vatExempt: false, exemptionRef: "", stampExempt: false, notes: "", isActive: true,
};

/** Also opened over a document, to create the customer it is for: `initialName` and `onSaved`. */
export function CustomerDialog({ id, onClose, readOnly, initialName = "", onSaved }: {
  id: number | null;
  onClose: () => void;
  readOnly: boolean;
  initialName?: string;
  onSaved?: (saved: { id: number }) => void;
}) {
  const opts = useCatalogOptions();
  const form = useForm({ ...empty, name: initialName });
  const { values: v, set, errors } = form;
  const q = useQuery({ queryKey: ["/sales/customers", id], queryFn: () => api.get<typeof empty>(`/sales/customers/${id}`), enabled: !!id });
  useEffect(() => {
    if (q.data) form.reset({ ...empty, ...Object.fromEntries(Object.entries(q.data).map(([k, x]) => [k, x ?? (typeof empty[k as keyof typeof empty] === "string" ? "" : x)])) } as typeof empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  // a new one gets the next free code, which stays editable
  const next = useQuery({ queryKey: ["/sales/customers", "next-code"], queryFn: () => api.get<{ code: string }>("/sales/customers/next-code"), enabled: !id && !readOnly, gcTime: 0 });
  useEffect(() => {
    if (!next.data) return;
    const touched = form.dirty;
    form.setValues((f) => (f.code ? f : { ...f, code: next.data.code }));
    form.setDirty(touched); // a suggestion is not a change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next.data]);
  const save = useSave((b: typeof empty) => (id ? api.put<{ id: number }>(`/sales/customers/${id}`, b) : api.post<{ id: number }>("/sales/customers", b)), {
    form,
    invalidate: [["/sales/customers"], ["/payments/parties"]],
    success: "Client enregistré",
    onSuccess: (saved) => (onSaved ? onSaved(saved) : onClose()),
  });
  const mfWarn = v.matriculeFiscal && !MATRICULE_FISCAL_RE.test(v.matriculeFiscal) ? "Forme inhabituelle : vérifiez, sauf si c'est un ancien numéro. Il sera enregistré tel quel." : undefined;
  const text = (k: keyof typeof empty, label: string, o: { required?: boolean; span?: boolean; mono?: boolean; autoFocus?: boolean; hint?: string } = {}) => (
    <Field label={label} error={errors[k]} hint={o.hint} required={o.required} className={o.span ? "col-span-2" : undefined}>
      <Input autoFocus={o.autoFocus} className={o.mono ? "font-mono" : undefined} value={String(v[k] ?? "")} onChange={(e) => set(k, (o.mono ? e.target.value.toUpperCase() : e.target.value) as never)} invalid={!!errors[k]} />
    </Field>
  );

  if (loadFailed(q)) {
    // never an empty form over a record that exists
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()} title="Client" footer={<Button variant="ghost" onClick={onClose}>Fermer</Button>}>
        <LoadError query={q} notFound="Client introuvable" />
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={id ? v.name || "Client" : "Nouveau client"}
      onSubmit={() => !readOnly && save.mutate(v)}
      className="w-[min(720px,calc(100vw-32px))]"
      footer={
        <>
          {id && <div className="mr-auto flex items-center gap-4"><Slot name="party.links" kind="customer" id={id} from="card" /></div>}
          <Button variant="ghost" onClick={onClose}>Fermer</Button>
          {!readOnly && <Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button>}
        </>
      }
    >
      <fieldset disabled={readOnly} className="grid grid-cols-2 gap-3.5">
        {text("name", "Nom / Raison sociale", { required: true, autoFocus: true })}
        <div className="grid grid-cols-2 gap-3">
          {text("code", "Code", { required: true, mono: true })}
          <Field label="Type">
            <Select value={v.kind} onChange={(e) => set("kind", e.target.value as typeof v.kind)}>
              <option value="company">Société</option>
              <option value="individual">Particulier</option>
            </Select>
          </Field>
        </div>
        {text("matriculeFiscal", "Matricule fiscal", { mono: true, hint: mfWarn })}
        {text("contactName", "Contact")}
        {text("phone", "Téléphone")}
        {text("email", "E-mail")}
        {text("address", "Adresse", { span: true })}
        {text("city", "Ville")}
        {text("postalCode", "Code postal")}

        <div className="col-span-2 mt-2 border-t border-border pt-4 text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">Conditions commerciales</div>
        <Field label="Liste de prix" hint="Vide = liste par défaut">
          <Select value={v.priceListId ?? ""} onChange={(e) => set("priceListId", Number(e.target.value) || null)}>
            <option value="">Par défaut</option>
            {opts.data?.priceLists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Remise habituelle" error={errors.discountBp}>
          <RateInput value={v.discountBp} onValue={(n) => set("discountBp", n ?? 0)} suffix="%" />
        </Field>
        <Field label="Délai de paiement" error={errors.paymentTermsDays}>
          <IntInput value={v.paymentTermsDays} onValue={(n) => set("paymentTermsDays", n ?? 0)} suffix="jours" />
        </Field>
        <Field label="Plafond de crédit" hint="Indicatif">
          <AmountInput value={v.creditLimit} onValue={(n) => set("creditLimit", n)} suffix="DT" />
        </Field>
        <div className="col-span-2 grid grid-cols-2 gap-3.5">
          <Checkbox checked={v.vatExempt} onChange={(c) => set("vatExempt", c)} label="Exonéré de TVA" hint="Suspension / exonération : TVA à 0 % sur ses documents" />
          <Checkbox checked={v.stampExempt} onChange={(c) => set("stampExempt", c)} label="Exonéré du timbre fiscal" />
        </div>
        {v.vatExempt && text("exemptionRef", "N° d'attestation d'exonération", { span: true })}
        <Field label="Notes" className="col-span-2">
          <Textarea rows={2} value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <div className="col-span-2"><Checkbox checked={v.isActive} onChange={(c) => set("isActive", c)} label="Actif" /></div>
      </fieldset>
    </Dialog>
  );
}
