import { formatRate, JOURNALS, LEDGER_ROLES, VAT_KIND_LABELS, VAT_KINDS, type LedgerRole, type OwnJournal } from "@app/shared";
import { WithSettings, type SettingsSource } from "../settings/form";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SettingRow, Switch } from "../settings/ui";
import type { SettingsSection } from "../types";
import { LEDGER_SETTINGS, REFRESH, RIGHTS, type LedgerSettings } from "./api";
import { AccountPicker, TreasurySelect, useTreasury } from "./ui";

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

/** One journal per bank, and those the accountant is used to. */
function LedgerJournals() {
  const banks = useTreasury();
  return (
    <WithSettings source={SOURCE}>
      {({ v, set, errors, changed }) => {
        const change = (i: number, patch: Partial<OwnJournal>) => set("journals", v.journals.map((j, n) => (n === i ? { ...j, ...patch } : j)));
        const free = banks.filter((b) => b.code !== v.accounts.cash && !v.journals.some((j) => j.account === b.code));
        const codes = new Set([...Object.keys(JOURNALS), ...v.journals.map((j) => j.code)]);
        const codeFor = (label: string) => { const name = label.replace(/^banque\s+/i, "").normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase(); let code = /^[A-Z]/.test(name) && name.length > 1 ? name.slice(0, 4) : "B1"; for (let n = 1; codes.has(code); n++) code = `B${n}`; codes.add(code); return code; };
        return (
          <SettingRow id="journals" wide group changed={changed("journals")}>
            {v.journals.length > 0 && (
              <div className="mb-3 grid grid-cols-[90px_minmax(0,220px)_minmax(0,280px)_28px] items-start gap-x-3 gap-y-1.5">
                {["Code", "Nom", "Reçoit les écritures de"].map((h) => <span key={h} className="text-[11.5px] font-medium text-fg-subtle">{h}</span>)}<span />
                {v.journals.map((j, i) => {
                  const error = errors[`journals.${i}.code`] ?? errors[`journals.${i}.label`] ?? errors[`journals.${i}.account`];
                  return (
                    <span key={i} className="contents">
                      <Input aria-label={`Code du journal ${i + 1}`} className="font-mono uppercase" maxLength={4} invalid={!!errors[`journals.${i}.code`]} value={j.code} onChange={(e) => change(i, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
                      <Input aria-label={`Nom du journal ${i + 1}`} invalid={!!errors[`journals.${i}.label`]} value={j.label} onChange={(e) => change(i, { label: e.target.value })} />
                      <TreasurySelect value={j.account} empty="Saisie à la main seulement" invalid={!!errors[`journals.${i}.account`]} onChange={(account) => change(i, { account })} />
                      <Button size="icon" variant="ghost" aria-label={`Retirer le journal ${j.code}`} onClick={() => set("journals", v.journals.filter((_, n) => n !== i))}><X size={14} /></Button>
                      {error && <span role="alert" className="col-span-4 text-[12px] text-danger">{error}</span>}
                    </span>
                  );
                })}
              </div>
            )}
            <span className="flex gap-2">
              <Button size="sm" icon={<Plus size={13} />} onClick={() => set("journals", [...v.journals, { code: "", label: "", account: null }])}>Ajouter un journal</Button>
              {free.length > 0 && <Button size="sm" onClick={() => set("journals", [...v.journals, ...free.map((b) => ({ code: codeFor(b.label), label: b.label, account: b.code }))])}>Un journal par banque</Button>}
            </span>
          </SettingRow>
        );
      }}
    </WithSettings>
  );
}

export const ledgerSections: SettingsSection[] = [{
  id: "ledger-journals", page: "automation", title: "Journaux comptables", order: 91, perm: RIGHTS.accounts, Component: LedgerJournals,
  hint: "Ventes, Achats, Banque, Caisse, Effets et Opérations diverses existent toujours. Ajoutez les vôtres : un par banque, un pour la paie… Les écritures des mois ouverts suivent, les numéros déjà donnés ne changent pas.",
  items: [{ id: "journals", label: "Vos journaux", keywords: "journal code banque paie od auxiliaire comptabilité un journal par banque" }],
}, {
  id: "ledger-accounts", page: "automation", title: "Comptes des écritures automatiques", order: 90, perm: RIGHTS.accounts, Component: LedgerAccounts,
  hint: "Où l'application inscrit vos ventes, achats, taxes et règlements. Les comptes proposés conviennent à un commerce : ne les changez qu'avec votre expert-comptable. Les mois validés ne bougent pas.",
  items: [
    ...GROUPS.map((g) => ({ id: slug(g), label: g, keywords: `comptabilité compte plan comptable écriture ${ROLES.filter(([, r]) => r.group === g).map(([, r]) => r.label).join(" ")}` })),
    { id: "vat-by-rate", label: "Un compte de TVA par taux", keywords: "tva taux 19 13 7 séparer collectée déductible sous-compte comptabilité 4367119" },
    { id: "vat-accounts", label: "Numéros des comptes de TVA", keywords: "tva taux numéro compte 4367119 4366619 comptabilité" },
  ],
}];
