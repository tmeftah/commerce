import type { Me } from "@/lib/auth";
import { accountingModule } from "./accounting";
import { ledgerModule } from "./ledger";
import { coreModule } from "./core";
import { helpModule } from "./help";
import { homeModule } from "./home";
import { paymentsModule } from "./payments";
import { printingModule } from "./printing";
import { productsModule } from "./products";
import { purchasesModule } from "./purchases";
import { salesModule } from "./sales";
import { settingsModule } from "./settings";
import { stockModule } from "./stock";
import type { WebModule } from "./types";

/** Order = sidebar order. A module shows only if the API enabled it (see MODULES env). */
const ALL: WebModule[] = [homeModule, salesModule, purchasesModule, paymentsModule, ledgerModule, accountingModule, productsModule, stockModule, printingModule, coreModule, settingsModule, helpModule];

export function activeModules(me: Me | null): WebModule[] {
  if (!me) return [];
  const enabled = new Set(["home", "settings", "help", ...me.modules.map((m) => m.id)]);
  return ALL.filter((m) => enabled.has(m.id));
}
