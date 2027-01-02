import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { ACTIONS, ENTITIES } from "../../web/src/modules/core/audit-labels";

it("names in French all that the activity journal may hold", () => {
  const code = (fs.readdirSync(import.meta.dirname, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => fs.readFileSync(path.join(import.meta.dirname, f), "utf8")).join("\n");
  const modules = "core|products|sales|purchases|payments|stock|ledger|accounting|printing";
  const calls = [...code.matchAll(/audit\((?:c\.get\("user"\)|\w+), ([^\n]{0,90})/g)].map((m) => m[1]);
  const entities = [...calls.flatMap((c) => [...c.matchAll(new RegExp(`"((?:${modules})\\.[a-z_]+)"`, "g"))]), ...code.matchAll(new RegExp(`(?:entity:|(?:ENTITY|ENTRY) =) "((?:${modules})\\.[a-z_]+)"`, "g"))].map((m) => m[1]);
  // the action comes first: "create", or one of two ("archive" : "restore")
  const actions = calls.flatMap((c) => [...c.split(/, ["`\w]+(?:\.|,|[A-Z])/)[0].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]));
  expect(new Set(entities).size).toBeGreaterThan(30);
  expect(new Set(actions).size).toBeGreaterThan(20);
  expect([...new Set(entities)].filter((e) => !ENTITIES[e])).toEqual([]);
  expect([...new Set(actions)].filter((a) => !ACTIONS[a])).toEqual([]);
});
