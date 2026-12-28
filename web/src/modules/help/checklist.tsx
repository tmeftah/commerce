import { Link } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { article } from "./content";

const COUNTS = [
  { id: "creer-utilisateur", label: "Un compte par personne", right: "core.users.manage", module: "core", path: "/core/users", query: {}, min: 2 },
  { id: "importer-articles", label: "Vos articles", right: "products.items.view", module: "products", path: "/products/items", query: {}, min: 1 },
  { id: "creer-client", label: "Vos clients", right: "sales.customers.manage", module: "sales", path: "/sales/customers", query: {}, min: 1 },
  { id: "faire-inventaire", label: "L'inventaire de départ", right: "stock.counts.manage", module: "stock", path: "/stock/operations", query: { type: "count", status: "validated" }, min: 1 },
];

/** Setting up the company, read from its real data. Gone once everything is done. */
export function SetupChecklist() {
  const { me, can } = useAuth();
  const admin = can("core.settings.manage");
  const items = COUNTS.filter((c) => can(c.right) && (c.module === "core" || me?.modules.some((m) => m.id === c.module)));
  const counts = useQueries({
    queries: items.map((c) => ({ queryKey: ["help", "setup", c.id], enabled: admin, queryFn: async () => (await api.get<{ total: number }>(c.path, { ...c.query, page: 1, pageSize: 1 })).total })),
  });
  if (!admin || counts.some((c) => c.data === undefined)) return null;
  const steps = [
    { id: "fiche-societe", label: "La fiche de votre société, avec le matricule fiscal", done: !!me?.company.matriculeFiscal },
    ...items.map((c, i) => ({ id: c.id, label: c.label, done: counts[i].data! >= c.min })),
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left) return null;
  return (
    <section className="mb-10 rounded-xl border border-border bg-panel p-5 shadow-soft">
      <h2 className="text-[16px] font-semibold tracking-[-0.02em]">Mise en route</h2>
      <p className="mt-0.5 text-[13px] text-fg-muted">{left === 1 ? "Il reste une étape." : `Il reste ${left} étapes.`} Cette liste se coche toute seule.</p>
      <ol className="mt-3 grid gap-x-6 sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.id}>
            <Link to={`/help/a/${s.id}`} title={article(s.id)?.title} className="-mx-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13.5px] hover:bg-hover">
              <Tick done={s.done} />
              <span className={cn(s.done ? "text-fg-muted" : "font-medium")}>{s.label}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

export const Tick = ({ done, n }: { done: boolean; n?: number }) => (
  <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tnum", done ? "bg-ok text-white dark:text-bg" : "border border-border-strong text-fg-subtle")}>
    {done ? <Check size={12} strokeWidth={3} aria-label="fait" /> : n}
  </span>
);
