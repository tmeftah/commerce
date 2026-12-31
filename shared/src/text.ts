/** Lowercases and strips accents so "Éclairage" matches "eclairage". */
export function normalizeSearch(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Tunisian matricule fiscal: 7 digits, key, TVA code (often left out), category, establishment. E.g. 1234567/A/M/000 or 1234567AAM000 */
export const MATRICULE_FISCAL_RE = /^\d{7}\s*\/?\s*[A-Z]\s*\/?\s*(?:[ABDNP]\s*\/?\s*)?[MCPNE]\s*\/?\s*\d{3}$/i;
