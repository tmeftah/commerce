/**
 * Reads a CSV or .xlsx file in the browser into rows of cells. The parsers are loaded on demand,
 * so they don't weigh on the rest of the app.
 */
import { unprotect } from "@/lib/csv";

export type Cell = string | number | boolean | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

const MAX_BYTES = 15 * 1024 * 1024;

export class FileFormatError extends Error {}

/** Excel on Windows exports CSV in Windows-1252, and « Texte Unicode » in UTF-16: use them when the bytes aren't valid UTF-8. */
function decode(buf: ArrayBuffer): string {
  const [a, b] = new Uint8Array(buf.slice(0, 2));
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(buf);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}

export async function readImportFile(file: File): Promise<Sheet[]> {
  if (file.size > MAX_BYTES) throw new FileFormatError("Fichier trop volumineux (15 Mo maximum).");
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (ext === "xls") throw new FileFormatError("Le format .xls (Excel 97-2003) n'est pas pris en charge : enregistrez le fichier en .xlsx ou en .csv.");
  if (ext === "xlsx" || ext === "xlsm") {
    const { default: readXlsxFile } = await import("read-excel-file/browser");
    try {
      const sheets = await readXlsxFile(file);
      return sheets.map((s) => ({
        name: s.sheet,
        rows: s.data.map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : (c as Cell) ?? null))),
      }));
    } catch {
      throw new FileFormatError("Impossible de lire ce fichier Excel. Vérifiez qu'il s'agit bien d'un classeur .xlsx.");
    }
  }
  if (ext === "csv" || ext === "txt" || ext === "tsv") {
    const Papa = (await import("papaparse")).default;
    const text = decode(await file.arrayBuffer());
    // blank lines are kept, so that the line numbers are those of the file; the page leaves them out
    const res = Papa.parse<string[]>(text, { delimitersToGuess: [";", ",", "\t", "|"] });
    if (res.data.every(isEmptyRow)) throw new FileFormatError("Le fichier est vide.");
    return [{ name: file.name, rows: res.data.map((r) => r.map((c) => (c === "" ? null : unprotect(c)))) }];
  }
  throw new FileFormatError("Format non reconnu : choisissez un fichier .csv ou .xlsx.");
}

export const isEmptyRow = (r: Cell[]) => r.every((c) => c == null || String(c).trim() === "");
