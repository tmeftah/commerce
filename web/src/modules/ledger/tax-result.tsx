import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Plus, X } from "lucide-react";
import { computeTaxResult, formatAmount, TAX_LINES, TAX_REGIMES, type Carried, type TaxInput, type TaxLine, type TaxRegime, type TaxResult } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { cn } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { AmountInput } from "@/components/ui/input";
import { Button, Spinner } from "@/components/ui/button";
import { Checkbox, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { LEDGER, REFRESH, RIGHTS, useTaxResult, type TaxView } from "./api";

type Values = TaxInput & { before: Carried };
const signed = (n: number) => (n < 0 ? `(${formatAmount(-n)})` : formatAmount(n));

/** From the accounting result to what the tax is counted on. The books fill what they know, the user the rest. */
export function TaxResultTab({ year }: { year: string }) {
  const q = useTaxResult(year);
  if (loadFailed(q)) return <LoadError query={q} />;
  if (!q.data) return <div className="flex justify-center py-16"><Spinner /></div>;
  return <TaxForm key={year} year={year} view={q.data} />;
}

function TaxForm({ year, view }: { year: string; view: TaxView }) {
  const { can } = useAuth();
  const edit = can(RIGHTS.close);
  const f = useForm<Values>({ ...view.input, before: view.first ? view.facts.carried : { losses: [], depreciation: 0 } });
  const v = f.values;
  const facts = useMemo(() => (view.first ? { ...view.facts, carried: v.before } : view.facts), [view, v.before]);
  const r = useMemo(() => computeTaxResult(facts, v), [facts, v]);
  const save = useSave(() => api.put(`${LEDGER}/closing/years/${year}/tax-result`, { ...v, before: view.first ? v.before : undefined }), { form: f, invalidate: REFRESH, success: "Résultat fiscal enregistré", onSuccess: () => f.reset(v) });
  const [all, setAll] = useState(false);
  const shown = (l: TaxLine) => all || l.usual || r.amounts[l.id] !== 0;
  const hidden = TAX_LINES.filter((l) => !shown(l)).length;

  const facing: Record<string, string> = {
    ...(view.receptions > 0 && { gifts: `Publicité, missions et réceptions de l'année : ${formatAmount(view.receptions)} DT. Limite : ${formatAmount(Math.min(20_000_000, Math.round(view.facts.turnover / 100)))} DT.` }),
    ...(view.vehicles > 0 && { cars: `Carburant et vignettes de l'année, tous véhicules : ${formatAmount(view.vehicles)} DT.` }),
  };
  const lines = (...kinds: TaxLine["kind"][]) => TAX_LINES.filter((l) => kinds.includes(l.kind) && shown(l)).map((l) => {
    const proposed = facts.proposed[l.id];
    const typed = v.amounts[l.id];
    const hints = [l.hint, facing[l.id]].filter(Boolean).join(" ");
    return (
      <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_170px] items-start gap-6 border-b border-border/60 py-2">
        <div><div>{l.label}</div>{hints && <div className="text-[12px] text-fg-muted">{hints}</div>}
          {proposed != null && (typed == null ? <div className="text-[12px] text-fg-muted">D'après vos écritures.</div> : typed !== proposed && <div className="text-[12px] text-warn">D'après vos écritures : {formatAmount(proposed)}.{edit && <> <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => { const { [l.id]: _, ...rest } = v.amounts; f.set("amounts", rest); }}>Reprendre</button></>}</div>)}
          {l.id === "allowed" && (r.amounts.allowed ?? 0) > r.allowed && <div className="text-[12px] text-warn">Limité à la moitié du bénéfice : {formatAmount(r.allowed)}.</div>}
        </div>
        {edit ? <AmountInput aria-label={l.label} value={typed ?? proposed ?? null} onValue={(n) => f.set("amounts", { ...v.amounts, [l.id]: n ?? 0 })} /> : <span className="text-right tnum">{formatAmount(r.amounts[l.id] ?? 0)}</span>}
      </div>
    );
  });
  const carried = facts.carried;
  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)_340px] items-start gap-5 p-6">
      <section className="rounded-lg border border-border bg-panel px-5 py-4 text-[12.5px] shadow-soft">
        <Total label={`${facts.profit < 0 ? "Perte" : "Bénéfice"} avant impôt, d'après les livres`} n={facts.profit} />
        <h3 className="mt-5 text-[13px] font-semibold">À ajouter : le fisc ne l'accepte pas</h3>
        {lines("add")}
        <h3 className="mt-5 text-[13px] font-semibold">À retirer</h3>
        {lines("deduct", "provision")}
        <h3 className="mt-5 text-[13px] font-semibold">Pertes des années d'avant</h3>
        {view.first ? <Before value={v.before} year={year} edit={edit} onChange={(b) => f.set("before", b)} /> : <p className="py-2 text-fg-muted">{carried.losses.length || carried.depreciation ? <>{carried.losses.map((l) => `${l.year} : ${formatAmount(l.amount)} DT`).join(" · ")}{carried.depreciation > 0 && `${carried.losses.length ? " · " : ""}amortissements reportés : ${formatAmount(carried.depreciation)} DT`}. Repris du résultat fiscal de {Number(year) - 1}.</> : "Aucune à reprendre."}</p>}
        {(r.lossesUsed > 0 || r.depreciationUsed > 0) && <Total label="Déduit cette année" n={-(r.lossesUsed + r.depreciationUsed)} light />}
        {TAX_LINES.some((l) => l.kind === "exempt" && shown(l)) && <><h3 className="mt-5 text-[13px] font-semibold">Revenus non imposables</h3>{lines("exempt")}</>}
        {(hidden > 0 || all) && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAll(!all)}>{all ? "Masquer les lignes rares" : `Afficher ${hidden} lignes plus rares`}</Button>}
        <label className="mt-4 flex flex-col gap-1"><span className="text-[12px] text-fg-muted">Note pour votre expert-comptable</span><Textarea rows={2} disabled={!edit} value={v.note ?? ""} onChange={(e) => f.set("note", e.target.value || null)} /></label>
      </section>
      <aside className="sticky top-6 flex flex-col gap-4 rounded-lg border border-border bg-panel px-5 py-4 text-[12.5px] shadow-soft">
        <label className="flex flex-col gap-1"><span className="text-fg-muted">Régime</span>
          <Select value={v.regime} disabled={!edit} onChange={(e) => f.set("regime", e.target.value as TaxRegime)}>{Object.entries(TAX_REGIMES).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</Select>
        </label>
        <Checkbox checked={v.exempt} disabled={!edit} onChange={(on) => f.set("exempt", on)} label="Entreprise nouvelle : pas d'impôt minimum" />
        <TaxSummary r={r} />
        {v.regime === "individual" && <p className="text-fg-muted">Sans les autres revenus ni les déductions familiales : votre déclaration personnelle décide.</p>}
        {edit && <Button variant="primary" disabled={!f.dirty && view.saved} loading={save.isPending} onClick={() => save.mutate(undefined)}>Enregistrer le résultat fiscal</Button>}
        <p className="text-fg-muted">Ce calcul prépare votre déclaration annuelle. Faites-le valider, puis enregistrez l'impôt dans la <Link to={`/ledger/closing?tab=year&year=${year}`} className="text-fg underline underline-offset-2">clôture</Link>.</p>
      </aside>
    </div>
  );
}

const Total = ({ label, n, light }: { label: string; n: number; light?: boolean }) => <div className={cn("flex items-baseline justify-between gap-6 py-1.5", !light && "text-[13.5px] font-semibold")}><span>{label}</span><span className="tnum">{signed(n)}</span></div>;

function TaxSummary({ r }: { r: TaxResult }) {
  return (
    <div className="border-y border-border py-2">
      {r.loss > 0 ? <Total label="Déficit de l'année" n={r.loss} /> : <Total label="Résultat imposable" n={r.taxable} />}
      <Total light label={r.minimum ? "Impôt minimum" : "Impôt"} n={r.tax} />
      <Total light label="Contribution sociale de solidarité" n={r.solidarity} />
      <Total label="À payer pour l'année" n={r.total} />
      {(r.next.losses.length > 0 || r.next.depreciation > 0) && <p className="pt-1 text-[12px] text-fg-muted">Pour l'an prochain : {[...r.next.losses.map((l) => `déficit ${l.year}, ${formatAmount(l.amount)} DT`), ...(r.next.depreciation > 0 ? [`amortissements, ${formatAmount(r.next.depreciation)} DT`] : [])].join(" ; ")}.</p>}
    </div>
  );
}

/** What the years kept elsewhere left to deduct. */
function Before({ value, year, edit, onChange }: { value: Carried; year: string; edit: boolean; onChange: (b: Carried) => void }) {
  const years = [1, 2, 3, 4, 5].map((n) => String(Number(year) - n));
  const change = (i: number, x: Partial<Carried["losses"][number]>) => onChange({ ...value, losses: value.losses.map((l, n) => (n === i ? { ...l, ...x } : l)) });
  const free = years.find((y) => !value.losses.some((l) => l.year === y));
  return (
    <fieldset disabled={!edit} className="flex flex-col gap-2 py-2">
      <p className="text-fg-muted">Copiez-les de la dernière déclaration annuelle. Un déficit se déduit pendant cinq ans, les amortissements reportés sans limite.</p>
      {value.losses.map((l, i) => (
        <div key={i} className="flex items-center gap-2">
          <span>Déficit de</span>
          <div className="w-[96px]"><Select aria-label={`Année du déficit ${i + 1}`} value={l.year} disabled={!edit} onChange={(e) => change(i, { year: e.target.value })}>{years.filter((y) => y === l.year || !value.losses.some((x) => x.year === y)).map((y) => <option key={y} value={y}>{y}</option>)}</Select></div>
          <div className="w-[150px]"><AmountInput aria-label={`Déficit de ${l.year}`} value={l.amount || null} onValue={(n) => change(i, { amount: n ?? 0 })} /></div>
          {edit && <Button size="icon" variant="ghost" aria-label={`Retirer le déficit de ${l.year}`} onClick={() => onChange({ ...value, losses: value.losses.filter((_, n) => n !== i) })}><X size={14} /></Button>}
        </div>
      ))}
      {edit && free && <Button size="sm" variant="ghost" className="self-start" icon={<Plus size={13} />} onClick={() => onChange({ ...value, losses: [...value.losses, { year: free, amount: 0 }] })}>Ajouter un déficit</Button>}
      <div className="grid grid-cols-[minmax(0,1fr)_170px] items-center gap-6"><span>Amortissements reportés</span><AmountInput aria-label="Amortissements reportés" value={value.depreciation || null} onValue={(n) => onChange({ ...value, depreciation: n ?? 0 })} /></div>
    </fieldset>
  );
}

/** On paper, line by line in the order of the official table. */
export function PrintTaxResult({ view }: { view: TaxView }) {
  const r = view.result;
  const rows: [string, number, boolean?][] = [
    ["Résultat comptable avant impôt", view.facts.profit, true],
    ...TAX_LINES.filter((l) => l.kind === "add" && r.amounts[l.id]).map((l): [string, number] => [`+ ${l.label}`, r.amounts[l.id]!]),
    ["Total des réintégrations", r.added, true],
    ...TAX_LINES.filter((l) => l.kind === "deduct" && r.amounts[l.id]).map((l): [string, number] => [`− ${l.label}`, r.amounts[l.id]!]),
    ["Total des déductions", r.deducted, true],
    ["Résultat fiscal avant provisions", r.beforeProvisions, true],
    ["− Provisions admises", r.allowed], ["− Déficits des années antérieures", r.lossesUsed], ["− Amortissements reportés", r.depreciationUsed], ["− Revenus non imposables", r.exempted],
    r.loss > 0 ? ["Déficit de l'exercice, hors amortissements", r.loss, true] : ["Résultat imposable", r.taxable, true],
    [r.minimum ? "Impôt minimum" : "Impôt", r.tax], ["Contribution sociale de solidarité", r.solidarity], ["Total dû pour l'exercice", r.total, true],
  ];
  return <table className="w-full text-[10.5px]"><tbody>{rows.map(([label, n, bold]) => <tr key={label} className={bold ? "font-semibold" : undefined}><td className="border-b border-neutral-200 py-[3px]">{label}</td><td className="border-b border-neutral-200 py-[3px] text-right tnum">{signed(n)}</td></tr>)}</tbody></table>;
}
