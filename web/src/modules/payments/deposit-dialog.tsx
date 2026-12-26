import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { formatAmount } from "@app/shared";
import { api } from "@/lib/api";
import { useSave } from "@/lib/form";
import { todayISO } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, inputClass } from "@/components/ui/input";
import { invalidateMoney, usePaymentSettings } from "./api";

/** Creates a bordereau de remise for the chosen effects, then opens it for printing. */
export function DepositDialog({ ids, total, onClose, onSaved }: { ids: number[]; total: number; onClose: () => void; onSaved?: () => void }) {
  const qc = useQueryClient();
  const settings = usePaymentSettings();
  const [bank, setBank] = useState("");
  const [date, setDate] = useState(todayISO());
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (settings.data?.banks[0] && !bank) setBank(settings.data.banks[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.data]);
  const save = useSave(() => api.post<{ depositId: number }>("/payments/instruments", { ids, action: "deposit", date, bank: bank || null }), {
    form: { setErrors },
    success: "Bordereau de remise créé",
    onSuccess: (r) => {
      invalidateMoney(qc);
      window.open(`/payments/deposits/${r.depositId}/print`, "_blank");
      onSaved?.();
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Remise en banque"
      description={`${ids.length} effet(s) pour ${formatAmount(total)} DT`}
      onSubmit={() => save.mutate(undefined)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" icon={<Printer size={14} />} loading={save.isPending} onClick={() => save.mutate(undefined)} shortcut="mod+enter">Créer et imprimer le bordereau</Button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_160px] gap-3">
        <Field label="Banque (compte de remise)" error={errors.bank} required>
          <Input autoFocus value={bank} onChange={(e) => setBank(e.target.value)} list="deposit-banks" placeholder="ex. BIAT — agence Lac" />
          <datalist id="deposit-banks">{settings.data?.banks.map((b) => <option key={b} value={b} />)}</datalist>
        </Field>
        <Field label="Date de remise">
          <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
