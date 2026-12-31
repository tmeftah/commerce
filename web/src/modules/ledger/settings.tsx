import { LEDGER_ROLES, type LedgerRole } from "@app/shared";
import { WithSettings, type SettingsSource } from "../settings/form";
import { SettingRow } from "../settings/ui";
import type { SettingsSection } from "../types";
import { LEDGER_SETTINGS, REFRESH, RIGHTS, type LedgerSettings } from "./api";
import { AccountPicker } from "./ui";

const SOURCE: SettingsSource<LedgerSettings> = { path: LEDGER_SETTINGS, invalidate: REFRESH };
const ROLES = Object.entries(LEDGER_ROLES) as [LedgerRole, (typeof LEDGER_ROLES)[LedgerRole]][];
const GROUPS = [...new Set(ROLES.map(([, r]) => r.group))];
const slug = (g: string) => `accounts-${g.toLowerCase().normalize("NFD").replace(/[^a-z]+/g, "-")}`;

function LedgerAccounts() {
  return (
    <WithSettings source={SOURCE}>
      {({ v, set, errors, changed }) => GROUPS.map((g, i) => (
        <SettingRow key={g} id={slug(g)} wide group error={i ? undefined : errors.account} changed={changed("accounts")}>
          <span className="grid grid-cols-[220px_minmax(0,340px)] items-center gap-x-4 gap-y-1.5">
            {ROLES.filter(([, r]) => r.group === g).map(([k, r]) => (
              <span key={k} className="contents"><span className="text-[12.5px] text-fg-muted">{r.label}</span><AccountPicker allowClear={false} value={v.accounts[k]} onChange={(c) => c && set("accounts", { ...v.accounts, [k]: c })} /></span>
            ))}
          </span>
        </SettingRow>
      ))}
    </WithSettings>
  );
}

export const ledgerSections: SettingsSection[] = [{
  id: "ledger-accounts", page: "automation", title: "Comptes des écritures automatiques", order: 90, perm: RIGHTS.accounts, Component: LedgerAccounts,
  hint: "Où l'application inscrit vos ventes, achats, taxes et règlements. Les comptes proposés conviennent à un commerce : ne les changez qu'avec votre expert-comptable. Les mois validés ne bougent pas.",
  items: GROUPS.map((g) => ({ id: slug(g), label: g, keywords: `comptabilité compte plan comptable écriture ${ROLES.filter(([, r]) => r.group === g).map(([, r]) => r.label).join(" ")}` })),
}];
