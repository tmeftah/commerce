import { useNavigate } from "react-router";
import { ExternalLink, FileText, Hash, Phone, ScanLine } from "lucide-react";
import type { PartyKind } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { activeModules } from "@/modules/registry";
import type { DocumentMenuEntry } from "@/modules/types";
import type { MenuEntry, RowMenuDef } from "./row-menu";

export interface MenuParty {
  id: number;
  code?: string;
  phone?: string | null;
  matriculeFiscal?: string | null;
  /** False: nothing new can be made for them. */
  isActive?: boolean;
}

/** What the modules offer about a customer or supplier (card, account, new document…), as menu entries. */
export function usePartyEntries() {
  const navigate = useNavigate();
  const { me, can } = useAuth();
  return (kind: PartyKind, party: MenuParty, group: DocumentMenuEntry["group"]) =>
    activeModules(me)
      .flatMap((m) => m.partyMenu?.({ kind, party, can }) ?? [])
      .filter((e) => e.group === group)
      .sort((a, b) => Number(b.id === "card") - Number(a.id === "card"))
      .map(({ to, group: _g, ...e }) => ({ ...e, to, run: () => navigate(to) }));
}

/** Right-click menu of a customer or supplier. `open`: the screen a click on the row leads to. */
export function usePartyMenu(kind: PartyKind) {
  const navigate = useNavigate();
  const entries = usePartyEntries();
  return (p: MenuParty, open: string): RowMenuDef => {
    // several numbers may be written in the field: the first one is called
    const number = p.phone?.split(/[/,;]|\s-\s/)[0].trim();
    const copies: MenuEntry[] = [];
    if (number) copies.push({ id: "call", label: `Appeler ${number}`, icon: Phone, run: () => void (window.location.href = `tel:${number.replace(/[^\d+]/g, "")}`) });
    if (p.phone) copies.push({ id: "copy-phone", label: "Copier le téléphone", icon: Hash, run: () => void copyText(p.phone!) });
    if (p.matriculeFiscal) copies.push({ id: "copy-mf", label: "Copier le matricule fiscal", icon: ScanLine, run: () => void copyText(p.matriculeFiscal!) });
    if (!copies.length && p.code) copies.push({ id: "copy-code", label: "Copier le code", icon: Hash, run: () => void copyText(p.code!) });
    return {
      groups: [
        [
          { id: "open", label: "Ouvrir", icon: FileText, shortcut: "enter", run: () => navigate(open) },
          { id: "tab", label: "Ouvrir dans un nouvel onglet", icon: ExternalLink, run: () => void window.open(open, "_blank") },
        ],
        entries(kind, p, "action"),
        entries(kind, p, "party").filter((e) => e.to !== open),
        copies,
      ],
    };
  };
}
