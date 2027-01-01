import { useMemo, useState } from "react";
import { buildOperation, cnssOf, expenseVat, EXPENSES, formatAmount, formatRate, LOW_VALUE_ASSET, OPERATIONS, operationDef, splitRates, vatRateOf, vatWithin, type OperationField, type OperationId, type OperationInput } from "@app/shared";
import { api } from "@/lib/api";
import { useForm, useSave } from "@/lib/form";
import { todayISO } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog } from "@/components/ui/dialog";
import { AmountInput, Field, Input } from "@/components/ui/input";
import { LEDGER, REFRESH, type Entry, type LedgerSettings } from "./api";
import { Select } from "@/components/ui/select";
import { EntryLines, TreasurySelect } from "./ui";

const VAT_BP = 1900;

/** Says what happened in everyday words; the entry is written below as it is typed. */
export function OperationDialog({ id, initial, settings, onClose }: { id: OperationId; initial?: Partial<OperationInput>; settings: LedgerSettings; onClose: () => void }) {
  const def = operationDef(id)!;
  const f = useForm<OperationInput>({ date: todayISO(), ...initial });
  const v = f.values;
  /** Typed by hand: no longer worked out. */
  const [own, setOwn] = useState<Set<string>>(() => new Set(Object.keys(initial ?? {})));
  const split = useMemo(() => (settings.vatFrom ? { from: settings.vatFrom, accounts: settings.vatAccounts } : null), [settings]);
  const built = useMemo(() => buildOperation(id, v, settings.accounts, split), [id, v, settings, split]);
  const save = useSave(() => api.post<Entry>(`${LEDGER}/operations/${id}`, v), { form: f, invalidate: REFRESH, success: (e) => `Écriture enregistrée : ${e.label}`, onSuccess: onClose });

  const set = (key: string, value: string | number | null) => {
    f.set(key, value);
    setOwn((o) => new Set(o).add(key));
    if (id === "salaries" && key === "gross") {
      const c = cnssOf(Number(value ?? 0));
      if (!own.has("cnssEmployee")) f.set("cnssEmployee", c.employee);
      if (!own.has("cnssEmployer")) f.set("cnssEmployer", c.employer);
    }
  };
  const submit = () => {
    if (built.error) return f.setErrors({ [built.error.field]: built.error.message });
    save.mutate(undefined);
  };

  // the kind may already be chosen: then the amount comes first
  const [first] = useState(() => Math.max(0, def.fields.findIndex((x) => v[x.key] == null)));
  const control = (x: OperationField, i: number) => {
    const value = v[x.key];
    const invalid = !!f.errors[x.key];
    if (x.type === "kind") return <Combobox autoFocus={i === first} value={(value as string) ?? null} invalid={invalid} allowClear={false} onChange={(k) => set(x.key, k)} options={(x.options ?? []).map((o) => ({ value: o.id, label: o.label }))} />;
    if (x.type === "treasury") return <TreasurySelect value={value as string} invalid={invalid} empty={x.optional ? "Pas encore payé" : undefined} onChange={(k) => set(x.key, k)} />;
    if (x.type === "text") return <Input value={(value as string) ?? ""} invalid={invalid} onChange={(e) => set(x.key, e.target.value)} />;
    return <AmountInput autoFocus={i === first} value={value as number} invalid={invalid} suffix="DT" onValue={(n) => set(x.key, n)} />;
  };
  const amount = Number(v.amount ?? 0);
  const expense = id === "expense" ? EXPENSES.find((e) => e.id === v.kind) : undefined;
  const mixed = !!expense && "mixed" in expense;
  const usual = id === "expense" ? expenseVat(expense, v.date) : VAT_BP;
  const hint = (x: OperationField) => {
    if (x.type === "vat" && mixed) return "Recopiez la TVA écrite sur la facture : elle a plusieurs taux et une part sans TVA.";
    if (x.type !== "vat" || !amount || !usual || v.vat) return x.hint;
    return <>{x.hint} <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => set("vat", vatWithin(amount, usual))}>Compter {formatRate(usual)} : {formatAmount(vatWithin(amount, usual))}</button></>;
  };
  const vat = Number(v.vat ?? 0);
  const rates = split && vat > 0 ? splitRates(split) : null;
  const found = rates && vatRateOf(amount - vat, vat, rates);
  const small = id === "asset" && amount > 0 && amount - Number(v.vat ?? 0) < LOW_VALUE_ASSET;

  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title={def.label} dirty={f.dirty} description={def.hint} onSubmit={submit} className="w-[min(620px,calc(100vw-32px))]"
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        {def.fields.map((x, i) => (
          <Field key={x.key} label={x.label} hint={hint(x)} error={f.errors[x.key]} required={!x.optional} className={x.type === "kind" ? "col-span-2" : undefined}>{control(x, i)}</Field>
        ))}
        {rates && (
          <Field label="Taux de la TVA" hint={v.vatBp != null ? undefined : found ? "Trouvé d'après les montants." : "Aucun taux ne correspond aux montants."}>
            <Select value={String(v.vatBp ?? found ?? 0)} onChange={(e) => f.set("vatBp", Number(e.target.value))}>
              {rates.map((r) => <option key={r} value={r}>{formatRate(r)}</option>)}
              <option value={0}>Plusieurs taux, ou autre</option>
            </Select>
          </Field>
        )}
        <Field label="Date" error={f.errors.date} required><DateInput value={v.date} onValue={(d) => f.set("date", d)} /></Field>
        <Field label="N° de pièce" hint="Facture, bordereau, fiche de paie…"><Input value={v.piece ?? ""} onChange={(e) => f.set("piece", e.target.value)} /></Field>
      </div>
      {small && <p className="mt-3 text-[12.5px] text-warn">Moins de {formatAmount(LOW_VALUE_ASSET)} DT hors taxes : « Une dépense » suffit, sans amortissement.</p>}
      <div className="mt-4 rounded-md border border-border bg-subtle/50 p-3">
        {built.entry ? <><p className="mb-2.5 text-[12.5px]">{built.says}</p><EntryLines lines={built.entry.lines} /></> : <p className="text-[12.5px] text-fg-muted">L'écriture s'affichera ici : vous n'avez pas à connaître les comptes.</p>}
      </div>
    </Dialog>
  );
}

export const OPERATION_GROUPS = [...new Set(OPERATIONS.map((o) => o.group))].map((group) => ({ group, items: OPERATIONS.filter((o) => o.group === group) }));
