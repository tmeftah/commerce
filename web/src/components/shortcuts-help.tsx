import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { BACK_KEYS, FORWARD_KEYS } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { activeModules } from "@/modules/registry";
import { SETTINGS_KEYS, useSettingsMenu } from "@/modules/settings/menu";
import { Dialog } from "./ui/dialog";
import { Kbd } from "./ui/kbd";

const GENERAL: [string, string][] = [
  ["f1", "Aide de l'écran en cours"],
  ["mod+k", "Palette de commandes / recherche globale"],
  [BACK_KEYS, "Page précédente"],
  [FORWARD_KEYS, "Page suivante"],
  ["/", "Rechercher dans la liste"],
  ["n", "Nouvel élément"],
  ["arrowdown", "Ligne suivante (ou j)"],
  ["arrowup", "Ligne précédente (ou k)"],
  ["enter", "Ouvrir la ligne sélectionnée"],
  ["pagedown", "Suite de la liste"],
  ["shift+f10", "Menu des actions de la ligne (ou clic droit)"],
  ["x", "Sélectionner la ligne (regroupement)"],
  ["mod+a", "Sélectionner toute la page de la liste, ou rien"],
  ["alt+1", "Aller à la section 1, 2, 3… (fiche produit)"],
  ["arrowdown", "Dans une date : ouvrir le calendrier. Dans un choix : ouvrir la liste"],
  ["mod+enter", "Enregistrer / valider le formulaire"],
  ["mod+s", "Enregistrer"],
  ["escape", "Quitter le champ, puis la page"],
  ["shift+?", "Afficher ces raccourcis"],
];

const DOCUMENT: [string, string][] = [
  ["mod+enter", "Ajouter une ligne"],
  ["mod+backspace", "Supprimer la ligne courante"],
  ["alt+arrowup", "Remonter la ligne"],
  ["mod+shift+enter", "Valider le document"],
  ["t", "Transformer en…"],
  ["mod+shift+l", "Rattacher à la commande ou au BL existant"],
  ["m", "Corriger une facture validée (selon vos droits)"],
  ["mod+p", "Imprimer"],
  ["e", "Encaisser / régler la facture"],
  ["i", "Utiliser un avoir sur la facture"],
  ["r", "N° du certificat de retenue (sur un règlement)"],
  ["f", "Fiche du client / fournisseur"],
  ["s", "Son relevé de compte (solde)"],
];

export function ShortcutsHelp() {
  const [open, setOpen] = useState(false);
  const { me, can } = useAuth();
  useHotkey(["shift+?", "?"], () => setOpen(true));
  const mods = activeModules(me);
  const allowed = (x: { shortcut?: string; perm?: string | string[] }) => !!x.shortcut && (!x.perm || can(x.perm));
  const commands = mods.flatMap((m) => m.commands ?? []).filter(allowed);
  const goTo = commands.filter((c) => c.shortcut!.startsWith("g "));
  const create = commands.filter((c) => !goTo.includes(c));
  const nav: [string, string][] = [...mods.flatMap((m) => [...m.nav, ...(m.settings ?? [])]).filter(allowed).map((n): [string, string] => [n.shortcut!, n.paletteLabel ?? n.label]), ...goTo.map((c): [string, string] => [c.shortcut!, c.label])];
  if (useSettingsMenu().length) nav.push([SETTINGS_KEYS, "Paramètres"]);

  const Section = ({ title, rows }: { title: string; rows: [string, string][] }) => (
    <div>
      <h4 className="mb-2 text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{title}</h4>
      <div className="flex flex-col">
        {rows.map(([k, label]) => (
          <div key={k + label} className="flex h-8 items-center justify-between gap-4 border-b border-border/60 last:border-0">
            <span className="text-[12.5px] text-fg-muted">{label}</span>
            <Kbd>{k}</Kbd>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen} title="Raccourcis clavier" className="w-[min(1040px,calc(100vw-32px))]">
      <div className="grid gap-6 md:grid-cols-3">
        <Section title="Général" rows={GENERAL} />
        <Section title="Aller à (g puis…)" rows={nav} />
        <div className="flex flex-col gap-6">
          <Section title="Créer (c puis…)" rows={create.map((c) => [c.shortcut!, c.label])} />
          <Section title="Documents" rows={DOCUMENT} />
        </div>
      </div>
    </Dialog>
  );
}
