import { config } from "../config";
import { coreModule } from "../core/module";
import { productsModule } from "./products/module";
import { salesModule } from "./sales/module";
import { stockModule } from "./stock/module";
import { purchasesModule } from "./purchases/module";
import { paymentsModule } from "./payments/module";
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
export const ALL_MODULES: ApiModule[] = [coreModule, productsModule, salesModule, stockModule, purchasesModule, paymentsModule, accountingModule, printingModule];

export function resolveModules(): ApiModule[] {
  const wanted = config.modules.includes("all") ? ALL_MODULES.map((m) => m.id) : ["core", ...config.modules];
  const mods = ALL_MODULES.filter((m) => wanted.includes(m.id));
  for (const m of mods) {
    for (const dep of m.dependsOn ?? []) {
      if (!mods.some((x) => x.id === dep)) throw new Error(`Module "${m.id}" requires module "${dep}" (check MODULES).`);
    }
  }
  setEnabledModules(mods);
  return mods;
}
