import { and, eq, gt } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { FILERS, formatAmount, periodEnd, periodLabel, type Filer } from "@app/shared";
import { requirePerm } from "../../core/auth";
import { assertFresh, audit, closingSettings, nextVersion, setSetting } from "../../core/services";
import { db } from "../../db/client";
import { AppError, conflict, notFound, validationError } from "../../lib/errors";
import { body, localToday, zDate, zInt, zOptStr, zStr } from "../../lib/http";
import type { ApiModule, AppEnv } from "../types";
import { taxDeclarations } from "./schema";
import { blockers, declarationRow, journal, loadDeclaration, taxSettings, withholdings, yearOverview } from "./service";

const AC = {
  view: "accounting.declaration.view",
  edit: "accounting.declaration.edit",
  file: "accounting.declaration.file",
  reopen: "accounting.declaration.reopen",
  settings: "accounting.settings.manage",
};
const ENTITY = "accounting.declaration";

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
    return c.json({ year, items: yearOverview(year) });
  })
  .get("/:period", requirePerm(AC.view), (c) => c.json(loadDeclaration(periodParam(c.req.param("period")))))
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
    return c.json(loadDeclaration(period));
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
    return c.json(loadDeclaration(period));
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
    return c.json(loadDeclaration(period));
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
      // closed further by hand since: that decision stands
      if (closingSettings(tx).closedUntil === periodEnd(period)) setSetting("closing", { closedUntil: row.previousClosedUntil }, tx);
      tx.update(taxDeclarations)
        .set({ status: "draft", snapshot: null, filedOn: null, reference: null, filedBy: null, previousClosedUntil: null, reopened: row.reopened + 1, updatedAt: nextVersion(row.updatedAt) })
        .where(eq(taxDeclarations.id, row.id)).run();
      audit(c.get("user"), "reopen", ENTITY, row.id, `Déclaration ${periodLabel(period)} rouverte : ${reason}`, { reason, filedOn: row.filedOn, reference: row.reference, snapshot: row.snapshot }, tx);
    });
    return c.json(loadDeclaration(period));
  });

export const accountingModule: ApiModule = {
  id: "accounting",
  name: "Comptabilité",
  description: "Déclaration mensuelle des impôts, journaux de TVA et de retenues, contrôles avant dépôt.",
  dependsOn: ["products", "sales", "purchases", "payments"],
  permissions: [
    { key: AC.view, label: "Voir les déclarations et les journaux (ventes, achats, retenues)", group: "Déclarations" },
    { key: AC.edit, label: "Compléter une déclaration (salaires, importations…)", group: "Déclarations" },
    { key: AC.file, label: "Marquer une déclaration comme déposée (clôture le mois)", group: "Déclarations" },
    { key: AC.settings, label: "Paramètres fiscaux (échéance, taux)", group: "Déclarations" },
    { key: AC.reopen, label: "Rouvrir une déclaration déposée (rouvre le mois)", group: "Réservé à l'administrateur" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/declarations", declarations)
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
};
