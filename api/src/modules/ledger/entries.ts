import { and, eq } from "drizzle-orm";
import { buildOperation, isCutoff, journalFor, OPERATIONS, type JournalCode, type ModelLine, type OperationId, type OperationInput } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, notFound, validationError } from "../../lib/errors";
import { frDate } from "../../lib/http";
import type { AuthUser } from "../types";
import { accountLabels } from "./accounts";
import { ledgerEntries, ledgerLines, ledgerModels, ledgerRules } from "./schema";
import { assertAccounts, assertOpenEntryDate, ensureVatAccounts, vatSplit, ledgerSettings } from "./settings";
import { forgetSync, insertEntry, letters, MANUAL, syncLedger, type DraftLine } from "./sync";

/* ───────────────────────────── entries typed here ───────────────────────────── */

export interface EntryInput {
  journal: JournalCode;
  date: string;
  label: string;
  piece: string | null;
  lines: ModelLine[];
  modelId?: number | null;
}

function checkLines(input: EntryInput, tx: Tx) {
  assertOpenEntryDate(input.date, tx);
  const lines = input.lines.filter((l) => l.debit || l.credit);
  if (lines.length < 2) throw validationError({ lines: "Une écriture a au moins deux lignes." });
  if (lines.some((l) => l.debit && l.credit)) throw validationError({ lines: "Une ligne est au débit ou au crédit, pas aux deux." });
  const gap = lines.reduce((n, l) => n + l.debit - l.credit, 0);
  if (gap) throw validationError({ lines: "Le total du débit doit être égal au total du crédit." });
  assertAccounts(lines.map((l) => l.account), tx);
  checkParties(lines, tx);
  return lines;
}

/** A customer on every line of the customers' account, a supplier on the suppliers', nobody elsewhere. */
export function checkParties(lines: { account: string; partyKind?: "customer" | "supplier" | null; partyId?: number | null }[], tx: Tx = db) {
  const s = ledgerSettings(tx);
  for (const l of lines) {
    const kind = l.account === s.accounts.customers ? "customer" : l.account === s.accounts.suppliers ? "supplier" : null;
    if (kind && (l.partyKind !== kind || !l.partyId)) throw validationError({ lines: kind === "customer" ? "Précisez le client sur la ligne du compte clients." : "Précisez le fournisseur sur la ligne du compte fournisseurs." });
    if (!kind) l.partyKind = l.partyId = null;
    if (kind && !raw().get(`select 1 from ${kind}s where id = ?`, l.partyId)) throw validationError({ lines: "Ce client ou ce fournisseur n'existe pas." });
  }
}

export function createEntry(input: EntryInput, user: AuthUser | null, tx: Tx = db, more: { bankLineId?: number | null; operation?: OperationId; inputs?: unknown; sourceKey?: string } = {}): number {
  const lines = checkLines(input, tx);
  const journal = journalFor(ledgerSettings(tx).journals, input.journal, lines.map((l) => l.account));
  return insertEntry({ ...input, journal, ...more, createdBy: user?.id ?? null }, lines);
}

/** The opposite of a year-end entry, the day after: written with it, and following it. */
function writeMirror(id: number, tx: Tx) {
  const e = entryRow(id, tx);
  const key = `mirror:${id}`;
  tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, key)).run();
  const lines = tx.select().from(ledgerLines).where(eq(ledgerLines.entryId, id)).orderBy(ledgerLines.position).all().map((l) => ({ account: l.account, partyKind: l.partyKind, partyId: l.partyId, label: l.label, debit: l.credit, credit: l.debit }));
  insertEntry({ journal: "OD", date: `${Number(e.date.slice(0, 4)) + 1}-01-01`, label: `Reprise : ${e.label}`, sourceKey: key, createdBy: e.createdBy }, lines);
}
const mirrored = (id: number) => !!raw().get("select 1 from ledger_entries where source_key = ?", `mirror:${id}`);

const entryRow = (id: number, tx: Tx) => {
  const e = tx.select().from(ledgerEntries).where(eq(ledgerEntries.id, id)).get();
  if (!e) throw notFound("Écriture introuvable.");
  return e;
};
/** An entry the user may change: typed here, and not validated. */
function ownEntry(id: number, tx: Tx) {
  const e = entryRow(id, tx);
  if (e.number) throw conflict(`L'écriture ${e.number} est validée : enregistrez une écriture inverse au lieu de la changer.`);
  if (e.sourceKey?.startsWith("mirror:")) throw conflict("Cette écriture reprend celle du 31 décembre : changez ou supprimez celle-là, elle suivra.");
  if (e.sourceKey?.startsWith("disposal:")) throw conflict("Cette écriture est celle d'une cession : annulez-la sur la fiche du bien, dans « Immobilisations ».");
  if (e.sourceKey) throw conflict("Cette écriture suit son document : corrigez le document, elle changera avec lui.");
  return e;
}
export function updateEntry(id: number, input: EntryInput, tx: Tx = db) {
  ownEntry(id, tx);
  const lines = checkLines(input, tx);
  const journal = journalFor(ledgerSettings(tx).journals, input.journal, lines.map((l) => l.account));
  tx.update(ledgerEntries).set({ journal, date: input.date, label: input.label, piece: input.piece, operation: null, inputs: null }).where(eq(ledgerEntries.id, id)).run();
  tx.delete(ledgerLines).where(eq(ledgerLines.entryId, id)).run();
  tx.insert(ledgerLines).values(lines.map((l, position) => ({ ...l, entryId: id, position }))).run();
  if (mirrored(id)) writeMirror(id, tx);
}
export function deleteEntry(id: number, tx: Tx = db) {
  const e = ownEntry(id, tx);
  tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, `mirror:${id}`)).run();
  tx.delete(ledgerEntries).where(eq(ledgerEntries.id, id)).run();
  return e;
}

/** The mirror of an entry, to undo one that is validated. */
export function reverseEntry(id: number, date: string, user: AuthUser | null, tx: Tx = db): number {
  const e = entryRow(id, tx);
  if (e.sourceKey?.includes("#")) throw conflict("Cette écriture fait partie d'une correction déjà faite : elle est annulée par sa voisine.");
  if (e.sourceKey && e.hash) throw conflict("Cette écriture suit son document : annulez ou corrigez le document, l'écriture inverse se fera toute seule.");
  if (mirrored(id)) throw conflict("Cette écriture est déjà reprise le 1er janvier par son écriture contraire : une deuxième la compterait deux fois.");
  if (e.sourceKey?.startsWith("disposal:")) throw conflict("Cette écriture est celle d'une cession : annulez-la sur la fiche du bien, dans « Immobilisations ».");
  if (date < e.date) throw validationError({ date: `L'écriture inverse ne peut pas être avant celle du ${frDate(e.date)}.` });
  const lines = tx.select().from(ledgerLines).where(eq(ledgerLines.entryId, id)).orderBy(ledgerLines.position).all().map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
  // the journal of the opening balances counts as what was there on the first day, whatever the date
  return createEntry({ journal: e.journal === "AN" ? "OD" : e.journal, date, label: `Annulation : ${e.label}`, piece: e.piece, lines }, user, tx);
}

/** An operation described in plain words (rent, salary, loan…), turned into its entry. */
export function recordOperation(id: OperationId, input: OperationInput, user: AuthUser | null, tx: Tx = db, more: { bankLineId?: number } = {}): number {
  const def = OPERATIONS.find((o) => o.id === id);
  if (!def) throw notFound("Opération inconnue.");
  const s = ensureVatAccounts(tx);
  const built = buildOperation(id, input, s.accounts, vatSplit(s), (code) => accountLabels(tx).get(code));
  if (built.error) throw validationError({ [built.error.field]: built.error.message });
  const entry = createEntry({ ...built.entry, date: input.date, piece: input.piece ?? null }, user, tx, { ...more, operation: id, inputs: input });
  if (isCutoff(id)) writeMirror(entry, tx);
  return entry;
}

export function loadEntry(id: number, tx: Tx = db) {
  const e = entryRow(id, tx);
  const lines = raw().all<DraftLine & { id: number; accountLabel: string; partyName: string | null; letter: string | null }>(
    `select l.id, l.account, a.label as accountLabel, l.party_kind as partyKind, l.party_id as partyId, coalesce(c.name, s.name) as partyName, l.label, l.debit, l.credit, l.letter
     from ledger_lines l join ledger_accounts a on a.code = l.account
       left join customers c on l.party_kind = 'customer' and c.id = l.party_id left join suppliers s on l.party_kind = 'supplier' and s.id = l.party_id
     where l.entry_id = ? order by l.position`, id);
  // what can be taught from a purchase: its supplier
  const purchase = /^purchases:(\d+)$/.exec(e.sourceKey ?? "");
  const supplier = purchase ? raw().get<{ id: number; name: string }>("select s.id, s.name from purchase_documents d join suppliers s on s.id = d.supplier_id where d.id = ?", Number(purchase[1])) ?? null : null;
  const { hash: _h, facts: _f, ...entry } = e;
  return { ...entry, automatic: !!e.sourceKey, editable: !e.number && !e.sourceKey, supplier, lines };
}

/* ───────────────────────────── models ───────────────────────────── */

export interface ModelInput { name: string; monthly: boolean; journal: JournalCode; label: string; lines: ModelLine[] }
export const listModels = (tx: Tx = db) => tx.select().from(ledgerModels).orderBy(ledgerModels.name).all();
export function saveModel(id: number | null, input: ModelInput, tx: Tx = db): number {
  if (!input.lines.length) throw validationError({ lines: "Un modèle a au moins une ligne avec un compte." });
  assertAccounts(input.lines.map((l) => l.account), tx);
  if (id == null) return tx.insert(ledgerModels).values(input).returning({ id: ledgerModels.id }).get().id;
  if (!tx.update(ledgerModels).set(input).where(eq(ledgerModels.id, id)).run().changes) throw notFound("Modèle introuvable.");
  return id;
}
export function deleteModel(id: number, tx: Tx = db) {
  const m = tx.select().from(ledgerModels).where(eq(ledgerModels.id, id)).get();
  if (!m) throw notFound("Modèle introuvable.");
  tx.delete(ledgerModels).where(eq(ledgerModels.id, id)).run();
  return m;
}
/** Monthly models with nothing for a month, among those that existed then. */
export const missingModels = (month: string, until: string) => raw().all<{ id: number; name: string }>(
  `select m.id, m.name from ledger_models m where m.monthly = 1 and m.created_at <= ? and not exists (select 1 from ledger_entries e where e.model_id = m.id and e.date between ? and ?) order by m.name`, Date.parse(`${until}T23:59:59`), `${month}-01`, until);

/* ───────────────────────────── teaching the accounts ───────────────────────────── */

/** Puts a purchase on another account: this one only, or everything from its supplier from now on (open months included). */
export function chooseAccount(entryId: number, account: string, always: boolean, tx: Tx = db) {
  const e = entryRow(entryId, tx);
  const m = /^purchases:(\d+)$/.exec(e.sourceKey ?? "");
  if (!m) throw conflict("Seul le compte d'un achat se choisit ici.");
  if (e.number) throw conflict(`L'écriture ${e.number} est validée : son compte ne change plus.`);
  assertAccounts([account], tx);
  if (!/^[236]/.test(account)) throw validationError({ account: "Un achat va sur un compte de charge (6), de stock (3) ou d'immobilisation (2)." });
  const { supplierId } = raw().get<{ supplierId: number }>("select supplier_id as supplierId from purchase_documents where id = ?", Number(m[1]))!;
  const own = and(eq(ledgerRules.kind, "document"), eq(ledgerRules.key, m[1]));
  if (always) tx.delete(ledgerRules).where(own).run();
  setRule(always ? "supplier" : "document", always ? String(supplierId) : m[1], account, tx);
  forgetSync();
  syncLedger(tx);
  tx.update(ledgerEntries).set({ review: null }).where(eq(ledgerEntries.id, entryId)).run();
}
export function setRule(kind: "supplier" | "category" | "document" | "line" | "bank", key: string, account: string | null, tx: Tx = db) {
  if (!account) return void tx.delete(ledgerRules).where(and(eq(ledgerRules.kind, kind), eq(ledgerRules.key, key))).run();
  tx.insert(ledgerRules).values({ kind, key, account }).onConflictDoUpdate({ target: [ledgerRules.kind, ledgerRules.key], set: { account, updatedAt: new Date() } }).run();
}
export const markReviewed = (id: number, tx: Tx = db) => {
  entryRow(id, tx);
  tx.update(ledgerEntries).set({ review: null }).where(eq(ledgerEntries.id, id)).run();
};

/* ───────────────────────────── lettrage by hand ───────────────────────────── */

export function letterLines(ids: number[], tx: Tx = db): string {
  const rows = ids.length ? raw().all<{ id: number; entryId: number; account: string; party: string | null; amount: number; letter: string | null }>(
    `select id, entry_id as entryId, account, party_kind || party_id as party, debit - credit as amount, letter from ledger_lines where id in (${ids.map(() => "?").join(", ")})`, ...ids) : [];
  if (rows.length !== new Set(ids).size || rows.length < 2) throw validationError({ lines: "Choisissez au moins deux lignes." });
  if (new Set(rows.map((r) => `${r.account}|${r.party}`)).size > 1) throw conflict("Ces lignes ne sont pas sur le même compte.");
  if (rows.some((r) => r.letter)) throw conflict("Une de ces lignes est déjà lettrée.");
  if (rows.reduce((n, r) => n + r.amount, 0)) throw conflict("Le débit et le crédit de ces lignes ne s'annulent pas : elles ne se règlent pas entre elles.");
  const letter = `${MANUAL}${letters(Math.min(...rows.map((r) => r.id)))}`;
  for (const r of rows) tx.update(ledgerLines).set({ letter }).where(eq(ledgerLines.id, r.id)).run();
  return letter;
}
export function unletter(lineId: number, tx: Tx = db) {
  const l = tx.select().from(ledgerLines).where(eq(ledgerLines.id, lineId)).get();
  if (!l?.letter) throw notFound("Ligne introuvable.");
  if (!l.letter.startsWith(MANUAL)) throw conflict("Ce lettrage vient des règlements : changez-le sur le règlement.");
  tx.update(ledgerLines).set({ letter: null }).where(and(eq(ledgerLines.account, l.account), eq(ledgerLines.letter, l.letter))).run();
}
