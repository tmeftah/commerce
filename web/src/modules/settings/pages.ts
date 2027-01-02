import { Building2, Calculator, Hash, Landmark, LockKeyhole, Palette, ShieldAlert, TextQuote, Workflow, type LucideIcon } from "lucide-react";

export const SETTINGS_GROUPS = [
  { id: "company", label: "Entreprise" },
  { id: "rules", label: "Règles" },
  { id: "lists", label: "Listes" },
  { id: "team", label: "Équipe et sécurité" },
] as const;
export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]["id"];

interface PageDef {
  group: SettingsGroupId;
  label: string;
  icon: LucideIcon;
  /** Under the title: what the page is for. */
  hint: string;
  /** What the guided setup asks. A page without a question is not one of its steps. */
  question?: string;
}

/**
 * Pages made of sections that the modules bring (`WebModule.settingsSections`): grouped by what the user
 * wants to settle, not by module. Their order is the order of the guided setup.
 */
export const SETTINGS_PAGES = {
  company: { group: "company", label: "Société", icon: Building2, hint: "Votre identité, telle qu'elle s'imprime sur vos documents.", question: "Qui êtes-vous ?" },
  appearance: { group: "company", label: "Apparence", icon: Palette, hint: "Les couleurs et le logo de l'application, pour toute l'équipe.", question: "À quoi doit ressembler l'application ?" },
  texts: { group: "company", label: "Textes imprimés", icon: TextQuote, hint: "Ce qui s'ajoute au bas de vos documents.", question: "Que voulez-vous écrire sur vos documents ?" },
  taxes: { group: "rules", label: "Taxes et retenues", icon: Calculator, hint: "Timbre, FODEC, retenue à la source et déclaration mensuelle.", question: "Quelles taxes s'appliquent chez vous ?" },
  controls: { group: "rules", label: "Contrôles", icon: ShieldAlert, hint: "Ce que l'application fait quand quelque chose d'inhabituel se présente à la validation.", question: "Que faire quand une vente sort de l'ordinaire ?" },
  automation: { group: "rules", label: "Automatismes", icon: Workflow, hint: "Ce que l'application fait ou remplit toute seule.", question: "Que doit faire l'application toute seule ?" },
  numbering: { group: "rules", label: "Numérotation", icon: Hash, hint: "La forme des numéros donnés à la validation. Les numéros déjà donnés ne changent jamais.", question: "À quoi ressemblent vos numéros ?" },
  banks: { group: "lists", label: "Banques", icon: Landmark, hint: "Les banques où vous remettez vos chèques et vos traites." },
  protection: { group: "team", label: "Clôture et sauvegarde", icon: LockKeyhole, hint: "Figer les mois terminés, et garder une copie de vos données." },
} satisfies Record<string, PageDef>;
export type SettingsPageId = keyof typeof SETTINGS_PAGES;

export const pageDef = (id: SettingsPageId): PageDef => SETTINGS_PAGES[id];
export const pageUrl = (id: SettingsPageId) => `/settings/${id}`;
