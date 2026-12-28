// Two screens with the same shortcut: only the first one opens, and nothing says so.
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const MODULES = path.resolve(import.meta.dirname, "../../web/src/modules");

/** "g f" and "c f" of every module: written as such, or built from the `key` of a list. */
const shortcuts = fs.readdirSync(MODULES).map((m) => path.join(MODULES, m, "index.tsx")).filter((f) => fs.existsSync(f)).flatMap((f) => {
  const text = fs.readFileSync(f, "utf8");
  const file = path.relative(MODULES, f);
  const keys = [...text.matchAll(/\bkey: "(\w)"/g)].map((m) => m[1]);
  return [
    ...[...text.matchAll(/shortcut: "([gc] \w)"/g)].map((m) => ({ file, combo: m[1] })),
    ...[...text.matchAll(/shortcut: `([gc]) \$\{n\.key\}`/g)].flatMap((m) => keys.map((k) => ({ file, combo: `${m[1]} ${k}` }))),
  ];
});

it("gives each shortcut to one screen only", () => {
  expect(shortcuts.length).toBeGreaterThan(35);
  const combos = shortcuts.map((s) => s.combo);
  expect(shortcuts.filter((s) => combos.filter((c) => c === s.combo).length > 1)).toEqual([]);
});
