import { Hono } from "hono";
import { parseQuestion, type Story, type StorySubject } from "@app/shared";
import { notFound } from "../lib/errors";
import { idParam, localToday } from "../lib/http";
import { runHook } from "../modules/hooks";
import type { AppEnv } from "../modules/types";

const SUBJECTS: readonly string[] = ["sales", "purchases", "payments"] satisfies StorySubject[];
const MAX_FACTS = 4;

/** « Demander »: nothing is written, and each module keeps to what the user may see on its own screens. */
export const askRoutes = new Hono<AppEnv>()
  .get("/", (c) => {
    const today = localToday();
    const question = parseQuestion((c.req.query("q") ?? "").trim().slice(0, 300), today);
    const facts = question.plain
      ? runHook("ask.facts", { user: c.get("user"), today, question }).flat().filter((f) => f.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, MAX_FACTS)
      : [];
    const { amounts, rateBp, documents, period } = question;
    return c.json({ question: { amounts, rateBp, documents, period }, facts });
  })
  .get("/story/:module/:id", (c) => {
    const module = c.req.param("module") as StorySubject;
    if (!SUBJECTS.includes(module)) throw notFound();
    const parts = runHook("ask.story", { user: c.get("user"), today: localToday(), module, id: idParam(c) }).flatMap((p) => p ?? []);
    // without its owner, the document doesn't exist or is not for this user: the others say nothing either
    const owner = parts.find((p) => p.title);
    if (!owner?.title) throw notFound();
    parts.sort((a, b) => Number(b === owner) - Number(a === owner)); // on the same day, the document comes first
    const story: Story = {
      title: owner.title,
      events: parts.flatMap((p) => p.events).sort((a, b) => a.date.localeCompare(b.date)),
      state: parts.flatMap((p) => p.state),
      next: parts.flatMap((p) => p.next),
      entries: parts.flatMap((p) => p.entries ?? []),
    };
    return c.json(story);
  });
