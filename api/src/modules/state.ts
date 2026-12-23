import type { ApiModule } from "./types";

/** The modules enabled in this deployment; filled once at boot by registry.ts. */
let enabled: ApiModule[] = [];

export const setEnabledModules = (mods: ApiModule[]) => {
  enabled = mods;
};
export const enabledModules = () => enabled;
export const allPermissionKeys = () => new Set(enabled.flatMap((m) => m.permissions.map((p) => p.key)));
