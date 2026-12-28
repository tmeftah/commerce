import type { DemoId } from "../types";
import type { Demo } from "./player";
import { cheque, declaration, importer, inventaire, palette, reception, utilisateur } from "./scenes-office";
import { avoir, facture, livraison } from "./scenes-sales";

export const DEMOS: Record<DemoId, Demo> = { facture, livraison, avoir, cheque, reception, inventaire, palette, utilisateur, declaration, import: importer };
export { DemoPlayer } from "./player";
