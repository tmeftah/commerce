import { useState, type ReactNode } from "react";
import { formatAmount, periodLabel, type DeclarationInBooks } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { formatDate, todayISO } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import type { SlotProps } from "../slots";
import { LEDGER, REFRESH, RIGHTS, type Entry } from "./api";
import { EntryDialog } from "./entry";
import { TreasurySelect } from "./ui";

/**
 * Payment of a filed declaration, wherever the declaration is shown: said and done in place.
 * `compact`: one line, for a list.
 */
export function DeclarationPayment({ period, books, compact }: SlotProps["declaration.payment"]) {
  const [paying, setPaying] = useState(false);
  const { can } = useAuth();
  const may = can(RIGHTS.edit);
  const dialog = paying && <PayDeclarationDialog period={period} onClose={() => setPaying(false)} />;
  if (compact) {
    return (
      // the row opens the declaration: not from here
      <span className="inline-flex items-center" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        {books.left > 0 ? (may ? <Button size="sm" onClick={() => setPaying(true)}>{payLabel(books)}</Button> : <span className="text-warn">{books.payment ? "Reste à payer" : "À payer"}</span>)
          : books.payment ? <span className="tnum text-fg-muted">Payée le {formatDate(books.payment.date)}</span> : <span className="text-fg-subtle">Rien à payer</span>}
        {dialog}
      </span>
    );
  }
  return <>{<Details period={period} books={books} may={may} pay={() => setPaying(true)} />}{dialog}</>;
}

/** Filed again for more: only the rest is paid. */
const payLabel = (b: DeclarationInBooks) => (b.payment ? `Payer le reste : ${formatAmount(b.left)}` : "Enregistrer le paiement");

function Details({ period, books, may, pay }: { period: string; books: DeclarationInBooks; may: boolean; pay: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [entry, setEntry] = useState<number | null>(null);
  const show = useSave((which: "entry" | "payment") => api.get<Record<"entry" | "payment", number | null>>(`${LEDGER}/declarations/${period}`).then((r) => r[which]), { onSuccess: (id) => setEntry(id) });
  const remove = useSave(() => api.del(`${LEDGER}/declarations/${period}/pay`), { once: true, invalidate: REFRESH, success: "Paiement retiré" });
  const p = books.payment;
  const link = (label: string, onClick: () => void) => <button type="button" className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg" onClick={onClick}>{label}</button>;
  return (
    <div className="mt-3 border-t border-border/70 pt-3 text-[12.5px]">
      {p && <p>{books.left > 0 ? "Déjà payé" : "Payée"} le <span className="tnum">{formatDate(p.date)}</span> : <span className="tnum">{formatAmount(p.amount)}</span> DT, {p.account}.</p>}
      {books.left > 0 ? (
        <div className={`flex items-center justify-between gap-3 ${p ? "mt-1.5" : ""}`}>
          {p ? <span className="text-warn">Le montant déclaré est maintenant de {formatAmount(books.amount)} DT.</span> : <span className="text-fg-muted">Le paiement n'est pas encore dans la comptabilité.</span>}
          {may && <Button size="sm" variant="primary" onClick={pay}>{payLabel(books)}</Button>}
        </div>
      ) : !p && <p className="text-fg-muted">Rien à payer pour ce mois.</p>}
      {p && p.amount > books.amount && <p className="mt-1 text-warn">Le montant déclaré est maintenant de {formatAmount(books.amount)} DT : vous avez payé {formatAmount(p.amount - books.amount)} DT de trop.</p>}
      {can(RIGHTS.view) && (
        <div className="mt-1.5 flex flex-wrap gap-x-3 text-[12px]">
          {link("Voir l'écriture", () => show.mutate("entry"))}
          {p && link("Voir le paiement", () => show.mutate("payment"))}
          {p && may && link("Retirer le paiement", async () => {
            if (await confirm({ title: "Retirer ce paiement ?", message: "Son écriture disparaît. Vous pourrez l'enregistrer de nouveau, avec la bonne date ou le bon compte.", danger: true, confirmLabel: "Retirer" })) remove.mutate(undefined);
          })}
        </div>
      )}
      {entry != null && <EntryDialog id={entry} onClose={() => setEntry(null)} />}
    </div>
  );
}

export function PayDeclarationDialog({ period, onClose }: { period: string; onClose: () => void }) {
  const f = useForm<{ date: string; account: string | null }>({ date: todayISO(), account: null });
  const save = useSave(() => api.post<Entry>(`${LEDGER}/declarations/${period}/pay`, f.values), { form: f, invalidate: REFRESH, success: "Paiement enregistré", onSuccess: onClose });
  const submit = () => (f.values.account ? save.mutate(undefined) : f.setErrors({ account: "Requis." }));
  const field = (label: string, key: "date" | "account", control: ReactNode) => <Field label={label} error={f.errors[key]} required>{control}</Field>;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Paiement de la déclaration de ${periodLabel(period)}`} onSubmit={submit}
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        {field("Payée le", "date", <DateInput autoFocus value={f.values.date} onValue={(d) => f.set("date", d)} />)}
        {field("Payée avec", "account", <TreasurySelect value={f.values.account} invalid={!!f.errors.account} onChange={(a) => f.set("account", a)} />)}
      </div>
    </Dialog>
  );
}
