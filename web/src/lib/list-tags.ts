import { useSearchParams } from "react-router";
import { addTag, DATE_LIMITS, hasKind, parseTag, replaceTag, tagLabel, type TagKind } from "@app/shared";

/** Names given with the suggestions: a tag just added reads well before the list answers. */
const names = new Map<string, string>();

export interface ListTags {
  /** Asked for the clients, suppliers and users to suggest. */
  path: string;
  params: Record<string, string | null | undefined>;
  kinds: TagKind[];
  /** What the list calls its dates and amounts. */
  words: Partial<Record<TagKind, string>>;
  due?: boolean;
  tags: string[];
  /** For the request of the list. */
  param: string | undefined;
  add: (tag: string, name?: string) => void;
  /** Another value for a tag, in its place. */
  replace: (old: string, tag: string, name?: string) => void;
  remove: (tag: string) => void;
  clear: () => void;
}

/** Filter tags of a list, kept in its address: a reload, a bookmark or "back" finds them again. */
export function useListTags(o: Pick<ListTags, "path" | "params" | "kinds" | "words" | "due">): ListTags {
  const [params, setParams] = useSearchParams();
  const tags = params.getAll("tag").filter((t) => {
    const tag = parseTag(t);
    return tag && hasKind(o.kinds, tag.kind);
  });
  const set = (next: string[]) => {
    const p = new URLSearchParams(params);
    p.delete("tag");
    for (const t of next) p.append("tag", t);
    setParams(p, { replace: true });
  };
  return {
    ...o,
    tags,
    param: tags.length ? tags.join(",") : undefined,
    add: (tag, name) => {
      if (name) names.set(tag, name);
      set(addTag(tags, tag));
    },
    replace: (old, tag, name) => {
      if (name) names.set(tag, name);
      set(replaceTag(tags, old, tag));
    },
    remove: (tag) => set(tags.filter((t) => t !== tag)),
    clear: () => set([]),
  };
}

const WORDS: Record<TagKind, string> = { customer: "Client", supplier: "Fournisseur", user: "Créé par", date: "Date", after: "Date", from: "Date", before: "Date", to: "Date", min: "Montant", max: "Montant", pay: "Règlement", method: "Mode" };

/** "Client" + "Ben Salah". `known`: names the server gave. */
export function describeTag(raw: string, words: ListTags["words"], known?: Record<string, string>) {
  const tag = parseTag(raw)!;
  return { kind: words[DATE_LIMITS.includes(tag.kind) ? "date" : tag.kind] ?? WORDS[tag.kind], text: known?.[raw] ?? tagLabel(tag) ?? names.get(raw) ?? "…" };
}
