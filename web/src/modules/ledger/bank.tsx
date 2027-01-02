import { useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Check, FileUp, Landmark, Sparkles } from "lucide-react";
import { formatAmount, formatRate, readBankStatement, vatWithin, type StatementLine } from "@app/shared";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toastRefusal, useSave } from "@/lib/form";
import { cn, formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { AmountInput, Checkbox, Field, Input } from "@/components/ui/input";
import { Badge, EmptyState, PageHeader, Tabs } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { FileFormatError, readImportFile } from "@/modules/products/import-file";
import { LEDGER, RIGHTS, useBank, useBanks, useParties, usePartyInvoices, type BankLine, type BankView, type PartyInvoice, type Proposal } from "./api";
import { EntryDialog } from "./entry";
import { AccountPicker, Started } from "./ui";

/** A cheque cashed here changes the payments too: everything is asked again. */
const ALL = [[]];
type TodoLine = BankView["todo"][number];
type Tab = "todo" | "unseen" | "done";

export const BankPage = () => <Started title="Banque">{() => <Bank />}</Started>;

function Bank() {
  const { can } = useAuth();
  const manage = can(RIGHTS.bank);
  const [params, setParams] = useSearchParams();
  const banks = useBanks();
  const account = params.get("account") ?? (banks.data?.find((b) => b.todo) ?? banks.data?.[0])?.code;
  const q = useBank(account);
  const v = q.data;
  const [tab, setTab] = useState<Tab>("todo");
  const [file, setFile] = useState<{ name: string; lines: StatementLine[]; skipped: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const read = async (f: File | undefined) => {
    if (!f) return;
    try {
      const results = (await readImportFile(f)).map((s) => readBankStatement(s.rows));
      const best = results.sort((a, b) => b.lines.length - a.lines.length)[0];
      if (!best || best.error) return toastRefusal("Relevé illisible", best?.error);
      setFile({ name: f.name, lines: best.lines, skipped: best.skipped });
    } catch (e) {
      toastRefusal("Relevé illisible", e instanceof FileFormatError ? e.message : errorMessage(e));
    }
  };
  const failed = loadFailed(banks) ? banks : loadFailed(q) ? q : null;
  return (
    <div className="flex h-full flex-col" onDragOver={(e) => manage && e.preventDefault()} onDrop={(e) => { if (!manage) return; e.preventDefault(); void read(e.dataTransfer.files[0]); }}>
      <PageHeader title="Banque" subtitle="Le relevé de la banque en face de vos écritures : le rapprochement"
        actions={
          <>
            {(banks.data?.length ?? 0) > 0 && <Select value={account ?? ""} aria-label="Compte de banque" className="w-[240px]" onChange={(e) => setParams({ account: e.target.value }, { replace: true })}>{banks.data!.map((b) => <option key={b.code} value={b.code}>{b.label}{b.todo ? ` (${b.todo})` : ""}</option>)}</Select>}
            {manage && <Button variant="primary" icon={<FileUp size={14} />} onClick={() => picker.current?.click()}>Importer un relevé</Button>}
            <input ref={picker} type="file" accept=".csv,.txt,.xlsx" className="hidden" aria-label="Relevé de banque" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ""; }} />
          </>
        }>
        {v && v.imported > 0 && <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ value: "todo", label: "À traiter", count: v.todo.length }, { value: "unseen", label: "Pas encore sur le relevé", count: v.unseen.length }, { value: "done", label: "Rapprochées", count: v.done.length }]} />}
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        {failed ? <LoadError query={failed} /> : !v ? <div className="flex justify-center py-16"><Spinner /></div> : !v.imported ? (
          <EmptyState icon={<Landmark size={18} />} title="Aucun relevé importé" action={manage && <Button onClick={() => picker.current?.click()} icon={<FileUp size={14} />}>Importer un relevé</Button>}>
            Téléchargez le relevé sur le site de votre banque (Excel ou CSV), puis déposez-le ici. L'application reconnaît les colonnes et rapproche ce qui correspond.
          </EmptyState>
        ) : (
          <div className="mx-auto flex max-w-[1040px] flex-col gap-5 p-6">
            <Summary key={v.account} v={v} />
            {tab === "todo" ? <TodoList v={v} manage={manage} /> : tab === "unseen" ? <Unseen v={v} /> : <Done v={v} manage={manage} />}
          </div>
        )}
      </div>
      {file && v && <ImportDialog file={file} v={v} onClose={() => { setFile(null); setTab("todo"); }} />}
    </div>
  );
}

/** The balance printed on the statement is the only figure the application can't know: compared as soon as it is typed. */
function Summary({ v }: { v: BankView }) {
  const [printed, setPrinted] = useState<number | null>(null);
  const gap = printed == null ? null : printed - v.expected;
  const box = "flex-1 px-4 py-3";
  return (
    <div className="flex divide-x divide-border rounded-lg border border-border bg-panel shadow-soft">
      <div className={box}><div className="text-[12px] text-fg-muted">Dans vos livres au {formatDate(v.until)}</div><div className="text-[17px] font-semibold tnum">{formatAmount(v.book)}</div></div>
      <div className={box}><div className="text-[12px] text-fg-muted">Ce que la banque devrait afficher</div><div className="text-[17px] font-semibold tnum">{formatAmount(v.expected)}</div></div>
      <div className={box}>
        <Field label="Solde écrit sur le relevé"><AmountInput value={printed} suffix="DT" onValue={setPrinted} /></Field>
        {gap != null && <p className={cn("mt-1 text-[12px]", gap ? "text-warn" : "text-ok")}>{gap ? `Écart de ${formatAmount(gap)} : un relevé manque, ou le solde de départ de la banque est à revoir.` : "Tout correspond."}</p>}
      </div>
    </div>
  );
}

const Row = ({ line, children }: { line: { date: string; label: string; amount: number }; children: React.ReactNode }) => (
  <li className="grid grid-cols-[84px_minmax(0,1fr)_116px_minmax(0,1.25fr)] items-center gap-4 px-4 py-2.5 text-[12.5px]">
    <span className="tnum text-fg-muted">{formatDate(line.date)}</span>
    <span className="break-words font-medium">{line.label}</span>
    <span className={cn("text-right font-medium tnum", line.amount > 0 && "text-ok")}>{line.amount > 0 ? "+" : "−"}{formatAmount(Math.abs(line.amount))}</span>
    <span className="flex min-w-0 items-center justify-between gap-3">{children}</span>
  </li>
);
const List = ({ children }: { children: React.ReactNode }) => <ul className="divide-y divide-border rounded-lg border border-border bg-panel shadow-soft">{children}</ul>;

/** Says yes to a proposal. */
const accept = (l: TodoLine) => {
  const p = l.proposal!;
  const at = `${LEDGER}/bank/lines/${l.id}`;
  if (p.kind === "party") return api.get<PartyInvoice[]>(`${at}/party/${p.partyId}`).then((list) => api.post(`${at}/payment`, { partyId: p.partyId, documentIds: list.filter((d) => d.chosen).map((d) => d.id) }));
  return p.kind === "entries" ? api.post(`${at}/match`, { entryIds: p.ids }) : p.kind === "instruments" ? api.post(`${at}/instruments`, { ids: p.ids }) : api.post(`${at}/entry`, { account: p.account, vatBp: p.vatBp, label: null, remember: true });
};

function TodoList({ v, manage }: { v: BankView; manage: boolean }) {
  const { can } = useAuth();
  const [other, setOther] = useState<TodoLine | null>(null);
  // one entry answers one line only; what the application merely guesses is left to the eye
  const taken = new Set<number>();
  const safe = v.todo.filter((l) => {
    const p = l.proposal;
    if (p?.kind === "account") return p.learned && !p.ask;
    if (p?.kind !== "entries" || !p.named || p.ids.some((id) => taken.has(id))) return false;
    p.ids.forEach((id) => taken.add(id));
    return true;
  });
  const one = useSave(accept, { once: true, invalidate: ALL, success: "Ligne traitée" });
  const every = useSave(async () => { for (const l of safe) await accept(l); }, { once: true, invalidate: ALL, success: `${safe.length} lignes traitées` });
  if (!v.todo.length) return <EmptyState icon={<Check size={18} />} title="Tout le relevé est rapproché" />;
  return (
    <>
      {manage && safe.length > 1 && <div className="flex items-center justify-between text-[12.5px] text-fg-muted"><span>{safe.length} lignes ont une réponse connue.</span><Button size="sm" icon={<Sparkles size={13} />} loading={every.isPending} onClick={() => every.mutate(undefined)}>Accepter ces {safe.length} propositions</Button></div>}
      <List>
        {v.todo.map((l) => {
          const p = l.proposal;
          const allowed = manage && (p?.kind === "instruments" ? can("payments.instruments.manage") : p?.kind === "party" ? can(PAY[p.partyKind]) : true);
          const text = p && answerText(p);
          const yes = p && allowed && !(p.kind === "account" && p.ask);
          return (
            <Row key={l.id} line={l}>
              <span className="min-w-0">
                {!text ? <span className="text-fg-subtle">Pas reconnue</span> : <><span className="block truncate" title={text[0]}>{text[0]}</span><span className={cn("block text-[11.5px]", text[2] ? "text-warn" : "text-fg-subtle")}>{text[1]}</span></>}
                {v.openFrom && l.date < v.openFrom && (!p || p.kind === "account" || p.kind === "party") && <span className="block text-[11.5px] text-fg-subtle">Mois validé : sera inscrite au {formatDate(v.openFrom)}</span>}
              </span>
              {manage && <span className="flex shrink-0 gap-1.5">{yes && <Button size="sm" variant={p.kind === "entries" && !p.named ? "secondary" : "primary"} disabled={one.isPending || every.isPending} onClick={() => one.mutate(l)}>Oui</Button>}<Button size="sm" variant={p && !yes && allowed ? "primary" : "secondary"} onClick={() => setOther(l)}>{yes ? "Autre" : "Répondre"}</Button></span>}
            </Row>
          );
        })}
      </List>
      {other && <AnswerDialog key={other.id} line={other} v={v} onClose={() => setOther(null)} />}
    </>
  );
}

const PAY = { customer: "payments.customer.edit", supplier: "payments.supplier.edit" };
/** What is proposed, why, and whether to look twice. */
function answerText(p: Proposal): [string, string, boolean?] {
  if (p.kind === "account") return [`${p.account} · ${p.accountLabel}`, p.ask ? `${p.text} : recopiez la TVA de la facture` : `${p.text}${p.vat ? `, dont TVA ${formatAmount(p.vat)} (${formatRate(p.vatBp)})` : ""}`];
  if (p.kind === "instruments") return [p.text, "Encore en portefeuille : sera marqué encaissé ou débité"];
  if (p.kind === "party") return [p.partyKind === "customer" ? `Règlement de ${p.name}` : `Paiement à ${p.name}`, p.text];
  return p.named ? [p.text, "Même montant et même nom dans vos écritures"] : [p.text, "Même montant, mais pas le même nom : vérifiez", true];
}

type Answer = "account" | "party" | "entries" | "ignore";
function AnswerDialog({ line, v, onClose }: { line: TodoLine; v: BankView; onClose: () => void }) {
  const { can } = useAuth();
  const kind = line.amount > 0 ? "customer" : "supplier";
  const mayPay = can(PAY[kind]);
  const p = line.proposal;
  const candidates = v.unseen.filter((e) => Math.sign(e.amount) === Math.sign(line.amount));
  const [answer, setAnswer] = useState<Answer>(mayPay && (p?.kind === "party" || (!p && line.amount > 0)) ? "party" : "account");
  const [account, setAccount] = useState<string | null>(p?.kind === "account" ? p.account : null);
  const [vat, setVat] = useState<number | null>(p?.kind === "account" && !p.ask ? p.vat || null : null);
  const [party, setParty] = useState<number | null>(p?.kind === "party" ? p.partyId : null);
  const invoices = usePartyInvoices(line.id, answer === "party" ? party : null).data;
  const [ticked, setTicked] = useState<number[] | null>(null);
  const paid = ticked ?? (invoices ?? []).filter((d) => d.chosen).map((d) => d.id);
  const [label, setLabel] = useState("");
  const [remember, setRemember] = useState(true);
  const [picked, setPicked] = useState<number[]>([]);
  const [reason, setReason] = useState("");
  const at = `${LEDGER}/bank/lines/${line.id}`;
  const save = useSave(() => (answer === "account" ? api.post(`${at}/entry`, { account, vatBp: 0, vat: vat ?? 0, label: label || null, remember }) : answer === "party" ? api.post(`${at}/payment`, { partyId: party, documentIds: paid }) : answer === "entries" ? api.post(`${at}/match`, { entryIds: picked }) : api.post(`${at}/ignore`, { reason })), { once: true, invalidate: ALL, success: "Ligne traitée", onSuccess: onClose });
  const sum = candidates.filter((e) => picked.includes(e.id)).reduce((n, e) => n + e.amount, 0);
  const ready = answer === "account" ? !!account : answer === "party" ? !!party && !!invoices : answer === "entries" ? sum === line.amount && picked.length > 0 : !!reason.trim();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={line.label} description={`${formatDate(line.date)} · ${line.amount > 0 ? "reçu" : "sorti"} : ${formatAmount(Math.abs(line.amount))} DT`} dirty={!!label || !!reason || picked.length > 0 || ticked != null} onSubmit={() => ready && save.mutate(undefined)} className="w-[min(680px,calc(100vw-32px))]"
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" disabled={!ready} loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}>
      <Tabs<Answer> className="-mt-2 mb-4 border-b border-border px-0" value={answer} onChange={setAnswer} tabs={[{ value: "account", label: line.amount < 0 ? "Une dépense" : "Une recette" }, ...(mayPay ? [{ value: "party" as const, label: line.amount > 0 ? "Règlement d'un client" : "Paiement d'un fournisseur" }] : []), { value: "entries", label: "Écritures existantes", count: candidates.length }, { value: "ignore", label: "Laisser de côté" }]} />
      {answer === "account" ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-[1fr_190px] gap-3">
            <Field label={line.amount < 0 ? "À quoi a servi l'argent ?" : "D'où vient l'argent ?"} required><AccountPicker autoFocus={!account} value={account} onChange={setAccount} /></Field>
            <Field label="dont TVA" hint={<>{vat ? "" : "Vide : pas de TVA. "}{[1900, 700].map((bp) => <button key={bp} type="button" className="mr-2 font-medium text-fg underline underline-offset-2" onClick={() => setVat(vatWithin(Math.abs(line.amount), bp))}>{formatRate(bp)}</button>)}</>}><AmountInput value={vat} suffix="DT" onValue={setVat} /></Field>
          </div>
          <Field label="Libellé"><Input value={label} placeholder={line.label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <Checkbox checked={remember} onChange={setRemember} label="Retenir pour les lignes qui se ressemblent" />
          {p?.kind === "account" && p.ask && <p className="text-[12.5px] text-fg-muted">Cette facture a plusieurs taux et une part sans TVA : recopiez le total de TVA qui y est écrit.</p>}
          {v.openFrom && line.date < v.openFrom && <p className="text-[12.5px] text-fg-muted">Le mois est validé : l'écriture sera datée du {formatDate(v.openFrom)}, avec la vraie date dans son libellé.</p>}
        </div>
      ) : answer === "party" ? (
        <PartyAnswer line={line} kind={kind} party={party} onParty={(id) => { setParty(id); setTicked(null); }} invoices={invoices} paid={paid} onPaid={setTicked} />
      ) : answer === "entries" ? (
        candidates.length ? (
          <>
            <ul className="flex max-h-[300px] flex-col gap-2 overflow-auto">
              {candidates.map((e) => <li key={e.id} className="flex items-start justify-between gap-3"><Checkbox checked={picked.includes(e.id)} onChange={(on) => setPicked((s) => (on ? [...s, e.id] : s.filter((x) => x !== e.id)))} label={e.label} hint={formatDate(e.date)} /><span className="text-[12.5px] tnum">{formatAmount(Math.abs(e.amount))}</span></li>)}
            </ul>
            {picked.length > 0 && <p className={cn("mt-3 text-[12.5px]", ready ? "text-ok" : "text-warn")}>{ready ? "Le compte y est." : `Choisi : ${formatAmount(Math.abs(sum))}, à atteindre : ${formatAmount(Math.abs(line.amount))}.`}</p>}
          </>
        ) : <p className="text-[12.5px] text-fg-muted">Aucune écriture en attente sur ce compte.</p>
      ) : <Field label="Pourquoi ?" hint="Exemple : opération déjà comptée l'année d'avant. Aucune écriture n'est faite." required><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
    </Dialog>
  );
}

/** The transfer becomes a payment of the module « Règlements », on the invoices it settles. */
function PartyAnswer({ line, kind, party, onParty, invoices, paid, onPaid }: { line: TodoLine; kind: "customer" | "supplier"; party: number | null; onParty: (id: number | null) => void; invoices?: PartyInvoice[]; paid: number[]; onPaid: (ids: number[]) => void }) {
  const parties = useParties(true).data?.[kind] ?? [];
  const amount = Math.abs(line.amount);
  const left = amount - (invoices ?? []).filter((d) => paid.includes(d.id)).reduce((n, d) => n + d.remaining, 0);
  return (
    <div className="flex flex-col gap-3">
      <Field label={kind === "customer" ? "Quel client ?" : "Quel fournisseur ?"} required><Combobox autoFocus={!party} value={party} onChange={onParty} placeholder="Nom ou code" options={parties.map((p) => ({ value: p.id, label: p.name, hint: p.code ?? undefined }))} /></Field>
      {party && invoices && (invoices.length ? <>
        <ul className="flex max-h-[240px] flex-col gap-2 overflow-auto">
          {invoices.map((d) => <li key={d.id} className="flex items-start justify-between gap-3"><Checkbox checked={paid.includes(d.id)} onChange={(on) => onPaid(on ? [...paid, d.id] : paid.filter((x) => x !== d.id))} label={d.number} hint={formatDate(d.date)} /><span className="text-[12.5px] tnum">{formatAmount(d.remaining)}</span></li>)}
        </ul>
        <p className={cn("text-[12.5px]", left ? "text-fg-muted" : "text-ok")}>{!left ? "Ces factures seront payées en entier." : left > 0 ? `${formatAmount(left)} DT en plus : gardés comme avance.` : `La dernière facture choisie ne sera payée qu'en partie : il y restera ${formatAmount(-left)} DT.`}</p>
      </> : <p className="text-[12.5px] text-fg-muted">Aucune facture ouverte : le montant sera gardé comme avance.</p>)}
      <p className="text-[12px] text-fg-subtle">Un règlement par virement est créé dans « Règlements ». Avec une retenue à la source, saisissez-le plutôt là-bas.</p>
    </div>
  );
}

function Unseen({ v }: { v: BankView }) {
  const [entry, setEntry] = useState<number | null>(null);
  if (!v.unseen.length) return <EmptyState icon={<Check size={18} />} title="Toutes vos écritures sont sur le relevé" />;
  return (
    <>
      <p className="text-[12.5px] text-fg-muted">Dans vos livres, mais pas chez la banque : un chèque pas encore présenté, ou une erreur de montant.</p>
      <List>{v.unseen.map((e) => <Row key={e.id} line={e}><span className="font-mono text-[12px] text-fg-muted">{e.piece ?? ""}</span><Button size="sm" onClick={() => setEntry(e.id)}>Voir l'écriture</Button></Row>)}</List>
      {entry && <EntryDialog id={entry} onClose={() => setEntry(null)} />}
    </>
  );
}

function Done({ v, manage }: { v: BankView; manage: boolean }) {
  const confirm = useConfirm();
  const release = useSave((l: BankLine) => api.post(`${LEDGER}/bank/lines/${l.id}/release`), { once: true, invalidate: ALL, success: "Ligne à traiter de nouveau" });
  const remove = useSave((l: BankLine) => api.del(`${LEDGER}/bank/lines/${l.id}`), { once: true, invalidate: ALL, success: "Ligne retirée du relevé" });
  if (!v.done.length) return <EmptyState title="Aucune ligne rapprochée" />;
  return (
    <List>
      {v.done.map((l) => (
        <Row key={l.id} line={l}>
          <span className="min-w-0 truncate text-fg-muted" title={l.entries ?? l.ignored ?? undefined}>{l.ignored ? <><Badge>De côté</Badge> {l.ignored}</> : l.entries}</span>
          {manage && <span className="flex shrink-0 gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => release.mutate(l)}>Défaire</Button>
            {l.ignored && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "Retirer cette ligne du relevé ?", danger: true, confirmLabel: "Retirer" })) remove.mutate(l); }}>Retirer</Button>}
          </span>}
        </Row>
      ))}
    </List>
  );
}

function ImportDialog({ file, v, onClose }: { file: { name: string; lines: StatementLine[]; skipped: number }; v: BankView; onClose: () => void }) {
  const dates = file.lines.map((l) => l.date).sort();
  const sum = (sign: 1 | -1) => file.lines.reduce((n, l) => n + (l.amount * sign > 0 ? Math.abs(l.amount) : 0), 0);
  const save = useSave(() => api.post<{ added: number; known: number; matched: number }>(`${LEDGER}/bank/${v.account}/import`, { rows: file.lines }), {
    once: true, invalidate: ALL, onSuccess: onClose,
    success: (r) => `${r.added} ligne${r.added > 1 ? "s" : ""} ajoutée${r.added > 1 ? "s" : ""}, dont ${r.matched} rapprochée${r.matched > 1 ? "s" : ""}${r.known ? `. ${r.known} déjà importée${r.known > 1 ? "s" : ""}` : ""}`,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Importer dans ${v.label}`} description={file.name} onSubmit={() => save.mutate(undefined)} className="w-[min(680px,calc(100vw-32px))]"
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Importer {file.lines.length} lignes</Button></>}>
      <p className="text-[13px]">Du {formatDate(dates[0])} au {formatDate(dates.at(-1))} : <span className="tnum">{formatAmount(sum(1))}</span> DT reçus, <span className="tnum">{formatAmount(sum(-1))}</span> DT sortis.</p>
      {file.skipped > 0 && <p className="mt-1 text-[12.5px] text-warn">{file.skipped} ligne{file.skipped > 1 ? "s" : ""} dont la date ou le montant ne se lit pas : à corriger dans le fichier, puis à importer de nouveau.</p>}
      <table className="mt-3 w-full text-[12.5px]">
        <tbody>{file.lines.slice(0, 8).map((l, i) => <tr key={i}><td className="border-b border-border/70 py-1.5 pr-3 tnum text-fg-muted">{formatDate(l.date)}</td><td className="border-b border-border/70 py-1.5">{l.label}</td><td className="border-b border-border/70 py-1.5 text-right tnum">{l.amount < 0 ? "−" : "+"}{formatAmount(Math.abs(l.amount))}</td></tr>)}</tbody>
      </table>
      {file.lines.length > 8 && <p className="mt-2 text-[12px] text-fg-subtle">… et {file.lines.length - 8} autres. Une ligne déjà importée n'est pas comptée deux fois.</p>}
    </Dialog>
  );
}
