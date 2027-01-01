import { useEffect } from "react";
import { Link } from "react-router";
import { ArrowRight, Lock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { AssistantBox } from "./assistant";
import { Blocks } from "./blocks";
import { caseOf } from "./cases/content";
import type { CaseValues } from "./cases/types";
import { CaseView } from "./cases/view";
import { article } from "./content";
import { assistant } from "./content/assistants";
import { MESSAGES } from "./content/messages";
import { RIGHTS } from "./content/rights";
import { Explanation } from "./explain";
import { NotesHere } from "./notes";
import { distinct, Next, viewTitle, type View } from "./results";
import { RichText } from "./rich";
import { useHelpScope } from "./scope";
import { useHelpState } from "./state";

/** Whatever answers, shown whole and the same way: a title, the answer, what to ask next. `more`: other answers to the same question. */
export function Shown({ view: v, from, more = [], narrow, open }: { view: View; from?: CaseValues; more?: View[]; narrow?: boolean; open: (v: View) => void }) {
  const { inScope, hasCase, paths, guess } = useHelpScope();
  const { isDone, setDone } = useHelpState();
  const { can } = useAuth();
  const a = v.type === "article" ? article(v.id) : undefined;
  const c = v.type === "case" && hasCase(v.id) ? caseOf(v.id) : undefined;
  const m = v.type === "message" ? MESSAGES.find((x) => x.id === v.id) : undefined;
  const s = v.type === "assistant" ? assistant(v.id) : undefined;
  // read once: no longer suggested
  useEffect(() => { if (!isDone(v.id)) setDone(v.id); }, [v.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const openArticle = (id: string) => open({ type: "article", id });
  const openCase = (id: string) => open({ type: "case", id });
  const path = paths.find((p) => p.id === guess)?.articles ?? [];
  const following = a && path.includes(a.id) ? path[path.indexOf(a.id) + 1] : undefined;
  const views = distinct([
    ...(following ? [{ type: "article" as const, id: following }] : []),
    ...(c?.cases ?? []).map((id) => ({ type: "case" as const, id })),
    ...[...(a?.related ?? []), ...(c?.articles ?? []), ...(m?.article ? [m.article] : [])].map((id) => ({ type: "article" as const, id })),
    ...more,
  ], v).filter((x) => (x.type === "article" ? inScope(article(x.id)!) : x.type === "case" ? hasCase(x.id) && !c?.whatIf?.some((w) => w.case === x.id) : true)).slice(0, narrow ? 5 : 7);

  return (
    <article className={cn("flex flex-col", narrow ? "gap-5" : "gap-8")}>
      <div>
        <h2 className={cn("font-semibold leading-tight", narrow ? "text-[16px] tracking-[-0.02em]" : "text-[26px] tracking-[-0.03em]")}>{viewTitle(v)}</h2>
        {a && (
          <>
            <p className={cn("leading-relaxed text-fg-muted", narrow ? "mt-1 text-[13px]" : "mt-2 text-[15px]")}><RichText onArticle={openArticle}>{a.summary}</RichText></p>
            {a.right && !can(a.right) ? <p className="mt-3 flex items-start gap-2 text-[13px] text-fg-muted"><Lock size={14} className="mt-0.5 shrink-0" /><span>Votre rôle ne le permet pas. Pour le faire vous-même, demandez à un administrateur le droit « {RIGHTS[a.right]} ».</span></p>
              : a.open && !narrow && <Link to={a.open.to} className="mt-4 inline-flex h-8 items-center gap-2 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-fg shadow-soft hover:opacity-90">{a.open.label}<ArrowRight size={13} /></Link>}
            <div className={narrow ? "mt-4" : "mt-6"}><Blocks narrow={narrow} blocks={a.blocks} onArticle={openArticle} /></div>
          </>
        )}
        {c && <div className={narrow ? "mt-1.5" : "mt-2"}><CaseView key={c.id} narrow={narrow} case={c} from={from} onCase={openCase} onArticle={openArticle} /></div>}
        {m && <Explanation help={m} onArticle={openArticle} className={narrow ? "mt-2" : "mt-3 text-[15px]"} />}
        {s && <div className="mt-3"><AssistantBox key={s.id} assistant={s} onArticle={openArticle} /></div>}
      </div>
      <Next views={views} open={open} narrow={narrow} />
      {(a || c) && <NotesHere place={`${v.type}:${v.id}`} about={viewTitle(v)} />}
    </article>
  );
}
