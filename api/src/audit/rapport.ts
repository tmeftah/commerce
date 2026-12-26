// Writes docs/audit/RESULTATS.md after `make audit`, and what changed since the last run.
import fs from "node:fs";
import path from "node:path";
import type { Reporter, TestModule } from "vitest/node";
import type { Fiche } from "./outils";

const DIR = path.resolve(import.meta.dirname, "../../../docs/audit");
const DOMAINES: Record<string, string> = { V: "Ventes", A: "Achats", S: "Stock", R: "Règlements", C: "Fiches et comptes", D: "Dates et fin d'année", L: "Ordre libre" };
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s*\n\s*/g, " ");

export default class Rapport implements Reporter {
  onTestRunEnd(modules: readonly TestModule[]) {
    const fiches: Fiche[] = [];
    const casses: string[] = [];
    for (const m of modules) {
      for (const t of m.children.allTests()) {
        const f = t.meta().fiche;
        if (f) fiches.push(f);
        else if (t.result().state === "failed") casses.push(`${t.name}\n        ${t.result().errors?.[0]?.message.slice(0, 300)}`);
      }
    }
    fiches.sort((a, b) => a.id.localeCompare(b.id));
    const ecarts = fiches.filter((f) => f.verdict === "ecart");
    const doublons = fiches.filter((f, i) => fiches[i - 1]?.id === f.id).map((f) => f.id);
    if (doublons.length) casses.push(`numéros en double : ${doublons.join(", ")}`);

    const json = path.join(DIR, "resultats.json");
    const avant: Record<string, string> = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, "utf8")).verdicts : {};
    const change = fiches.filter((f) => avant[f.id] && avant[f.id] !== f.verdict);
    const nouveaux = change.filter((f) => f.verdict === "ecart").map((f) => f.id);
    const corriges = change.filter((f) => f.verdict === "conforme").map((f) => f.id);

    console.log(`\nAudit : ${fiches.length} situations, ${fiches.length - ecarts.length} conformes, ${ecarts.length} écarts.`);
    for (const f of ecarts) console.log(`  [${f.gravite}] ${f.id} ${f.titre}\n        ${f.observe}`);
    if (corriges.length) console.log(`Corrigés depuis le dernier audit : ${corriges.join(", ")}`);
    if (nouveaux.length) console.log(`NOUVEAUX écarts depuis le dernier audit : ${nouveaux.join(", ")}`);
    if (casses.length || !fiches.length) {
      console.log(`Résultats non enregistrés, scénarios à réparer :\n  ${casses.join("\n  ") || "aucun résultat"}`);
      return;
    }
    // a run on part of the files must not erase the others
    if (Object.keys(avant).some((id) => !fiches.some((f) => f.id === id)) && !process.env.AUDIT_FORCE) {
      console.log("Audit partiel (ou scénario supprimé) : résultats non enregistrés. AUDIT_FORCE=1 pour les remplacer.");
      return;
    }

    const date = new Date().toLocaleDateString("fr-FR");
    const out = [
      "# Résultats du dernier audit", "",
      "> Fichier écrit par `make audit`. Ne pas le modifier à la main. L'analyse est dans [RAPPORT.md](RAPPORT.md).", "",
      `**${date}** : ${fiches.length} situations jouées, **${fiches.length - ecarts.length} conformes**, **${ecarts.length} écarts** ` +
        `(A : ${ecarts.filter((f) => f.gravite === "A").length}, B : ${ecarts.filter((f) => f.gravite === "B").length}, C : ${ecarts.filter((f) => f.gravite === "C").length}).`, "",
      "A = à corriger avant la production · B = gênant, on peut contourner · C = confort.", "",
    ];
    if (corriges.length) out.push(`Corrigés depuis l'audit précédent : ${corriges.join(", ")}.`, "");
    if (nouveaux.length) out.push(`Nouveaux écarts depuis l'audit précédent : ${nouveaux.join(", ")}.`, "");
    for (const [k, nom] of Object.entries(DOMAINES)) {
      const du = fiches.filter((f) => f.id.startsWith(k));
      if (!du.length) continue;
      out.push(`## ${nom}`, "", "| N° | Situation | Attendu | Ce que fait l'application | |", "|---|---|---|---|---|");
      for (const f of du) out.push(`| ${f.id} | ${cell(f.titre)} | ${cell(f.attendu)} | ${cell(f.observe)} | ${f.verdict === "conforme" ? "✅" : `❌ ${f.gravite}`} |`);
      out.push("");
    }
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, "RESULTATS.md"), out.join("\n"));
    fs.writeFileSync(json, JSON.stringify({ date, verdicts: Object.fromEntries(fiches.map((f) => [f.id, f.verdict])) }, null, 1) + "\n");
  }
}
