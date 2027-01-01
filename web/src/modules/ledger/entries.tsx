import { useState } from "react";
import { useSearchParams } from "react-router";
import { NotebookPen } from "lucide-react";
import { formatAmount } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import type { Column } from "@/components/data-table";
import { ListPage, useServerList } from "@/components/list-page";
import { Badge } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { ENTRIES, RIGHTS, type EntryRow } from "./api";
import { EntryDialog } from "./entry";
import { ExportButtons, PeriodPicker, Started, useJournals, usePeriod } from "./ui";

const codes = (s: string | null) => <span className="block max-w-[150px] truncate font-mono text-[12px] text-fg-muted" title={s ?? undefined}>{(s ?? "").split(",").join(" ")}</span>;
const columnsOf = (journal: (code: string) => string): Column<EntryRow>[] => [
  { key: "date", header: "Date", width: "96px", cell: (e) => <span className="tnum text-fg-muted">{formatDate(e.date)}</span> },
  { key: "journal", header: "Journal", width: "76px", cell: (e) => <span title={journal(e.journal)} className="font-mono text-[12px] text-fg-muted">{e.journal}</span> },
  { key: "number", header: "N°", width: "118px", cell: (e) => (e.number ? <span className="font-mono text-[12px]">{e.number}</span> : <span className="text-fg-subtle">—</span>) },
  { key: "label", header: "Libellé", cell: (e) => <span className="flex min-w-[200px] items-center gap-2 font-medium"><span>{e.label}</span>{e.review && <Badge tone="warn">À confirmer</Badge>}{!e.automatic && <Badge>Saisie</Badge>}</span> },
  { key: "debits", header: "Débit sur", width: "150px", cell: (e) => codes(e.debits) },
  { key: "credits", header: "Crédit sur", width: "150px", cell: (e) => codes(e.credits) },
  { key: "amount", header: "Montant", width: "130px", align: "right", cell: (e) => formatAmount(e.amount) },
];

export const EntriesPage = () => <Started title="Écritures">{(s) => <Entries start={s.startedOn} />}</Started>;

function Entries({ start }: { start: string }) {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const journals = useJournals();
  const columns = columnsOf(journals.label);
  const period = usePeriod(true);
  const get = (k: string) => params.get(k) ?? "";
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };
  const list = useServerList<EntryRow>(ENTRIES, { from: period.from, to: period.to, journal: get("journal"), origin: get("origin"), review: get("review"), account: get("account") });
  const [creating, setCreating] = useState(false);
  const opened = Number(get("entry")) || null;
  const show = get("review") ? "review" : get("origin");
  return (
    <>
      <ListPage
        title="Écritures" subtitle="Tout ce qui est inscrit dans les livres" list={list} columns={columns} rowKey={(e) => e.id} tableId="ledger.entries"
        onOpen={(e) => set({ entry: String(e.id) })} onCreate={can(RIGHTS.edit) ? () => setCreating(true) : undefined} createLabel="Écriture libre"
        searchPlaceholder="Libellé, pièce, compte ou montant…" emptyIcon={<NotebookPen size={18} />} emptyText={show === "review" ? "Aucune écriture à confirmer" : "Aucune écriture"}
        actions={period.from ? <ExportButtons from={period.from} to={period.to} /> : undefined}
        filters={
          <div className="flex items-center gap-1.5">
            <PeriodPicker period={period} start={start} all />
            <Select value={get("journal")} aria-label="Journal" className="w-[170px]" onChange={(e) => set({ journal: e.target.value })}>
              <option value="">Tous les journaux</option>
              {journals.all.map((j) => <option key={j.code} value={j.code}>{j.label}</option>)}
            </Select>
            <Select value={show} aria-label="Origine" className="w-[170px]" onChange={(e) => set({ review: e.target.value === "review" ? "1" : "", origin: e.target.value === "review" ? "" : e.target.value })}>
              <option value="">Toutes les origines</option>
              <option value="review">À confirmer</option>
              <option value="auto">Automatiques</option>
              <option value="typed">Saisies ici</option>
            </Select>
          </div>
        }
      />
      {opened && <EntryDialog key={opened} id={opened} onClose={() => set({ entry: "" })} />}
      {creating && <EntryDialog id="new" onClose={() => setCreating(false)} />}
    </>
  );
}
