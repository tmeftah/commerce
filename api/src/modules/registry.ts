import { config } from "../config";
import { coreModule } from "../core/module";
import { productsModule } from "./products/module";
import { salesModule } from "./sales/module";
import { stockModule } from "./stock/module";
import { purchasesModule } from "./purchases/module";
import { paymentsModule } from "./payments/module";
import { ledgerModule } from "./ledger/module";
import { accountingModule } from "./accounting/module";
import { printingModule } from "./printing/module";
import { setEnabledModules } from "./state";
import type { ApiModule } from "./types";

/**
 * Every module the application knows about. To add one:
 *  1. create src/modules/<id>/{schema,module}.ts
 *  2. export its schema from src/db/schema.ts and run `make db-generate`
 *  3. add it here (and to web/src/modules/registry.ts)
 */
export const ALL_MODULES: ApiModule[] = [coreModule, productsModule, salesModule, stockModule, purchasesModule, paymentsModule, ledgerModule, accountingModule, printingModule];

export function resolveModules(): ApiModule[] {
  // "all,-ledger": everything but one
  const without = config.modules.filter((id) => id.startsWith("-")).map((id) => id.slice(1));
  const listed = config.modules.filter((id) => !id.startsWith("-"));
  const unknown = [...without, ...listed].filter((id) => id !== "all" && !ALL_MODULES.some((m) => m.id === id));
  if (unknown.length) throw new Error(`Unknown module "${unknown.join(", ")}" (check MODULES).`);
  if (without.includes("core")) throw new Error('Module "core" can\'t be left out (check MODULES).');
  const wanted = (listed.includes("all") || !listed.length ? ALL_MODULES.map((m) => m.id) : ["core", ...listed]).filter((id) => !without.includes(id));
  const mods = ALL_MODULES.filter((m) => wanted.includes(m.id));
  for (const m of mods) {
    for (const dep of m.dependsOn ?? []) {
      if (!mods.some((x) => x.id === dep)) throw new Error(`Module "${m.id}" requires module "${dep}" (check MODULES).`);
    }
  }
  setEnabledModules(mods);
  return mods;
}
