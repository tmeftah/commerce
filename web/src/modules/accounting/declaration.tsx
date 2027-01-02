import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Info, Lock, Plus, Printer, TriangleAlert, X } from "lucide-react";
import { computeDeclaration, formatAmount, periodLabel, shiftPeriod, type BaseAndVat, type DeclarationInputs, type TypedInBooks } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { DateInput } from "@/components/ui/date-input";
import { AmountInput, Field, Input, Textarea } from "@/components/ui/input";
import { Badge, Card, DescList, EmptyState, PageHeader } from "@/components/ui/misc";
import { capital, DECLARATIONS, useDeclaration, type DeclarationView, type TaxCheck } from "./api";
import { Slot } from "../slots";
import { DeclarationSheet, Information } from "./sheet";

const isPeriod = (p: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(p);

export function DeclarationPage() {
  const { period = "" } = useParams();
  // one editor per month: nothing typed for a month can end up in another
  return isPeriod(period) ? <Editor key={period} period={period} /> : <EmptyState title="Période introuvable" />;
}

function Editor({ period }: { period: string }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const confirm = useConfirm();
  const back = useBack(DECLARATIONS);
  const q = useDeclaration(period);
  const form = useForm<DeclarationInputs | null>(null);
  /** Version the form was filled from: a refresh in the background must not hide someone else's changes. */
  const [version, setVersion] = useState<string | null>(null);
  const [filing, setFiling] = useState(false);

  const load = (d: DeclarationView) => {
    form.reset(d.inputs);
    setVersion(d.updatedAt);
  };
  useEffect(() => {
    if (q.data && !form.unsaved()) load(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const reload = async () => {
    const r = await q.refetch();
    if (r.data) load(r.data);
  };

  const save = useSave((inputs: DeclarationInputs) => api.put<DeclarationView>(`${DECLARATIONS}/${period}`, { inputs, updatedAt: version }), {
    form, invalidate: [[DECLARATIONS]], success: "Déclaration enregistrée", onStale: reload,
    onSuccess: (d, edited) => {
      setVersion(d.updatedAt);
      if (!edited) load(d);
    },
  });
  const reopen = useSave((reason: string) => api.post<DeclarationView>(`${DECLARATIONS}/${period}/reopen`, { reason }), { once: true, invalidate: [[DECLARATIONS], ["/core/settings/closing"]], success: "Déclaration rouverte" });

  const d = q.data;
  const v = form.values;
  const filed = d?.status === "filed";
  const editable = !!d && !filed && can("accounting.declaration.edit");
  const blocked = d?.checks.find((c) => c.level === "block");
  const mayFile = !!d && !filed && !blocked && can("accounting.declaration.file");
  const go = (n: number) => navigate(`${DECLARATIONS}/${shiftPeriod(period, n)}`);
  const hasNext = shiftPeriod(period, 1) <= todayISO().slice(0, 7);
  const print = () => window.open(`${DECLARATIONS}/${period}/print`, "_blank");
  const startFiling = async () => {
    if (form.dirty && v) {
      try {
        await save.mutateAsync(v);
      } catch {
        return; // the reason is already on screen
      }
    }
    setFiling(true);
  };
  const askReopen = async () => {
    const reason = await confirm({
      title: `Rouvrir la déclaration de ${periodLabel(period)} ?`, danger: true, confirmLabel: "Rouvrir",
      message: "Le mois est rouvert : ses factures et règlements peuvent de nouveau changer. Si des montants changent, une déclaration rectificative est à déposer.",
      prompt: { label: "Motif", required: true },
    });
    if (reason) reopen.mutate(reason);
  };

  useHotkey("escape", back);
  useHotkey("mod+p", print, { inInputs: true });
  useHotkey(["mod+s", "mod+enter"], () => v && save.mutate(v), { inInputs: true, enabled: editable && form.dirty });
  useHotkey("mod+shift+enter", () => void startFiling(), { inInputs: true, enabled: mayFile });
  useHotkey("pageup", () => go(-1));
  useHotkey("pagedown", () => go(1), { enabled: hasNext });

  if (loadFailed(q)) return <LoadError query={q} notFound="Période introuvable" />;
  if (!d || !v) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;

  // same calculation as the server, on what is being typed
  const shown = filed ? d.declaration : computeDeclaration(d.figures, v, d.settings, d.previousCredit);
  const set: SetInput = (k, x) => {
    form.setValues((f) => ({ ...f!, [k]: x }));
    form.setErrors({});
  };
  const late = !filed && d.deadline < todayISO();

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={back} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            {capital(periodLabel(period))}
            {!d.earlier && <Badge tone={filed ? "ok" : late ? "danger" : "neutral"}>{filed ? "Déposée" : blocked ? "En cours" : late ? "Non déposée" : "À déposer"}</Badge>}
            {d.reopened > 0 && !filed && <Badge tone="warn">Rectificative</Badge>}
          </span>
        }
        subtitle={filed ? `Déposée le ${formatDate(d.filedOn)}${d.filedByName ? ` par ${d.filedByName}` : ""}${d.reference ? ` · n° ${d.reference}` : ""}` : d.earlier ? `Déposée le ${formatDate(d.earlier.filedOn)}, puis rouverte : à déposer de nouveau` : `À déposer avant le ${formatDate(d.deadline)}`}
        actions={
          <>
            <Button size="icon" variant="ghost" onClick={() => go(-1)} title="Mois précédent (PgUp)" aria-label="Mois précédent"><ChevronLeft size={15} /></Button>
            <Button size="icon" variant="ghost" onClick={() => go(1)} disabled={!hasNext} title="Mois suivant (PgDn)" aria-label="Mois suivant"><ChevronRight size={15} /></Button>
            <Button variant="ghost" icon={<Printer size={14} />} onClick={print} shortcut="mod+p">Imprimer</Button>
            {editable && <Button disabled={!form.dirty} loading={save.isPending} onClick={() => save.mutate(v)} shortcut="mod+s">Enregistrer</Button>}
            {filed && can("accounting.declaration.reopen") && <Button variant="danger" loading={reopen.isPending} onClick={askReopen}>Rouvrir</Button>}
            {!filed && can("accounting.declaration.file") && (
              <Button variant="primary" icon={<Lock size={13} />} disabled={!mayFile} title={blocked?.title} onClick={() => void startFiling()} shortcut="mod+shift+enter">Marquer déposée</Button>
            )}
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)_380px] items-start gap-4 px-6 py-5">
          <div className="flex flex-col gap-4">
            {d.drift.length > 0 && <Drift d={d} />}
            <Card title="Déclaration" bodyClassName="p-0"><DeclarationSheet d={shown} period={period} /></Card>
            <Card title="Pour information">
              <div className="grid gap-y-2 text-[12.5px]">
                <Information d={shown} wrap={(label, value) => <div key={label} className="flex justify-between"><span className="text-fg-muted">{label}</span><span className="tnum">{value}</span></div>} />
              </div>
            </Card>
          </div>
          <div className="flex flex-col gap-4">
            <Card title="À payer">
              <div className="text-[24px] font-semibold tracking-[-0.03em] tnum">{formatAmount(shown.total)} <span className="text-[13px] font-normal text-fg-muted">DT</span></div>
              <DescList className="mt-3" items={[
                { label: "Déjà déclaré", value: <span className="tnum">{formatAmount(d.earlier?.total)}</span>, hidden: !d.earlier },
                { label: "Reste à payer", value: <span className="font-medium tnum">{formatAmount(Math.max(0, shown.total - (d.earlier?.total ?? 0)))}</span>, hidden: !d.earlier },
                { label: "TVA à payer", value: <span className="tnum">{formatAmount(shown.vat.due)}</span> },
                { label: "Crédit de TVA", value: <span className="tnum">{formatAmount(shown.vat.credit)}</span>, hidden: !shown.vat.credit },
                { label: "Pénalité estimée", value: <span className="tnum text-danger">{formatAmount(d.penalty)}</span>, hidden: !d.penalty },
              ]} />
              {d.penalty > 0 && <p className="mt-2 text-[11.5px] text-fg-subtle">1,25 % par mois de retard, plus 3 % après 60 jours. En sus du total ; l'administration fixe le montant.</p>}
              {d.books && <Slot name="declaration.payment" period={period} books={d.books} />}
            </Card>
            {!filed && <Checks checks={d.checks} />}
            <Inputs v={v} previousCredit={d.previousCredit} provisional={d.previousProvisional} typed={filed ? null : d.typedInBooks} editable={editable} errors={form.errors} set={set} />
          </div>
        </div>
      </div>
      {filing && <FileDialog d={d} onClose={() => setFiling(false)} onStale={reload} />}
    </div>
  );
}

function Checks({ checks }: { checks: TaxCheck[] }) {
  const mayOpen = useMayOpen();
  return (
    <Card title="Contrôles avant dépôt" bodyClassName="p-0">
      {!checks.length && <p className="p-4 text-[12.5px] text-fg-muted">Rien à signaler.</p>}
      {checks.map((c) => (
        <div key={c.title} className="flex gap-2.5 border-b border-border/60 px-4 py-3 last:border-0">
          {c.level === "info" ? <Info size={14} className="mt-0.5 shrink-0 text-fg-subtle" /> : <TriangleAlert size={14} className={cn("mt-0.5 shrink-0", c.level === "block" ? "text-danger" : "text-warn")} />}
          <div className="min-w-0 text-[12.5px]">
            <div className="font-medium">{c.title}</div>
            <div className="mt-0.5 text-[12px] text-fg-muted">{c.detail}</div>
            {c.items.map((i) => (mayOpen(i.url)
              ? <Link key={i.url + i.label} to={i.url} className="mt-1 block truncate text-[12px] underline decoration-border-strong underline-offset-2 hover:decoration-fg">{i.label}</Link>
              : <div key={i.url + i.label} className="mt-1 truncate text-[12px] text-fg-muted">{i.label}</div>))}
          </div>
        </div>
      ))}
    </Card>
  );
}

function Drift({ d }: { d: DeclarationView }) {
  return (
    <Card title={<span className="flex items-center gap-2 text-warn"><TriangleAlert size={14} />Des montants ont changé depuis le dépôt</span>}>
      <p className="mb-3 text-[12.5px] text-fg-muted">La déclaration ci-dessous reste celle qui a été déposée. Si les changements sont justifiés, une déclaration rectificative est à déposer.</p>
      {d.drift.map((x) => (
        <div key={x.key} className="flex justify-between gap-4 py-0.5 text-[12.5px]">
          <span className="truncate text-fg-muted">{x.label}</span>
          <span className="shrink-0 tnum">{formatAmount(x.filed)} → <span className="font-medium">{formatAmount(x.now)}</span></span>
        </div>
      ))}
    </Card>
  );
}

type SetInput = <K extends keyof DeclarationInputs>(k: K, x: DeclarationInputs[K]) => void;

function Inputs({ v, previousCredit, provisional, typed, editable, errors, set }: { v: DeclarationInputs; previousCredit: number; provisional: boolean; typed: TypedInBooks | null; editable: boolean; errors: Record<string, string>; set: SetInput }) {
  const amount = (k: "exports" | "vatWithheld" | "vatDeductionOther" | "vatRepayOther" | "payrollGross" | "salaryTax" | "salaryCss", label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errors[`inputs.${k}`]}><AmountInput value={v[k]} onValue={(n) => set(k, n ?? 0)} /></Field>
  );
  const pair = (k: "realEstate" | "equipmentLocal" | "equipmentImport" | "otherLocal" | "otherImport", label: string) => {
    const x: BaseAndVat = v[k];
    return (
      <div className="grid grid-cols-[1fr_104px_104px] items-center gap-2 text-[12px]">
        <span className="text-fg-muted">{label}</span>
        <AmountInput aria-label={`${label}, montant HT`} value={x.base} onValue={(n) => set(k, { ...x, base: n ?? 0 })} />
        <AmountInput aria-label={`${label}, TVA`} value={x.vat} onValue={(n) => set(k, { ...x, vat: n ?? 0 })} />
      </div>
    );
  };
  return (
    <fieldset disabled={!editable} className="contents">
      <Card title="Salaires">
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">{amount("payrollGross", "Salaires bruts du mois", "Base de la TFP et du FOPROLOS, avantages en nature compris.")}</div>
          {amount("salaryTax", "Impôt retenu (IRPP)")}
          {amount("salaryCss", "CSS retenue")}
        </div>
        {typed && typed.salaries.gross > 0 && (
          <FromBooks text={`${formatAmount(typed.salaries.gross)} de salaires bruts`} editable={editable}
            state={typed.salaries.gross === v.payrollGross && typed.salaries.tax === v.salaryTax && typed.salaries.css === v.salaryCss ? "same" : "differs"}
            take={() => { set("payrollGross", typed.salaries.gross); set("salaryTax", typed.salaries.tax); set("salaryCss", typed.salaries.css); }} />
        )}
      </Card>
      <Card title="TVA sur les achats hors application">
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-[1fr_104px_104px] gap-2 text-right text-[11px] text-fg-subtle"><span /><span>HT</span><span>TVA</span></div>
          {pair("otherLocal", "Frais et services")}
          {pair("otherImport", "Marchandises importées")}
          {pair("equipmentLocal", "Équipements locaux")}
          {pair("equipmentImport", "Équipements importés")}
          {pair("realEstate", "Immeubles")}
        </div>
        {typed && typed.expenses.vat > 0 && (
          <FromBooks text={`${formatAmount(typed.expenses.vat)} de TVA sur des dépenses`} editable={editable} state={compare(typed.expenses.vat, v.otherLocal.vat + v.otherImport.vat)}
            take={() => set("otherLocal", rest(typed.expenses, v.otherImport))} />
        )}
        {typed && typed.assets.vat > 0 && (
          <FromBooks text={`${formatAmount(typed.assets.vat)} de TVA sur des immobilisations`} editable={editable} state={compare(typed.assets.vat, v.equipmentLocal.vat + v.equipmentImport.vat + v.realEstate.vat)}
            take={() => set("equipmentLocal", rest(typed.assets, v.equipmentImport, v.realEstate))} />
        )}
        <p className="mt-3 text-[11.5px] text-fg-subtle">Loyer, téléphone, douane… Pas les factures déjà saisies dans Achats : elles sont comptées.</p>
      </Card>
      <Card title="Autres éléments">
        <div className="flex flex-col gap-3">
          <Field label="Crédit de TVA du mois précédent" hint={v.openingCredit == null ? `${provisional ? "Calculé d'après le mois précédent, pas encore déposé" : "Repris de la déclaration précédente"} : ${formatAmount(previousCredit)}` : <>Saisi à la main. Videz le champ pour reprendre la déclaration précédente.</>}>
            <AmountInput value={v.openingCredit} placeholder={formatAmount(previousCredit)} onValue={(n) => set("openingCredit", n)} />
          </Field>
          {amount("vatWithheld", "TVA retenue par des clients publics", "25 % de la TVA, avec leur certificat.")}
          <div className="grid grid-cols-2 gap-3">
            {amount("vatRepayOther", "TVA à reverser")}
            {amount("vatDeductionOther", "TVA à déduire")}
          </div>
          {typed && typed.income.vat > 0 && (
            <FromBooks text={`${formatAmount(typed.income.vat)} de TVA sur d'autres recettes`} editable={editable} state={compare(typed.income.vat, v.vatRepayOther)} take={() => set("vatRepayOther", typed.income.vat)} />
          )}
          {amount("exports", "Dont exportations", "Comprises dans les ventes sans TVA ; taux réduit de TCL.")}
          <Rows label="Autres retenues à la source" add="Ajouter une retenue" rows={v.otherWithholdings} withBase errors={errors} name="otherWithholdings" onChange={(r) => set("otherWithholdings", r.map((x) => ({ label: x.label, base: x.base ?? 0, amount: x.amount })))} />
          <Rows label="Autres taxes" add="Ajouter une taxe" rows={v.otherTaxes} errors={errors} name="otherTaxes" onChange={(r) => set("otherTaxes", r.map(({ label, amount }) => ({ label, amount })))} />
          <Field label="Notes"><Textarea value={v.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        </div>
      </Card>
    </fieldset>
  );
}

type Compared = "same" | "differs" | "more";
/** More in the declaration than in the accounts is no mistake: not everything has to be typed there. */
const compare = (books: number, declared: number): Compared => (books === declared ? "same" : declared > books ? "more" : "differs");
/** What is left for the usual row, once the others typed by hand are counted. */
const rest = (books: BaseAndVat, ...others: BaseAndVat[]): BaseAndVat => ({
  base: Math.max(0, books.base - others.reduce((n, x) => n + x.base, 0)), vat: Math.max(0, books.vat - others.reduce((n, x) => n + x.vat, 0)),
});

/** What the accounts already have for these fields: one click takes it over, nothing to look up on another screen. */
function FromBooks({ text, state, editable, take }: { text: string; state: Compared; editable: boolean; take: () => void }) {
  return (
    <div className="mt-3 flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-[12px]">
      <span className="min-w-0 text-fg-muted">En comptabilité : <span className="tnum text-fg">{text}</span></span>
      {state === "same" ? <span className="flex shrink-0 items-center gap-1 text-ok"><Check size={13} />Repris</span> : state === "differs" && editable && <Button size="sm" onClick={take}>Reprendre</Button>}
    </div>
  );
}

interface FreeRow { label: string; base?: number; amount: number }
function Rows({ label, add, rows, withBase, errors, name, onChange }: { label: string; add: string; rows: FreeRow[]; withBase?: boolean; errors: Record<string, string>; name: string; onChange: (rows: FreeRow[]) => void }) {
  const edit = (i: number, x: Partial<FreeRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...x } : r)));
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[12px] font-medium text-fg-muted">{label}{withBase && rows.length > 0 && <span className="float-right font-normal text-fg-subtle">Base · Retenue</span>}</span>
      {rows.map((r, i) => (
        <div key={i} className={cn("grid gap-1.5", withBase ? "grid-cols-[1fr_92px_84px_28px]" : "grid-cols-[1fr_104px_28px]")}>
          <Input aria-label="Libellé" placeholder={withBase ? "Loyer…" : "Libellé"} value={r.label} invalid={!!errors[`inputs.${name}.${i}.label`]} onChange={(e) => edit(i, { label: e.target.value })} />
          {withBase && <AmountInput aria-label="Base" value={r.base} onValue={(n) => edit(i, { base: n ?? 0 })} />}
          <AmountInput aria-label="Montant" value={r.amount} onValue={(n) => edit(i, { amount: n ?? 0 })} />
          <Button size="icon" variant="ghost" className="w-7" title="Retirer" onClick={() => onChange(rows.filter((_, j) => j !== i))}><X size={13} /></Button>
        </div>
      ))}
      <div><Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => onChange([...rows, { label: "", base: 0, amount: 0 }])}>{add}</Button></div>
    </div>
  );
}

function FileDialog({ d, onClose, onStale }: { d: DeclarationView; onClose: () => void; onStale: () => Promise<void> }) {
  const [filedOn, setFiledOn] = useState(todayISO());
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const warnings = d.checks.filter((c) => c.level === "warn");
  const { total, vat } = d.declaration;
  const file = useSave(() => api.post<DeclarationView>(`${DECLARATIONS}/${d.period}/file`, { filedOn, reference, total, vatCredit: vat.credit }), {
    form: { setErrors }, invalidate: [[DECLARATIONS], ["/core/settings/closing"]], success: `Déclaration de ${periodLabel(d.period)} déposée`, onSuccess: onClose,
    onStale: () => { onClose(); void onStale(); },
  });
  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title={`Déclaration de ${periodLabel(d.period)} déposée`} description="À faire après le dépôt auprès de l'administration : l'application n'envoie rien."
      onSubmit={() => file.mutate(undefined)}
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={file.isPending} shortcut="mod+enter">Confirmer et clôturer le mois</Button></>}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date de dépôt" required error={errors.filedOn}><DateInput autoFocus value={filedOn} max={todayISO()} onValue={(d) => setFiledOn(d)} /></Field>
        <Field label="N° de dépôt ou de quittance" error={errors.reference}><Input className="font-mono" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      </div>
      <DescList className="mt-4" items={[
        { label: "Total déclaré", value: <span className="font-semibold tnum">{formatAmount(total)} DT</span> },
        { label: "Crédit de TVA reporté", value: <span className="tnum">{formatAmount(vat.credit)} DT</span>, hidden: !vat.credit },
      ]} />
      <p className="mt-4 text-[12.5px] text-fg-muted">Les montants sont figés et le mois est clôturé : plus aucune facture, aucun règlement ni mouvement de stock ne pourra y être enregistré ou annulé.</p>
      {warnings.length > 0 && (
        <div className="mt-3 rounded-md border border-warn/25 bg-warn/10 px-3 py-2 text-[12.5px]">
          <div className="font-medium text-warn">À vérifier avant de confirmer</div>
          <ul className="mt-1 list-disc pl-4 text-fg-muted">{warnings.map((c) => <li key={c.title}>{c.title}</li>)}</ul>
        </div>
      )}
    </Dialog>
  );
}
