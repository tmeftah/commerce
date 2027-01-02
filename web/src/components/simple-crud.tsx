import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api, type Paged } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { DataTable, type Column } from "./data-table";
import { LoadError, loadFailed } from "./load-error";
import { Button } from "./ui/button";
import { Dialog, useConfirm } from "./ui/dialog";
import { AmountInput, Checkbox, Field, Input, IntInput, RateInput } from "./ui/input";
import { Select } from "./ui/select";
import { EmptyState } from "./ui/misc";

export type FieldDef<T> =
  | { key: keyof T & string; label: string; type: "text"; required?: boolean; span?: 1 | 2; hint?: string; upper?: boolean }
  | { key: keyof T & string; label: string; type: "int" | "amount" | "rate"; span?: 1 | 2; hint?: string; suffix?: string; allowNegative?: boolean }
  | { key: keyof T & string; label: string; type: "checkbox"; span?: 1 | 2; hint?: string }
  | { key: keyof T & string; label: string; type: "select"; options: { value: string | number; label: string }[]; nullable?: boolean; span?: 1 | 2; hint?: string; numeric?: boolean }
  | { key: keyof T & string; label: string; type: "custom"; render: (value: any, set: (v: any) => void, all: T) => ReactNode; span?: 1 | 2 };

/**
 * Generic table + dialog editor for small reference tables (units, brands, tax rates…).
 * n = new, Enter = edit, ⌘↵ = save.
 */
export function SimpleCrud<T extends { id: number }>({
  path,
  columns,
  fields,
  empty,
  title,
  invalidate = [],
  hotkeysEnabled = true,
  transform,
}: {
  path: string;
  columns: Column<T>[];
  fields: FieldDef<T>[];
  empty: Omit<T, "id">;
  title: string;
  invalidate?: string[][];
  hotkeysEnabled?: boolean;
  transform?: (v: any) => any;
}) {
  const confirm = useConfirm();
  const list = useQuery({ queryKey: [path], queryFn: () => api.get<Paged<T>>(path, { pageSize: 500 }) });
  const [editing, setEditing] = useState<T | "new" | null>(null);
  useHotkey("n", () => setEditing("new"), { enabled: hotkeysEnabled && !editing });

  const form = useForm<any>(empty);
  useEffect(() => {
    if (editing) form.reset(editing === "new" ? { ...empty } : { ...editing });
    else form.release();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const allInvalidate = [[path], ["/products/options"], ...invalidate];
  const save = useSave((b: any) => (editing && editing !== "new" ? api.put(`${path}/${editing.id}`, b) : api.post(path, b)), {
    form,
    invalidate: allInvalidate,
    success: "Enregistré",
    onSuccess: () => setEditing(null),
  });
  const remove = useSave((id: number) => api.del(`${path}/${id}`), { invalidate: allInvalidate, success: "Supprimé", onSuccess: () => setEditing(null) });
  const submit = () => save.mutate(transform ? transform(form.values) : form.values);

  return (
    <>
      <div className="flex items-center justify-between px-6 py-3">
        <span className="text-[12px] text-fg-muted">{list.data && `${list.data.total} élément${list.data.total > 1 ? "s" : ""}`}</span>
        <Button size="sm" variant="primary" onClick={() => setEditing("new")} shortcut="n">Ajouter</Button>
      </div>
      <DataTable
        rows={list.data?.items ?? []}
        columns={columns}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        onOpen={(r) => setEditing(r)}
        hotkeysEnabled={hotkeysEnabled && !editing}
        dense
        tableId={path.slice(1).replaceAll("/", ".")}
        empty={loadFailed(list) ? <LoadError query={list} /> : <EmptyState title="Aucun élément">Appuyez sur n pour en ajouter.</EmptyState>}
      />
      {editing && (
        <Dialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          title={editing === "new" ? `Ajouter — ${title}` : `Modifier — ${title}`}
          onSubmit={submit}
          footer={
            <>
              {editing !== "new" && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  icon={<Trash2 size={14} />}
                  onClick={async () => (await confirm({ title: "Supprimer cet élément ?", danger: true, confirmLabel: "Supprimer" })) && remove.mutate(editing.id)}
                >
                  Supprimer
                </Button>
              )}
              <Button variant="ghost" onClick={() => setEditing(null)}>Annuler</Button>
              <Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3.5">
            {fields.map((f, i) => {
              const val = form.values[f.key];
              const setV = (x: unknown) => form.set(f.key, x);
              const err = form.errors[f.key];
              const span = f.span === 2 || f.type === "custom" ? "col-span-2" : undefined;
              if (f.type === "checkbox") return <div key={f.key} className={span ?? "col-span-2"}><Checkbox checked={!!val} onChange={setV} label={f.label} hint={f.hint} /></div>;
              if (f.type === "custom") return <div key={f.key} className="col-span-2">{f.render(val, setV, form.values)}</div>;
              return (
                <Field key={f.key} label={f.label} error={err} hint={"hint" in f ? f.hint : undefined} required={"required" in f && f.required} className={span}>
                  {f.type === "text" && <Input autoFocus={i === 0} value={val ?? ""} onChange={(e) => setV(f.upper ? e.target.value.toUpperCase() : e.target.value)} invalid={!!err} />}
                  {f.type === "int" && <IntInput autoFocus={i === 0} value={val} onValue={setV} suffix={f.suffix} invalid={!!err} />}
                  {f.type === "amount" && <AmountInput autoFocus={i === 0} value={val} onValue={setV} invalid={!!err} />}
                  {f.type === "rate" && <RateInput autoFocus={i === 0} value={val} onValue={setV} suffix="%" invalid={!!err} />}
                  {f.type === "select" && (
                    <Select value={val ?? ""} onChange={(e) => setV(e.target.value === "" ? null : f.numeric ? Number(e.target.value) : e.target.value)} invalid={!!err}>
                      {f.nullable && <option value="">—</option>}
                      {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </Select>
                  )}
                </Field>
              );
            })}
          </div>
        </Dialog>
      )}
    </>
  );
}
