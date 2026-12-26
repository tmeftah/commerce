import { defineConfig } from "vitest/config";
import Rapport from "./src/audit/rapport.ts";

export default defineConfig({ test: { include: ["src/audit/*.audit.ts"], reporters: [new Rapport()], testTimeout: 20_000, hookTimeout: 30_000 } });
