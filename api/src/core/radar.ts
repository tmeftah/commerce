import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_RADAR_SETTINGS, formatAmount, RADAR_COMPARES, RADAR_PERIODS, radarRange, radarWeeks, shiftDate, sortSignals, type RadarCompare, type RadarFigure, type RadarFlow, type RadarPart, type RadarPeriod, type RadarSettings, type RadarView } from "@app/shared";
import { config } from "../config";
import { latestBackupAge } from "../lib/backup";
import { readBackupStatus } from "../lib/backup-job";
import { body, localToday, zInt } from "../lib/http";
import { runHook } from "../modules/hooks";
import type { AppEnv, AuthUser } from "../modules/types";
import { can, requirePerm } from "./auth";
import { noteSignals } from "./notes";
import { audit, DEFAULT_COMPANY, getSetting, setSetting } from "./services";

export const RADAR = { view: "core.radar.view", manage: "core.radar.manage" };

const radarSettings = () => getSetting<RadarSettings>("radar", DEFAULT_RADAR_SETTINGS);
const settingsInput = z.object({
  lateDays: zInt().max(365),
  turnoverDropBp: zInt(100).max(10_000),
  marginBp: zInt().max(10_000),
  uninvoicedDays: zInt().max(365),
  aheadDays: zInt(1).max(60),
  monthlyGoal: zInt(),
});

const LOW_SPACE = 1024 ** 3;
/** Bytes left on the disk of the database, or null when the system does not say. */
function freeSpace(): number | null {
  try {
    const disk = fs.statfsSync(path.dirname(config.databasePath));
    return disk.bavail * disk.bsize;
  } catch {
    return null;
  }
}

/** What only the application knows about itself. */
function systemReport(user: AuthUser): RadarPart {
  const signals: RadarPart["signals"] = [];
  if (can(user, "core.backup.download")) {
    const free = freeSpace();
    if (free != null && free < LOW_SPACE) {
      signals.push({ id: "core.disk", area: "system", level: "act", title: "Le disque du serveur est presque plein", detail: `Il reste ${Math.floor(free / 1024 ** 2)} Mo. Une fois plein, plus rien ne s'enregistre et les sauvegardes s'arrêtent. Demandez à la personne qui gère le serveur de libérer de la place.` });
    }
    const daysOf = (age: number) => Math.floor(age / 86_400_000);
    const age = latestBackupAge();
    const days = age == null ? null : daysOf(age);
    const { error, copy } = readBackupStatus() ?? { error: null, copy: null };
    const last = days == null ? "Aucune sauvegarde trouvée." : days ? `La dernière bonne sauvegarde a ${days} jour${days > 1 ? "s" : ""}.` : "La dernière bonne sauvegarde date de moins d'un jour.";
    if (error === "damaged") {
      signals.push({ id: "core.backup", area: "system", level: "act", title: "Sauvegarde impossible : la base de données est abîmée", detail: `${last} Appelez la personne qui gère le serveur avant de continuer la saisie. Les anciennes sauvegardes sont conservées.` });
    } else if (error) {
      signals.push({ id: "core.backup", area: "system", level: "act", title: "La dernière sauvegarde a échoué", detail: `${last} Vérifiez la place libre sur le disque du serveur. Un nouvel essai a lieu toutes les heures.` });
    } else if (days == null || days >= 2) {
      signals.push({ id: "core.backup", area: "system", level: "act", title: days == null ? "Aucune sauvegarde trouvée" : `Dernière sauvegarde il y a ${days} jours`, detail: "En cas de panne, tout ce qui a été saisi depuis serait perdu. Vérifiez la sauvegarde automatique du serveur." });
    } else {
      signals.push({ id: "core.backup", area: "system", level: "ok", title: "Sauvegarde récente" });
    }
    if (copy) {
      const copied = copy.at == null ? null : daysOf(Date.now() - copy.at);
      if (copy.failed || copied == null || copied >= 2) {
        signals.push({ id: "core.backup.copy", area: "system", level: "act", title: "La copie des sauvegardes sur le second disque ne se fait plus", detail: `${copied == null ? "Aucune copie complète n'a encore été faite." : copied ? `Dernière copie complète il y a ${copied} jour${copied > 1 ? "s" : ""}.` : "Dernière copie complète il y a moins d'un jour."} Vérifiez que le disque est branché et qu'il a de la place, puis redémarrez le serveur. Les copies manquantes se feront toutes seules.` });
      } else if (copy.sameDisk) {
        signals.push({ id: "core.backup.copy", area: "system", level: "watch", title: "La seconde copie est sur le même disque que les sauvegardes", detail: "Si ce disque tombe en panne, tout est perdu. Le disque externe est peut-être débranché : branchez-le, puis redémarrez le serveur." });
      } else {
        signals.push({ id: "core.backup.copy", area: "system", level: "ok", title: "Sauvegardes copiées sur le second disque" });
      }
    }
  }
  if (can(user, "core.settings.manage") && !getSetting("company", DEFAULT_COMPANY).matriculeFiscal) {
    signals.push({ id: "core.company", area: "system", level: "act", title: "Matricule fiscal de la société absent", detail: "Il est obligatoire sur les factures.", url: "/settings/company" });
  }
  return { signals };
}

/** What comes in less what goes out in the next 30 days. What is late is left out: nobody knows when it will come. */
function cashFigure(flows: RadarFlow[], today: string): RadarFigure {
  const end = shiftDate(today, 30);
  const sum = (direction: RadarFlow["direction"]) => flows.filter((f) => f.direction === direction && f.date >= today && f.date <= end).reduce((n, f) => n + f.amount, 0);
  const [come, go] = [sum("in"), sum("out")];
  return {
    id: "cash.net", area: "money", label: "Entrées moins sorties, 30 jours", value: come - go, unit: "amount", better: "up",
    note: `${formatAmount(come)} à recevoir, ${formatAmount(go)} à payer`,
    insight: come < go ? { text: `D'ici 30 jours, il doit sortir ${formatAmount(go - come)} DT de plus qu'il n'en rentre.`, impact: go - come, tone: "bad" } : undefined,
    drivers: [{ title: "Prévu sous 30 jours, hors retards", signed: true, items: [{ label: "À recevoir", amount: come }, { label: "À payer", amount: -go }].filter((i) => i.amount) }],
  };
}

const view = z.object({
  period: z.enum(Object.keys(RADAR_PERIODS) as [RadarPeriod, ...RadarPeriod[]]).catch("30d"),
  compare: z.enum(Object.keys(RADAR_COMPARES) as [RadarCompare, ...RadarCompare[]]).catch("previous"),
});

export const radarRoutes = new Hono<AppEnv>()
  // the start page of everyone: each figure asks for the right to its own data, the alerts for `core.radar.view` too
  .get("/", (c) => {
    const user = c.get("user");
    const settings = radarSettings();
    const today = localToday();
    const { period, compare } = view.parse(c.req.query());
    const range = radarRange(period, compare, today);
    const alerts = can(user, RADAR.view);
    const parts = [...runHook("radar.report", { user, today, settings, range }), systemReport(user), { signals: noteSignals(user, today) }];
    const flows = alerts ? parts.flatMap((p) => p.flows ?? []) : [];
    const figures = parts.flatMap((p) => p.figures ?? []);
    // half of the money would be a wrong answer: both sides, or nothing
    if (alerts && ["customer", "supplier"].every((k) => figures.some((f) => f.id === `payments.owed.${k}`))) figures.push(cashFigure(flows, today));
    const out: RadarView = {
      signals: sortSignals(parts.flatMap((p) => p.signals).filter((s) => alerts || s.followUp)),
      figures,
      drafts: parts.flatMap((p) => p.drafts ?? []).filter((d) => d.count),
      cash: flows.length ? radarWeeks(flows, today) : null,
      range,
      settings: alerts ? settings : null,
    };
    return c.json(out);
  })
  .put("/settings", requirePerm(RADAR.manage), async (c) => {
    const input = await body(c, settingsInput);
    const before = radarSettings();
    setSetting("radar", input);
    audit(c.get("user"), "update", "core.radar", null, "Seuils et objectif du tableau de bord", { before, after: input });
    return c.json(radarSettings());
  });
