import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_RADAR_SETTINGS, radarWeeks, sortSignals, type RadarPart, type RadarSettings, type RadarView } from "@app/shared";
import { latestBackupAge } from "../lib/backup";
import { readBackupStatus } from "../lib/backup-job";
import { body, localToday, zInt } from "../lib/http";
import { runHook } from "../modules/hooks";
import type { AppEnv, AuthUser } from "../modules/types";
import { can, requirePerm } from "./auth";
import { audit, DEFAULT_COMPANY, getSetting, setSetting } from "./services";

export const RADAR = { view: "core.radar.view", manage: "core.radar.manage" };

const radarSettings = () => getSetting<RadarSettings>("radar", DEFAULT_RADAR_SETTINGS);
const settingsInput = z.object({
  lateDays: zInt().max(365),
  turnoverDropBp: zInt(100).max(10_000),
  marginBp: zInt().max(10_000),
  uninvoicedDays: zInt().max(365),
  aheadDays: zInt(1).max(60),
});

/** What only the application knows about itself. */
function systemReport(user: AuthUser): RadarPart {
  const signals: RadarPart["signals"] = [];
  if (can(user, "core.backup.download")) {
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
    signals.push({ id: "core.company", area: "system", level: "act", title: "Matricule fiscal de la société absent", detail: "Il est obligatoire sur les factures.", url: "/admin/company" });
  }
  return { signals };
}

export const radarRoutes = new Hono<AppEnv>()
  .get("/", requirePerm(RADAR.view), (c) => {
    const user = c.get("user");
    const settings = radarSettings();
    const today = localToday();
    const parts = [...runHook("radar.report", { user, today, settings }), systemReport(user)];
    const flows = parts.flatMap((p) => p.flows ?? []);
    const view: RadarView = {
      signals: sortSignals(parts.flatMap((p) => p.signals)),
      figures: parts.flatMap((p) => p.figures ?? []),
      cash: flows.length ? radarWeeks(flows, today) : null,
      settings,
    };
    return c.json(view);
  })
  .put("/settings", requirePerm(RADAR.manage), async (c) => {
    const input = await body(c, settingsInput);
    const before = radarSettings();
    setSetting("radar", input);
    audit(c.get("user"), "update", "core.radar", null, "Seuils du radar", { before, after: input });
    return c.json(radarSettings());
  });
