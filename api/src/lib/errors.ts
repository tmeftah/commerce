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

const toCamel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
