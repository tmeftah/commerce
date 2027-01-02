// Places where a module can render UI inside another module's screens, without either
// importing the other (e.g. the stock module adds a warehouse picker to sales documents).
import type { ComponentType } from "react";
import type { DeclarationInBooks, DocumentType, PartyKind, PurchaseType } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { activeModules } from "./registry";

export interface SlotProps {
  /** Inside the "Document" card of a sales document. `ext` is the document's per-module data. */
  "sales.document.header": {
    type: DocumentType;
    status: "draft" | "validated" | "cancelled";
    ext: Record<string, unknown>;
    onExt: (ext: Record<string, unknown>) => void;
    editable: boolean;
  };
  /** Inside the "Document" card of a purchase document. */
  "purchases.document.header": {
    type: PurchaseType;
    status: "draft" | "validated" | "cancelled";
    ext: Record<string, unknown>;
    onExt: (ext: Record<string, unknown>) => void;
    editable: boolean;
  };
  /** Status cell of a row in the sales / purchase document lists (row carries fields added by API list hooks). */
  "documents.list.status": { module: "sales" | "purchases"; row: { id: number; type: string; status: string; payment?: unknown } };
  /** Below the notes of a saved sales / purchase document (outside the editable form). */
  "documents.editor.footer": { module: "sales" | "purchases"; documentId: number; type: string; status: "draft" | "validated" | "cancelled" };
  /** Under the customer of a sales document. `total` is the document's current TTC. */
  "sales.document.customer": { customerId: number | null; total: number; editable: boolean };
  /**
   * Links between the screens about one customer or supplier: card, invoices, account statement.
   * `from` is the screen showing them; `hotkeys` enables their shortcuts there.
   */
  "party.links": { kind: PartyKind; id: number; from: "document" | "card" | "statement" | "payment"; hotkeys?: boolean };
  /** Payment of a filed tax declaration in the accounts: under what there is to pay, or in a row of the list (`compact`). */
  "declaration.payment": { period: string; books: DeclarationInBooks; compact?: boolean };
  /** Bar of the stock levels page while articles are selected (warehouse null = all of them). */
  "stock.levels.selection": { warehouseId: number | null; variantIds: number[] };
  /** Right column of the product page, for an existing product. */
  "products.editor.aside": { productId: number; productType: string };
}

export type SlotName = keyof SlotProps;
export type SlotComponents = { [K in SlotName]?: ComponentType<SlotProps[K]> };

/** Renders every enabled module's component for this slot. */
export function Slot<K extends SlotName>({ name, ...props }: { name: K } & SlotProps[K]) {
  const { me } = useAuth();
  const parts = activeModules(me)
    .map((m) => ({ id: m.id, C: m.slots?.[name] as ComponentType<SlotProps[K]> | undefined }))
    .filter((p): p is { id: string; C: ComponentType<SlotProps[K]> } => !!p.C);
  return (
    <>
      {parts.map(({ id, C }) => (
        <C key={id} {...(props as unknown as SlotProps[K])} />
      ))}
    </>
  );
}
