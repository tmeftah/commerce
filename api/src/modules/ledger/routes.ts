import { Hono } from "hono";
import { z } from "zod";
import { JOURNALS, LEDGER_ROLES, normalizeSearch, OPERATIONS, periodLabel, TAX_LINES, TAX_REGIMES, type TaxRegime, type LedgerRole, type OperationId, type OperationInput } from "@app/shared";
import { assertCan, requirePerm } from "../../core/auth";
import { audit } from "../../core/services";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { notFound, validationError } from "../../lib/errors";
import { body, frDate, idParam, localToday, pageQuery, paged, zDate, zId, zInt, zOptId, zOptStr, zStr } from "../../lib/http";
import { buildXlsx } from "../../lib/xlsx";
import { runHook } from "../hooks";
import type { AppEnv } from "../types";
import { createAccount, deleteAccount, listAccounts, renameAccount } from "./accounts";
import { assetsFromPurchase, assetsToCreate, notAnAsset, purchasesForAssets, recheckLine } from "./asset-lines";
import { deleteAsset, disposeAsset, listAssets, saveAsset, undoDisposal } from "./assets";
import { bankAccounts, bankView, bookLine, deleteLine, ignoreLine, importStatement, matchLine, matchSure, partyInvoices, payFromLine, release, settleInstruments } from "./bank";
import { followAccounts, bookCutoff, bookDepreciation, bookIncomeTax, bookStock, closeYear, monthStates, openingView, removeYearEntry, reopenFrom, saveOpening, startLedger, validateUntil, yearView } from "./closing";
import { chooseAccount, createEntry, deleteEntry, deleteModel, letterLines, listModels, loadEntry, saveModel, markReviewed, recordOperation, reverseEntry, unletter, updateEntry } from "./entries";
import { entriesCsv, ledgerWorkbook } from "./export";
import { declarationEntries, declarationsInBooks, payDeclaration, unpayDeclaration } from "./declarations";
import { overview } from "./overview";
import { accountLedger, statements, trialBalance, vatReport } from "./reports";
import { assertAccounts, ledgerSettings, openingDone, proposedVatAccounts, saveJournals, saveLedgerSettings, saveVatSplit, startedOn, vatSplit, workYear } from "./settings";
import { forgetSync, syncLedger } from "./sync";
import { saveTaxResult, taxResult } from "./tax";

export const LG = {
  view: "ledger.books.view",
  edit: "ledger.entries.edit",
  bank: "ledger.bank.manage",
  assets: "ledger.assets.manage",
  accounts: "ledger.accounts.manage",
  close: "ledger.books.close",
  export: "ledger.books.export",
  reopen: "ledger.books.reopen",
};
const ENTRY = "ledger.entry";

const zAccount = z.string().trim().regex(/^[1-7]\d{1,9}$/, "Un compte a de 2 à 10 chiffres et commence par 1 à 7.");
const byRate = z.record(z.string().regex(/^\d{1,5}$/), zAccount);
const vatCodes = z.object({ vatCollected: byRate, vatDeductible: byRate, vatAssets: byRate });
const zMonth = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Mois invalide.");
const zYear = z.string().regex(/^20\d{2}$/, "Année invalide.");
/** A month or a year in an address: a wrong one is a page that does not exist, not a fault of the server. */
const inUrl = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success) throw notFound("Page introuvable.");
  return r.data;
};
const zAmount = zInt().max(10_000_000_000_000, "Montant trop élevé.");
const partyKind = z.enum(["customer", "supplier"]).nullish().transform((v) => v ?? null);
const lineInput = z.object({ account: zAccount, partyKind, partyId: zOptId, label: zOptStr(200), debit: zAmount, credit: zAmount });
const zJournal = z.string().refine((j) => j !== "AN" && (j in JOURNALS || ledgerSettings().journals.some((x) => x.code === j)), "Journal inconnu.");
const ownJournals = z.array(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,3}$/, "De 2 à 4 lettres ou chiffres, une lettre d'abord."), label: zStr(60), account: zAccount.nullable() })).max(30);
const modelInput = z.object({ name: zStr(80), monthly: z.boolean(), journal: zJournal, label: zStr(200), lines: z.array(lineInput).max(100) });
const entryInput = z.object({ modelId: zOptId, journal: zJournal, date: zDate, label: zStr(200), piece: zOptStr(60), lines: z.array(lineInput).max(300) });
const operationInput = z.object({ date: zDate, piece: zOptStr(60) }).catchall(z.union([z.array(z.object({ kind: z.string().max(20), ht: z.number().int().min(-10_000_000_000_000).max(10_000_000_000_000), vatBp: z.number().int().min(0).max(10_000) })).max(50), z.string().max(300), z.number().int().min(0).max(10_000_000_000_000), z.boolean(), z.null()]));
const operationId = z.enum(OPERATIONS.map((o) => o.id) as [OperationId, ...OperationId[]]);
const assetInput = z.object({ label: zStr(200), account: zAccount, startDate: zDate, cost: zInt(1), rateBp: zInt().max(10_000, "100 % au plus."), openingDepreciation: zAmount, entryId: zOptId, notes: zOptStr(1000) });

/** Dates of a report: within one year, the current one up to today by default. */
function range(q: Record<string, string | undefined>): [string, string] {
  const start = startedOn();
  const to = zDate.safeParse(q.to).data ?? localToday();
  const from = zDate.safeParse(q.from).data ?? `${to.slice(0, 4)}-01-01`;
  if (from.slice(0, 4) !== to.slice(0, 4)) throw validationError({ to: "Choisissez deux dates de la même année : les charges et produits repartent à zéro au 1er janvier." });
  if (from > to) throw validationError({ to: "La fin est avant le début." });
  return [from < start && to >= start ? start : from, to];
}

function settingsView() {
  const s = ledgerSettings();
  const split = vatSplit(s);
  return { accounts: s.accounts, startedOn: s.startedOn, lockedUntil: s.lockedUntil, workYear: s.startedOn ? workYear() : null, openingDone: openingDone(), journals: s.journals, vatByRate: !!split, vatFrom: split?.from ?? null, vatAccounts: proposedVatAccounts(s) };
}

const file = (data: string | Buffer<ArrayBuffer>, name: string, type: string) => new Response(data, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });

const entries = new Hono<AppEnv>()
  .get("/", requirePerm(LG.view), (c) => {
    syncLedger();
    const p = pageQuery(c);
    const q = c.req.query();
    const where: string[] = ["1 = 1"];
    // "1 542,411" is one amount, not two words
    const words = normalizeSearch(p.q.replace(/(?<![\d.,])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?!\d)/g, (n) => n.replace(/\D/g, "")));
    const args: unknown[] = [];
    const add = (sql: string, ...v: unknown[]) => { where.push(sql); args.push(...v); };
    if (q.from) add("e.date >= ?", q.from);
    if (q.to) add("e.date <= ?", q.to);
    if (q.journal) add("e.journal = ?", q.journal);
    if (q.review === "1") add("e.review is not null");
    if (q.origin === "typed") add("e.source_key is null");
    if (q.origin === "auto") add("e.source_key is not null");
    if (q.account) add("exists (select 1 from ledger_lines x where x.entry_id = e.id and x.account like ?)", `${q.account.replace(/\D/g, "")}%`);
    for (const w of words.split(" ").filter(Boolean)) {
      const n = Number(w.replace(",", "."));
      add(`(sort_text(e.label) like ? or lower(e.piece) like ? or lower(e.number) like ?${Number.isFinite(n) ? " or exists (select 1 from ledger_lines x where x.entry_id = e.id and (x.debit = ? or x.credit = ? or x.account like ?))" : ""})`,
        `%${w}%`, `%${w}%`, `%${w}%`, ...(Number.isFinite(n) ? [Math.round(n * 1000), Math.round(n * 1000), `${w}%`] : []));
    }
    const cond = where.join(" and ");
    const total = raw().get<{ n: number }>(`select count(*) as n from ledger_entries e where ${cond}`, ...args)!;
    const items = raw().all(
      `select e.id, e.journal, e.date, e.label, e.piece, e.number, e.review, e.url, e.source_key is not null as automatic, e.bank_line_id is not null as reconciled,
         (select sum(l.debit) from ledger_lines l where l.entry_id = e.id) as amount,
         (select group_concat(distinct l.account) from ledger_lines l where l.entry_id = e.id and l.debit > 0) as debits, (select group_concat(distinct l.account) from ledger_lines l where l.entry_id = e.id and l.credit > 0) as credits
       from ledger_entries e where ${cond} order by e.date desc, e.id desc limit ? offset ?`, ...args, p.pageSize, p.offset);
    return c.json(paged(items, total.n, p));
  })
  .get("/:id", requirePerm(LG.view), (c) => c.json(loadEntry(idParam(c))))
  .post("/", requirePerm(LG.edit), async (c) => {
    const input = await body(c, entryInput);
    const id = db.transaction((tx) => {
      const id = createEntry(input, c.get("user"), tx);
      audit(c.get("user"), "create", ENTRY, id, `Écriture « ${input.label} »`, input, tx);
      return id;
    });
    return c.json(loadEntry(id), 201);
  })
  .put("/:id", requirePerm(LG.edit), async (c) => {
    const id = idParam(c);
    const input = await body(c, entryInput);
    db.transaction((tx) => {
      const before = loadEntry(id, tx);
      updateEntry(id, input, tx);
      audit(c.get("user"), "update", ENTRY, id, `Écriture « ${input.label} »`, { before, after: input }, tx);
    });
    return c.json(loadEntry(id));
  })
  .delete("/:id", requirePerm(LG.edit), (c) => {
    const id = idParam(c);
    db.transaction((tx) => {
      const before = loadEntry(id, tx);
      deleteEntry(id, tx);
      audit(c.get("user"), "delete", ENTRY, id, `Écriture « ${before.label} » supprimée`, before, tx);
    });
    return c.json({ ok: true });
  })
  .post("/:id/reverse", requirePerm(LG.edit), async (c) => {
    const { date } = await body(c, z.object({ date: zDate }));
    const id = db.transaction((tx) => {
      const id = reverseEntry(idParam(c), date, c.get("user"), tx);
      audit(c.get("user"), "create", ENTRY, id, "Écriture inverse", { of: idParam(c) }, tx);
      return id;
    });
    return c.json(loadEntry(id), 201);
  })
  .post("/:id/account", requirePerm(LG.edit), async (c) => {
    const id = idParam(c);
    const { account, always } = await body(c, z.object({ account: zAccount, always: z.boolean() }));
    db.transaction((tx) => {
      chooseAccount(id, account, always, tx);
      audit(c.get("user"), "update", ENTRY, id, `Compte ${account}${always ? ", pour tous les achats de ce fournisseur" : ""}`, undefined, tx);
    });
    return c.json(loadEntry(id));
  })
  .post("/:id/reviewed", requirePerm(LG.edit), (c) => {
    markReviewed(idParam(c));
    return c.json(loadEntry(idParam(c)));
  });

const bank = new Hono<AppEnv>()
  .get("/", requirePerm(LG.view), (c) => {
    startedOn();
    syncLedger();
    return c.json(bankAccounts());
  })
  .get("/:account", requirePerm(LG.view), (c) => {
    startedOn();
    return c.json(bankView(c.req.param("account")!));
  })
  .post("/:account/import", requirePerm(LG.bank), async (c) => {
    startedOn();
    const account = c.req.param("account")!;
    const { rows } = await body(c, z.object({ rows: z.array(z.object({ date: zDate, label: zStr(400), amount: zInt(-10_000_000_000_000) })).min(1, "Le relevé est vide.").max(5000, "5 000 lignes au plus par relevé.") }));
    return c.json(db.transaction((tx) => {
      const r = importStatement(account, rows, tx);
      audit(c.get("user"), "import", "ledger.bank", null, `Relevé ${account} : ${r.added} ligne(s)`, r, tx);
      return r;
    }));
  })
  .post("/:account/match", requirePerm(LG.bank), (c) => c.json({ matched: db.transaction((tx) => matchSure(c.req.param("account")!, tx)) }))
  .post("/lines/:id/match", requirePerm(LG.bank), async (c) => {
    const { entryIds } = await body(c, z.object({ entryIds: z.array(zId).max(200) }));
    db.transaction((tx) => matchLine(idParam(c), entryIds, tx));
    return c.json({ ok: true });
  })
  // changes the portfolio of cheques: its own right is needed too
  .post("/lines/:id/instruments", requirePerm(LG.bank), requirePerm("payments.instruments.manage"), async (c) => {
    const { ids } = await body(c, z.object({ ids: z.array(zId).min(1).max(200) }));
    db.transaction((tx) => {
      settleInstruments(idParam(c), ids, c.get("user"), tx);
      for (const id of ids) audit(c.get("user"), "paid", "payments.payment", id, "Encaissé ou débité, d'après le relevé de banque", undefined, tx);
    });
    return c.json({ ok: true });
  })
  .post("/lines/:id/entry", requirePerm(LG.bank), async (c) => {
    const input = await body(c, z.object({ account: zAccount, vatBp: zInt().max(10_000), vat: zAmount.nullish(), label: zOptStr(200), remember: z.boolean() }));
    const id = db.transaction((tx) => {
      const id = bookLine(idParam(c), input, c.get("user"), tx);
      audit(c.get("user"), "create", ENTRY, id, `Écriture d'après le relevé, compte ${input.account}`, input, tx);
      return id;
    });
    return c.json(loadEntry(id), 201);
  })
  .get("/lines/:id/party/:party", requirePerm(LG.bank), (c) => c.json(partyInvoices(idParam(c), inUrl(zId, Number(c.req.param("party"))))))
  // a payment of the module « Règlements »: the right to enter one is needed too
  .post("/lines/:id/payment", requirePerm(LG.bank), async (c) => {
    const user = c.get("user");
    const input = await body(c, z.object({ partyId: zId, documentIds: z.array(zId).max(500) }));
    const r = db.transaction((tx) => {
      const line = raw().get<{ amount: number }>("select amount from ledger_bank_lines where id = ?", idParam(c));
      const right = line && line.amount < 0 ? "payments.supplier.edit" : "payments.customer.edit";
      assertCan(user, right);
      const r = payFromLine(idParam(c), input, user, tx);
      audit(user, "create", "payments.payment", r.id, `Virement de ${r.name}, d'après le relevé de banque`, input, tx);
      return r;
    });
    return c.json(r, 201);
  })
  .post("/lines/:id/ignore", requirePerm(LG.bank), async (c) => {
    const { reason } = await body(c, z.object({ reason: zStr(200) }));
    db.transaction((tx) => ignoreLine(idParam(c), reason, tx));
    return c.json({ ok: true });
  })
  .post("/lines/:id/release", requirePerm(LG.bank), (c) => {
    db.transaction((tx) => release(idParam(c), tx));
    return c.json({ ok: true });
  })
  .delete("/lines/:id", requirePerm(LG.bank), (c) => {
    db.transaction((tx) => deleteLine(idParam(c), tx));
    return c.json({ ok: true });
  });

const assets = new Hono<AppEnv>()
  .get("/", requirePerm(LG.view), (c) => {
    startedOn();
    syncLedger();
    const year = zYear.safeParse(c.req.query("year")).data ?? localToday().slice(0, 4);
    return c.json({ year, items: listAssets(year), proposed: assetsToCreate() });
  })
  .post("/", requirePerm(LG.assets), async (c) => {
    const input = await body(c, assetInput);
    const id = db.transaction((tx) => {
      const { id } = saveAsset(input, null, tx);
      audit(c.get("user"), "create", "ledger.asset", id, input.label, input, tx);
      return id;
    });
    return c.json({ id }, 201);
  })
  // lines of supplier invoices, to say which ones last
  .get("/purchases", requirePerm(LG.assets), (c) => {
    if (!ledgerSettings().startedOn) return c.json({ items: [] });
    syncLedger();
    return c.json({ items: purchasesForAssets({ q: (c.req.query("q") ?? "").trim().slice(0, 100), id: Number(c.req.query("document")) || null }) });
  })
  .post("/from-purchase", requirePerm(LG.assets), async (c) => {
    startedOn();
    const { lines } = await body(c, z.object({ lines: z.array(z.object({ lineId: zId, label: zStr(200), account: zAccount, rateBp: zInt().max(10_000, "100 % au plus."), startDate: zDate, quantity: zInt(1), each: z.boolean() })).min(1, "Cochez au moins une ligne.").max(50) }));
    syncLedger();
    const ids = db.transaction((tx) => {
      const made = assetsFromPurchase(lines, tx);
      for (const a of made) audit(c.get("user"), "create", "ledger.asset", a.id, a.label, a, tx);
      return made.map((a) => a.id);
    });
    syncLedger();
    return c.json({ ids }, 201);
  })
  .post("/purchase-lines/:id/not-asset", requirePerm(LG.assets), async (c) => {
    startedOn();
    const { as } = await body(c, z.object({ as: z.enum(["expense", "goods"]) }));
    db.transaction((tx) => {
      const l = notAnAsset(idParam(c), as, tx);
      audit(c.get("user"), "update", "ledger.entry", l.documentId, `« ${l.description} » n'est pas une immobilisation`, { lineId: l.id, as }, tx);
    });
    syncLedger();
    return c.json({ ok: true });
  })
  .put("/:id", requirePerm(LG.assets), async (c) => {
    const input = await body(c, assetInput);
    db.transaction((tx) => {
      recheckLine(saveAsset(input, idParam(c), tx).moved);
      audit(c.get("user"), "update", "ledger.asset", idParam(c), input.label, input, tx);
    });
    return c.json({ id: idParam(c) });
  })
  .delete("/:id", requirePerm(LG.assets), (c) => {
    db.transaction((tx) => {
      const a = deleteAsset(idParam(c), tx);
      recheckLine(a.purchaseLineId);
      audit(c.get("user"), "delete", "ledger.asset", a.id, a.label, a, tx);
    });
    return c.json({ ok: true });
  })
  .post("/:id/dispose", requirePerm(LG.assets), async (c) => {
    const input = await body(c, z.object({ date: zDate, price: zAmount, treasury: zAccount }));
    db.transaction((tx) => {
      disposeAsset(idParam(c), input, c.get("user"), tx);
      audit(c.get("user"), "dispose", "ledger.asset", idParam(c), "Immobilisation cédée", input, tx);
    });
    return c.json({ ok: true });
  })
  .delete("/:id/dispose", requirePerm(LG.assets), (c) => {
    db.transaction((tx) => {
      const a = undoDisposal(idParam(c), tx);
      audit(c.get("user"), "update", "ledger.asset", a.id, `${a.label} : cession annulée`, { date: a.disposedOn, price: a.salePrice }, tx);
    });
    return c.json({ ok: true });
  });

const taxInput = z.object({
  regime: z.enum(Object.keys(TAX_REGIMES) as [TaxRegime, ...TaxRegime[]]), exempt: z.boolean(), note: zOptStr(1000),
  amounts: z.partialRecord(z.enum(TAX_LINES.map((l) => l.id) as [string, ...string[]]), zAmount).transform((a) => a as Record<string, number>),
  before: z.object({ losses: z.array(z.object({ year: zYear, amount: zAmount })).max(5), depreciation: zAmount }).optional(),
});
const closing = new Hono<AppEnv>()
  .get("/months", requirePerm(LG.view), (c) => {
    startedOn();
    syncLedger();
    const year = zYear.safeParse(c.req.query("year")).data ?? localToday().slice(0, 4);
    const s = ledgerSettings();
    const months = monthStates(year);
    const periods = months.filter((m) => m.state !== "future").map((m) => m.period);
    const paid = declarationsInBooks(db, periods);
    // null: the taxes are not followed here, or not by this user
    const declarations = runHook("declaration.months", db, periods, c.get("user")).flat().map((d) => ({ ...d, books: paid.get(d.period) ?? null }));
    return c.json({ year, openingDone: openingDone(), startedOn: s.startedOn, lockedUntil: s.lockedUntil, months, declarations: declarations.length ? declarations : null });
  })
  .post("/months/:period/validate", requirePerm(LG.close), (c) => {
    const period = inUrl(zMonth, c.req.param("period"));
    const n = db.transaction((tx) => {
      syncLedger(tx);
      const n = validateUntil(period, tx);
      audit(c.get("user"), "validate", "ledger.books", null, `Écritures validées jusqu'à ${periodLabel(period)} : ${n}`, undefined, tx);
      return n;
    });
    return c.json({ validated: n });
  })
  .post("/months/:period/reopen", requirePerm(LG.reopen), async (c) => {
    const period = inUrl(zMonth, c.req.param("period"));
    const { reason } = await body(c, z.object({ reason: zStr(500) }));
    db.transaction((tx) => {
      reopenFrom(period, tx);
      audit(c.get("user"), "reopen", "ledger.books", null, `Comptabilité rouverte depuis ${periodLabel(period)} : ${reason}`, { reason }, tx);
    });
    return c.json({ ok: true });
  })
  .get("/opening", requirePerm(LG.view), (c) => c.json(openingView()))
  .put("/opening", requirePerm(LG.close), async (c) => {
    const { lines } = await body(c, z.object({ lines: z.array(lineInput).max(3000) }));
    db.transaction((tx) => {
      saveOpening(lines, c.get("user"), tx);
      audit(c.get("user"), "update", "ledger.books", null, `Soldes de départ : ${lines.length} compte(s)`, { lines }, tx);
    });
    return c.json(openingView());
  })
  .get("/years/:year", requirePerm(LG.view), (c) => {
    startedOn();
    return c.json(yearView(inUrl(zYear, c.req.param("year")), c.get("user")));
  })
  .get("/years/:year/tax-result", requirePerm(LG.view), (c) => {
    syncLedger();
    return c.json(taxResult(inUrl(zYear, c.req.param("year"))));
  })
  .put("/years/:year/tax-result", requirePerm(LG.close), async (c) => {
    const year = inUrl(zYear, c.req.param("year"));
    const { before, ...input } = await body(c, taxInput);
    db.transaction((tx) => {
      syncLedger(tx);
      saveTaxResult(year, input, before, tx);
      audit(c.get("user"), "update", "ledger.books", null, `Résultat fiscal ${year}`, { ...input, before }, tx);
    });
    return c.json(taxResult(year));
  })
  .put("/years/:year/:step", requirePerm(LG.close), async (c) => {
    const year = inUrl(zYear, c.req.param("year"));
    const step = c.req.param("step");
    const { amount, remove } = await body(c, z.object({ amount: zAmount.optional(), remove: z.boolean().optional() }));
    if (step !== "cutoff" && step !== "stock" && step !== "depreciation" && step !== "tax") throw notFound();
    if (!remove && (step === "stock" || step === "tax") && amount == null) throw validationError({ amount: "Montant requis." });
    db.transaction((tx) => {
      syncLedger(tx);
      if (remove) removeYearEntry(year, step, c.get("user"), tx);
      else if (step === "cutoff") bookCutoff(year, c.get("user"), tx);
      else if (step === "stock") bookStock(year, amount!, c.get("user"), tx);
      else if (step === "tax") bookIncomeTax(year, amount!, c.get("user"), tx);
      else bookDepreciation(year, c.get("user"), tx);
      audit(c.get("user"), remove ? "delete" : "create", "ledger.books", null, `Fin d'exercice ${year} : ${{ cutoff: "livré ou reçu, pas facturé", stock: "variation du stock", depreciation: "amortissements", tax: "impôt sur les bénéfices" }[step]}${remove ? " (retiré)" : ""}`, { amount }, tx);
    });
    return c.json(yearView(year, c.get("user")));
  })
  .post("/years/:year/close", requirePerm(LG.close), (c) => {
    const year = inUrl(zYear, c.req.param("year"));
    db.transaction((tx) => {
      closeYear(year, c.get("user"), tx);
      audit(c.get("user"), "close", "ledger.books", null, `Exercice ${year} clôturé`, undefined, tx);
    });
    return c.json(yearView(year, c.get("user")));
  });

const roles = z.object(Object.fromEntries(Object.keys(LEDGER_ROLES).map((r) => [r, zAccount])) as Record<LedgerRole, typeof zAccount>);

export const ledgerRoutes = () => new Hono<AppEnv>()
  // a rollback after a sync inside a transaction must not leave the memory ahead of the database
  .use("*", async (c, next) => {
    await next();
    if (c.res.status >= 400) forgetSync();
  })
  .get("/overview", requirePerm(LG.view), (c) => c.json(overview(c.get("user"), zYear.safeParse(c.req.query("year")).data)))
  .post("/start", requirePerm(LG.close), async (c) => {
    const { year } = await body(c, z.object({ year: zYear }));
    if (year > localToday().slice(0, 4)) throw validationError({ year: "Cette année n'a pas commencé." });
    db.transaction((tx) => {
      startLedger(year, tx);
      audit(c.get("user"), "start", "ledger.books", null, `Comptabilité démarrée au 1er janvier ${year}`, undefined, tx);
    });
    return c.json(overview(c.get("user")));
  })
  /** Names only, to put a customer or a supplier on a line. */
  .get("/parties", requirePerm(LG.view), (c) => c.json({
    customer: raw().all("select id, code, name from customers order by name"),
    supplier: raw().all("select id, code, name from suppliers order by name"),
  }))
  .get("/accounts", requirePerm(LG.view), (c) => c.json(listAccounts()))
  .post("/accounts", requirePerm(LG.accounts), async (c) => {
    const { code, label } = await body(c, z.object({ code: zAccount, label: zStr(120) }));
    db.transaction((tx) => {
      createAccount(code, label, tx);
      audit(c.get("user"), "create", "ledger.account", null, `Compte ${code} · ${label}`, undefined, tx);
    });
    return c.json({ code, label }, 201);
  })
  .put("/accounts/:code", requirePerm(LG.accounts), async (c) => {
    const { label } = await body(c, z.object({ label: zStr(120) }));
    db.transaction((tx) => {
      renameAccount(c.req.param("code")!, label, tx);
      audit(c.get("user"), "update", "ledger.account", null, `Compte ${c.req.param("code")} · ${label}`, undefined, tx);
    });
    return c.json({ ok: true });
  })
  .delete("/accounts/:code", requirePerm(LG.accounts), (c) => {
    db.transaction((tx) => {
      deleteAccount(c.req.param("code")!, tx);
      audit(c.get("user"), "delete", "ledger.account", null, `Compte ${c.req.param("code")} supprimé`, undefined, tx);
    });
    return c.json({ ok: true });
  })
  .get("/settings", requirePerm(LG.view, LG.accounts), (c) => c.json(settingsView()))
  .put("/settings", requirePerm(LG.accounts), async (c) => {
    const input = await body(c, z.object({ accounts: roles, journals: ownJournals.optional(), vatByRate: z.boolean().optional(), vatAccounts: vatCodes.optional() }));
    db.transaction((tx) => {
      assertAccounts(Object.values(input.accounts), tx);
      const before = ledgerSettings(tx);
      const was = { accounts: before.accounts, vatByRate: !!vatSplit(before), vatAccounts: proposedVatAccounts(before, tx) };
      const after = { ...was, ...input };
      for (const r of ["customers", "suppliers", "vatCollected", "vatDeductible", "vatAssets", "vatDue", "vatCredit"] as const) {
        const other = (Object.keys(input.accounts) as LedgerRole[]).find((k) => k !== r && input.accounts[k] === input.accounts[r]);
        if (other) throw validationError({ account: `« ${LEDGER_ROLES[r].label} » et « ${LEDGER_ROLES[other].label} » ont le même compte ${input.accounts[r]} : leurs montants se mélangeraient.` });
      }
      saveLedgerSettings({ accounts: input.accounts }, tx);
      saveVatSplit({ on: after.vatByRate, accounts: after.vatAccounts }, before, tx);
      followAccounts(before, tx);
      if (input.journals) saveJournals(input.journals, tx);
      audit(c.get("user"), "update", "ledger.settings", null, after.vatByRate === was.vatByRate ? "Comptes des écritures automatiques" : after.vatByRate ? "TVA séparée par taux" : "TVA sur un seul compte par type", { before: was, after }, tx);
    });
    forgetSync();
    return c.json(settingsView());
  })
  /** TVA by type and rate: in the accounts, declared, left. */
  .get("/vat", requirePerm(LG.view), (c) => {
    const [from, to] = range(c.req.query());
    syncLedger();
    return c.json({ from, to, ...vatReport(from, to) });
  })
  .route("/entries", entries)
  .get("/models", requirePerm(LG.view), (c) => c.json(listModels()))
  .post("/models", requirePerm(LG.edit), async (c) => {
    const input = await body(c, modelInput);
    const id = db.transaction((tx) => {
      const id = saveModel(null, input, tx);
      audit(c.get("user"), "create", "ledger.model", id, `Modèle « ${input.name} »`, input, tx);
      return id;
    });
    return c.json({ id }, 201);
  })
  .put("/models/:id", requirePerm(LG.edit), async (c) => {
    const input = await body(c, modelInput);
    db.transaction((tx) => {
      saveModel(idParam(c), input, tx);
      audit(c.get("user"), "update", "ledger.model", idParam(c), `Modèle « ${input.name} »`, input, tx);
    });
    return c.json({ id: idParam(c) });
  })
  .delete("/models/:id", requirePerm(LG.edit), (c) => {
    db.transaction((tx) => {
      const m = deleteModel(idParam(c), tx);
      audit(c.get("user"), "delete", "ledger.model", m.id, `Modèle « ${m.name} » supprimé`, m, tx);
    });
    return c.json({ ok: true });
  })
  .post("/operations/:id", requirePerm(LG.edit), async (c) => {
    const id = operationId.safeParse(c.req.param("id")).data;
    if (!id) throw notFound("Opération inconnue.");
    const input = (await body(c, operationInput)) as OperationInput;
    const entry = db.transaction((tx) => {
      const entry = recordOperation(id, input, c.get("user"), tx);
      audit(c.get("user"), "create", ENTRY, entry, `Opération « ${OPERATIONS.find((o) => o.id === id)!.label} »`, input, tx);
      return entry;
    });
    return c.json(loadEntry(entry), 201);
  })
  .get("/declarations/:period", requirePerm(LG.view), (c) => {
    startedOn();
    syncLedger();
    return c.json(declarationEntries(c.req.param("period")!));
  })
  .delete("/declarations/:period/pay", requirePerm(LG.edit), (c) => {
    const period = c.req.param("period")!;
    db.transaction((tx) => {
      const id = unpayDeclaration(period, tx);
      audit(c.get("user"), "delete", ENTRY, id, `Paiement de la déclaration de ${periodLabel(period)} retiré`, undefined, tx);
    });
    return c.json({ ok: true });
  })
  .post("/declarations/:period/pay", requirePerm(LG.edit), async (c) => {
    const input = await body(c, z.object({ date: zDate, account: zAccount }));
    const period = c.req.param("period")!;
    const id = db.transaction((tx) => {
      assertAccounts([input.account], tx);
      const id = payDeclaration(period, input, c.get("user"), tx);
      audit(c.get("user"), "create", ENTRY, id, `Paiement de la déclaration de ${periodLabel(period)}`, input, tx);
      return id;
    });
    return c.json(loadEntry(id), 201);
  })
  .post("/letter", requirePerm(LG.edit), async (c) => {
    const { lineIds } = await body(c, z.object({ lineIds: z.array(zId).max(500) }));
    return c.json({ letter: db.transaction((tx) => letterLines(lineIds, tx)) });
  })
  .post("/unletter/:id", requirePerm(LG.edit), (c) => {
    db.transaction((tx) => unletter(idParam(c), tx));
    return c.json({ ok: true });
  })
  .get("/balance", requirePerm(LG.view), (c) => {
    const [from, to] = range(c.req.query());
    syncLedger();
    return c.json({ from, to, items: trialBalance(from, to, c.req.query("parties") === "1") });
  })
  .get("/account/:code", requirePerm(LG.view), (c) => {
    const [from, to] = range(c.req.query());
    syncLedger();
    const code = c.req.param("code")!;
    const account = listAccounts().find((a) => a.code === code);
    if (!account) throw notFound("Compte introuvable.");
    const kind = c.req.query("partyKind");
    const partyId = Number(c.req.query("partyId"));
    const party = (kind === "customer" || kind === "supplier") && partyId ? { kind, id: partyId } as const : null;
    const partyName = party ? raw().get<{ name: string }>(`select name from ${party.kind}s where id = ?`, party.id)?.name ?? null : null;
    return c.json({ from, to, account, partyName, ...accountLedger(code, from, to, party) });
  })
  .get("/statements", requirePerm(LG.view), (c) => {
    const [, to] = range(c.req.query());
    syncLedger();
    const locked = ledgerSettings().lockedUntil;
    return c.json({ to, provisional: !locked || locked < to, ...statements(to) });
  })
  .get("/export/entries", requirePerm(LG.export), (c) => {
    const [from, to] = range(c.req.query());
    const data = entriesCsv(from, to);
    audit(c.get("user"), "export", "ledger.books", null, `Écritures du ${frDate(from)} au ${frDate(to)}`, { from, to });
    return file(data, `ecritures_${from}_${to}.csv`, "text/csv; charset=utf-8");
  })
  .get("/export/workbook", requirePerm(LG.export), (c) => {
    const [from, to] = range(c.req.query());
    const data = buildXlsx(ledgerWorkbook(from, to));
    audit(c.get("user"), "export", "ledger.books", null, `Livres comptables du ${frDate(from)} au ${frDate(to)}`, { from, to });
    return file(data, `comptabilite_${from}_${to}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  })
  .route("/bank", bank)
  .route("/assets", assets)
  .route("/closing", closing);
