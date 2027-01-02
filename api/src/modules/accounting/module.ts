import { and, eq, gt, lt } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { buildTejXml, FILERS, formatAmount, periodEnd, periodLabel, tejFileName, type Filer } from "@app/shared";
import { can, requirePerm } from "../../core/auth";
import { assertFresh, audit, closingSettings, nextVersion, setSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { AppError, conflict, notFound, validationError } from "../../lib/errors";
import { body, idParam, localToday, zDate, zInt, zOptStr, zStr } from "../../lib/http";
import { buildXlsx } from "../../lib/xlsx";
import { supplierFiscalFields, supplierSearch } from "../products/module";
import { suppliers } from "../products/schema";
import type { ApiModule, AppEnv } from "../types";
import { buildDossier, dossierLabel, dossierName, dossierPreview, periodsBetween } from "./dossier";
import { accountingFacts, accountingStory } from "./ask";
import { accountingRadar, monthsToFollow } from "./radar";
import { taxDeclarations, tejFiles } from "./schema";
import { blockers, declarationMonths, declarationRow, declarationView, journal, loadDeclaration, taxSettings, withholdings, yearOverview } from "./service";
import { tejFile, tejFilesOf, tejMonth } from "./tej";

const AC = {
  view: "accounting.declaration.view",
  edit: "accounting.declaration.edit",
  file: "accounting.declaration.file",
  reopen: "accounting.declaration.reopen",
  settings: "accounting.settings.manage",
  tej: "accounting.tej.file",
  suppliers: "accounting.suppliers.fiscal",
  dossier: "accounting.dossier.export",
};
const ENTITY = "accounting.declaration";
const TEJ_ENTITY = "accounting.tej";

const baseAndVat = z.object({ base: zInt(), vat: zInt() });
const inputsSchema = z.object({
  openingCredit: zInt().nullable(),
  exports: zInt(),
  realEstate: baseAndVat,
  equipmentLocal: baseAndVat,
  equipmentImport: baseAndVat,
  otherLocal: baseAndVat,
  otherImport: baseAndVat,
  vatWithheld: zInt(),
  vatDeductionOther: zInt(),
  vatRepayOther: zInt(),
  payrollGross: zInt(),
  salaryTax: zInt(),
  salaryCss: zInt(),
  otherWithholdings: z.array(z.object({ label: zStr(100), base: zInt(), amount: zInt() })).max(30),
  otherTaxes: z.array(z.object({ label: zStr(100), amount: zInt() })).max(30),
  notes: z.string().trim().max(2000).default(""),
});
const settingsSchema = z.object({
  filer: z.enum(Object.keys(FILERS) as [Filer, ...Filer[]]),
  tfpBp: zInt().max(10000),
  foprolosBp: zInt().max(10000),
  tclBp: zInt().max(10000),
  tclExportBp: zInt().max(10000),
  minimumDue: zInt(),
  cashThreshold: zInt(1),
});
const version = z.string().nullish();

const isPeriod = (p: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(p);
/** A month that has begun. */
function periodParam(p: string | undefined): string {
  if (!p || !isPeriod(p) || p > localToday().slice(0, 7)) throw notFound("Période introuvable.");
  return p;
}

const declarations = new Hono<AppEnv>()
  .get("/", requirePerm(AC.view), (c) => {
    const year = c.req.query("year") ?? localToday().slice(0, 4);
    if (!/^20\d{2}$/.test(year)) throw notFound("Année introuvable.");
    const today = localToday();
    const before = year === today.slice(0, 4) ? monthsToFollow(today).filter((p) => p < `${year}-01` && declarationRow(p)?.status !== "filed") : [];
    return c.json({ year, items: yearOverview(year, before) });
  })
  .get("/:period", requirePerm(AC.view), (c) => c.json(declarationView(periodParam(c.req.param("period")))))
  .put("/:period", requirePerm(AC.edit), async (c) => {
    const period = periodParam(c.req.param("period"));
    const { inputs, updatedAt } = await body(c, z.object({ inputs: inputsSchema, updatedAt: version }));
    db.transaction((tx) => {
      const row = declarationRow(period, tx);
      if (row?.status === "filed") throw conflict("Cette déclaration est déposée : rouvrez-la pour la corriger.");
      let id = row?.id;
      if (row) {
        // nothing loaded, and yet someone saved: the same as an old version
        if (!updatedAt) throw new AppError(409, "stale", "Cette déclaration a été modifiée entre-temps. Rechargez-la avant de continuer.");
        assertFresh(tx, ENTITY, row.id, row.updatedAt, updatedAt);
        tx.update(taxDeclarations).set({ inputs, updatedAt: nextVersion(row.updatedAt) }).where(eq(taxDeclarations.id, row.id)).run();
      } else id = tx.insert(taxDeclarations).values({ period, inputs }).returning({ id: taxDeclarations.id }).get().id;
      audit(c.get("user"), "update", ENTITY, id!, `Déclaration ${periodLabel(period)}`, { before: row?.inputs ?? null, after: inputs }, tx);
    });
    return c.json(declarationView(period));
  })
  /** Freezes the figures and closes the month: its documents can't change any more. */
  .post("/:period/file", requirePerm(AC.file), async (c) => {
    const period = periodParam(c.req.param("period"));
    const input = await body(c, z.object({ filedOn: zDate, reference: zOptStr(100), total: zInt(), vatCredit: zInt() }));
    const end = periodEnd(period);
    if (input.filedOn > localToday()) throw validationError({ filedOn: "La date de dépôt ne peut pas être dans le futur." });
    if (input.filedOn <= end) throw validationError({ filedOn: "Une déclaration se dépose après la fin du mois." });
    const user = c.get("user");
    db.transaction((tx) => {
      const d = loadDeclaration(period, tx);
      if (d.status === "filed") throw conflict("Cette déclaration est déjà déposée.");
      const blocked = blockers(d.checks);
      if (blocked) throw conflict(`Dépôt impossible : ${blocked}.`);
      if (d.declaration.total !== input.total || d.declaration.vat.credit !== input.vatCredit) {
        throw new AppError(409, "stale", "Des documents de ce mois ont changé depuis l'affichage. Rechargez la déclaration et vérifiez-la avant de la déposer.");
      }
      const { closedUntil } = closingSettings(tx);
      const values = {
        status: "filed" as const, inputs: d.inputs, snapshot: { figures: d.figures, declaration: d.declaration }, filedOn: input.filedOn, reference: input.reference,
        filedBy: user.id, previousClosedUntil: closedUntil,
      };
      const row = declarationRow(period, tx);
      const id = row
        ? (tx.update(taxDeclarations).set({ ...values, updatedAt: nextVersion(row.updatedAt) }).where(eq(taxDeclarations.id, row.id)).run(), row.id)
        : tx.insert(taxDeclarations).values({ period, ...values }).returning({ id: taxDeclarations.id }).get().id;
      if (!closedUntil || closedUntil < end) setSetting("closing", { closedUntil: end }, tx);
      audit(user, "file", ENTITY, id, `Déclaration ${periodLabel(period)} déposée : ${formatAmount(d.declaration.total)} DT`, { reference: input.reference, filedOn: input.filedOn, declaration: d.declaration }, tx);
    });
    return c.json(declarationView(period));
  })
  .put("/:period/reference", requirePerm(AC.file), async (c) => {
    const period = periodParam(c.req.param("period"));
    const { reference } = await body(c, z.object({ reference: zOptStr(100) }));
    db.transaction((tx) => {
      const row = declarationRow(period, tx);
      if (row?.status !== "filed") throw conflict("Cette déclaration n'est pas déposée.");
      tx.update(taxDeclarations).set({ reference }).where(eq(taxDeclarations.id, row.id)).run();
      audit(c.get("user"), "update", ENTITY, row.id, `Déclaration ${periodLabel(period)} : n° de dépôt`, { before: row.reference, after: reference }, tx);
    });
    return c.json(declarationView(period));
  })
  /** For a corrective declaration. The log keeps what had been filed. */
  .post("/:period/reopen", requirePerm(AC.reopen), async (c) => {
    const period = periodParam(c.req.param("period"));
    const { reason } = await body(c, z.object({ reason: zStr(500) }));
    db.transaction((tx) => {
      const row = declarationRow(period, tx);
      if (row?.status !== "filed") throw conflict("Cette déclaration n'est pas déposée.");
      const later = tx.select({ period: taxDeclarations.period }).from(taxDeclarations).where(and(eq(taxDeclarations.status, "filed"), gt(taxDeclarations.period, period))).orderBy(taxDeclarations.period).all().at(-1);
      if (later) throw conflict(`La déclaration de ${periodLabel(later.period)} est déposée et reprend ce mois : rouvrez-la d'abord.`);
      // closed further by hand since: that decision stands. Months filed in another order stay closed
      if (closingSettings(tx).closedUntil === periodEnd(period)) {
        const filed = tx.select({ period: taxDeclarations.period }).from(taxDeclarations).where(and(eq(taxDeclarations.status, "filed"), lt(taxDeclarations.period, period))).orderBy(taxDeclarations.period).all().at(-1);
        const closedUntil = [row.previousClosedUntil, filed && periodEnd(filed.period)].filter((d) => !!d).sort().at(-1) ?? null;
        setSetting("closing", { closedUntil }, tx);
      }
      // what was filed stays on the row: the next one is a rectification of it
      tx.update(taxDeclarations)
        .set({ status: "draft", previousClosedUntil: null, reopened: row.reopened + 1, updatedAt: nextVersion(row.updatedAt) })
        .where(eq(taxDeclarations.id, row.id)).run();
      audit(c.get("user"), "reopen", ENTITY, row.id, `Déclaration ${periodLabel(period)} rouverte : ${reason}`, { reason, filedOn: row.filedOn, reference: row.reference, snapshot: row.snapshot }, tx);
    });
    return c.json(declarationView(period));
  });

/** Certificates of the retenues à la source, for the TEJ platform. The user uploads the files there. */
const tej = new Hono<AppEnv>()
  .get("/files/:id", requirePerm(AC.view), (c) => {
    const f = tejFile(idParam(c));
    return c.json({ id: f.id, name: f.name, content: f.content });
  })
  .post("/files/:id/accept", requirePerm(AC.tej), async (c) => {
    const id = idParam(c);
    const input = await body(c, z.object({ acceptedOn: zDate, reference: zOptStr(100) }));
    if (input.acceptedOn > localToday()) throw validationError({ acceptedOn: "La date de dépôt ne peut pas être dans le futur." });
    const period = db.transaction((tx) => {
      const f = tejFile(id, tx);
      if (f.status === "accepted") throw conflict("Ce fichier est déjà marqué comme déposé.");
      tx.update(tejFiles).set({ status: "accepted", ...input }).where(eq(tejFiles.id, id)).run();
      audit(c.get("user"), "accept", TEJ_ENTITY, id, `Fichier TEJ ${f.name} déposé`, input, tx);
      return f.period;
    });
    return c.json(tejMonth(period));
  })
  /** Refused by TEJ, or never sent. Only the latest: the later ones are built on it. */
  .post("/files/:id/discard", requirePerm(AC.tej), (c) => {
    const id = idParam(c);
    const period = db.transaction((tx) => {
      const f = tejFile(id, tx);
      if (tejFilesOf(f.period, tx).at(-1)!.id !== id) throw conflict("Un fichier plus récent existe pour ce mois : retirez-le d'abord.");
      tx.delete(tejFiles).where(eq(tejFiles.id, id)).run();
      audit(c.get("user"), "discard", TEJ_ENTITY, id, `Fichier TEJ ${f.name} retiré`, { status: f.status, acceptedOn: f.acceptedOn, reference: f.reference, content: f.content }, tx);
      return f.period;
    });
    return c.json(tejMonth(period));
  })
  .get("/:period", requirePerm(AC.view), (c) => c.json(tejMonth(periodParam(c.req.param("period")))))
  .post("/:period/prepare", requirePerm(AC.tej), async (c) => {
    const period = periodParam(c.req.param("period"));
    const { version } = await body(c, z.object({ version: z.string() }));
    db.transaction((tx) => {
      const m = tejMonth(period, tx);
      if (m.pending) throw conflict("Un fichier est déjà prêt pour ce mois : marquez-le comme déposé, ou retirez-le.");
      if (!m.declarant) throw conflict(m.declarantIssue!);
      if (!m.next) throw conflict("Il n'y a rien à envoyer pour ce mois.");
      if (m.next.version !== version) throw new AppError(409, "stale", "Des règlements ont changé depuis l'affichage. Vérifiez la liste avant de préparer le fichier.");
      const { act, changes } = m.next;
      const name = tejFileName(m.declarant, period, act);
      const content = buildTejXml(m.declarant, period, act, changes);
      const { id } = tx.insert(tejFiles).values({ period, act, name, content, changes, createdBy: c.get("user").id }).returning({ id: tejFiles.id }).get();
      audit(c.get("user"), "create", TEJ_ENTITY, id, `Fichier TEJ ${name} préparé`, { add: changes.add.map((x) => x.ref), modify: changes.modify.map((x) => x.ref), cancel: changes.cancel }, tx);
    });
    return c.json(tejMonth(period), 201);
  });

/** Completing a supplier for the tax office, for someone who does not manage suppliers. */
const fiscalSchema = z.object(supplierFiscalFields);
const FISCAL = {
  id: suppliers.id, code: suppliers.code, name: suppliers.name, contactName: suppliers.contactName, matriculeFiscal: suppliers.matriculeFiscal, phone: suppliers.phone, email: suppliers.email,
  address: suppliers.address, city: suppliers.city, withholdingCode: suppliers.withholdingCode, taxCategory: suppliers.taxCategory, cin: suppliers.cin, birthDate: suppliers.birthDate,
};
function fiscalSupplier(id: number, tx: Tx = db) {
  const s = tx.select(FISCAL).from(suppliers).where(eq(suppliers.id, id)).get();
  if (!s) throw notFound("Fournisseur introuvable.");
  return s;
}
const fiscal = new Hono<AppEnv>()
  .get("/:id/fiscal", requirePerm(AC.suppliers), (c) => c.json(fiscalSupplier(idParam(c))))
  .put("/:id/fiscal", requirePerm(AC.suppliers), async (c) => {
    const id = idParam(c);
    const input = await body(c, fiscalSchema);
    db.transaction((tx) => {
      const before = fiscalSupplier(id, tx);
      tx.update(suppliers).set({ ...input, search: supplierSearch({ ...before, ...input }) }).where(eq(suppliers.id, id)).run();
      const changed = (Object.keys(input) as (keyof typeof input)[]).filter((k) => before[k] !== input[k]);
      audit(c.get("user"), "update", "products.supplier", id, `${before.code} · ${before.name} : identité fiscale`, Object.fromEntries(changed.map((k) => [k, { before: before[k], after: input[k] }])), tx);
    });
    return c.json(fiscalSupplier(id));
  });

const MAX_MONTHS = 12;
/** Months of the dossier, both included. */
function rangeQuery(q: Record<string, string | undefined>): [string, string] {
  const [from, to] = [periodParam(q.from), periodParam(q.to)];
  if (from > to) throw validationError({ to: "La fin est avant le début." });
  if (periodsBetween(from, to).length > MAX_MONTHS) throw validationError({ to: `${MAX_MONTHS} mois au plus.` });
  return [from, to];
}
/** The figures of some months in one workbook, for the accountant who prepares or checks the taxes. */
const dossier = new Hono<AppEnv>()
  .get("/", requirePerm(AC.dossier), (c) => c.json(dossierPreview(...rangeQuery(c.req.query()))))
  .get("/file", requirePerm(AC.dossier), (c) => {
    const [from, to] = rangeQuery(c.req.query());
    const data = buildXlsx(buildDossier(from, to).sheets);
    audit(c.get("user"), "export", "accounting.dossier", null, `Dossier fiscal ${dossierLabel(from, to)}`, { from, to });
    return c.body(data, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${dossierName(from, to)}"`,
      "Cache-Control": "no-store",
    });
  });

export const accountingModule: ApiModule = {
  id: "accounting",
  name: "Impôts",
  description: "Déclaration mensuelle des impôts, journaux de TVA et de retenues, contrôles avant dépôt.",
  dependsOn: ["products", "sales", "purchases", "payments"],
  permissions: [
    { key: AC.view, label: "Voir les déclarations et les journaux (ventes, achats, retenues)", group: "Déclarations" },
    { key: AC.edit, label: "Compléter une déclaration (salaires, importations…)", group: "Déclarations" },
    { key: AC.file, label: "Marquer une déclaration comme déposée (clôture le mois)", group: "Déclarations" },
    { key: AC.tej, label: "Préparer et suivre le fichier TEJ des retenues", group: "Déclarations" },
    { key: AC.suppliers, label: "Compléter l'identité fiscale des fournisseurs (matricule, coordonnées, retenue)", group: "Déclarations" },
    { key: AC.dossier, label: "Télécharger le dossier fiscal (Excel) pour l'expert-comptable", group: "Déclarations" },
    { key: AC.settings, label: "Paramètres fiscaux (échéance, taux)", group: "Déclarations" },
    { key: AC.reopen, label: "Rouvrir une déclaration déposée (rouvre le mois)", group: "Réservé à l'administrateur" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/declarations", declarations)
      .route("/tej", tej)
      .route("/dossier", dossier)
      .route("/suppliers", fiscal)
      .get("/journal/:kind", requirePerm(AC.view), (c) => {
        const period = periodParam(c.req.query("period"));
        const [from, to] = [`${period}-01`, periodEnd(period)];
        const kind = c.req.param("kind");
        if (kind === "sales" || kind === "purchases") return c.json({ period, items: journal(kind, from, to) });
        if (kind === "withheld" || kind === "suffered") return c.json({ period, items: withholdings(kind === "withheld" ? "supplier" : "customer", from, to) });
        throw notFound();
      })
      .get("/settings", requirePerm(AC.view, AC.settings), (c) => c.json(taxSettings()))
      .put("/settings", requirePerm(AC.settings), async (c) => {
        const input = await body(c, settingsSchema);
        const before = taxSettings();
        setSetting("accounting", input);
        audit(c.get("user"), "update", "accounting.settings", null, "Paramètres fiscaux", { before, after: input });
        return c.json(taxSettings());
      }),
  hooks: {
    "radar.report": ({ user, today, settings }) => (can(user, AC.view) ? accountingRadar(today, settings) : { signals: [] }),
    "ask.facts": ({ user, today, question }) => (can(user, AC.view) ? accountingFacts(today, question) : []),
    "ask.story": ({ user, today, module, id }) => (can(user, AC.view) ? accountingStory(today, module, id) : null),
    "declaration.months": (tx, periods, user) => (can(user, AC.view) ? declarationMonths(periods, tx) : []),
  },
};
