import { useQuery } from "@tanstack/react-query";
import { presetTemplate, type PrintData, type PrintKind, type PrintTemplate } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export interface TemplateSummary { id: number; kind: PrintKind; name: string; isDefault: boolean; updatedAt: string; updatedByName: string | null }
export interface SavedTemplate { id: number; kind: PrintKind; name: string; isDefault: boolean; content: PrintTemplate; updatedAt: string }

export const TEMPLATES = "/printing/templates";
/** The template that comes with the application, in the address of a print view. */
export const CLASSIC = "classique";
export const CLASSIC_NAME = "Classique";

/** Templates made by the user, all kinds together. None when the printing module is off. */
export function usePrintTemplates() {
  const { hasModule } = useAuth();
  return useQuery({ queryKey: [TEMPLATES], queryFn: async () => (await api.get<{ items: TemplateSummary[] }>(TEMPLATES)).items, staleTime: 60_000, enabled: hasModule("printing") });
}
export const useSavedTemplate = (id: number | null) =>
  useQuery({ queryKey: [TEMPLATES, id], queryFn: () => api.get<SavedTemplate>(`${TEMPLATES}/${id}`), enabled: id !== null });

/** The template asked for in the address, else the default one of this kind of document. */
export function usePrintTemplate(kind: PrintKind | null, asked: string | null) {
  const { hasModule } = useAuth();
  const on = hasModule("printing");
  const list = usePrintTemplates();
  const choices = (list.data ?? []).filter((t) => t.kind === kind);
  const chosen = asked === CLASSIC ? null : choices.find((t) => String(t.id) === asked) ?? choices.find((t) => t.isDefault) ?? null;
  const saved = useSavedTemplate(chosen?.id ?? null);
  const loading = on && (list.isLoading || (!!chosen && !saved.data));
  return { choices, chosen, failed: on ? [list, saved].find((q) => q.isError && q.data === undefined) : undefined, template: !kind || loading ? null : chosen ? saved.data!.content : factory(kind) };
}

const made = new Map<PrintKind, PrintTemplate>();
/** Always the same object, so that nothing is worked out twice. */
export function factory(kind: PrintKind): PrintTemplate {
  let t = made.get(kind);
  if (!t) made.set(kind, (t = presetTemplate(kind)));
  return t;
}

/** What a module gives to the editor to try a template: its documents of one kind. */
export interface PrintSource {
  kind: PrintKind;
  perm: string | string[];
  recent: () => Promise<{ id: string; label: string }[]>;
  load: (id: string, company: Record<string, string>) => Promise<PrintData>;
}
