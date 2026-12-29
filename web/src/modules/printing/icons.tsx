import {
  BookOpen, Building2, ClipboardList, FileMinus, FileText, FileStack, Hash, Layers, PackageCheck, Percent, Quote, Receipt, ReceiptText, Rows3, ScrollText, Sigma, Truck, UserRound, Wallet, type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { PrintKind } from "@app/shared";

/** The same as in the menu, so that a document is recognised at once. */
export const KIND_ICONS: Record<PrintKind, LucideIcon> = {
  "sales.quote": FileText, "sales.order": ClipboardList, "sales.delivery": Truck, "sales.invoice": Receipt, "sales.credit_note": FileMinus,
  "purchases.order": ClipboardList, "purchases.receipt": PackageCheck, "purchases.invoice": Receipt, "purchases.credit_note": FileMinus,
  "payments.receipt": ReceiptText, "payments.certificate": Percent, "payments.deposit": FileStack, "payments.statement": ScrollText,
};

const GROUPS: Record<string, LucideIcon> = {
  Document: FileText, Client: UserRound, Fournisseur: UserRound, "Client ou fournisseur": UserRound, Totaux: Sigma, "Textes des paramètres": Quote, "Votre société": Building2, "Page et impression": Hash,
  Règlement: Wallet, Remise: Wallet, Retenue: Percent, Relevé: BookOpen,
};
export const groupIcon = (name: string, line?: boolean): LucideIcon => (line ? Rows3 : GROUPS[name] ?? (name.startsWith("TVA") ? Percent : Layers));

/* Drawn here: what the icon set doesn't have. Same grid (24) and same line as the others. */
const Svg = ({ children }: { children: ReactNode }) => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
/** The colour in use is the bar under the letter. */
export const TextColorIcon = ({ color }: { color?: string }) => (
  <Svg><path d="M6.5 14 12 2.5 17.5 14M8.4 10h7.2" /><rect x="3" y="18" width="18" height="4" rx="1" fill={color ?? "currentColor"} strokeWidth={0.75} strokeOpacity={0.5} /></Svg>
);
export const FillColorIcon = ({ color }: { color?: string }) => (
  <Svg>
    <path d="m10.5 2.5 7 7-5.6 5.6a1.6 1.6 0 0 1-2.3 0L5 10.500a1.6 1.6 0 0 1 0-2.300L10.5 2.500ZM4.6 9.500h12.900M20 11.500s1.5 1.7 1.5 2.700a1.5 1.5 0 0 1-3 0c0-1 1.5-2.7 1.5-2.700Z" />
    <rect x="3.4" y="18.4" width="17.2" height="3.2" rx=".8" fill={color ?? "none"} strokeWidth={0.75} strokeOpacity={color ? 0.5 : 1} />
  </Svg>
);
export const NoZeroIcon = () => <Svg><ellipse cx="12" cy="12" rx="5" ry="7.5" /><path d="M4 20 20 4" /></Svg>;

/** A cell with the sides that will be drawn in bold, the others dotted. */
export function BorderIcon({ sides }: { sides: "all" | "outside" | "inside" | "top" | "bottom" | "left" | "right" | "none" }) {
  const on = (s: string) => sides === "all" || sides === s || (sides === "outside" && s !== "inside");
  const line = (s: string, d: string) => <path key={s} d={d} strokeWidth={on(s) ? 2.25 : 1.5} strokeDasharray={on(s) ? undefined : "0.1 3.6"} opacity={on(s) ? 1 : 0.55} />;
  return <Svg>{[line("inside", "M12 4v16M4 12h16"), line("top", "M4 4h16"), line("bottom", "M4 20h16"), line("left", "M4 4v16"), line("right", "M20 4v16")]}</Svg>;
}
