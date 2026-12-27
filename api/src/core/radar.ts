import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_RADAR_SETTINGS, radarWeeks, sortSignals, type RadarPart, type RadarSettings, type RadarView } from "@app/shared";
import { latestBackupAge } from "../lib/backup";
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
    const age = latestBackupAge();
    const days = age == null ? null : Math.floor(age / 86_400_000);
    signals.push(days == null || days >= 2
      ? { id: "core.backup", area: "system", level: "act", title: days == null ? "Aucune sauvegarde trouvée" : `Dernière sauvegarde il y a ${days} jours`, detail: "En cas de panne, tout ce qui a été saisi depuis serait perdu. Vérifiez la sauvegarde automatique du serveur." }
      : { id: "core.backup", area: "system", level: "ok", title: "Sauvegarde récente" });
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
