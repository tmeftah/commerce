// Business checks run when a document is validated. The same code answers "what would happen?"
// before the user confirms (GET …/check) and refuses for real afterwards.
import { z } from "zod";
import { db, type Tx } from "../db/client";
import { AppError, conflict } from "../lib/errors";

/** What a control does: nothing, a warning to confirm, or a refusal (unless the user may override). */
export type ControlMode = "off" | "warn" | "block";
export const zControlMode = z.enum(["off", "warn", "block"]);

export interface Issue {
  level: "warn" | "block";
  message: string;
}

export function raise(issues: Issue[], mode: ControlMode, canOverride: boolean, message: string) {
  if (mode === "off") return;
  issues.push({ level: mode === "block" && !canOverride ? "block" : "warn", message });
}

export function assertNoBlock(issues: Issue[]) {
  const blocks = issues.filter((i) => i.level === "block").map((i) => i.message);
  if (blocks.length) throw conflict(blocks.join(" "));
}

/** "a · b · c · et 4 autre(s)" */
export const listSome = (items: string[], max = 5) =>
  `${items.slice(0, max).join(" · ")}${items.length > max ? ` · et ${items.length - max} autre(s)` : ""}`;

class DryRun extends Error {}

/** Runs a validation, collects what it would raise, and rolls everything back. */
export function previewIssues(run: (tx: Tx, issues: Issue[]) => void): Issue[] {
  const issues: Issue[] = [];
  try {
    db.transaction((tx) => {
      run(tx, issues);
      throw new DryRun();
    });
  } catch (e) {
    if (e instanceof DryRun) return issues;
    if (!(e instanceof AppError)) throw e;
    issues.push({ level: "block", message: Object.values(e.fields ?? {})[0] ?? e.message });
  }
  return issues;
}
