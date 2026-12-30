import type { LucideIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type { PartyKind } from "@app/shared";
import type { MenuDocument } from "@/components/document-menu";
import type { MenuParty } from "@/components/party-menu";
import type { PrintSource } from "@/components/print/templates";
import type { DocModule } from "@/lib/document-actions";
import type { SettingsGroupId, SettingsPageId } from "./settings/pages";
import type { Fact, SettingItem } from "./settings/ui";
import type { SlotComponents } from "./slots";

export interface NavItem {
  to: string;
  label: string;
  /** Name in the command palette when the sidebar label relies on its section (e.g. "Factures" under "Achats"). */
  paletteLabel?: string;
  icon: LucideIcon;
  /** Sequence shortcut like "g p". */
  shortcut?: string;
  perm?: string | string[];
  /** Highlight for nested routes (default: prefix match). */
  exact?: boolean;
}

export interface CommandDef {
  id: string;
  label: string;
  group: "Créer" | "Aller à" | "Actions";
  icon: LucideIcon;
  shortcut?: string;
  perm?: string | string[];
  keywords?: string;
  /** Route to open. */
  to: string;
}

export interface RouteDef {
  path: string;
  element: ReactNode;
  perm?: string | string[];
  /** Render without the app shell (e.g. print views). */
  bare?: boolean;
  /** The whole window for the work: the menu is put away, the rest of the shell (palette, help) stays. */
  focus?: boolean;
}

/** Entry a module adds to the right-click menu of a row in another module's list. */
export interface ModuleMenuEntry {
  id: string;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  to: string;
  /** Why it can't be done now. */
  disabled?: string;
}
/** In the menu of a document, customer or supplier: with the actions, or with the links about that customer / supplier. */
export interface DocumentMenuEntry extends ModuleMenuEntry {
  group: "action" | "party";
}

/** An article in the lists. `variantId`: null when it has several. */
export interface MenuArticle {
  productId: number;
  name: string;
  variantId: number | null;
  /** Kept in stock (not a service or a consumable). */
  stocked: boolean;
  warehouseId?: number | null;
}
type Can = (permission: string | string[]) => boolean;

/** A screen of its own in "Paramètres" (users, warehouses…). */
export interface SettingsScreen extends NavItem {
  group: SettingsGroupId;
  hint: string;
  /** What can be found on it, for the search. */
  items?: SettingItem[];
  /** Its present state, for the overview. A hook. */
  useFacts?: () => Fact[] | undefined;
}

/** Settings a module brings to one of the shared pages of "Paramètres" (see settings/pages.ts). */
export interface SettingsSection {
  id: string;
  page: SettingsPageId;
  title: string;
  hint?: ReactNode;
  perm: string | string[];
  /** Every setting of the section: names its rows (`SettingRow`) and feeds the search. */
  items: SettingItem[];
  Component: ComponentType;
  useFacts?: () => Fact[] | undefined;
  /** Lower comes first; the order of the modules otherwise. */
  order?: number;
}

/** A front-end module: mirrors an API module and contributes navigation, routes and commands. */
export interface WebModule {
  id: string; // must match the API module id
  label: string;
  nav: NavItem[];
  /** Screens of its own in "Paramètres". */
  settings?: SettingsScreen[];
  /** Settings on the shared pages of "Paramètres". */
  settingsSections?: SettingsSection[];
  routes: RouteDef[];
  commands?: CommandDef[];
  /** UI contributed to other modules' screens (see slots.tsx). */
  slots?: SlotComponents;
  /** Documents this module prints, to try the print templates on. */
  prints?: PrintSource[];
  documentMenu?: (x: { module: DocModule; doc: MenuDocument; can: Can }) => DocumentMenuEntry[];
  partyMenu?: (x: { kind: PartyKind; party: MenuParty; can: Can }) => DocumentMenuEntry[];
  articleMenu?: (x: { article: MenuArticle; can: Can }) => ModuleMenuEntry[];
}
