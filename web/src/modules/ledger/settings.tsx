import { formatRate, LEDGER_ROLES, VAT_KIND_LABELS, VAT_KINDS, type LedgerRole } from "@app/shared";
import { WithSettings, type SettingsSource } from "../settings/form";
import { Input } from "@/components/ui/input";
import { SettingRow, Switch } from "../settings/ui";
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
      {({ v, set, errors, changed }) => <>{GROUPS.map((g, i) => (
        <SettingRow key={g} id={slug(g)} wide group error={i ? undefined : errors.account} changed={changed("accounts")}>
          <span className="grid grid-cols-[220px_minmax(0,340px)] items-center gap-x-4 gap-y-1.5">
            {ROLES.filter(([, r]) => r.group === g).map(([k, r]) => (
              <span key={k} className="contents"><span className="text-[12.5px] text-fg-muted">{r.label}</span><AccountPicker allowClear={false} value={v.accounts[k]} onChange={(c) => c && set("accounts", { ...v.accounts, [k]: c })} /></span>
            ))}
          </span>
        </SettingRow>
      ))}
      <SettingRow id="vat-by-rate" changed={changed("vatByRate")}
        hint={<>19 %, 13 % et 7 % ont chacun leur compte, pour la TVA collectée et la TVA déductible. Vous comparez taux par taux dans Comptes → TVA. Les mois validés gardent leur compte unique.</>}>
        <Switch checked={v.vatByRate} onChange={(on) => set("vatByRate", on)} />
      </SettingRow>
      {v.vatByRate && (
        <SettingRow id="vat-accounts" wide group changed={changed("vatAccounts")} hint="Un nouveau numéro crée le compte. Il commence par celui de son type.">
          <span className="grid grid-cols-[220px_repeat(3,minmax(0,150px))] items-start gap-x-4 gap-y-1.5">
            <span />{VAT_KINDS.map((k) => <span key={k} className="text-[11.5px] font-medium text-fg-subtle">{VAT_KIND_LABELS[k]}</span>)}
            {Object.keys(v.vatAccounts.vatCollected).sort((a, b) => Number(b) - Number(a)).map((rate) => (
              <span key={rate} className="contents">
                <span className="pt-1.5 text-[12.5px] text-fg-muted">TVA {formatRate(Number(rate))}</span>
                {VAT_KINDS.map((k) => {
                  const error = errors[`vatAccounts.${k}.${rate}`];
                  return (
                    <span key={k}>
                      <Input className="font-mono" inputMode="numeric" aria-label={`${VAT_KIND_LABELS[k]} ${formatRate(Number(rate))}`} invalid={!!error} value={v.vatAccounts[k][rate] ?? ""}
                        onChange={(e) => set("vatAccounts", { ...v.vatAccounts, [k]: { ...v.vatAccounts[k], [rate]: e.target.value.replace(/\s/g, "") } })} />
                      {error && <span role="alert" className="mt-1 block text-[12px] text-danger">{error}</span>}
                    </span>
                  );
                })}
              </span>
            ))}
          </span>
        </SettingRow>
      )}</>}
    </WithSettings>
  );
}

export const ledgerSections: SettingsSection[] = [{
  id: "ledger-accounts", page: "automation", title: "Comptes des écritures automatiques", order: 90, perm: RIGHTS.accounts, Component: LedgerAccounts,
  hint: "Où l'application inscrit vos ventes, achats, taxes et règlements. Les comptes proposés conviennent à un commerce : ne les changez qu'avec votre expert-comptable. Les mois validés ne bougent pas.",
  items: [
    ...GROUPS.map((g) => ({ id: slug(g), label: g, keywords: `comptabilité compte plan comptable écriture ${ROLES.filter(([, r]) => r.group === g).map(([, r]) => r.label).join(" ")}` })),
    { id: "vat-by-rate", label: "Un compte de TVA par taux", keywords: "tva taux 19 13 7 séparer collectée déductible sous-compte comptabilité 4367119" },
    { id: "vat-accounts", label: "Numéros des comptes de TVA", keywords: "tva taux numéro compte 4367119 4366619 comptabilité" },
  ],
}];
