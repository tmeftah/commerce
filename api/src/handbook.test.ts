// The handbook is the first support of the customer: it must say what the application really does.
// These tests fail when a screen, a right, a button or a refusal changes and the handbook doesn't follow.
// What to do then: see "Le manuel intégré" in README.md.
import fs from "node:fs";
import path from "node:path";
import { EXPLICIT_PERMISSIONS } from "@app/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp } from "./test-app";
import { ARTICLES, article, articlesFor } from "../../web/src/modules/help/content";
import { BOOK } from "../../web/src/modules/help/content/book";
import { ASSISTANTS, assistant } from "../../web/src/modules/help/content/assistants";
import { CHANGELOG } from "../../web/src/modules/help/content/changelog";
import { explain, MESSAGES } from "../../web/src/modules/help/content/messages";
import { RIGHTS } from "../../web/src/modules/help/content/rights";
import { TOURS, tour } from "../../web/src/modules/help/content/tours";
import { CASES, valuesOf } from "../../web/src/modules/help/cases/content";
import { caseTexts, searchHelp, textsOf } from "../../web/src/modules/help/search";
import { TOPICS } from "../../web/src/modules/help/types";

const API = import.meta.dirname;
const WEB = path.resolve(API, "../../web/src");
const read = (dir: string, keep: (file: string) => boolean): { file: string; text: string }[] =>
  (fs.readdirSync(dir, { recursive: true }) as string[]).filter(keep).map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), "utf8") }));
const apiSource = read(API, (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("test-") && !/^(audit|scripts|db)\//.test(f));
const webSource = read(WEB, (f) => /\.tsx?$/.test(f) && !f.startsWith("modules/help/"));
const webText = webSource.map((s) => s.text).join("\n");

/** Addresses of the screens, as the modules declare them (print views aside). */
const routes = webSource.filter((s) => /^modules\/\w+\/index\.tsx$/.test(s.file))
  .flatMap((s) => s.text.split("{ path: ").slice(1).filter((x) => !/^[^}]*bare: true/.test(x.replace(/\/>/g, ""))).map((x) => /^"([^"]+)"/.exec(x)![1]));
/** The pages of the handbook itself: they can be opened, but need no article. */
const own = [...fs.readFileSync(path.join(WEB, "modules/help/index.tsx"), "utf8").matchAll(/\{ path: "([^"]+)"/g)].map((m) => m[1]);
const exists = (url: string) => [...routes, ...own].some((r) => new RegExp(`^${r.replace(/:\w+/g, "[^/]+")}$`).test(url.split("?")[0]));

/** Every moment of the situations, with the figures they come with and those of each « Et si ». */
const moments = CASES.flatMap((c) => [valuesOf(c), ...(c.whatIf ?? []).flatMap((w) => (w.set ? [{ ...valuesOf(c), ...w.set }] : []))].flatMap((v) => c.play(v)).map((m) => ({ at: c.id, ...m })));

const ids = (list: { id: string }[]) => list.map((x) => x.id);
const unique = (list: string[]) => list.filter((x, i) => list.indexOf(x) !== i);

/** Every marked text of the handbook, with where it is. */
const texts: { at: string; x: string }[] = [
  ...ARTICLES.flatMap((a) => textsOf(a).map((x) => ({ at: a.id, x }))),
  ...MESSAGES.flatMap((m) => [m.why, ...m.fix].map((x) => ({ at: `message ${m.id}`, x }))),
  ...ASSISTANTS.flatMap((a) => Object.values(a.nodes).flatMap((n) => [n.note ?? "", ...(n.answer?.steps ?? [])]).map((x) => ({ at: `assistant ${a.id}`, x }))),
  ...TOURS.flatMap((t) => t.steps.map((s) => ({ at: `tour ${t.id}`, x: s.say }))),
  ...CASES.flatMap((c) => [...caseTexts(c), ...(c.whatIf ?? []).filter((w) => w.set).flatMap((w) => c.play({ ...valuesOf(c), ...w.set }).flatMap((m) => [m.text ?? "", ...(m.steps ?? [])]))].map((x) => ({ at: `situation ${c.id}`, x }))),
  ...CHANGELOG.flatMap((r) => r.changes.map((c) => ({ at: `version ${r.version}`, x: c.text }))),
];

describe("handbook: links", () => {
  it("has no two entries with the same id", () => {
    for (const list of [ARTICLES, MESSAGES, ASSISTANTS, TOURS, BOOK]) expect(unique(ids(list))).toEqual([]);
  });

  it("only links to articles that exist", () => {
    const wanted = [
      ...texts.flatMap(({ at, x }) => [...x.matchAll(/\]\(([a-z0-9-]+)\)/g)].map((m) => [at, m[1]])),
      ...ARTICLES.flatMap((a) => (a.related ?? []).map((r) => [a.id, r])),
      ...MESSAGES.flatMap((m) => (m.article ? [[m.id, m.article]] : [])),
      ...BOOK.flatMap((c) => [...c.sections, ...c.flow].map((x) => [c.id, x.article])),
      ...CHANGELOG.flatMap((r) => r.changes.flatMap((c) => (c.article ? [[r.version, c.article]] : []))),
      ...ASSISTANTS.flatMap((a) => Object.values(a.nodes).flatMap((n) => (n.answer?.article ? [[a.id, n.answer.article]] : []))),
      ...read(path.join(WEB, "modules/help"), (f) => /^(demo\/.*|labs|panel|checklist)\.?.*tsx$/.test(f)).flatMap((s) => [...s.text.matchAll(/article: "([^"]+)"/g)].map((m) => [s.file, m[1]])),
    ];
    expect(wanted.filter(([, id]) => !article(id))).toEqual([]);
  });

  it("opens screens that exist", () => {
    const urls = [
      ...ARTICLES.flatMap((a) => (a.open ? [a.open.to] : [])),
      ...BOOK.flatMap((c) => c.sections.flatMap((x) => (x.shot ? [x.shot] : []))),
      ...moments.flatMap((m) => (m.open ? [m.open.to] : [])),
      ...read(path.join(WEB, "modules/help/demo"), (f) => f.endsWith(".tsx")).flatMap((s) => [...s.text.matchAll(/\bto: "(\/[^"]*)"/g)].map((m) => m[1])),
    ];
    expect(urls.length).toBeGreaterThan(30);
    expect(urls.filter((u) => !exists(u))).toEqual([]);
  });

  it("has assistants and tours whose steps lead somewhere", () => {
    for (const a of ASSISTANTS) {
      const reached = new Set(["start", ...Object.values(a.nodes).flatMap((n) => (n.choices ?? []).map((c) => c.to))]);
      expect([...reached].sort(), a.id).toEqual(Object.keys(a.nodes).sort());
      for (const [k, n] of Object.entries(a.nodes)) expect(!!n.answer !== !!(n.q && n.choices?.length), `${a.id}.${k}`).toBe(true);
    }
    for (const a of ARTICLES) for (const b of a.blocks) {
      if (b.t === "tour") expect(tour(b.id), a.id).toBeDefined();
      if (b.t === "assistant") expect(assistant(b.id), a.id).toBeDefined();
    }
  });
});

describe("handbook: the book", () => {
  const pages = BOOK.flatMap((c) => c.sections);
  it("has every article and every situation, once", () => {
    const sorted = (list: string[]) => [...list].sort();
    expect(sorted(pages.map((p) => p.article)), "place them in web/src/modules/help/content/book.ts").toEqual(sorted(ids(ARTICLES)));
    expect(sorted(pages.flatMap((p) => p.cases ?? [])), "place them in web/src/modules/help/content/book.ts").toEqual(sorted(ids(CASES)));
  });
  it("loses no situation when a module is off: each is told on a page of its own module", () => {
    expect(pages.flatMap((p) => (p.cases ?? []).filter((id) => CASES.find((c) => c.id === id)!.topic !== article(p.article)!.topic).map((id) => `${p.article}: ${id}`))).toEqual([]);
  });
  it("points to pages of the same chapter at its opening", () => {
    expect(BOOK.flatMap((c) => c.flow.filter((f) => !c.sections.some((x) => x.article === f.article)).map((f) => `${c.id}: ${f.article}`))).toEqual([]);
  });
});

describe("handbook: the screens", () => {
  it("explains every screen", () => {
    expect(routes.length).toBeGreaterThan(45);
    const sample = (r: string) => r.replace(/:id/g, "12").replace(/:period/g, "2026-11").replace(/:\w+/g, "x");
    expect(routes.filter((r) => !articlesFor(sample(r)).length), "screens without an article: add their path to `routes` of an article").toEqual([]);
  });

  it("does not offer help on screens that are gone", () => {
    expect(ARTICLES.flatMap((a) => (a.routes ?? []).filter((r) => !exists(r.replace(/:\w+/g, "x"))).map((r) => `${a.id}: ${r}`))).toEqual([]);
  });

  // what the user reads on the screens: written there, or in the labels shared with the API
  const shared = read(path.resolve(API, "../../shared/src"), (f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((s) => s.text).join("\n");

  it("names buttons, tabs and fields as the screens do", () => {
    // {{…}} is what the user will look for on the screen; a few come from the browser, or from the handbook itself
    const own = read(path.join(WEB, "modules/help"), (f) => f.endsWith(".tsx")).map((s) => s.text).join("\n");
    const all = `${webText}\n${own}\n${shared}\n${apiSource.map((s) => s.text).join("\n")}`;
    const missing = texts.flatMap(({ at, x }) => [...x.matchAll(/\{\{(.+?)\}\}/g)].map((m) => m[1]).map((name) => name.replace(/^(Regrouper en) .+/, "$1")).filter((name) => !all.includes(name)).map((name) => `${at}: ${name}`));
    expect([...new Set(missing)]).toEqual([]);
  });

  it("names shortcuts that go somewhere", () => {
    // the documents give their letter once, for the list and for a new one
    const letters = [...webText.matchAll(/\bkey: "([a-z])", type: "/g), ...webText.matchAll(/\btype: "\w+",[^}\n]*\bkey: "([a-z])"/g)].map((m) => m[1]);
    const keys = new Set([...[...webText.matchAll(/"([gc] [a-z,])"/g)].map((m) => m[1]), ...letters.flatMap((k) => [`g ${k}`, `c ${k}`])]);
    expect(keys.size).toBeGreaterThan(20);
    const gone = texts.flatMap(({ at, x }) => [...x.matchAll(/\[\[([gc] .)\]\]/g)].filter((m) => !keys.has(m[1])).map((m) => `${at}: ${m[1]}`));
    expect(gone).toEqual([]);
  });

  it("counts the rights that « Tout le module » leaves out", () => {
    const words = ["", "Un", "Deux", "Trois", "Quatre", "Cinq", "Six"];
    expect(textsOf(article("roles-et-droits")!).join("\n")).toContain(`${words[EXPLICIT_PERMISSIONS.length]} droits ne sont pas compris`);
  });

  it("guides to menu entries, buttons and fields that exist", () => {
    for (const t of TOURS) for (const [i, s] of t.steps.entries()) {
      const x = s.target;
      const at = `${t.id} ${i + 1}`;
      if (!x) continue;
      if ("nav" in x) expect(exists(x.nav), at).toBe(true);
      if ("button" in x) expect(`${webText}${shared}`.includes(x.button), `${at}: ${x.button}`).toBe(true);
      if ("field" in x) expect(webText.includes(`"${x.field}"`), `${at}: ${x.field}`).toBe(true);
      if ("css" in x) {
        const [needle] = /#[\w-]+|"[^"]+"|data-[\w-]+/.exec(x.css) ?? [""];
        if (needle && needle !== '"checkbox"') expect(webText.includes(needle.replace(/^#|"/g, "")), `${at}: ${x.css}`).toBe(true);
      }
    }
  });
});

describe("handbook: the rights", () => {
  beforeAll(() => startApp());
  afterAll(() => stopApp());

  it("names the rights as the role screen does", async () => {
    const admin = await session("admin", "admin-test-pass");
    const { data } = await admin.get<{ permissions: { key: string; label: string; group: string }[] }[]>("/core/permissions");
    const rights = data.flatMap((m) => m.permissions);
    const shared = (l: string) => rights.filter((p) => p.label === l).length > 1;
    const labels = new Map(rights.map((p) => [p.key, shared(p.label) ? `${p.group} → ${p.label}` : p.label]));
    expect(Object.entries(RIGHTS).filter(([k, v]) => labels.get(k) !== v).map(([k, v]) => ({ right: k, handbook: v, app: labels.get(k) }))).toEqual([]);
    for (const r of [...ARTICLES.map((a) => a.right), ...TOURS.map((t) => t.right), ...moments.map((m) => m.open?.right)]) if (r) expect(RIGHTS[r], r).toBeDefined();
    // « Label » after "le droit" is a right too
    const quoted = texts.flatMap(({ at, x }) => [...x.matchAll(/le droit « (.+?) »/g)].map((m) => ({ at, name: m[1] })));
    expect(quoted.filter((q) => ![...labels.values()].some((l) => l.startsWith(q.name)))).toEqual([]);
  });
});

/** The string literal at `i`, its variable parts replaced by "X". */
function literal(s: string, i: number): string | null {
  const quote = s[i];
  if (quote !== '"' && quote !== "`") return null;
  let out = "";
  for (let k = i + 1; k < s.length; k++) {
    if (s[k] === "\\") out += s[++k];
    else if (s[k] === quote) return out;
    else if (quote === "`" && s.startsWith("${", k)) {
      let depth = 1;
      for (k += 2; depth; k++) {
        if (s[k] === "{") depth++;
        else if (s[k] === "}") depth--;
      }
      k--;
      out += "X";
    } else out += s[k];
  }
  return null;
}

describe("handbook: the messages", () => {
  it("explains every refusal and warning of the application", () => {
    const found: { file: string; message: string }[] = [];
    for (const { file, text } of apiSource) {
      for (const m of text.matchAll(/\b(?:conflict|refuseInUse)\(\s*|level: (?:"\w+"|\w+), message: |\braise\([^`\n]*(?=`)/g)) {
        const message = literal(text, m.index + m[0].length);
        if (message && /[a-z]{3}/.test(message)) found.push({ file, message });
      }
    }
    expect(found.length).toBeGreaterThan(100);
    const silent = found.filter((f) => !explain(f.message));
    expect(silent, "add them to web/src/modules/help/content/messages.ts").toEqual([]);
  });

  it("finds each explanation from the message as it is shown", () => {
    expect(MESSAGES.filter((m) => explain(m.title)?.id !== m.id).map((m) => `${m.id} -> ${explain(m.title)?.id}`)).toEqual([]);
  });
});

describe("handbook: search", () => {
  // a situation may come first: the article is never far
  const first = (q: string, n = 4) => searchHelp(q).slice(0, n).map((h) => (h.type === "article" ? h.article.id : h.type === "message" ? h.message.id : h.type === "case" ? h.case.id : h.assistant.id));
  it.each([
    ["comment faire un avoir", "faire-avoir"],
    ["cheque impayé", "cheques-et-traites"],
    ["inventair", "faire-inventaire"],
    ["Stock insuffisant — VIS-4 (0 disponible)", "stock-insuffisant"],
    ["le client dit qu'il a déjà payé", "solde-client"],
    ["mot de passe oublié", "mon-compte"],
    ["importer mes produits excel", "importer-articles"],
    ["annuler une facture", "corriger-facture"],
    ["facture fausse", "facture-fausse"],
    ["TVA du mois", "declaration-mensuelle"],
    ["ajouter un vendeur", "creer-utilisateur"],
  ])("%s", (q, id) => expect(first(q)).toContain(id));
  it("answers nothing to nonsense", () => expect(searchHelp("xqzt wvkp")).toEqual([]));
});

describe("change log", () => {
  it("goes from the newest version to the oldest", () => {
    const n = (v: string) => v.split(".").reduce((a, x) => a * 1000 + Number(x), 0);
    const order = CHANGELOG.map((r) => n(r.version));
    expect(order).toEqual([...new Set(order)].sort((a, b) => b - a));
    expect(CHANGELOG.map((r) => r.date)).toEqual(CHANGELOG.map((r) => r.date).sort().reverse());
    const topics = ids([...TOPICS]);
    for (const r of CHANGELOG) {
      expect(r.changes.length, r.version).toBeGreaterThan(0);
      for (const c of r.changes) expect(topics, c.text).toContain(c.topic);
    }
  });
});
