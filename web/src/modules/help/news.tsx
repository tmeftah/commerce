import { useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";
import { article } from "./content";
import { APP_VERSION, CHANGELOG } from "./content/changelog";
import { RichText } from "./rich";
import { useHelpScope } from "./scope";
import { plain } from "./search";
import { HelpShell, SectionTitle } from "./shell";
import { useHelpState } from "./state";
import type { ChangeKind } from "./types";

const KIND: Record<ChangeKind, string> = { new: "Nouveau", better: "Mieux", fixed: "Corrigé" };
const longDate = (d: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${d}T00:00:00`));

export function NewsPage() {
  const { hasTopic, inScope } = useHelpScope();
  const { seenVersion, markSeen } = useHelpState();
  // what was new when the page opened stays marked while it is read
  const [before] = useState(seenVersion);
  useEffect(() => void markSeen(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const seenAt = CHANGELOG.findIndex((r) => r.version === before);
  const isNew = (i: number) => (seenAt < 0 ? i === 0 : i < seenAt);
  return (
    <HelpShell>
      <SectionTitle note={`Vous utilisez la version ${APP_VERSION}.`}>Ce qui a changé</SectionTitle>
      <div className="flex flex-col gap-10">
        {CHANGELOG.map((r, i) => {
          const changes = r.changes.filter((c) => hasTopic(c.topic));
          if (!changes.length) return null;
          return (
            <section key={r.version} aria-labelledby={`v${r.version}`}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 id={`v${r.version}`} className="text-[18px] font-semibold tracking-[-0.02em]">{r.title}</h3>
                {isNew(i) && <span className="rounded-[5px] bg-promo/10 px-1.5 py-px text-[11.5px] font-medium text-promo">Nouveau pour vous</span>}
                <span className="ml-auto text-[12.5px] text-fg-muted tnum">{r.version} · {longDate(r.date)}</span>
              </div>
              <p className="mt-1 text-[13.5px] text-fg-muted">{r.summary}</p>
              <ul className="mt-3 border-t border-border">
                {(["new", "better", "fixed"] as const).flatMap((k) => changes.filter((c) => c.kind === k)).map((c) => (
                  <li key={c.text} className="flex gap-4 border-b border-border/70 py-2.5 text-[13.5px] leading-relaxed">
                    <span className={cn("w-[62px] shrink-0 pt-px text-[12px] font-medium", c.kind === "new" ? "text-promo" : c.kind === "better" ? "text-ok" : "text-fg-muted")}>{KIND[c.kind]}</span>
                    <span className="min-w-0 flex-1"><RichText>{c.text}</RichText></span>
                    {article(c.article) && inScope(article(c.article)!) && <Link to={`/help/a/${c.article}`} aria-label={`Comment faire : ${plain(article(c.article)!.title)}`} className="shrink-0 self-start text-[12.5px] font-medium text-fg-muted hover:text-fg hover:underline">Voir comment</Link>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </HelpShell>
  );
}
