import { crc32, deflateRawSync } from "node:zlib";

/**
 * A small Excel writer: typed cells, a frozen header, filters and a total row. Amounts are written from
 * their millimes as numbers with three decimals, dates as real dates, and text always as text (never a formula).
 */
export type CellType = "text" | "amount" | "date" | "int" | "rate";
export type CellValue = string | number | null | undefined;
export interface Column {
  header: string;
  type?: CellType;
  width?: number;
  /** Adds up at the bottom, following the filter the reader sets. */
  sum?: boolean;
}
export interface Sheet {
  name: string;
  columns: Column[];
  rows: CellValue[][];
  /** Rows (0 = first) shown in bold. */
  bold?: number[];
  /** Cells of another type than their column: "row:column". */
  types?: Record<string, CellType>;
  /** Filter buttons on the header (lists of records). */
  filter?: boolean;
}

const esc = (s: string) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 0 → A, 26 → AA. */
const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/** Exact, without going through a division that may leave 0.30000000000000004. */
const decimal = (n: number, digits: number) => {
  const s = String(Math.abs(Math.round(n))).padStart(digits + 1, "0");
  return `${n < 0 ? "-" : ""}${s.slice(0, -digits)}.${s.slice(-digits)}`;
};
const serial = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000) + 25569;

// order of cellXfs below: normal, then bold, for each type
const STYLE: Record<CellType, number> = { text: 0, amount: 1, date: 2, int: 3, rate: 4 };
const BOLD = 5;
const HEADER = 10;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.000"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="0.00%"/></numFmts><fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11">${[0, 1]
  .flatMap((font) => [0, 164, 165, 3, 166].map((f) => `<xf numFmtId="${f}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"${f === 0 ? ' applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' : ' applyAlignment="1"><alignment vertical="top"/></xf>'}`))
  .join("")}<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function cell(ref: string, v: CellValue, type: CellType, style: number): string {
  if (v == null || v === "") return "";
  if (typeof v === "string" && type !== "date") return `<c r="${ref}" s="${style - STYLE[type]}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  const n = type === "date" ? String(serial(String(v))) : type === "amount" ? decimal(Number(v), 3) : type === "rate" ? decimal(Number(v), 4) : String(v);
  return `<c r="${ref}" s="${style}"><v>${n}</v></c>`;
}

function sheetXml(s: Sheet): string {
  const last = letter(s.columns.length - 1);
  const rows = [`<row r="1" ht="28" customHeight="1">${s.columns.map((c, i) => `<c r="${letter(i)}1" s="${HEADER}" t="inlineStr"><is><t>${esc(c.header)}</t></is></c>`).join("")}</row>`];
  s.rows.forEach((r, y) => {
    const base = s.bold?.includes(y) ? BOLD : 0;
    rows.push(`<row r="${y + 2}">${r.map((v, x) => {
      const type = s.types?.[`${y}:${x}`] ?? s.columns[x].type ?? "text";
      return cell(`${letter(x)}${y + 2}`, v, type, base + STYLE[type]);
    }).join("")}</row>`);
  });
  const end = s.rows.length + 1;
  if (s.rows.length && s.columns.some((c) => c.sum)) {
    const totals = s.columns.map((c, x) => {
      const ref = `${letter(x)}${end + 1}`;
      if (!c.sum) return x === 0 ? cell(ref, "Total", "text", BOLD) : "";
      const total = s.rows.reduce((n, r) => n + (typeof r[x] === "number" ? (r[x] as number) : 0), 0);
      const type = c.type ?? "amount";
      return `<c r="${ref}" s="${BOLD + STYLE[type]}"><f>SUBTOTAL(9,${letter(x)}2:${letter(x)}${end})</f><v>${type === "amount" ? decimal(total, 3) : total}</v></c>`;
    });
    rows.push(`<row r="${end + 1}">${totals.join("")}</row>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.join("")}</sheetData>${s.filter && s.rows.length ? `<autoFilter ref="A1:${last}${end}"/>` : ""}<pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;
}

function zip(files: [string, string][]): Buffer<ArrayBuffer> {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = Buffer.from(path);
    const data = Buffer.from(content, "utf8");
    const packed = deflateRawSync(data);
    // fields shared by the local header and the directory entry
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2); // UTF-8 names
    common.writeUInt16LE(8, 4);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(date, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14); // comment, disk, attributes, offset
    tail.writeUInt32LE(offset, 10);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, name, packed]);
    directory.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, tail, name]));
    parts.push(local);
    offset += local.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, index, end]);
}

export function buildXlsx(sheets: Sheet[]): Buffer<ArrayBuffer> {
  const names = sheets.map((s) => esc(s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31)));
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const doc = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  // Excel wants the filtered range named too
  const filters = sheets.flatMap((s, i) => (s.filter && s.rows.length ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${names[i].replace(/'/g, "''")}'!$A$1:$${letter(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`] : []));
  return zip([
    ["[Content_Types].xml", `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${mime}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${doc}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${doc}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${filters.length ? `<definedNames>${filters.join("")}</definedNames>` : ""}</workbook>`],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${doc}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${doc}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}
