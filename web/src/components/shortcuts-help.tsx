import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { activeModules } from "@/modules/registry";
import { Dialog } from "./ui/dialog";
import { Kbd } from "./ui/kbd";

const GENERAL: [string, string][] = [
  ["mod+k", "Palette de commandes / recherche globale"],
  ["/", "Rechercher dans la liste"],
  ["n", "Nouvel élément"],
  ["arrowdown", "Ligne suivante (ou j)"],
  ["arrowup", "Ligne précédente (ou k)"],
  ["enter", "Ouvrir la ligne sélectionnée"],
  ["pagedown", "Page suivante"],
  ["x", "Sélectionner la ligne (regroupement)"],
  ["alt+1", "Aller à la section 1, 2, 3… (fiche produit)"],
  ["mod+enter", "Enregistrer / valider le formulaire"],
  ["mod+s", "Enregistrer"],
  ["escape", "Fermer / annuler"],
  ["shift+?", "Afficher cette aide"],
];

const DOCUMENT: [string, string][] = [
  ["mod+enter", "Ajouter une ligne"],
  ["mod+backspace", "Supprimer la ligne courante"],
  ["alt+arrowup", "Remonter la ligne"],
  ["mod+p", "Imprimer"],
  ["e", "Encaisser / régler la facture"],
  ["i", "Utiliser un avoir sur la facture"],
];

export function ShortcutsHelp() {
  const [open, setOpen] = useState(false);
  const { me } = useAuth();
  useHotkey(["shift+?", "?"], () => setOpen(true));
  const nav = activeModules(me).flatMap((m) => [...m.nav, ...(m.settings ?? [])]).filter((n) => n.shortcut);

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
    <Dialog open={open} onOpenChange={setOpen} title="Raccourcis clavier" className="w-[min(760px,calc(100vw-32px))]">
      <div className="grid gap-6 md:grid-cols-2">
        <Section title="Général" rows={GENERAL} />
        <div className="flex flex-col gap-6">
          <Section title="Navigation" rows={nav.map((n) => [n.shortcut!, n.label])} />
          <Section title="Documents de vente" rows={DOCUMENT} />
        </div>
      </div>
    </Dialog>
  );
}
