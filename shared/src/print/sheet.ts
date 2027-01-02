import { evaluate, EMPTY, formatValue, FormulaError, fromRaw, isEmpty, MAX_TEXT, parseFormula, plainNumber, splitText, type Env, type ErrorCode, type Node, type Value } from "./formula";
import { readyFields } from "./data";
import { fieldOf } from "./fields";
import type { Cell, PrintData, PrintKind, PrintTemplate, RawValue } from "./types";

/** What changes from one page to the next. */
export interface PageContext {
  page: number;
  pages: number;
  /** Lines of the document printed before this page, and up to its end. */
  before: number;
  upTo: number;
  copy?: string;
}
const ONE_PAGE: PageContext = { page: 1, pages: 1, before: 0, upTo: Infinity };

export interface CellText {
  text: string;
  error?: ErrorCode;
  detail?: string;
  /** The result is a number: it goes to the right, as in a spreadsheet. */
  numeric: boolean;
  /** Has fields, and all of them are empty. */
  blank: boolean;
}

/** A row to print, for the line `item` of the document when its band is "line". */
export interface RowRef { r: number; item: number | null }

/** Works out the cells of a template for one document. */
export class Sheet {
  private known = new Map<string, Value | FormulaError>();
  private running = new Set<string>();
  private root: Env;
  private fields: PrintData["fields"];

  constructor(readonly kind: PrintKind, readonly template: PrintTemplate, readonly data: PrintData, readonly ctx: PageContext = ONE_PAGE) {
    this.fields = { ...readyFields(data), ...data.fields };
    this.root = this.env(null);
  }
  /** The same document, on another page. */
  at(ctx: PageContext) {
    return new Sheet(this.kind, this.template, this.data, ctx);
  }

  private isLineRow = (r: number) => this.template.rows[r]?.band === "line";

  private env(item: number | null): Env {
    return {
      field: (name) => this.field(name, item),
      cell: (r, c) => this.value(r, c, item),
      lines: item === null ? this.data.lines.map((_, i) => ({ ...this.env(i), lines: null })) : null,
      ofLine: (n: Node) => {
        if (n.t === "field") return !!fieldOf(this.kind, n.name)?.line;
        if (n.t === "ref") return this.isLineRow(n.ref.r);
        if (n.t === "range") return this.isLineRow(n.from.r) || this.isLineRow(n.to.r);
        return false;
      },
    };
  }

  private field(name: string, item: number | null): Value {
    const f = fieldOf(this.kind, name);
    if (!f) throw new FormulaError("#NOM?", name);
    if (f.line) {
      if (item === null) throw new FormulaError("#LIGNE!", name);
      return fromRaw(this.data.lines[item]?.[f.key], f.kind);
    }
    return fromRaw(f.key.startsWith("Page.") || f.key === "Impression.Exemplaire" ? this.pageField(f.key) : this.fields[f.key], f.kind);
  }
  private pageField(key: string): RawValue {
    const { page, pages, before, upTo, copy } = this.ctx;
    const carried = (n: number) => this.data.lines.slice(0, n).reduce((s, l) => s + (Number(l["Ligne.TotalHT"]) || 0), 0);
    return { "Page.Pagination": pages > 1 ? `Page ${page} / ${pages}` : null, "Page.Numero": page, "Page.Total": pages, "Page.Report": carried(before), "Page.AReporter": carried(upTo), "Impression.Exemplaire": copy }[key];
  }

  /** What a field is worth in this document (on its first line), as it is printed. */
  example(key: string): string {
    try {
      return written(this.field(key, fieldOf(this.kind, key)?.line && this.data.lines.length ? 0 : null), undefined);
    } catch {
      return "";
    }
  }

  private envOf(r: number, item: number | null): Env {
    return item !== null && this.isLineRow(r) ? { ...this.env(item), lines: null } : this.root;
  }

  /** What a cell is worth for the others: its number or date when it is one, else its text. */
  value(r: number, c: number, item: number | null): Value {
    const row = this.template.rows[r];
    if (!row || c >= this.template.cols.length) throw new FormulaError("#REF!");
    if (row.band === "line" && item === null) throw new FormulaError("#LIGNE!");
    const key = `${r}:${c}:${row.band === "line" ? item : ""}`;
    const hit = this.known.get(key);
    if (hit instanceof FormulaError) throw hit;
    if (hit) return hit;
    if (this.running.has(key)) throw new FormulaError("#REF!", "circulaire");
    this.running.add(key);
    try {
      const v = this.compute(row.cells[c]?.t ?? "", this.envOf(r, item));
      this.known.set(key, v);
      return v;
    } catch (e) {
      const error = e instanceof FormulaError ? e : new FormulaError("#VALEUR!");
      this.known.set(key, error);
      throw error;
    } finally {
      this.running.delete(key);
    }
  }
  private compute(text: string, env: Env): Value {
    if (!text) return EMPTY;
    if (text.startsWith("=")) return evaluate(parseFormula(text.slice(1)), env);
    const parts = splitText(text);
    if (parts.length === 1 && parts[0].expr !== undefined) return evaluate(parseFormula(parts[0].expr), env);
    const n = plainNumber(text);
    return n != null ? { v: n, k: "number" } : { v: this.write(text, undefined, env).text, k: "text" };
  }

  /** Fills the fields of a text. A line of the text whose fields are all empty is left out ("MF : " alone says nothing). */
  private write(text: string, cell: Cell | undefined, env: Env): { text: string; blank: boolean } {
    const lines: { text: string; fields: number; filled: number }[] = [{ text: "", fields: 0, filled: 0 }];
    for (const p of splitText(text)) {
      if (p.expr !== undefined) {
        const s = written(evaluate(parseFormula(p.expr), env), cell);
        const line = lines[lines.length - 1];
        line.text += s;
        if (line.text.length > MAX_TEXT) throw new FormulaError("#VALEUR!");
        line.fields++;
        if (s !== "") line.filled++;
      } else p.text!.split("\n").forEach((s, i) => {
        if (i) lines.push({ text: "", fields: 0, filled: 0 });
        lines[lines.length - 1].text += s;
      });
    }
    const kept = lines.filter((l) => !l.fields || l.filled);
    return { text: kept.map((l) => l.text).join("\n"), blank: lines.some((l) => l.fields) && !lines.some((l) => l.filled) };
  }

  /** What is printed in a cell. */
  text(r: number, c: number, item: number | null): CellText {
    const cell = this.template.rows[r].cells[c];
    const source = cell?.t ?? "";
    if (!source) return { text: "", numeric: false, blank: false };
    try {
      const single = source.startsWith("=") || (source.startsWith("{") && splitText(source).length === 1 && splitText(source)[0].expr !== undefined);
      if (single) {
        const v = this.value(r, c, this.isLineRow(r) ? item : null);
        const text = written(v, cell!);
        return { text, numeric: typeof v.v === "number", blank: text === "" };
      }
      return { ...this.write(source, cell!, this.envOf(r, item)), numeric: plainNumber(source) != null };
    } catch (e) {
      const error = e instanceof FormulaError ? e : new FormulaError("#VALEUR!");
      return { text: error.code, error: error.code, detail: error.detail, numeric: false, blank: false };
    }
  }

  /** Whether a row is printed, from its condition and its empty fields. */
  isShown(r: number, item: number | null): boolean {
    const row = this.template.rows[r];
    if (row.if?.trim()) {
      try {
        const v = evaluate(parseFormula(row.if.replace(/^=/, "")), this.envOf(r, item));
        if (isEmpty(v) || v.v === false || v.v === 0) return false;
      } catch { /* a wrong condition hides nothing: the check of the template reports it */ }
    }
    if (!row.hideEmpty) return true;
    const blank = row.cells.flatMap((cell, c) => (cell?.img ? [false] : hasFields(cell) ? [this.text(r, c, item).blank] : []));
    return !blank.length || blank.includes(false);
  }
}

/** A number is never cut at its spaces: "1 234,500" stays on one line. */
const written = (v: Value, cell: Cell | undefined) => (typeof v.v === "number" ? formatValue(v, cell?.s).replace(/ /g, "\u00a0") : formatValue(v, cell?.s));

const hasFields = (cell: Cell | null) => !!cell?.t && (cell.t.startsWith("=") || splitText(cell.t).some((p) => p.expr !== undefined));
