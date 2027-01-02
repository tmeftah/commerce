export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new AppError(400, "bad_request", message, fields);
export const validationError = (fields: Record<string, string>, message = "Certains champs sont invalides.") =>
  new AppError(422, "validation", message, fields);
export const unauthorized = (message = "Authentification requise.") => new AppError(401, "unauthorized", message);
export const forbidden = (message = "Vous n'avez pas la permission d'effectuer cette action.") =>
  new AppError(403, "forbidden", message);
export const notFound = (message = "Élément introuvable.") => new AppError(404, "not_found", message);
export const conflict = (message: string, fields?: Record<string, string>) =>
  new AppError(409, "conflict", message, fields);

/** Maps SQLite constraint errors to friendly API errors. */
export function fromSqliteError(e: unknown): AppError | null {
  const err = e as { code?: string; message?: string };
  if (err?.code === "SQLITE_CONSTRAINT_UNIQUE") {
    const col = err.message?.match(/UNIQUE constraint failed: \w+\.(\w+)/)?.[1];
    return conflict("Cette valeur existe déjà.", col ? { [toCamel(col)]: "Cette valeur existe déjà." } : undefined);
  }
  // a "restrict" link reports itself as a trigger
  if (err?.code === "SQLITE_CONSTRAINT_FOREIGNKEY" || (err?.code === "SQLITE_CONSTRAINT_TRIGGER" && /FOREIGN KEY/.test(err.message ?? ""))) {
    return conflict("Cet élément est utilisé ailleurs ou référence un élément inexistant.");
  }
  return null;
}

/** The database can't be written or read any more: say it plainly, nobody should go on typing. */
export function storageError(e: unknown): AppError | null {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code !== "string") return null;
  const answer = (message: string) => new AppError(503, "storage", message);
  if (code === "SQLITE_FULL" || code === "ENOSPC") return answer("Rien n'a été enregistré : le disque du serveur est plein. Arrêtez la saisie et prévenez la personne qui gère le serveur.");
  if (/^SQLITE_(IOERR|READONLY|CANTOPEN|CORRUPT|NOTADB)/.test(code)) return answer("Rien n'a été enregistré : le serveur ne peut plus se servir de sa base de données. Arrêtez la saisie et prévenez la personne qui gère le serveur.");
  if (/^SQLITE_(BUSY|LOCKED)/.test(code)) return answer("Rien n'a été enregistré : la base de données est occupée. Réessayez dans un instant.");
  return null;
}

const toCamel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
