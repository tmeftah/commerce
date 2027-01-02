import { Download } from "lucide-react";
import { tejMatricule } from "@app/shared";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { useSave } from "@/lib/form";
import { formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { WithSettings, type SettingsSource } from "../settings/form";
import { SettingRow, type SettingItem } from "../settings/ui";
import type { SettingsSection } from "../types";
import { appearanceSections } from "./appearance";

type Company = Record<string, string>;
interface Closing { closedUntil: string | null }
/** The company is also in `/auth/me`: documents and the menu read it there. */
export const COMPANY_SETTINGS: SettingsSource<Company> = { path: "/core/settings/company", invalidate: [["me"]] };
const CLOSING: SettingsSource<Closing> = { path: "/core/settings/closing" };
const perm = "core.settings.manage";

/** Rows of plain text: the id is the key of the record. */
const HINTS: Record<string, string> = {
  name: "Affiché dans le menu, et en grand sur les documents.",
  legalName: "Le nom officiel, avec la forme juridique : SARL, SUARL, SA…",
  matriculeFiscal: "Obligatoire pour valider une facture. Exemple : 1234567/A/M/000.",
};
const texts = (items: SettingItem[]) => function CompanyFields() {
  return (
    <WithSettings source={COMPANY_SETTINGS}>
      {({ v, set, errors, changed }) => items.map(({ id }) => {
        const odd = id === "matriculeFiscal" && !!v[id]?.trim() && !tejMatricule(v[id]);
        return (
          <SettingRow key={id} id={id} hint={odd ? <span className="text-warn">Forme inhabituelle : vérifiez, sauf si c'est un ancien numéro. Il sera enregistré tel quel. Le fichier TEJ, lui, demande 7 chiffres et une lettre.</span> : HINTS[id]} error={errors[id]} changed={changed(id)}>
            <span className="block w-[min(300px,34vw)]"><Input maxLength={300} value={v[id] ?? ""} invalid={!!errors[id]} onChange={(e) => set(id, e.target.value)} /></span>
          </SettingRow>
        );
      })}
    </WithSettings>
  );
};

const IDENTITY: SettingItem[] = [
  { id: "name", label: "Nom commercial", keywords: "société entreprise enseigne" },
  { id: "legalName", label: "Raison sociale", keywords: "société nom officiel sarl" },
  { id: "matriculeFiscal", label: "Matricule fiscal", keywords: "mf identifiant facture obligatoire" },
  { id: "registreCommerce", label: "Registre du commerce", keywords: "rc rne" },
];
const CONTACT: SettingItem[] = [
  { id: "address", label: "Adresse", keywords: "rue siège" },
  { id: "postalCode", label: "Code postal" },
  { id: "city", label: "Ville" },
  { id: "phone", label: "Téléphone", keywords: "numéro contact" },
  { id: "email", label: "E-mail", keywords: "courriel contact" },
  { id: "website", label: "Site web", keywords: "internet" },
];
const BANK: SettingItem[] = [
  { id: "bank", label: "Banque", keywords: "compte" },
  { id: "rib", label: "RIB", keywords: "compte bancaire virement iban" },
];

function ClosingDate() {
  return (
    <WithSettings source={CLOSING}>
      {({ v, set, errors, changed }) => (
        <SettingRow id="closing" hint="Plus aucun document, règlement ou mouvement daté de cette période, ce jour compris, ne peut être validé ou annulé. Vide : rien n'est clôturé. Déposer une déclaration mensuelle clôture le mois tout seul." error={errors.closedUntil} changed={changed("closedUntil")}>
          <span className="block w-[180px]"><DateInput value={v.closedUntil} onValue={(d) => set("closedUntil", d || null)} clearable /></span>
        </SettingRow>
      )}
    </WithSettings>
  );
}

function Backup() {
  const file = useSave(() => api.download("/core/backup"), { once: true, success: "Sauvegarde téléchargée" });
  return (
    <SettingRow id="backup" group hint="Une copie de toutes vos données, à ranger hors du magasin. Elle contient vos clients, vos prix et vos comptes : ne l'envoyez pas par une messagerie publique.">
      <Button icon={<Download size={14} />} loading={file.isPending} onClick={() => file.mutate(undefined)}>Télécharger une sauvegarde</Button>
    </SettingRow>
  );
}

export const coreSections: SettingsSection[] = [
  ...appearanceSections,
  {
    id: "identity", page: "company", title: "Identité", perm, items: IDENTITY, Component: texts(IDENTITY), order: 1,
    useFacts: () => {
      const { me } = useAuth();
      const c = me?.company ?? {};
      return [{ label: "Nom", value: c.legalName || c.name || "" }, c.matriculeFiscal ? { label: "Matricule fiscal", value: c.matriculeFiscal } : { label: "Matricule fiscal", value: "manquant", tone: "warn" }];
    },
  },
  { id: "contact", page: "company", title: "Coordonnées", perm, items: CONTACT, Component: texts(CONTACT), order: 2 },
  { id: "bank", page: "company", title: "Compte bancaire", hint: "Imprimé en bas des documents, pour les clients qui paient par virement.", perm, items: BANK, Component: texts(BANK), order: 3 },
  {
    id: "closing", page: "protection", title: "Clôture de période", perm, Component: ClosingDate, order: 1,
    items: [{ id: "closing", label: "Clôturé jusqu'au", keywords: "clôture période mois fermer verrouiller date" }],
    useFacts: () => {
      const q = useQuery({ queryKey: [CLOSING.path], queryFn: () => api.get<Closing>(CLOSING.path) });
      return q.data && [{ label: "Clôturé jusqu'au", value: formatDate(q.data.closedUntil) || "rien" }];
    },
  },
  {
    id: "backup", page: "protection", title: "Sauvegarde", hint: "Une sauvegarde se fait déjà toute seule, régulièrement, sur le serveur.", perm: "core.backup.download", Component: Backup, order: 2,
    items: [{ id: "backup", label: "Garder une copie chez vous", keywords: "sauvegarde télécharger backup données base restaurer" }],
  },
];
