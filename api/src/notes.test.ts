// What the team writes down: who reads it, when it comes back, and what was asked without an answer.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextReminder, shiftDate, type HelpNote, type OpenQuestion, type RadarView } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client, keeper: Client, ali: Client, sami: Client;
const today = new Date().toLocaleDateString("sv-SE");
const note = (more: object = {}) => ({ title: "Une note", body: "", place: null, shared: false, remindOn: null, repeat: "none", ...more });
const notes = async (who: Client, query = "") => (await who.get<HelpNote[]>(`/core/notes${query}`)).data;
const ids = async (who: Client, query = "") => (await notes(who, query)).map((n) => n.id);
const found = async (who: Client, q: string) => (await who.get(`/search?q=${encodeURIComponent(q)}`)).data.items.filter((h: any) => h.type === "note");
const signal = async (who: Client, id: number) => (await who.get<RadarView>("/core/radar")).data.signals.find((s) => s.id === `core.note.${id}`);
const log = async () => (await admin.get("/core/audit?entity=core.note&pageSize=500")).data.items as { action: string; entityId: number; summary: string }[];
async function add(who: Client, more: object = {}): Promise<HelpNote> {
  const r = await who.post("/core/notes", note(more));
  expect(r.status, JSON.stringify(r.data)).toBe(201);
  return r.data;
}
async function user(username: string, name: string, ...permissions: string[]) {
  const role = await admin.post("/core/roles", { name: `Rôle ${username}`, description: null, permissions });
  expect(role.status, JSON.stringify(role.data)).toBe(201);
  expect((await admin.post("/core/users", { username, name, password: "Secret-pass-77", roleIds: [role.data.id] })).status).toBe(201);
  return session(username, "Secret-pass-77");
}

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  keeper = await user("keeper", "Mouna", "core.notes.manage");
  ali = await user("ali", "Ali");
  sami = await user("sami", "Sami");
});
afterAll(stopApp);

describe("notes", () => {
  it("keeps a private note to its author, administrators included", async () => {
    const n = await add(ali, { title: "Zitouna confidentiel", body: "Code du coffre\nen dessous", place: "/customers/12", remindOn: today });
    expect(n).toMatchObject({ shared: false, mine: true, editable: true, author: "Ali", place: "/customers/12", remindOn: today });
    expect(await ids(ali, "?q=coffre")).toEqual([n.id]);
    expect(await found(ali, "zitouna")).toEqual([{ type: "note", id: n.id, title: n.title, subtitle: "Code du coffre", url: `/help/memoire?note=${n.id}` }]);
    expect(await signal(ali, n.id)).toMatchObject({ level: "watch", due: today });
    for (const other of [admin, keeper, sami]) {
      expect(await ids(other)).not.toContain(n.id);
      expect(await ids(other, "?q=coffre")).toEqual([]);
      expect(await ids(other, "?place=/customers/12")).toEqual([]);
      expect(await found(other, "zitouna")).toEqual([]);
      expect(await signal(other, n.id)).toBeUndefined();
      expect((await other.put(`/core/notes/${n.id}`, note())).status).toBe(404);
      expect((await other.post(`/core/notes/${n.id}/done`)).status).toBe(404);
      expect((await other.del(`/core/notes/${n.id}`)).status).toBe(404);
    }
    expect((await ali.put(`/core/notes/${n.id}`, note({ title: "Zitouna encore" }))).data).toMatchObject({ title: "Zitouna encore", body: "", remindOn: null });
    expect((await ali.del(`/core/notes/${n.id}`)).status).toBe(200);
    expect(await ids(ali)).toEqual([]);
    expect(await log()).toEqual([]);
  });

  it("lets everyone read a shared note, and only the right change it", async () => {
    expect((await ali.post("/core/notes", note({ shared: true }))).status).toBe(403);
    const own = await add(ali);
    expect((await ali.put(`/core/notes/${own.id}`, note({ shared: true }))).status).toBe(403);
    expect((await ali.del(`/core/notes/${own.id}`)).status).toBe(200);

    const n = await add(keeper, { title: "STEG partagée", shared: true });
    expect((await notes(ali)).find((x) => x.id === n.id)).toMatchObject({ author: "Mouna", mine: false, editable: false });
    expect((await notes(admin)).find((x) => x.id === n.id)).toMatchObject({ mine: false, editable: true });
    expect((await ali.put(`/core/notes/${n.id}`, note())).status).toBe(403);
    expect((await ali.del(`/core/notes/${n.id}`)).status).toBe(403);
    expect((await admin.put(`/core/notes/${n.id}`, note({ title: "STEG corrigée", shared: true }))).status).toBe(200);
    // it would disappear for the one who does it
    expect((await admin.put(`/core/notes/${n.id}`, note())).data.error.fields).toHaveProperty("shared");
    expect((await keeper.put(`/core/notes/${n.id}`, note({ title: "Devenue secrète" }))).data.shared).toBe(false);
    expect(await ids(admin)).not.toContain(n.id);
    expect((await keeper.del(`/core/notes/${n.id}`)).status).toBe(200);

    const gone = await add(keeper, { title: "À effacer", shared: true });
    expect((await admin.del(`/core/notes/${gone.id}`)).status).toBe(200);
    expect((await log()).map((l) => [l.action, l.entityId, l.summary]).reverse()).toEqual([
      ["create", n.id, "STEG partagée"], ["update", n.id, "STEG corrigée"], ["update", n.id, "STEG corrigée"],
      ["create", gone.id, "À effacer"], ["delete", gone.id, "À effacer"],
    ]);
  });

  it("finds every word, without accents, in the title, the text and the place", async () => {
    const a = await add(sami, { title: "Électricité du dépôt", body: "Prélevée le 15, contrat 123", place: "case:facture-steg" });
    const b = await add(sami, { title: "Dépôt fermé", body: "فاتورة" });
    expect(await ids(sami)).toEqual([b.id, a.id]);
    expect(await ids(sami, "?q=DEPOT")).toEqual([b.id, a.id]);
    expect(await ids(sami, `?q=${encodeURIComponent("123 depot")}`)).toEqual([a.id]);
    expect(await ids(sami, "?q=facture-steg")).toEqual([a.id]);
    expect(await ids(sami, `?q=${encodeURIComponent("فاتوره")}`)).toEqual([b.id]);
    expect(await ids(sami, "?place=case:facture")).toEqual([]);
    expect(await ids(sami, "?place=case:facture-steg")).toEqual([a.id]);
    expect(await ids(sami, `?q=${encodeURIComponent("100%")}`)).toEqual([]);
    expect(await found(sami, "facture-steg")).toEqual([]);
    for (let i = 0; i < 5; i++) await add(sami, { title: `Dépôt ${i}` });
    expect(await found(sami, "depot")).toHaveLength(5);
    // searching for users still asks for its right
    expect((await sami.get("/search?q=mouna")).data.items).toEqual([]);
    expect((await admin.get("/search?q=mouna")).data.items).toMatchObject([{ type: "user", title: "Mouna" }]);
  });

  it("says which field is wrong", async () => {
    const fields = async (more: object) => { const r = await ali.post("/core/notes", note(more)); expect(r.status).toBe(422); return Object.keys(r.data.error.fields); };
    expect(await fields({ title: " " })).toEqual(["title"]);
    expect(await fields({ title: "x".repeat(121) })).toEqual(["title"]);
    expect(await fields({ body: "x".repeat(4001) })).toEqual(["body"]);
    for (const place of ["customers/12", "//ailleurs.tn", "/\\ailleurs.tn", "https://ailleurs.tn", "case:", "other:1", `/${"x".repeat(120)}`]) expect(await fields({ place }), place).toEqual(["place"]);
    expect(await fields({ remindOn: "2026-02-31" })).toEqual(["remindOn"]);
    expect(await fields({ repeat: "monthly" })).toEqual(["remindOn"]);
    expect(await fields({ remindOn: today, repeat: "daily" })).toEqual(["repeat"]);
  });
});

describe("reminders", () => {
  const done = async (who: Client, id: number, body: object = {}) => (await who.post<HelpNote>(`/core/notes/${id}/done`, body)).data;

  it("announces them a week before, to everyone who may read them", async () => {
    const on = (days: number) => add(keeper, { title: `Dans ${days} jours`, body: "Première ligne\nla suite", shared: true, remindOn: shiftDate(today, days) });
    const [late, now, soon, far] = [await on(-3), await on(0), await on(7), await on(8)];
    expect(await signal(ali, late.id)).toMatchObject({ level: "watch", due: shiftDate(today, -3) });
    expect(await signal(ali, now.id)).toEqual({ id: `core.note.${now.id}`, area: "system", level: "watch", followUp: true, title: "Dans 0 jours", detail: "Première ligne", due: today, url: `/help/memoire?note=${now.id}` });
    expect(await signal(ali, soon.id)).toMatchObject({ level: "watch" });
    expect(await signal(ali, far.id)).toBeUndefined();
    // whoever reads it may deal with it
    expect((await done(ali, now.id)).remindOn).toBeNull();
    expect(await signal(keeper, now.id)).toBeUndefined();
    expect((await done(ali, now.id)).remindOn).toBeNull();
  });

  it("comes back after today, on the day that was typed", async () => {
    const n = await add(ali, { remindOn: "2026-01-31", repeat: "monthly" });
    const later = await add(ali);
    let expected = "2026-01-31";
    while (expected <= today) expected = nextReminder(expected, "monthly", "2026-01-31")!;
    expect((await done(ali, n.id)).remindOn).toBe(expected);
    // dealt with is not rewritten: the order of the list stays
    expect((await ids(ali)).slice(0, 2)).toEqual([later.id, n.id]);
  });

  it("keeps the 31st through the short months, also when the note is saved again", async () => {
    const year = Number(today.slice(0, 4)) + 1;
    const n = await add(ali, { remindOn: `${year}-08-31`, repeat: "monthly" });
    expect((await done(ali, n.id)).remindOn).toBe(`${year}-09-30`);
    const saved = (await ali.put<HelpNote>(`/core/notes/${n.id}`, note({ title: "Relue", remindOn: `${year}-09-30`, repeat: "monthly" }))).data;
    expect(saved.remindOn).toBe(`${year}-09-30`);
    expect((await done(ali, n.id)).remindOn).toBe(`${year}-10-31`);
    // another day typed is the new one
    await ali.put(`/core/notes/${n.id}`, note({ remindOn: `${year}-11-30`, repeat: "quarterly" }));
    expect((await done(ali, n.id)).remindOn).toBe(`${year + 1}-02-${new Date(Date.UTC(year + 1, 2, 0)).getUTCDate()}`);
    expect((await done(ali, n.id)).remindOn).toBe(`${year + 1}-05-30`);
  });

  it("does not skip one when two people tick the same", async () => {
    const day = `${Number(today.slice(0, 4)) + 1}-03-15`;
    const n = await add(keeper, { shared: true, remindOn: day, repeat: "yearly" });
    const next = nextReminder(day, "yearly");
    expect((await done(ali, n.id, { remindOn: day })).remindOn).toBe(next);
    expect((await done(sami, n.id, { remindOn: day })).remindOn).toBe(next);
  });
});

describe("questions without an answer", () => {
  const ask = (who: Client, text: string) => who.post("/core/questions", { text });
  const asked = async () => (await keeper.get<OpenQuestion[]>("/core/questions")).data;

  it("counts the same question once, whoever asks it and however it is typed", async () => {
    expect((await ask(ali, "Où est le chéquier ?")).data).toEqual({ ok: true });
    await ask(ali, "Comment payer la STEG");
    await ask(sami, "  ou est   le CHEQUIER!! ");
    for (const t of ["", "ab", "???", " a ! "]) expect((await ask(ali, t)).status).toBe(200);
    expect((await ask(ali, "x".repeat(301))).status).toBe(422);
    const list = await asked();
    expect(list.map((q) => [q.text, q.times, q.askedBy])).toEqual([["Où est le chéquier ?", 2, "Sami"], ["Comment payer la STEG", 1, "Ali"]]);
    expect(new Date(list[0].lastAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("is read and cleared with the right only", async () => {
    const [, steg] = await asked();
    expect((await ali.get("/core/questions")).status).toBe(403);
    expect((await ali.del(`/core/questions/${steg.id}`)).status).toBe(403);
    expect((await keeper.del(`/core/questions/${steg.id}`)).status).toBe(200);
    expect((await keeper.del(`/core/questions/${steg.id}`)).status).toBe(404);
    expect(await asked()).toHaveLength(1);
  });

  it("keeps 300 of them: the oldest asked once go first", async () => {
    for (let i = 1; i <= 301; i++) await ask(ali, `question numéro ${i}`);
    const texts = (await asked()).map((q) => q.text);
    expect(texts).toHaveLength(300);
    expect(texts[0]).toBe("Où est le chéquier ?"); // older than all, but asked twice
    expect(texts).not.toContain("question numéro 1");
    expect(texts).not.toContain("question numéro 2");
    expect(texts).toEqual(expect.arrayContaining(["question numéro 3", "question numéro 301"]));
  });
});
