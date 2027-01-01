import { Fragment } from "react";
import { useNavigate } from "react-router";
import { formatRate, VAT_KIND_LABELS } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { LEDGER_SETTINGS, REFRESH, RIGHTS, useLedgerSettings, useVat, type VatRow } from "./api";
import { AccountCode, accountUrl, Money } from "./ui";

const COLUMNS = ["opening", "added", "declared", "closing"] as const;

/** TVA of a period, type by type and rate by rate: what came in, what was declared, what is left. */
export function VatByRate({ from, to }: { from: string; to: string }) {
  const q = useVat(from, to);
  const settings = useLedgerSettings().data;
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { can } = useAuth();
  const split = useSave(() => api.put(LEDGER_SETTINGS, { accounts: settings!.accounts, vatByRate: true }), { once: true, invalidate: [...REFRESH, [LEDGER_SETTINGS]], success: "Chaque taux de TVA a maintenant son compte" });
  if (loadFailed(q)) return <LoadError query={q} />;
  if (!q.data) return <div className="flex justify-center py-16"><Spinner /></div>;
  const { groups, byRate } = q.data;
  const shown = groups.filter((g) => g.rows.length);
  const manage = can(RIGHTS.accounts);
  const sum = (rows: VatRow[], k: (typeof COLUMNS)[number]) => rows.reduce((n, r) => n + r[k], 0);
  const net = (k: (typeof COLUMNS)[number]) => groups.reduce((n, g) => n + (g.kind === "vatCollected" ? 1 : -1) * sum(g.rows, k), 0);
  const ask = async () => {
    if (await confirm({ title: "Un compte de TVA par taux ?", message: "19 %, 13 % et 7 % auront chacun leur compte. Les écritures des mois ouverts y passent tout de suite, les mois validés ne changent pas. Vous pourrez revenir en arrière dans les paramètres.", confirmLabel: "Séparer par taux" })) split.mutate(undefined);
  };
  const cell = "border-b border-border/70 py-1.5";
  const amount = `${cell} pl-3 text-right`;
  return (
    <div className="mx-auto max-w-[1000px] p-6">
      {!byRate && (
        <div className="mb-5 flex items-center justify-between gap-6 rounded-lg border border-border bg-panel px-4 py-3 shadow-soft">
          <p className="text-[13px] leading-relaxed">Tous les taux sont sur le même compte. <span className="text-fg-muted">Avec un compte par taux, vous comparez 19 %, 13 % et 7 % avec la déclaration d'un coup d'œil.</span></p>
          {manage && settings && <Button variant="primary" className="shrink-0" loading={split.isPending} onClick={() => void ask()}>Séparer par taux</Button>}
        </div>
      )}
      <section className="rounded-lg border border-border bg-panel px-4 py-3 shadow-soft">
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="text-left align-bottom text-fg-muted">
              <th className={`${cell} font-medium`}>TVA</th><th className={`${cell} w-[100px] font-medium`}>Compte</th>
              <th className={`${amount} w-[130px] font-medium`}>Au départ</th><th className={`${amount} w-[150px] font-medium`}>Factures et dépenses</th><th className={`${amount} w-[130px] font-medium`}>Déclarée</th><th className={`${amount} w-[130px] font-medium`}>Pas encore déclarée</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <Fragment key={g.kind}>
                <tr className="font-semibold"><td colSpan={2} className={`${cell} pt-4`}>{VAT_KIND_LABELS[g.kind]}</td>{COLUMNS.map((k) => <td key={k} className={`${amount} pt-4`}><Money value={sum(g.rows, k)} /></td>)}</tr>
                {g.rows.map((r) => (
                  <tr key={r.account} className="cursor-pointer hover:bg-hover" onClick={() => navigate(`${accountUrl(r.account)}?from=${from}&to=${to}`)}>
                    <td className={`${cell} pl-3`}>{r.rateBp ? formatRate(r.rateBp) : byRate ? "Sans taux précis" : "Tous les taux"}</td>
                    <td className={cell}><AccountCode code={r.account} days={{ from, to }} /></td>
                    {COLUMNS.map((k) => <td key={k} className={amount}><Money value={r[k]} /></td>)}
                  </tr>
                ))}
              </Fragment>
            ))}
            {!shown.length && <tr><td colSpan={6} className="py-8 text-center text-fg-muted">Aucune TVA sur cette période</td></tr>}
          </tbody>
          {shown.length > 0 && <tfoot><tr className="font-semibold"><td colSpan={2} className="pt-4">Collectée moins déductible</td>{COLUMNS.map((k) => <td key={k} className="pl-3 pt-4 text-right"><Money value={net(k)} /></td>)}</tr></tfoot>}
        </table>
      </section>
      <p className="mt-4 text-[12px] leading-relaxed text-fg-subtle">
        Une déclaration déposée vide les comptes de son mois. S'il reste un montant sur un mois déclaré, ouvrez le compte : une facture ou une dépense manque dans la déclaration. Un montant en moins : la déclaration compte une TVA dont la dépense n'est pas saisie ici.
        {byRate && <> « Sans taux précis » : une dépense avec plusieurs taux, ou saisie sans le dire.</>}
        {byRate && manage && <> <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => navigate("/settings/automation#vat-accounts")}>Changer les numéros</button></>}
      </p>
    </div>
  );
}
