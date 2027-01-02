import { describe, expect, it } from "vitest";
import {
  cellName, checkTemplate, colIndex, colName, copyCells, counterOf, coveredBy, deleteCols, deleteRows, fieldOf, fieldsOf, insertCols, insertRows, layoutOf, merge, mergeRefusal, paginate, pasteCells, pasteOver, placeCells, presetsOf, presetTemplate,
  PRINT_KIND_IDS, retarget, salesPrintData, samplePrintData, setBorders, setStyle, setText, Sheet, splitText, unmerge, type Block, type PrintData, type PrintKind, type PrintTemplate, type TemplateRow,
} from ".";

const row = (cells: (string | null)[], more: Partial<TemplateRow> = {}): TemplateRow => ({ h: 5, band: "body", cells: cells.map((t) => (t === null ? null : { t })), ...more });
const sheetOf = (rows: TemplateRow[], more: Partial<PrintTemplate> = {}): PrintTemplate =>
  ({ v: 1, page: { size: "A4", landscape: false, margins: [10, 10, 10, 10] }, font: "arial", size: 9, cols: rows[0].cells.map(() => 20), rows, copies: [], ...more });
const sample = samplePrintData("sales.invoice");
/** What one formula or text prints, outside the lines. */
const show = (t: string, data: PrintData = sample) => new Sheet("sales.invoice", sheetOf([row([t])]), data).text(0, 0, null).text;

describe("formulas", () => {
  it.each([
    ["=1+2*3", "7"], ["=(1+2)*3", "9"], ["=-2^2", "4"], ["=10%*50", "5"], ["=1,5+0.5", "2"], ['="a"&"b""c"', 'ab"c'], ["=1/0", "#DIV/0!"], ["=1+", "#SYNTAXE!"], ["=Inconnu.Champ", "#NOM?"], ["=ZZZ(1)", "#NOM?"], ['="abc"+1', "#VALEUR!"],
    ['=SI(1>2;"oui";"non")', "non"], ["=SI(1=1;5;1/0)", "5"], ["=ET(1;0)", "Non"], ["=ARRONDI(10/3;2)", "3,33"], ["=IF(1;\"x\";\"y\")", "x"],
    ["=Document.Date", "14/03/2026"], ["=Document.Date+30", "13/04/2026"], ["=Document.Echeance-Document.Date", "30"], ["=ANNEE(Document.Date)", "2026"],
    ["=document.numéro", "FA26-00042"], ["=Client.Nom", "Exemple Bâtiment SARL"], ["=GAUCHE(Client.Nom;7)", "Exemple"], ["=MAJUSCULE(\"é\")", "É"],
    ["=LETTRES(1534,779)", "mille cinq cent trente-quatre dinars et sept cent soixante-dix-neuf millimes"],
    ['=JOINDRE(" - ";"a";"";"b")', "a - b"], ['=AVEC("Tél. ";"")', ""], ['=AVEC("Tél. ";"71")', "Tél. 71"],
    ["Total : {Totaux.Timbre} DT", "Total : 1,000 DT"], ["{{texte}", "{texte}"], ["prix {non fermé", "prix {non fermé"], ['{"a}b"}', "a}b"],
  ])("%s → %s", (src, out) => expect(show(src)).toBe(out));

  it("adds up a field, or a calculation, over the lines", () => {
    expect(show("=SOMME(Ligne.Quantite)")).toBe("55");
    expect(show("=SOMME(Ligne.TotalHT)")).toBe(show("=Totaux.HT"));
    expect(show("=SOMME(SI(Ligne.TVA=0,07;Ligne.TotalHT;0))")).toBe("45,000");
    expect(show("=NB(Ligne.PrixHT)")).toBe("4");
    expect(show("=Ligne.Quantite")).toBe("#LIGNE!");
  });

  it("follows cells, lines included, and stops at a circle", () => {
    const t = sheetOf([row(["{Ligne.Quantite}", "=Ligne.PrixHT", "=A1*B1"], { band: "line" }), row(["=SOMME(C1:C1)", "=A2-Totaux.BrutHT", "=C2"])]);
    const s = new Sheet("sales.invoice", t, sample);
    expect(s.text(0, 2, 0).text).toBe("460,000");
    expect(s.text(1, 0, null).text).toBe(show("=Totaux.BrutHT"));
    expect(s.text(1, 1, null).text).toBe("0,000");
    expect(s.text(1, 2, null).text).toBe("#REF!");
  });

  it("leaves out a line of text whose fields are empty", () => {
    const data: PrintData = { fields: { "Client.Nom": "Ali", "Client.Ville": "Sfax" }, lines: [] };
    expect(show("{Client.Nom}\nMF : {Client.MatriculeFiscal}\n{Client.Ville}\nMerci", data)).toBe("Ali\nSfax\nMerci");
    expect(new Sheet("sales.invoice", sheetOf([row(["MF : {Client.MatriculeFiscal}"])]), data).text(0, 0, null)).toMatchObject({ text: "", blank: true });
  });

  it("cuts texts where the braces are", () => {
    expect(splitText("a{b}c")).toEqual([{ text: "a", start: 0, end: 1 }, { expr: "b", start: 2, end: 3 }, { text: "c", start: 4, end: 5 }]);
  });
});

describe("addresses", () => {
  it("names columns as a spreadsheet does", () => {
    for (const [i, name] of [[0, "A"], [25, "Z"], [26, "AA"], [51, "AZ"], [52, "BA"]] as const) {
      expect(colName(i)).toBe(name);
      expect(colIndex(name)).toBe(i);
    }
    expect(cellName(2, 1)).toBe("B3");
  });
});

describe("changing the sheet", () => {
  const base = sheetOf([row(["a", "b", "c"]), row(["d", "=A1&C1", "f"]), row(["=SOMME(A1:A2)", "h", "=$A$1"])]);
  const texts = (t: PrintTemplate) => t.rows.map((r) => r.cells.map((c) => c?.t ?? null));

  it("moves references with the rows and columns", () => {
    expect(texts(insertRows(base, 1))[2][1]).toBe("=A1&C1");
    expect(texts(insertRows(base, 0))).toEqual([[null, null, null], ["a", "b", "c"], ["d", "=A2&C2", "f"], ["=SOMME(A2:A3)", "h", "=$A$2"]]);
    expect(texts(insertRows(base, 1))[3][0]).toBe("=SOMME(A1:A3)");
    expect(texts(insertCols(base, 1))[1]).toEqual(["d", null, "=A1&D1", "f"]);
    expect(texts(deleteCols(base, 2))[1][1]).toBe("=A1&#REF!");
    expect(texts(deleteRows(base, 0))[1][0]).toBe("=SOMME(A1:A1)");
    expect(insertCols(base, 1).cols).toHaveLength(4);
  });

  it("joins cells, keeps the first text, and lets go of them", () => {
    const joined = merge(base, { r1: 0, c1: 0, r2: 1, c2: 1 });
    expect(joined.rows[0].cells[0]).toMatchObject({ t: "a", cs: 2, rs: 2 });
    expect([...coveredBy(joined).keys()]).toEqual(["0:1", "1:0", "1:1"]);
    expect(unmerge(joined, { r1: 1, c1: 1, r2: 1, c2: 1 }).rows[0].cells[0]).toEqual({ t: "a" });
    expect(insertRows(joined, 1).rows[0].cells[0]).toMatchObject({ rs: 3 });
    expect(insertCols(joined, 1).rows[0].cells[0]).toMatchObject({ cs: 3 });
    expect(deleteRows(joined, 0).rows[0].cells[0]).toMatchObject({ t: "a", cs: 2 });
    expect(deleteCols(joined, 1).rows[0].cells[0]).toMatchObject({ t: "a", rs: 2 });
    const mixed = { ...base, rows: base.rows.map((r, i) => (i === 1 ? { ...r, band: "line" as const } : r)) };
    expect(mergeRefusal(mixed, { r1: 0, c1: 0, r2: 1, c2: 0 })).toContain("fusionnée");
    expect(mergeRefusal(mixed, { r1: 1, c1: 0, r2: 1, c2: 2 })).toBeNull();
  });

  it("pastes with references that follow, and over a larger range", () => {
    const clip = copyCells(base, { r1: 1, c1: 1, r2: 1, c2: 1 });
    expect(texts(pasteCells(base, { r: 2, c: 1 }, clip))[2][1]).toBe("=A2&C2");
    expect(texts(pasteCells(base, { r: 0, c: 0 }, clip))[0][0]).toBe("=#REF!&#REF!");
    expect(texts(pasteCells(base, { r: 3, c: 2 }, copyCells(base, { r1: 0, c1: 0, r2: 0, c2: 1 })))[3]).toEqual([null, null, "a", "b"]);
    expect(texts(pasteOver(base, { r1: 0, c1: 0, r2: 1, c2: 1 }, copyCells(base, { r1: 0, c1: 2, r2: 0, c2: 2 }))).slice(0, 2)).toEqual([["c", "c", "c"], ["c", "c", "f"]]);
    const styled = setStyle(base, { r1: 0, c1: 0, r2: 0, c2: 0 }, { b: true });
    const painted = pasteOver(styled, { r1: 2, c1: 1, r2: 2, c2: 1 }, copyCells(styled, { r1: 0, c1: 0, r2: 0, c2: 0 }), "style");
    expect(painted.rows[2].cells[1]).toEqual({ t: "h", s: { b: true } });
  });

  it("draws and removes borders on both sides of an edge", () => {
    const b = { w: 1, s: "solid", c: "#000000" } as const;
    const framed = setBorders(base, { r1: 0, c1: 0, r2: 1, c2: 1 }, "outside", b);
    expect(framed.rows[0].cells[0]!.s).toEqual({ bt: b, bl: b });
    expect(framed.rows[1].cells[1]!.s).toEqual({ bb: b, br: b });
    const cleared = setBorders(framed, { r1: 2, c1: 0, r2: 2, c2: 2 }, "none", b);
    expect(cleared.rows[1].cells[1]!.s).toEqual({ br: b });
  });

  it("does not touch the previous version", () => {
    const before = JSON.stringify(base);
    setText(base, 0, 0, "z"); insertRows(base, 0); deleteCols(base, 0); merge(base, { r1: 0, c1: 0, r2: 2, c2: 2 });
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe("pages", () => {
  const blocks = (n: number, more: (i: number) => Partial<Block> = () => ({})) => Array.from({ length: n }, (_, i) => ({ keep: false, ...more(i) }));
  const h = (page: number | null, o: Partial<Parameters<typeof paginate>[1]> = {}) => ({ page, block: () => 10, titles: () => 10, top: () => 0, bottom: () => 0, ...o });
  const cuts = (p: ReturnType<typeof paginate>) => p.map((x) => [x.from, x.to]);

  it("fills one page after the other, titles again on each", () => {
    const p = paginate(blocks(25, () => ({ table: 1 })), h(100));
    expect(cuts(p)).toEqual([[0, 10], [10, 19], [19, 25]]);
    expect(p.map((x) => x.resumes)).toEqual([undefined, 1, 1]);
    expect(p[2].left).toBe(30);
  });
  it("leaves room for the bottom of the last page", () => {
    expect(cuts(paginate(blocks(10), h(100, { bottom: (_, last) => (last ? 30 : 0) })))).toEqual([[0, 9], [9, 10]]);
    expect(cuts(paginate(blocks(7), h(100, { bottom: (_, last) => (last ? 30 : 0) })))).toEqual([[0, 7]]);
  });
  it("keeps together what must be, unless it is taller than a page", () => {
    expect(cuts(paginate(blocks(12, (i) => ({ keep: i >= 8 && i < 11 })), h(100)))).toEqual([[0, 8], [8, 12]]);
    expect(cuts(paginate(blocks(12, () => ({ keep: true })), h(100)))).toEqual([[0, 10], [10, 12]]);
    expect(cuts(paginate(blocks(3), h(100, { block: () => 150 })))).toEqual([[0, 1], [1, 2], [2, 3]]);
  });
  it("never leaves the totals alone on the last page", () => {
    const list = blocks(12, (i) => (i < 10 ? { table: 1 } : {}));
    const p = paginate(list, h(100));
    expect(cuts(p)).toEqual([[0, 9], [9, 12]]);
    expect(p[1].resumes).toBe(1); // the titles of the columns with them
  });
  it("numbers the pages of every document that comes with the application, when there are several", () => {
    for (const kind of PRINT_KIND_IDS) for (const preset of presetsOf(kind)) {
      const sheet = new Sheet(kind, presetTemplate(kind, preset), samplePrintData(kind));
      const number = (page: number, last: boolean, pages: number) => layoutOf(sheet).bottom(page, last).flatMap(({ r }) => sheet.template.rows[r].cells.map((_, c) => sheet.at({ page, pages, before: 0, upTo: 1 }).text(r, c, null).text)).filter((x) => x.startsWith("Page "));
      if (!sheet.template.rows.some((r) => r.cells.some((c) => c?.t?.includes("Page.Pagination")))) continue;
      expect([kind, preset, number(1, false, 2), number(2, true, 2), number(1, true, 1)]).toEqual([kind, preset, ["Page 1 / 2"], ["Page 2 / 2"], []]);
    }
  });
  it("prints a roll in one piece, and an empty document on one page", () => {
    expect(cuts(paginate(blocks(500), h(null)))).toEqual([[0, 500]]);
    expect(cuts(paginate([], h(100)))).toEqual([[0, 0]]);
  });
  it("loses no line, whatever the heights", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const list = blocks(Math.floor(rnd() * 80), () => ({ keep: rnd() < 0.2, table: rnd() < 0.5 ? 1 : undefined }));
      const sizes = list.map(() => rnd() * 60);
      const p = paginate(list, h(20 + rnd() * 200, { block: (i) => sizes[i], bottom: (_, last) => (last ? 25 : 8), top: (n) => (n === 1 ? 30 : 5) }));
      expect(p[0].from).toBe(0);
      expect(p.at(-1)!.to).toBe(list.length);
      p.slice(1).forEach((x, i) => expect(x.from).toBe(p[i].to));
    }
  });

  it("gives the merged cell of a hidden row to the next one", () => {
    const t = sheetOf([row(["x", "{Client.Email}"], { hideEmpty: true }), row([null, "{Client.Nom}"])]);
    t.rows[0].cells[0] = { t: "côté", rs: 2 };
    const all = placeCells(t, [{ r: 0, item: null }, { r: 1, item: null }]);
    expect(all[0][0]).toMatchObject({ rs: 2 });
    expect(all[1]).toHaveLength(1);
    expect(placeCells(t, [{ r: 1, item: null }])[0][0]).toMatchObject({ r: 0, rs: 1, cell: { t: "côté" } });
  });

  it("counts pages and carries totals over", () => {
    const s = new Sheet("sales.invoice", sheetOf([row(["{Page.Numero}/{Page.Total}", "{Page.Report}", "{Page.AReporter}"])]), sample).at({ page: 2, pages: 3, before: 1, upTo: 2 });
    expect([0, 1, 2].map((c) => s.text(0, c, null).text)).toEqual(["2/3", "460,000", "800,200"]);
  });
});

describe("the templates that come with the application", () => {
  const every = PRINT_KIND_IDS.flatMap((kind) => presetsOf(kind).map((preset) => [kind, preset] as const));

  it.each(every)("%s, %s: has nothing wrong", (kind, preset) => {
    const t = presetTemplate(kind, preset);
    if (preset !== "blank") expect(checkTemplate(kind, t).filter((i) => i.level === "error" || i.message.startsWith("Mentions") || i.message.startsWith("Les colonnes"))).toEqual([]);
    t.rows.forEach((r) => expect(r.cells).toHaveLength(t.cols.length));
    const s = new Sheet(kind, t, samplePrintData(kind));
    const errors = layoutOf(s).blocks.flatMap((b) => b.rows).flatMap(({ r, item }) => t.rows[r].cells.map((_, c) => s.text(r, c, item)).filter((x) => x.error));
    expect(errors).toEqual([]);
    // covered cells hold nothing
    for (const key of coveredBy(t).keys()) expect(t.rows[Number(key.split(":")[0])].cells[Number(key.split(":")[1])]).toBeNull();
  });

  const printed = (kind: PrintKind, data: PrintData, preset: "classic" | "framed" | "modern" | "ticket" = "classic") => {
    const s = new Sheet(kind, presetTemplate(kind, preset), data);
    return layoutOf(s).blocks.flatMap((b) => b.rows).map(({ r, item }) => s.template.rows[r].cells.map((_, c) => s.text(r, c, item).text).filter(Boolean).join(" | ")).join("\n").replace(/[\u00a0\u202f]/g, " ");
  };
  it("prints every amount of an invoice", () => {
    const out = printed("sales.invoice", sample);
    for (const x of ["FA26-00042", "MF : 7654321/B/M/000", "Total brut HT", "FODEC 1 % | 4,600", "Timbre fiscal | 1,000", "Net à payer", "Arrêtée la présente facture", "Promotion : au lieu de 7,400 HT", "Réf. client : CHANTIER-12"]) expect(out).toContain(x);
    expect(out).not.toContain("Brouillon");
  });
  it("says that a draft is one", () => {
    const doc = { id: 9, type: "quote" as const, status: "draft" as const, number: null, date: "2026-01-02", dueDate: null, reference: null, notes: null, gross: 0, discount: 0, net: 0, fodec: 0, tax: 0, stamp: 0, total: 0, taxGroups: [], lines: [], sources: [], createdByName: null, validatedByName: null, cancelReason: null, customer: null };
    const data = salesPrintData(doc, { name: "X" }, { fodecBp: 100, footer: "", invoiceTerms: "" });
    expect(data.watermark).toBe("BROUILLON");
    expect(printed("sales.quote", data)).toContain("Brouillon — document sans valeur");
    expect(printed("sales.quote", data)).toContain("BROUILLON #9");
  });
  it("names the invoice an avoir is for", () => {
    const avoir = { id: 9, type: "credit_note" as const, status: "validated" as const, number: "AV26-00003", date: "2026-03-02", dueDate: null, reference: "CHANTIER-12", notes: null, gross: 0, discount: 0, net: 0, fodec: 0, tax: 0, stamp: 0, total: 0, taxGroups: [], lines: [], sources: [{ number: "FA26-00592", date: "2026-02-14" }], createdByName: null, validatedByName: null, cancelReason: null, customer: null };
    const print = (d: Parameters<typeof salesPrintData>[0]) => printed("sales.credit_note", salesPrintData(d, { name: "X" }, { fodecBp: 100, footer: "", invoiceTerms: "" }));
    expect(print(avoir)).toContain("Facture d'origine : FA26-00592 du 14/02/2026");
    expect(print(avoir)).toContain("Net à votre crédit");
    expect(print({ ...avoir, sources: [], reference: "FA19-7" })).toContain("Facture d'origine : FA19-7");
  });
  it("never shows a price on a receipt", () => {
    for (const preset of ["classic", "framed", "modern", "ticket"] as const) expect(printed("purchases.receipt", samplePrintData("purchases.receipt"), preset)).not.toMatch(/11,500|Total HT/);
  });
  it("can be copied to the other side", () => {
    const t = retarget(presetTemplate("sales.order"), "sales.order", "purchases.order");
    expect(JSON.stringify(t)).toContain("{Fournisseur.Nom}");
    expect(JSON.stringify(t)).not.toContain("{Client.");
  });
  it("names its fields once", () => {
    for (const kind of PRINT_KIND_IDS) { const keys = fieldsOf(kind).map((f) => f.key.toLowerCase()); expect(new Set(keys).size).toBe(keys.length); }
  });
  it("gives a value to every field used by an example", () => {
    for (const kind of PRINT_KIND_IDS) {
      const known = new Set(fieldsOf(kind).map((f) => f.key));
      const d = samplePrintData(kind);
      const given = [...Object.keys(d.fields), ...d.lines.flatMap((l) => Object.keys(l))].filter((k) => !/RefFournisseur|PrixTTC|Promotion|Tiers\.(CodePostal|Telephone|Email)|Fournisseur\.CodePostal/.test(k));
      expect(given.filter((k) => !known.has(k)), kind).toEqual([]);
    }
  });
});

describe("the check of a template", () => {
  it("reports what would print wrong", () => {
    const t = sheetOf([row(["=SI(1", "{Client.Nim}", "{Ligne.Quantite}", "=Z99", "=ABC(1)"])]);
    const messages = checkTemplate("sales.invoice", t).map((i) => i.message).join("\n");
    for (const x of ["Cellule A1 : la formule est mal écrite", "« Client.Nim » n'existe pas", "Ligne.Quantite", "la cellule Z99 n'existe pas", "la fonction ABC n'existe pas", "Mentions obligatoires absentes", "votre matricule fiscal"]) expect(messages).toContain(x);
    expect(checkTemplate("sales.quote", sheetOf([row(["=SOMME(Ligne.Quantite)"], { band: "line" })]))).toEqual([]);
  });
});

describe("the templates that come with the application", () => {
  const all = PRINT_KIND_IDS.flatMap((kind) => presetsOf(kind).map((p) => ({ kind, p, texts: presetTemplate(kind, p).rows.flatMap((r) => r.cells.flatMap((c) => (c?.t ? [c.t] : []))) })));

  it("read as plain fields, without a formula", () => {
    const formulas = all.flatMap(({ kind, p, texts }) => texts.flatMap((t) => (t.startsWith("=") ? [t] : splitText(t).flatMap((x) => (x.expr !== undefined && !fieldOf(kind, x.expr) ? [x.expr] : [])))).map((x) => `${kind} ${p}: ${x}`));
    expect(formulas).toEqual([]);
  });
  it("have no numbered field, which would say nothing to a user", () => {
    expect(PRINT_KIND_IDS.flatMap((k) => fieldsOf(k).filter((f) => /\d/.test(f.key)).map((f) => f.key))).toEqual([]);
  });
  it("leave room for an amount of millions to pay", () => {
    for (const kind of PRINT_KIND_IDS) for (const preset of presetsOf(kind)) {
      const t = presetTemplate(kind, preset);
      if (t.page.size !== "A4") continue;
      for (const row of t.rows) row.cells.forEach((cell, c) => {
        if (cell?.t === "{Totaux.TTC}" && cell.s?.fmt === "dinars") expect([kind, preset, t.cols.slice(c, c + (cell.cs ?? 1)).reduce((a, b) => a + b, 0) >= 36]).toEqual([kind, preset, true]);
      });
    }
  });
  it("print every total that is not zero, and all the rates of TVA", () => {
    const data = samplePrintData("sales.invoice");
    const shown = (d: typeof data) => {
      const sheet = new Sheet("sales.invoice", presetTemplate("sales.invoice"), d);
      return layoutOf(sheet).blocks.flatMap((b) => placeCells(sheet.template, b.rows).flatMap((cells, y) => cells.map(({ r, c }) => sheet.text(r, c, b.rows[y].item).text.replace(/[\u00a0\u202f]/g, " ")))).filter(Boolean);
    };
    expect(shown(data)).toEqual(expect.arrayContaining(["Total brut HT", "Remises", "Total HT", "FODEC 1 %", "Total TVA", "Timbre fiscal", "7 %\n19 %"]));
    const plain = shown({ ...data, fields: { ...data.fields, "Totaux.Remise": 0, "Totaux.FODEC": 0, "Totaux.Timbre": 0 } });
    for (const x of ["Total brut HT", "Remises", "Timbre fiscal"]) expect(plain).not.toContain(x);
    expect(plain).toEqual(expect.arrayContaining(["Total HT", "7 %\n19 %"])); // the rates stay when the first rows of the totals go
  });
});

describe("the counter in the number of a document", () => {
  it.each([
    ["FA26-00042", "{PREFIX}{YY}-{SEQ5}", "00042"],
    ["FA-0042/2026", "{PREFIX}-{SEQ4}/{YYYY}", "0042"],
    ["26/26", "{SEQ}/{YY}", "26"],
    ["FA2600042", "{PREFIX}{YY}{SEQ5}", "00042"],
    ["F1-26.7", "{PREFIX}-{YY}.{SEQ}", "7"],
    ["FA26-123456", "{PREFIX}{YY}-{SEQ5}", "123456"],
    // numbered before the format was changed, or without knowing it
    ["FA26-00042", "{SEQ4}/{YYYY}", "00042"], ["00042/2026", undefined, "00042"], ["FA202600042", undefined, "00042"], ["FA-7", undefined, "7"],
    ["BROUILLON #817", "{PREFIX}{YY}-{SEQ5}", null], ["SANS", undefined, null],
  ])("%s with %s → %s", (number, format, counter) => expect(counterOf(number, "2026-03-14", format)).toBe(counter));

  it("is a field of every numbered document", () => {
    for (const kind of PRINT_KIND_IDS) expect(new Sheet(kind, presetTemplate(kind), samplePrintData(kind)).example("Document.NumeroSeul"), kind).toMatch(kind === "payments.statement" ? /^$/ : /^\d{5}$/);
  });
});

describe("a template that would fill the memory", () => {
  it("stops at a text no page could hold", () => {
    const t = presetTemplate("sales.invoice", "blank");
    const [row] = t.rows;
    t.cols = [50];
    t.rows = Array.from({ length: 40 }, (_, r) => ({ ...row, band: "body" as const, cells: [{ t: r ? `=A${r}&A${r}` : "x".repeat(1_000) }] }));
    const sheet = new Sheet("sales.invoice", t, samplePrintData("sales.invoice"));
    expect(sheet.text(5, 0, null).text).toHaveLength(32_000);
    expect(sheet.text(39, 0, null)).toMatchObject({ error: "#VALEUR!" });
    t.rows[1].cells = [{ t: "{A1}".repeat(60) }];
    expect(new Sheet("sales.invoice", t, samplePrintData("sales.invoice")).text(1, 0, null)).toMatchObject({ error: "#VALEUR!" });
  });
});
