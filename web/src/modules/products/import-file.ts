/**
 * Reads a CSV or .xlsx file in the browser into rows of cells. The parsers are loaded on demand,
 * so they don't weigh on the rest of the app.
 */
export type Cell = string | number | boolean | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

const MAX_BYTES = 15 * 1024 * 1024;

export class FileFormatError extends Error {}

/** Excel on Windows exports CSV in Windows-1252: use it when the bytes aren't valid UTF-8. */
function decode(buf: ArrayBuffer): string {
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
    const res = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t", "|"] });
    if (!res.data.length) throw new FileFormatError("Le fichier est vide.");
    return [{ name: file.name, rows: res.data.map((r) => r.map((c) => (c === "" ? null : c))) }];
  }
  throw new FileFormatError("Format non reconnu : choisissez un fichier .csv ou .xlsx.");
}

export const isEmptyRow = (r: Cell[]) => r.every((c) => c == null || String(c).trim() === "");

/** "Prix d'achat";"Réf." … with a BOM so Excel opens it in UTF-8. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}

export function download(name: string, content: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
