/** Excel runs a cell starting with one of these as a formula: a quote makes it text. Numbers and phone numbers stay as they are. */
const isFormula = (s: string) => /^[=+\-@\t\r]/.test(s) && !/^[+\-−]?[\d\s.,%]+$/.test(s);
/** The text that `toCsv` protected with a quote, when such a file is read again. */
export const unprotect = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

/** "Prix d'achat";"Réf." … with a BOM so Excel opens it in UTF-8. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const text = v == null ? "" : String(v);
    const s = typeof v === "string" && isFormula(text) ? `'${text}` : text;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}

export const download = (name: string, content: string, type = "text/csv;charset=utf-8") => saveBlob(name, new Blob([content], { type }));

export function saveBlob(name: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
