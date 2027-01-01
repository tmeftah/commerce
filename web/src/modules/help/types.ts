// The handbook is data: articles, messages, assistants, tours and the change log are plain objects, so that
// api/src/handbook.test.ts can check them against the application. No import from "@/…" in the data files.

/**
 * Text with light marks:
 *   **bold** · [[mod+s]] a key · {{Valider}} a button or a field of the app · [text](article-id) a link
 */
export type Rich = string;

export const TOPICS = [
  { id: "start", label: "Bien démarrer", module: null },
  { id: "sales", label: "Ventes", module: "sales" },
  { id: "purchases", label: "Achats", module: "purchases" },
  { id: "payments", label: "Règlements", module: "payments" },
  { id: "ledger", label: "Comptabilité", module: "ledger" },
  { id: "accounting", label: "Impôts", module: "accounting" },
  { id: "products", label: "Catalogue", module: "products" },
  { id: "stock", label: "Stock", module: "stock" },
  { id: "core", label: "Administration", module: "core" },
] as const;
export type TopicId = (typeof TOPICS)[number]["id"];

export type DemoId = "facture" | "livraison" | "avoir" | "cheque" | "reception" | "inventaire" | "palette" | "utilisateur" | "declaration" | "import";
export type LabId = "prix" | "parcours" | "stock" | "cmp" | "retenue" | "tva";
export type TourId = "facture" | "encaisser" | "cheques" | "reception" | "inventaire" | "produit" | "societe" | "modele";

export type Block =
  | { t: "p"; x: Rich }
  | { t: "h"; x: string }
  | { t: "steps"; items: Rich[] }
  | { t: "list"; items: Rich[] }
  | { t: "tip" | "warn"; x: Rich }
  | { t: "table"; head: string[]; rows: Rich[][] }
  | { t: "faq"; items: { q: string; a: Rich }[] }
  | { t: "demo"; id: DemoId }
  | { t: "lab"; id: LabId }
  | { t: "tour"; id: TourId }
  | { t: "assistant"; id: string };

export interface Article {
  id: string;
  topic: TopicId;
  title: string;
  /** One sentence: the answer in short. Shown in lists and search results. */
  summary: Rich;
  /** Other words people type when they look for this. */
  keywords: string;
  /** Screens where the help panel offers it: route paths as declared by the modules, first article first. */
  routes?: string[];
  /** Right needed to do it (one of RIGHTS). The article stays readable without it, and says whom to ask. */
  right?: string;
  /** Opens the real screen. */
  open?: { to: string; label: string };
  blocks: Block[];
  related?: string[];
}

/** Explains a message of the application: refusal, warning before validation, error. */
export interface MessageHelp {
  id: string;
  /** How it reads on screen, with an example in place of the variable parts. */
  title: string;
  match: RegExp;
  why: Rich;
  fix: Rich[];
  article?: string;
}

export interface AssistantNode {
  q?: string;
  /** Read once, before the choices. */
  note?: Rich;
  choices?: { label: string; to: string }[];
  answer?: { title: string; steps: Rich[]; article?: string; tone?: "ok" | "warn" };
}
export interface Assistant {
  id: string;
  title: string;
  summary: string;
  module: string | null;
  nodes: Record<string, AssistantNode>; // starts at "start"
}

/** Where a guided tour points. */
export type TourTarget =
  | { nav: string } // sidebar entry, by its address
  | { button: string } // button or tab whose text starts with this
  | { field: string } // field, by its label
  | { css: string };
export interface TourStep {
  say: Rich;
  target?: TourTarget;
  /** Go on by itself once the address matches. */
  until?: RegExp;
}
export interface Tour {
  id: TourId;
  title: string;
  right: string;
  steps: TourStep[];
}

export type ChangeKind = "new" | "better" | "fixed";
export interface Change {
  kind: ChangeKind;
  topic: TopicId;
  text: Rich;
  article?: string;
}
export interface Release {
  /** Same as the git tag, without the "v". */
  version: string;
  date: string;
  title: string;
  summary: string;
  changes: Change[];
}

export interface Path {
  id: string;
  label: string;
  summary: string;
  articles: string[];
}
