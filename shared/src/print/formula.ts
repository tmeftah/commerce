import { formatAmount, formatQty, formatRate, roundHalfUp } from "../money";
import { normalizeSearch } from "../text";
import { amountToWords } from "../words";
import { colIndex, colName, type CellFormat, type CellStyle } from "./types";

/**
 * Formulas of the print templates, written as in a French spreadsheet: =SI(Totaux.Remise>0;"Remise";"")
 *
 * They only prepare what is printed. The amounts of a document are always those of the server: a formula
 * works in dinars with ordinary numbers, and its result is rounded when it is written.
 */

export type ValueKind = "amount" | "qty" | "rate" | "date" | "number" | "text" | "bool";
/** Amounts in dinars, quantities in units, rates as fractions (19 % = 0.19), dates as ISO text. */
export interface Value { v: number | string | boolean | null; k: ValueKind }

export const FORMULA_ERRORS = {
  "#NOM?": "Champ ou fonction inconnus",
  "#SYNTAXE!": "La formule est mal écrite",
  "#VALEUR!": "Un texte est utilisé comme un nombre",
  "#DIV/0!": "Division par zéro",
  "#REF!": "La cellule n'existe plus, ou la formule tourne en rond",
  "#LIGNE!": "Un champ de ligne est utilisé hors d'une ligne du document : utilisez SOMME(…)",
} as const;
export type ErrorCode = keyof typeof FORMULA_ERRORS;
export class FormulaError extends Error {
  constructor(public code: ErrorCode, public detail?: string) {
    super(code);
  }
}

/* ───────────────────────────── reading ───────────────────────────── */

type TokenType = "num" | "str" | "name" | "ref" | "op" | "error";
interface Token { type: TokenType; text: string; start: number; end: number }

const TOKEN = /\s+|(?<num>\d+(?:[.,]\d+)?)|(?<str>"(?:[^"]|"")*")|(?<error>#REF!)|(?<ref>\$?[A-Za-z]{1,2}\$?\d{1,3}(?![\p{L}\p{N}_.(]))|(?<name>[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}\p{N}_]+)*)|(?<op><>|<=|>=|[-+*/^&=<>();:%])/uy;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const start = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (!m) throw new FormulaError("#SYNTAXE!", src.slice(start, start + 12));
    const type = (Object.keys(m.groups!) as TokenType[]).find((k) => m.groups![k] !== undefined);
    if (type) out.push({ type, text: m[0], start, end: start + m[0].length });
  }
  return out;
}

export interface CellRef { r: number; c: number; absR: boolean; absC: boolean }
function readRef(text: string): CellRef {
  const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(text)!;
  return { absC: !!m[1], c: colIndex(m[2]), absR: !!m[3], r: Number(m[4]) - 1 };
}
export const writeRef = (x: CellRef) => `${x.absC ? "$" : ""}${colName(x.c)}${x.absR ? "$" : ""}${x.r + 1}`;

export type Node =
  | { t: "const"; value: Value }
  | { t: "error"; code: ErrorCode }
  | { t: "field"; name: string }
  | { t: "ref"; ref: CellRef }
  | { t: "range"; from: CellRef; to: CellRef }
  | { t: "neg"; x: Node }
  | { t: "pct"; x: Node }
  | { t: "bin"; op: string; a: Node; b: Node }
  | { t: "call"; fn: string; args: Node[] };

/** Field names, without accents nor capitals: "Société.Ville" is "societe.ville". */
export const fieldId = (name: string) => normalizeSearch(name).replace(/\s+/g, "");

function parseTokens(tokens: Token[]): Node {
  let i = 0;
  const peek = (...ops: string[]) => tokens[i]?.type === "op" && ops.includes(tokens[i].text);
  const fail = (): never => { throw new FormulaError("#SYNTAXE!", tokens[i]?.text); };
  const eat = (op: string) => { if (!peek(op)) fail(); i++; };
  const left = (next: () => Node, ...ops: string[]) => (): Node => {
    let a = next();
    while (peek(...ops)) {
      const op = tokens[i++].text;
      a = { t: "bin", op, a, b: next() };
    }
    return a;
  };
  const primary = (): Node => {
    const k = tokens[i++];
    if (!k) return fail();
    if (k.type === "num") return { t: "const", value: { v: Number(k.text.replace(",", ".")), k: "number" } };
    if (k.type === "str") return { t: "const", value: { v: k.text.slice(1, -1).replace(/""/g, '"'), k: "text" } };
    if (k.type === "error") return { t: "error", code: "#REF!" };
    if (k.type === "ref") {
      if (!peek(":")) return { t: "ref", ref: readRef(k.text) };
      i++;
      const to = tokens[i++];
      if (to?.type !== "ref") return fail();
      return { t: "range", from: readRef(k.text), to: readRef(to.text) };
    }
    if (k.type === "name") {
      if (peek("(")) {
        i++;
        const args: Node[] = [];
        if (!peek(")")) {
          do args.push(peek(";", ")") ? { t: "const", value: EMPTY } : compare());
          while (peek(";") && ++i);
        }
        eat(")");
        return { t: "call", fn: normalizeSearch(k.text).toUpperCase(), args };
      }
      const id = fieldId(k.text);
      if (id === "vrai" || id === "faux") return { t: "const", value: { v: id === "vrai", k: "bool" } };
      return { t: "field", name: k.text };
    }
    if (k.text === "(") {
      const x = compare();
      eat(")");
      return x;
    }
    i--;
    return fail();
  };
  const postfix = (): Node => {
    let x = primary();
    while (peek("%")) { i++; x = { t: "pct", x }; }
    return x;
  };
  const unary = (): Node => {
    if (peek("-")) { i++; return { t: "neg", x: unary() }; }
    if (peek("+")) { i++; return unary(); }
    return postfix();
  };
  const compare: () => Node = left(left(left(left(left(unary, "^"), "*", "/"), "+", "-"), "&"), "=", "<>", "<", ">", "<=", ">=");
  const out = compare();
  if (i < tokens.length) fail();
  return out;
}

const cache = new Map<string, Node | FormulaError>();
/** The formula, without its "=". Throws a FormulaError. */
export function parseFormula(src: string): Node {
  let hit = cache.get(src);
  if (!hit) {
    try {
      hit = parseTokens(tokenize(src));
    } catch (e) {
      hit = e as FormulaError;
    }
    if (cache.size > 5000) cache.clear();
    cache.set(src, hit);
  }
  if (hit instanceof FormulaError) throw hit;
  return hit;
}

/** A text cut into what is written as is and what is between braces. `{{` writes a brace. */
export interface Part { text?: string; expr?: string; start: number; end: number }
export function splitText(text: string): Part[] {
  const out: Part[] = [];
  let plain = "", from = 0;
  const flush = (end: number) => { if (plain) out.push({ text: plain, start: from, end }); plain = ""; };
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "{") { if (!plain) from = i; plain += text[i]; continue; }
    if (text[i + 1] === "{") { if (!plain) from = i; plain += "{"; i++; continue; }
    let end = i + 1;
    for (let quoted = false; end < text.length && (quoted || text[end] !== "}"); end++) if (text[end] === '"') quoted = !quoted;
    if (end >= text.length) { if (!plain) from = i; plain += "{"; continue; } // never closed: just a brace
    flush(i);
    out.push({ expr: text.slice(i + 1, end), start: i + 1, end });
    i = end;
  }
  flush(text.length);
  return out;
}

/** The formulas in the text of a cell, with where they start. */
export function formulasIn(text: string): { src: string; at: number }[] {
  if (text.startsWith("=")) return [{ src: text.slice(1), at: 1 }];
  return splitText(text).flatMap((p) => (p.expr === undefined ? [] : [{ src: p.expr, at: p.start }]));
}

/** Rewrites the cell references in the text of a cell. `fn` answers null for a reference that no longer exists. */
export function mapRefs(text: string, fn: (from: CellRef, to?: CellRef) => [CellRef, CellRef?] | null): string {
  let out = "", done = 0;
  for (const { src, at } of formulasIn(text)) {
    let tokens: Token[];
    try { tokens = tokenize(src); } catch { continue; }
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "ref") continue;
      const first = tokens[i];
      const range = tokens[i + 1]?.text === ":" && tokens[i + 2]?.type === "ref";
      const last = range ? tokens[i + 2] : first;
      const next = fn(readRef(first.text), range ? readRef(last.text) : undefined);
      out += text.slice(done, at + first.start) + (next ? next.map((x) => x && writeRef(x)).filter(Boolean).join(":") : "#REF!");
      done = at + last.end;
      if (range) i += 2;
    }
  }
  return out + text.slice(done);
}

/* ───────────────────────────── values ───────────────────────────── */

export const EMPTY: Value = { v: null, k: "text" };
export const isEmpty = (x: Value) => x.v == null || x.v === "";
const DAY = 86_400_000;
const isDate = (x: Value) => x.k === "date" && typeof x.v === "string";

export function toNumber(x: Value): number {
  if (typeof x.v === "number") return x.v;
  if (typeof x.v === "boolean") return x.v ? 1 : 0;
  if (isEmpty(x)) return 0;
  if (isDate(x)) return Date.parse(`${x.v}T00:00:00Z`) / DAY;
  const n = plainNumber(String(x.v));
  if (n == null) throw new FormulaError("#VALEUR!");
  return n;
}
/** "1 234,5" → 1234.5 */
export function plainNumber(s: string): number | null {
  const x = s.trim().replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : null;
}
const toBool = (x: Value) => (typeof x.v === "string" ? x.v !== "" : !!x.v);

/** What a field of the database is worth in a formula. */
export function fromRaw(raw: number | string | boolean | null | undefined, k: ValueKind): Value {
  if (raw == null || raw === "") return { v: null, k };
  if (typeof raw !== "number") return { v: raw, k };
  return { v: k === "amount" || k === "qty" ? raw / 1000 : k === "rate" ? raw / 10_000 : raw, k };
}

const longDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const two = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const spaces = (s: string) => s.replace(/\u202f|\u00a0/g, " ");
const scaled = (x: Value, by: number) => roundHalfUp(toNumber(x) * by) || 0; // no "-0"

const FORMAT_OF: Partial<Record<ValueKind, CellFormat>> = { amount: "amount", qty: "number", rate: "percent", date: "date", number: "number" };

/** Writes a value. A text stays as it is, whatever the format. */
export function formatValue(x: Value, style?: Pick<CellStyle, "fmt" | "noZero">): string {
  if (isEmpty(x)) return "";
  if (typeof x.v === "boolean") return x.v ? "Oui" : "Non";
  if (typeof x.v === "string" && !isDate(x)) return x.v;
  if (style?.noZero && !isDate(x) && x.v === 0) return "";
  const fmt = style?.fmt ?? FORMAT_OF[x.k] ?? "number";
  if (fmt === "date" || fmt === "dateLong") {
    const iso = isDate(x) ? String(x.v) : new Date(toNumber(x) * DAY).toISOString().slice(0, 10);
    return fmt === "date" ? iso.split("-").reverse().join("/") : longDate.format(new Date(`${iso}T00:00:00Z`));
  }
  if (isDate(x)) return String(x.v).split("-").reverse().join("/");
  switch (fmt) {
    case "amount": return formatAmount(scaled(x, 1000));
    case "amount2": return spaces(two.format(scaled(x, 100) / 100));
    case "dinars": return `${formatAmount(scaled(x, 1000))} DT`;
    case "integer": return spaces(whole.format(scaled(x, 1)));
    case "percent": return formatRate(scaled(x, 10_000));
    default: return formatQty(scaled(x, 1000));
  }
}

/* ───────────────────────────── calculation ───────────────────────────── */

export interface Env {
  field: (name: string) => Value;
  cell: (r: number, c: number) => Value;
  /** The same, once per line of the document. Null when already in a line. */
  lines: Env[] | null;
  /** The field or cell only has a value in a line. */
  ofLine: (node: Node) => boolean;
}

const usesLines = (n: Node, env: Env): boolean => {
  switch (n.t) {
    case "field": case "ref": case "range": return env.ofLine(n);
    case "neg": case "pct": return usesLines(n.x, env);
    case "bin": return usesLines(n.a, env) || usesLines(n.b, env);
    case "call": return !AGGREGATES.has(n.fn) && n.args.some((a) => usesLines(a, env));
    default: return false;
  }
};

/** Values of an argument of SOMME, NB…: every cell of a range, every line of the document. */
function valuesOf(n: Node, env: Env): Value[] {
  if (env.lines && usesLines(n, env)) return env.lines.flatMap((e) => valuesOf(n, e));
  if (n.t !== "range") return [evaluate(n, env)];
  const out: Value[] = [];
  const [r1, r2] = [Math.min(n.from.r, n.to.r), Math.max(n.from.r, n.to.r)];
  const [c1, c2] = [Math.min(n.from.c, n.to.c), Math.max(n.from.c, n.to.c)];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(env.cell(r, c));
  return out;
}

const AGGREGATES = new Set(["SOMME", "SUM", "NB", "COUNT", "NBVAL", "MIN", "MAX", "MOYENNE", "AVERAGE", "JOINDRE", "TEXTJOIN"]);
const num = (v: number, k: ValueKind = "number"): Value => ({ v, k });
/** A text that doubles from cell to cell would fill the memory of the browser. */
export const MAX_TEXT = 50_000;
const txt = (v: string): Value => {
  if (v.length > MAX_TEXT) throw new FormulaError("#VALEUR!");
  return { v, k: "text" };
};
const bool = (v: boolean): Value => ({ v, k: "bool" });
const str = (x: Value | undefined) => (x ? formatValue(x) : "");
/** Amounts and zeros typed by hand make an amount. */
const kindOf = (values: Value[]) => values.find((x) => typeof x.v === "number" && x.k !== "number")?.k ?? "number";
/** Dates and texts of a range are left out, as a spreadsheet does. */
const numbers = (values: Value[]) => values.filter((x) => typeof x.v === "number");
const datePart = (at: 1 | 2) => ([x]: Value[]) => (isEmpty(x) ? EMPTY : isDate(x) ? num(Number(String(x.v).split("-")[at])) : EMPTY);

interface Fn { help: string; example: string; min: number; max: number; run: (args: Value[]) => Value }
const AGG: Record<string, (values: Value[]) => Value> = {
  SOMME: (x) => num(numbers(x).reduce((s, y) => s + (y.v as number), 0), kindOf(x)),
  NB: (x) => num(numbers(x).length),
  NBVAL: (x) => num(x.filter((y) => !isEmpty(y)).length),
  MIN: (x) => (numbers(x).length ? num(Math.min(...numbers(x).map((y) => y.v as number)), kindOf(x)) : num(0)),
  MAX: (x) => (numbers(x).length ? num(Math.max(...numbers(x).map((y) => y.v as number)), kindOf(x)) : num(0)),
  MOYENNE: (x) => {
    const n = numbers(x);
    if (!n.length) throw new FormulaError("#DIV/0!");
    return num(n.reduce((s, y) => s + (y.v as number), 0) / n.length, kindOf(x));
  },
};

export const FUNCTIONS: Record<string, Fn> = {
  SI: { help: "Une valeur si la condition est vraie, une autre sinon", example: 'SI(Totaux.Remise>0;"Remise accordée";"")', min: 2, max: 3, run: () => EMPTY },
  ET: { help: "Vrai si toutes les conditions le sont", example: "ET(Totaux.TTC>1000;Totaux.Timbre>0)", min: 1, max: 20, run: (a) => bool(a.every(toBool)) },
  OU: { help: "Vrai si une des conditions l'est", example: "OU(Totaux.FODEC>0;Totaux.Timbre>0)", min: 1, max: 20, run: (a) => bool(a.some(toBool)) },
  NON: { help: "Le contraire d'une condition", example: "NON(VIDE(Document.Reference))", min: 1, max: 1, run: ([x]) => bool(!toBool(x)) },
  VIDE: { help: "Vrai si le champ est vide", example: "VIDE(Document.Notes)", min: 1, max: 1, run: ([x]) => bool(isEmpty(x)) },
  SOMME: { help: "Additionne des cellules, ou un champ sur toutes les lignes", example: "SOMME(Ligne.Quantite)", min: 1, max: 50, run: AGG.SOMME },
  NB: { help: "Combien de nombres", example: "NB(Ligne.Quantite)", min: 1, max: 50, run: AGG.NB },
  NBVAL: { help: "Combien de valeurs non vides", example: "NBVAL(Ligne.Reference)", min: 1, max: 50, run: AGG.NBVAL },
  MIN: { help: "La plus petite valeur", example: "MIN(Ligne.PrixHT)", min: 1, max: 50, run: AGG.MIN },
  MAX: { help: "La plus grande valeur", example: "MAX(Ligne.PrixHT)", min: 1, max: 50, run: AGG.MAX },
  MOYENNE: { help: "La moyenne", example: "MOYENNE(Ligne.PrixHT)", min: 1, max: 50, run: AGG.MOYENNE },
  ARRONDI: { help: "Arrondit à un nombre de décimales", example: "ARRONDI(Totaux.TTC/3;3)", min: 1, max: 2, run: ([x, d]) => {
    const p = 10 ** Math.max(-9, Math.min(9, Math.trunc(d ? toNumber(d) : 0)));
    return num(roundHalfUp(toNumber(x) * p) / p, typeof x.v === "number" ? x.k : "number");
  } },
  ABS: { help: "Sans le signe", example: "ABS(Totaux.TTC)", min: 1, max: 1, run: ([x]) => num(Math.abs(toNumber(x)), typeof x.v === "number" ? x.k : "number") },
  LETTRES: { help: "Un montant en toutes lettres", example: "LETTRES(Totaux.TTC)", min: 1, max: 1, run: ([x]) => (isEmpty(x) ? EMPTY : txt(amountToWords(roundHalfUp(toNumber(x) * 1000)))) },
  AVEC: { help: "Un texte devant (et après) une valeur, ou rien si elle est vide", example: 'AVEC("Tél. ";Societe.Telephone)', min: 2, max: 3, run: ([a, x, b]) => (isEmpty(x) ? EMPTY : txt(str(a) + str(x) + str(b))) },
  JOINDRE: { help: "Met bout à bout ce qui n'est pas vide, avec un séparateur", example: 'JOINDRE(" - ";Societe.Telephone;Societe.Email)', min: 2, max: 50, run: ([sep, ...x]) => txt(x.map(str).filter(Boolean).join(str(sep))) },
  MAJUSCULE: { help: "En capitales", example: "MAJUSCULE(Societe.Nom)", min: 1, max: 1, run: ([x]) => txt(str(x).toLocaleUpperCase("fr")) },
  MINUSCULE: { help: "En minuscules", example: "MINUSCULE(Document.Titre)", min: 1, max: 1, run: ([x]) => txt(str(x).toLocaleLowerCase("fr")) },
  GAUCHE: { help: "Les premiers caractères", example: "GAUCHE(Ligne.Designation;30)", min: 1, max: 2, run: ([x, n]) => txt([...str(x)].slice(0, n ? Math.max(0, toNumber(n)) : 1).join("")) },
  DROITE: { help: "Les derniers caractères", example: "DROITE(Document.Numero;5)", min: 1, max: 2, run: ([x, n]) => {
    const k = n ? Math.max(0, Math.trunc(toNumber(n))) : 1;
    return txt(k ? [...str(x)].slice(-k).join("") : "");
  } },
  NBCAR: { help: "Combien de caractères", example: "NBCAR(Document.Notes)", min: 1, max: 1, run: ([x]) => num([...str(x)].length) },
  JOUR: { help: "Le jour d'une date", example: "JOUR(Document.Date)", min: 1, max: 1, run: datePart(2) },
  MOIS: { help: "Le mois d'une date", example: "MOIS(Document.Date)", min: 1, max: 1, run: datePart(1) },
  ANNEE: { help: "L'année d'une date", example: "ANNEE(Document.Date)", min: 1, max: 1, run: ([x]) => (isDate(x) ? txt(String(x.v).slice(0, 4)) : EMPTY) },
};
/** Names people know from an English spreadsheet. */
const ALIASES: Record<string, string> = { IF: "SI", AND: "ET", OR: "OU", NOT: "NON", ESTVIDE: "VIDE", ISBLANK: "VIDE", SUM: "SOMME", COUNT: "NB", COUNTA: "NBVAL", AVERAGE: "MOYENNE", ROUND: "ARRONDI", TEXTJOIN: "JOINDRE", UPPER: "MAJUSCULE", LOWER: "MINUSCULE", LEFT: "GAUCHE", RIGHT: "DROITE", LEN: "NBCAR", DAY: "JOUR", MONTH: "MOIS", YEAR: "ANNEE" };
export const functionOf = (name: string): Fn | undefined => {
  const id = ALIASES[name] ?? name;
  return Object.hasOwn(FUNCTIONS, id) ? FUNCTIONS[id] : undefined;
};

function compareValues(a: Value, b: Value): number {
  const text = (x: Value) => typeof x.v === "string" && !isDate(x);
  if ((text(a) || text(b)) && !(isEmpty(a) && isEmpty(b))) return str(a).localeCompare(str(b), "fr", { sensitivity: "accent" });
  return toNumber(a) - toNumber(b);
}

function binary(op: string, a: Value, b: Value): Value {
  if (op === "&") return txt(str(a) + str(b));
  if (["=", "<>", "<", ">", "<=", ">="].includes(op)) {
    const d = compareValues(a, b);
    return bool(op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0);
  }
  if ((op === "+" || op === "-") && (isDate(a) || isDate(b))) {
    if (isDate(a) && isDate(b) && op === "-") return num(toNumber(a) - toNumber(b));
    const days = toNumber(a) + (op === "-" ? -toNumber(b) : toNumber(b));
    if (Math.abs(days) > 1e6) throw new FormulaError("#VALEUR!");
    return { v: new Date(Math.round(days) * DAY).toISOString().slice(0, 10), k: "date" };
  }
  const [x, y] = [toNumber(a), toNumber(b)];
  const [ka, kb] = [typeof a.v === "number" ? a.k : "number", typeof b.v === "number" ? b.k : "number"];
  if (op === "+" || op === "-") return num(op === "+" ? x + y : x - y, ka === "number" ? kb : ka);
  if (op === "^") return num(x ** y);
  if (op === "/") {
    if (y === 0) throw new FormulaError("#DIV/0!");
    return num(x / y, ka === "amount" && kb !== "amount" ? "amount" : "number");
  }
  return num(x * y, ka === "amount" || kb === "amount" ? "amount" : ka === kb ? ka : "number");
}

export function evaluate(n: Node, env: Env): Value {
  switch (n.t) {
    case "const": return n.value;
    case "error": throw new FormulaError(n.code);
    case "field": return env.field(n.name);
    case "ref": return env.cell(n.ref.r, n.ref.c);
    case "range": {
      if (n.from.r === n.to.r && n.from.c === n.to.c) return env.cell(n.from.r, n.from.c);
      throw new FormulaError("#VALEUR!");
    }
    case "neg": { const x = evaluate(n.x, env); return num(-toNumber(x), typeof x.v === "number" ? x.k : "number"); }
    case "pct": return num(toNumber(evaluate(n.x, env)) / 100, "rate");
    case "bin": return binary(n.op, evaluate(n.a, env), evaluate(n.b, env));
    case "call": {
      const fn = functionOf(n.fn);
      if (!fn) throw new FormulaError("#NOM?", n.fn);
      if (n.args.length < fn.min || n.args.length > fn.max) throw new FormulaError("#SYNTAXE!", n.fn);
      // only the branch that is used, so that the other one may be impossible (a division by 0…)
      if (fn === FUNCTIONS.SI) return toBool(evaluate(n.args[0], env)) ? evaluate(n.args[1], env) : n.args[2] ? evaluate(n.args[2], env) : EMPTY;
      const args = AGGREGATES.has(n.fn) ? n.args.flatMap((a) => valuesOf(a, env)) : n.args.map((a) => evaluate(a, env));
      const out = fn.run(args);
      if (typeof out.v === "number" && !Number.isFinite(out.v)) throw new FormulaError("#VALEUR!");
      return out;
    }
  }
}

/** Every name used by a formula, to check it without a document. `summed`: inside SOMME, NB…, where a field of a line has a value. */
export function namesIn(n: Node): { fields: { name: string; summed: boolean }[]; functions: string[] } {
  const fields: { name: string; summed: boolean }[] = [], functions: string[] = [];
  const walk = (x: Node, summed: boolean): void => {
    if (x.t === "field") fields.push({ name: x.name, summed });
    else if (x.t === "neg" || x.t === "pct") walk(x.x, summed);
    else if (x.t === "bin") { walk(x.a, summed); walk(x.b, summed); }
    else if (x.t === "call") { functions.push(x.fn); x.args.forEach((a) => walk(a, summed || AGGREGATES.has(x.fn))); }
  };
  walk(n, false);
  return { fields, functions };
}
