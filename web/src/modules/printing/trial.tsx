import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { samplePrintData, type PrintKind } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { Select } from "@/components/ui/select";
import { activeModules } from "../registry";

const EXAMPLE = "exemple", LONG = "long";

/** The document a template is tried on: an example, or one of the user's own. */
export function useTrial(kind: PrintKind) {
  const { me, can } = useAuth();
  const company = useMemo(() => me?.company ?? {}, [me?.company]);
  const source = activeModules(me).flatMap((m) => m.prints ?? []).find((p) => p.kind === kind && can(p.perm));
  const recent = useQuery({ queryKey: ["print-recent", kind], queryFn: () => source!.recent(), enabled: !!source });
  const [picked, setPicked] = useState({ kind, on: EXAMPLE });
  // a document of another kind can't be used for this one
  const on = picked.kind === kind ? picked.on : EXAMPLE;
  const own = on !== EXAMPLE && on !== LONG;
  const real = useQuery({ queryKey: ["print-try", kind, on], queryFn: () => source!.load(on, company), enabled: !!source && own });
  const data = useMemo(() => (real.data && own ? real.data : samplePrintData(kind, company, on === LONG ? 60 : undefined)), [kind, company, on, own, real.data]);
  return { data, real, on, setOn: (x: string) => setPicked({ kind, on: x }), recent: recent.data ?? [] };
}

export function TrialSelect({ trial, onDone, className }: { trial: ReturnType<typeof useTrial>; onDone?: () => void; className?: string }) {
  return (
    <label className="flex min-w-0 items-center gap-2 text-[12px] text-fg-muted">
      <span className="shrink-0">Essai avec</span>
      <Select className={className} value={trial.on} onChange={(e) => { trial.setOn(e.target.value); onDone?.(); }}>
        <option value={EXAMPLE}>Un exemple</option>
        <option value={LONG}>Un exemple de 60 lignes</option>
        {!!trial.recent.length && <optgroup label="Vos documents">{trial.recent.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</optgroup>}
      </Select>
    </label>
  );
}
