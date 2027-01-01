import { Lock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AssistantBox } from "./assistant";
import { Blocks } from "./blocks";
import { useBook } from "./book";
import { caseOf } from "./cases/content";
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

/** Any page of the handbook in the narrow panel of F1. Its full page is in pages.tsx. */
export function Shown({ view: v, open }: { view: View; open: (v: View) => void }) {
  const { inScope, hasCase } = useHelpScope();
  const { can } = useAuth();
  const book = useBook();
  const a = v.type === "article" ? article(v.id) : undefined;
  const c = v.type === "case" && hasCase(v.id) ? caseOf(v.id) : undefined;
  const m = v.type === "message" ? MESSAGES.find((x) => x.id === v.id) : undefined;
  const s = v.type === "assistant" ? assistant(v.id) : undefined;
  const openArticle = (id: string) => open({ type: "article", id });
  const views = distinct([
    ...(c?.cases ?? (a ? book.at(v)?.cases ?? [] : [])).map((id) => ({ type: "case" as const, id })),
    ...[...(a?.related ?? []), ...(c?.articles ?? []), ...(m?.article ? [m.article] : [])].map((id) => ({ type: "article" as const, id })),
  ], v).filter((x) => (x.type === "article" ? inScope(article(x.id)!) : hasCase(x.id) && !c?.whatIf?.some((w) => w.case === x.id))).slice(0, 5);

  return (
    <article className="flex flex-col gap-5">
      <div>
        <h2 className="text-[16px] font-semibold leading-tight tracking-[-0.02em]">{viewTitle(v)}</h2>
        {a && (
          <>
            <p className="mt-1 text-[13px] leading-relaxed text-fg-muted"><RichText onArticle={openArticle}>{a.summary}</RichText></p>
            {a.right && !can(a.right) && <p className="mt-3 flex items-start gap-2 text-[13px] text-fg-muted"><Lock size={14} className="mt-0.5 shrink-0" /><span>Votre rôle ne le permet pas. Pour le faire vous-même, demandez à un administrateur le droit « {RIGHTS[a.right]} ».</span></p>}
            <div className="mt-4"><Blocks narrow blocks={a.blocks} onArticle={openArticle} /></div>
          </>
        )}
        {c && <div className="mt-1.5"><CaseView key={c.id} narrow case={c} onCase={(id) => open({ type: "case", id })} onArticle={openArticle} /></div>}
        {m && <Explanation help={m} onArticle={openArticle} className="mt-2" />}
        {s && <div className="mt-3"><AssistantBox key={s.id} assistant={s} onArticle={openArticle} /></div>}
      </div>
      <Next title="À lire aussi" views={views} open={open} narrow />
      {(a || c) && <NotesHere place={`${v.type}:${v.id}`} about={viewTitle(v)} />}
    </article>
  );
}
