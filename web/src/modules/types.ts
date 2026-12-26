import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { MenuDocument } from "@/components/document-menu";
import type { DocModule } from "@/lib/document-actions";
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
}

/** Entry a module adds to the menu of a row in the sales / purchase lists. */
export interface DocumentMenuEntry {
  id: string;
  /** With the actions on the document, or with the links to its customer / supplier. */
  group: "action" | "party";
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  to: string;
}

/** A front-end module: mirrors an API module and contributes navigation, routes and commands. */
export interface WebModule {
  id: string; // must match the API module id
  label: string;
  nav: NavItem[];
  /** Entries for the "Paramètres" section of the sidebar. */
  settings?: NavItem[];
  routes: RouteDef[];
  commands?: CommandDef[];
  /** UI contributed to other modules' screens (see slots.tsx). */
  slots?: SlotComponents;
  documentMenu?: (x: { module: DocModule; doc: MenuDocument; can: (permission: string | string[]) => boolean }) => DocumentMenuEntry[];
}
