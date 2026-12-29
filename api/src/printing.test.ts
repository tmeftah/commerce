// Print templates: rights, what a template may contain, the default of each document, and images.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { presetTemplate, type PrintTemplate } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

const URL = "/printing/templates";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
let admin: Client, seller: Client;
const content = (change: (t: PrintTemplate) => void = () => {}) => { const t = structuredClone(presetTemplate("sales.invoice")); change(t); return t; };
const make = (name: string, more: object = {}) => admin.post(URL, { kind: "sales.invoice", name, content: content(), ...more });
const defaults = async () => (await admin.get(URL)).data.items.filter((t: any) => t.isDefault).map((t: any) => `${t.kind} ${t.name}`);

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  const role = await admin.post("/core/roles", { name: "Vendeur test", description: "", permissions: ["sales.invoice.view"] });
  expect(role.status, JSON.stringify(role.data)).toBe(201);
  const user = await admin.post("/core/users", { username: "vendeur.test", name: "Vendeur", password: "vendeur-pass", roleIds: [role.data.id], isActive: true });
  expect(user.status, JSON.stringify(user.data)).toBe(201);
  seller = await session("vendeur.test", "vendeur-pass");
});
afterAll(stopApp);

describe("print templates", () => {
  it("are read by everyone and changed only with the right", async () => {
    const t = (await make("Droits")).data;
    expect((await seller.get(URL)).status).toBe(200);
    expect((await seller.get(`${URL}/${t.id}`)).status).toBe(200);
    for (const r of [seller.post(URL, { kind: "sales.invoice", name: "X", content: content() }), seller.put(`${URL}/${t.id}`, { name: "X", content: content() }), seller.del(`${URL}/${t.id}`), seller.put("/printing/defaults/sales.invoice", { id: t.id }), seller.post("/printing/images", { name: "x", data: PNG })]) expect((await r).status).toBe(403);
  });

  it("have a name of their own among those of a document", async () => {
    expect((await make("Facture bleue")).status).toBe(201);
    expect((await make("FACTURE BLEUE")).data.error.fields.name).toMatch(/déjà ce nom/);
    expect((await make("Facture bleue", { kind: "sales.quote" })).status).toBe(201);
  });

  it("refuse what could not be printed, or is not a template", async () => {
    const bad: [string, (t: any) => void][] = [
      ["cells", (t) => t.rows[0].cells.pop()], ["colour", (t) => (t.rows[0].cells[0] = { t: "x", s: { color: "red;background:url(//x)" } })],
      ["overlap", (t) => { t.rows[0].cells = t.rows[0].cells.map(() => null); t.rows[0].cells[0] = { t: "a", cs: 3 }; t.rows[0].cells[1] = { t: "b" }; }],
      ["outside", (t) => { t.rows.at(-1).cells = t.rows.at(-1).cells.map(() => null); t.rows.at(-1).cells[0] = { t: "a", rs: 2 }; }],
      ["unknown key", (t) => (t.script = "x")], ["no row", (t) => (t.rows = [])], ["image", (t) => (t.rows[0].cells = t.rows[0].cells.map((_: unknown, i: number) => (i ? null : { img: 999 })))],
    ];
    for (const [name, change] of bad) expect((await make(`Faux ${name}`, { content: content(change) })).status, name).toBe(422);
    expect((await make("Autre", { kind: "sales.nothing" })).status).toBe(422);
  });

  it("accept a template with a wrong formula: the editor warns", async () => {
    expect((await make("Formule fausse", { content: content((t) => (t.rows[0].cells[0] = { ...t.rows[0].cells[0], t: "=SOMME(" })) })).status).toBe(201);
  });

  it("do not overwrite the changes of someone else", async () => {
    const t = (await make("Partagé")).data;
    const first = await admin.put(`${URL}/${t.id}`, { name: "Partagé 2", content: content(), updatedAt: t.updatedAt });
    expect(first.status).toBe(200);
    const late = await admin.put(`${URL}/${t.id}`, { name: "Partagé 3", content: content(), updatedAt: t.updatedAt });
    expect([late.status, late.data.error.code]).toEqual([409, "stale"]);
    expect((await admin.put(`${URL}/${t.id}`, { name: "Partagé 3", content: content(), updatedAt: first.data.updatedAt })).status).toBe(200);
  });

  it("have one default per document, or none for the one of the application", async () => {
    const a = (await make("Défaut A")).data, b = (await make("Défaut B")).data, q = (await make("Devis", { kind: "sales.quote" })).data;
    const set = (kind: string, id: number | null) => admin.put(`/printing/defaults/${kind}`, { id });
    await set("sales.quote", q.id);
    await set("sales.invoice", a.id);
    expect((await set("sales.invoice", b.id)).status).toBe(200);
    expect(await defaults()).toEqual(["sales.invoice Défaut B", "sales.quote Devis"]);
    expect((await set("sales.invoice", q.id)).status).toBe(422);
    // choosing a default is not a change of the template: an editor left open can still save
    expect((await admin.put(`${URL}/${b.id}`, { name: "Défaut B", content: content(), updatedAt: b.updatedAt })).status).toBe(200);
    expect((await admin.del(`${URL}/${b.id}`)).status).toBe(200);
    expect(await defaults()).toEqual(["sales.quote Devis"]);
    await set("sales.quote", null);
    expect(await defaults()).toEqual([]);
  });
});

describe("images of the templates", () => {
  it("are pictures, whatever their name says", async () => {
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>").toString("base64");
    expect((await admin.post("/printing/images", { name: "logo.png", data: svg })).status).toBe(422);
    expect((await admin.post("/printing/images", { name: "logo.png", data: "***" })).status).toBe(422);
  });

  it("stay as long as a template uses them", async () => {
    const image = (await admin.post("/printing/images", { name: "logo.png", data: PNG })).data;
    const t = (await make("Avec logo", { content: content((x) => (x.rows[0].cells = x.rows[0].cells.map((_, i) => (i ? null : { img: image.id })))) })).data;
    const refused = await admin.del(`/printing/images/${image.id}`);
    expect([refused.status, refused.data.error.message]).toEqual([409, expect.stringContaining("Avec logo")]);
    await admin.del(`${URL}/${t.id}`);
    expect((await admin.del(`/printing/images/${image.id}`)).status).toBe(200);
  });
});
