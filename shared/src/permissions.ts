/**
 * Rights that « Tout le module » (`sales.*`) does not include: they change what is already final, so
 * a role only has them when they are ticked one by one. Administrators have every right.
 */
export const EXPLICIT_PERMISSIONS: readonly string[] = ["sales.invoice.correct", "sales.credit_note.free", "accounting.declaration.reopen", "ledger.books.reopen"];
