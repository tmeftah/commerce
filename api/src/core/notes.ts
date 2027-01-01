import { and, asc, desc, eq, isNotNull, lte, ne, or, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { nextReminder, normalizeAsk, NOTE_REPEATS, shiftDate, type HelpNote, type NoteRepeat, type OpenQuestion, type RadarSignal } from "@app/shared";
import { db } from "../db/client";
import { forbidden, notFound, validationError } from "../lib/errors";
import { body, idParam, localToday, zOptDate, zOptStr, zStr } from "../lib/http";
import type { AppEnv, AuthUser, SearchHit } from "../modules/types";
import { can, requirePerm } from "./auth";
import { helpNotes, helpQuestions, users } from "./schema";
import { audit } from "./services";

/** Without it: one's own private notes, and reading the shared ones. */
export const NOTES = "core.notes.manage";

/* ------------------------------ notes ------------------------------ */

const noteInput = z.object({
  title: zStr(120),
  body: z.string().trim().max(4000, "4000 caractères max.").default(""),
  // it becomes a link: "//elsewhere.com" would leave the application
  place: zOptStr(120).refine((p) => !p || /^(\/(?![/\\])\S*|(case|article):[\w.-]+)$/.test(p), "Emplacement invalide."),
  shared: z.boolean().default(false),
  remindOn: zOptDate,
  repeat: z.enum(Object.keys(NOTE_REPEATS) as [NoteRepeat, ...NoteRepeat[]], { error: "Répétition inconnue." }).default("none"),
}).refine((n) => n.remindOn || n.repeat === "none", { path: ["remindOn"], message: "Indiquez la date du premier rappel." });

/** The only door to the notes: a private one exists for its author alone, administrators included. */
const readable = (user: AuthUser, ...where: (SQL | undefined)[]) =>
  db.select({ note: helpNotes, author: users.name })
    .from(helpNotes).leftJoin(users, eq(users.id, helpNotes.createdBy))
    .where(and(or(eq(helpNotes.shared, true), eq(helpNotes.createdBy, user.id)), ...where))
    .orderBy(desc(helpNotes.updatedAt), desc(helpNotes.id)).all();
type Row = ReturnType<typeof readable>[number];

const mayEdit = (user: AuthUser, n: Row["note"]) => !n.shared || can(user, NOTES);
const toNote = (user: AuthUser, { note: n, author }: Row): HelpNote => ({
  id: n.id, title: n.title, body: n.body, place: n.place, shared: n.shared, remindOn: n.remindOn, repeat: n.repeat,
  author, mine: n.createdBy === user.id, editable: mayEdit(user, n), updatedAt: n.updatedAt.toISOString(),
});

function readNote(user: AuthUser, id: number): Row {
  const row = readable(user, eq(helpNotes.id, id))[0];
  if (!row) throw notFound();
  return row;
}
function editNote(user: AuthUser, id: number) {
  const { note } = readNote(user, id);
  if (!mayEdit(user, note)) throw forbidden();
  return note;
}

/** Every word of `q`, anywhere. SQLite's `like` knows neither accents nor the Arabic signs. */
function matching(rows: Row[], q: string, text: (n: Row["note"]) => string) {
  const words = normalizeAsk(q).split(" ").filter(Boolean);
  return rows.filter(({ note }) => { const s = normalizeAsk(text(note)); return words.every((w) => s.includes(w)); });
}
function firstLine(text: string) {
  const line = text.split("\n", 1)[0].trim();
  return (line.length > 200 ? `${line.slice(0, 199)}…` : line) || undefined;
}
const urlOf = (id: number) => `/help/memoire?note=${id}`;

export const noteRoutes = new Hono<AppEnv>()
  .get("/", (c) => {
    const user = c.get("user");
    const place = c.req.query("place");
    const rows = readable(user, place ? eq(helpNotes.place, place) : undefined);
    return c.json(matching(rows, c.req.query("q") ?? "", (n) => `${n.title}\n${n.body}\n${n.place ?? ""}`).map((r) => toNote(user, r)));
  })
  .post("/", async (c) => {
    const user = c.get("user");
    const input = await body(c, noteInput);
    if (input.shared && !can(user, NOTES)) throw forbidden();
    const id = db.transaction((tx) => {
      const { id } = tx.insert(helpNotes).values({ ...input, remindDay: input.remindOn, createdBy: user.id }).returning({ id: helpNotes.id }).get();
      if (input.shared) audit(user, "create", "core.note", id, input.title, undefined, tx);
      return id;
    });
    return c.json(toNote(user, readNote(user, id)), 201);
  })
  .put("/:id", async (c) => {
    const [user, id] = [c.get("user"), idParam(c)];
    const input = await body(c, noteInput);
    const before = editNote(user, id);
    if (input.shared && !can(user, NOTES)) throw forbidden();
    // it would vanish for whoever does it, and for everyone if its author is gone
    if (before.shared && !input.shared && before.createdBy !== user.id) throw validationError({ shared: "Seul l'auteur de la note peut la rendre privée." });
    // saved again on 28 February, a reminder of the 31st still is one of the 31st
    const remindDay = input.remindOn === before.remindOn ? before.remindDay : input.remindOn;
    db.transaction((tx) => {
      tx.update(helpNotes).set({ ...input, remindDay }).where(eq(helpNotes.id, id)).run();
      // taken back: what it says from now on is nobody's business, the log keeps the title everyone knew
      if (before.shared || input.shared) audit(user, "update", "core.note", id, input.shared ? input.title : before.title, undefined, tx);
    });
    return c.json(toNote(user, readNote(user, id)));
  })
  .delete("/:id", (c) => {
    const [user, id] = [c.get("user"), idParam(c)];
    const note = editNote(user, id);
    db.transaction((tx) => {
      tx.delete(helpNotes).where(eq(helpNotes.id, id)).run();
      if (note.shared) audit(user, "delete", "core.note", id, note.title, undefined, tx);
    });
    return c.json({ ok: true });
  })
  /** Dealt with, by anyone who reads it. `remindOn`, if sent: the reminder on screen, so that two people ticking it don't skip the next one. */
  .post("/:id/done", async (c) => {
    const [user, id] = [c.get("user"), idParam(c)];
    const sent = (await c.req.json().catch(() => null)) as { remindOn?: unknown } | null;
    const { note: n } = readNote(user, id);
    if (n.remindOn && (sent?.remindOn === undefined || sent.remindOn === n.remindOn)) {
      const today = localToday();
      let next: string | null = n.remindOn;
      do next = nextReminder(next, n.repeat, n.remindDay ?? n.remindOn); while (next && next <= today);
      // nothing was written in it: it keeps its place in the list
      db.update(helpNotes).set({ remindOn: next, ...(next ? {} : { remindDay: null }), updatedAt: n.updatedAt }).where(eq(helpNotes.id, id)).run();
    }
    return c.json(toNote(user, readNote(user, id)));
  });

/** Reminders are announced this many days before. */
const AHEAD = 7;
export const noteSignals = (user: AuthUser, today: string): RadarSignal[] =>
  readable(user, isNotNull(helpNotes.remindOn), lte(helpNotes.remindOn, shiftDate(today, AHEAD))).map(({ note: n }) => ({
    id: `core.note.${n.id}`, area: "system", level: "watch", followUp: true,
    title: n.title, detail: firstLine(n.body), due: n.remindOn!, url: urlOf(n.id),
  }));

export const searchNotes = (user: AuthUser, q: string): SearchHit[] =>
  matching(readable(user), q, (n) => `${n.title}\n${n.body}`).slice(0, 5)
    .map(({ note: n }) => ({ type: "note", id: n.id, title: n.title, subtitle: firstLine(n.body), url: urlOf(n.id) }));

/* -------------------- questions without an answer -------------------- */

const MAX_QUESTIONS = 300;

export const questionRoutes = new Hono<AppEnv>()
  .post("/", async (c) => {
    const { text } = await body(c, z.object({ text: z.string({ error: "Requis." }).trim().max(300, "300 caractères max.") }));
    const key = normalizeAsk(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (key.length < 3) return c.json({ ok: true });
    const askedBy = c.get("user").id;
    db.transaction((tx) => {
      const known = tx.select().from(helpQuestions).where(eq(helpQuestions.key, key)).get();
      if (known) {
        tx.update(helpQuestions).set({ times: known.times + 1, askedBy, lastAt: new Date() }).where(eq(helpQuestions.id, known.id)).run();
        return;
      }
      const { id } = tx.insert(helpQuestions).values({ key, text, askedBy }).returning({ id: helpQuestions.id }).get();
      // the new one stays, or nothing new could come in once all the others were asked twice
      const others = tx.select({ id: helpQuestions.id }).from(helpQuestions).where(ne(helpQuestions.id, id))
        .orderBy(asc(helpQuestions.times), asc(helpQuestions.lastAt), asc(helpQuestions.id)).all();
      for (const q of others.slice(0, Math.max(0, others.length + 1 - MAX_QUESTIONS))) tx.delete(helpQuestions).where(eq(helpQuestions.id, q.id)).run();
    });
    return c.json({ ok: true });
  })
  .get("/", requirePerm(NOTES), (c) => {
    const items: OpenQuestion[] = db
      .select({ id: helpQuestions.id, text: helpQuestions.text, times: helpQuestions.times, lastAt: helpQuestions.lastAt, askedBy: users.name })
      .from(helpQuestions).leftJoin(users, eq(users.id, helpQuestions.askedBy))
      .orderBy(desc(helpQuestions.times), desc(helpQuestions.lastAt), desc(helpQuestions.id)).all()
      .map((q) => ({ ...q, lastAt: q.lastAt.toISOString() }));
    return c.json(items);
  })
  .delete("/:id", requirePerm(NOTES), (c) => {
    if (!db.delete(helpQuestions).where(eq(helpQuestions.id, idParam(c))).run().changes) throw notFound();
    return c.json({ ok: true });
  });
