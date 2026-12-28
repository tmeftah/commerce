import { Fragment } from "react";
import { FileSpreadsheet, FileUp, Landmark, Lock, Printer, Search, ShieldCheck, Shuffle, TriangleAlert } from "lucide-react";
import { computeDeclaration, DEFAULT_TAX_SETTINGS, emptyInputs, formatAmount, formatQty } from "@app/shared";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { Badge, Box, Btn, Lines, Menu, Modal, Panel, Screen, SearchLine, Table, Tick, Toast, Totals, totalsOf, type MockLine } from "./kit";
import { Spot, type Demo } from "./player";

const Tabs = ({ items, on }: { items: string[]; on: string }) => (
  <div className="mb-3 flex gap-4 border-b border-border text-[12px]">{items.map((t) => <span key={t} className={cn("-mb-px border-b-2 px-1 pb-1.5", t === on ? "border-fg font-medium" : "border-transparent text-fg-muted")}>{t}</span>)}</div>
);

const EFFECTS = [
  ["28/12/2026", "Chèque 1000290", "Banque C", "Hôtel La Corniche", 922_685],
  ["28/12/2026", "Chèque 1000294", "Banque B", "Plomberie Moderne", 787_000],
  ["06/01/2027", "Traite T1000275", "Banque A", "Entreprise Ben Salah BTP", 795_612],
] as const;
const picked = EFFECTS[0][4] + EFFECTS[1][4];

export const cheque: Demo = {
  id: "cheque",
  title: "Porter des chèques à la banque",
  summary: "Deux chèques arrivent à échéance aujourd'hui. Vous préparez le bordereau de remise.",
  steps: [
    { say: "Les effets sont classés par échéance. Cochez le premier chèque du jour.", on: "c0", keys: "x" },
    { say: "Cochez aussi le deuxième. La traite attendra janvier.", on: "c1", keys: "x" },
    { say: "Le total est affiché en haut. Cliquez sur {{Remettre en banque}}.", on: "deposit" },
    { say: "Choisissez la banque, puis créez le bordereau.", on: "create", keys: "mod+enter" },
    { say: "Quelques jours plus tard, la banque a crédité votre compte : cochez les chèques encaissés.", on: "all" },
    { say: "Cliquez sur {{Encaissés}}.", on: "paid" },
  ],
  end: { text: "Les chèques sont encaissés. Si l'un revient impayé, {{Impayés}} rend ses factures de nouveau dues.", to: "/payments/portfolio", label: "Ouvrir mes effets", right: "payments.instruments.manage", tour: "cheques", article: "cheques-et-traites" },
  view: ({ n }) => {
    const bank = n >= 4;
    const rows = bank ? (n >= 6 ? [] : EFFECTS.slice(0, 2)) : EFFECTS;
    const on = (i: number) => (bank ? n >= 5 : i === 0 ? n >= 1 : i === 1 && n >= 2);
    const count = rows.filter((_, i) => on(i)).length;
    return (
      <Screen nav="Effets" title="Effets — chèques et traites"
        actions={count > 0 && <>
          <span className="text-fg-muted">{count} effet(s) · <span className="font-medium text-fg tnum">{formatAmount(count === 1 ? EFFECTS[0][4] : picked)}</span></span>
          {bank ? <Spot id="paid"><Btn icon={<ShieldCheck size={12} />}>Encaissés</Btn></Spot> : <Spot id="deposit"><Btn icon={<Landmark size={12} />}>Remettre en banque</Btn></Spot>}
          <span className="px-1 text-danger">Impayés</span>
        </>}
        over={<>
          {n === 3 && <Modal title="Remise en banque" footer={<><Btn>Annuler</Btn><Spot id="create"><Btn primary icon={<Printer size={12} />}>Créer et imprimer le bordereau</Btn></Spot></>}>
            <div className="grid grid-cols-2 gap-3 text-fg"><Box label="Banque (compte de remise)" value="Banque A" /><Box label="Date de remise" value="28/12/2026" /></div>
          </Modal>}
          {n === 4 && <Toast>Bordereau RB26-00031 créé</Toast>}
          {n >= 6 && <Toast>2 effets encaissés</Toast>}
        </>}>
        <Tabs items={["À remettre", "Remis en banque", "Effets émis", "Impayés", "Encaissés / débités", "Bordereaux"]} on={n >= 6 ? "Encaissés / débités" : bank ? "Remis en banque" : "À remettre"} />
        <Spot id="all" block>
          <Panel flush>
            <Table head={["", "Échéance", "Effet", "Banque", "Tiers", "État", "Montant"]} widths={["36px"]} rows={(n >= 6 ? EFFECTS.slice(0, 2) : rows).map((e, i) => [
              n >= 6 ? null : <Spot id={`c${i}`}><Tick on={on(i)} /></Spot>, e[0], e[1], <span className="text-fg-muted">{e[2]}</span>, <span className="font-medium">{e[3]}</span>,
              <Badge tone={n >= 6 ? "ok" : "neutral"}>{n >= 6 ? "Encaissé" : bank ? "Remis en banque" : "En portefeuille"}</Badge>, formatAmount(e[4]),
            ])} />
          </Panel>
        </Spot>
      </Screen>
    );
  },
};

const LED: MockLine = { sku: "LED-9W", name: "Ampoule LED E27 9 W", qty: 30, unit: "pc", price: 4_200 };
export const reception: Demo = {
  id: "reception",
  title: "Recevoir une commande incomplète",
  summary: "Vous attendiez trente ampoules. Le carton en contient vingt-quatre.",
  steps: [
    { say: "Ouvrez la commande validée, puis {{Transformer en…}}.", on: "transform", keys: "t" },
    { say: "Choisissez {{Bon de réception}}.", on: "to-br" },
    { say: "Recopiez le numéro du BL du fournisseur : il évite de saisir deux fois la même livraison.", on: "ref", type: "BL-4471" },
    { say: "Tapez ce que vous avez compté : 24.", on: "qty", type: "24" },
    { say: "Enregistrez.", on: "save", keys: "mod+s" },
    { say: "Validez la réception.", on: "validate", keys: "mod+shift+enter" },
    { say: "Le stock et le coût moyen vont changer. Confirmez.", on: "confirm", keys: "enter" },
  ],
  end: { text: "Vingt-quatre ampoules sont entrées en stock. Les **six** autres restent attendues sur la commande.", to: "/purchases/t/commandes", label: "Voir mes commandes", right: "purchases.receipt.edit", tour: "reception", article: "receptionner" },
  view: ({ n, typed }) => {
    const supplier = <Panel title="Fournisseur" className="flex-1"><Box value="Matériaux Carthage" picker /><div className="mt-2 text-[11px] text-fg-muted">Code : <span className="font-mono text-fg">F005</span></div></Panel>;
    if (n < 2) {
      return (
        <Screen nav="Commandes" title="Commande fournisseur" number="CF26-00081" status="validated" back
          actions={<Spot id="transform"><Btn icon={<Shuffle size={12} />} keys="t">Transformer en…</Btn></Spot>}
          over={n === 1 && <Menu className="right-4 top-[44px]" items={[{ label: "Bon de réception", spot: "to-br" }, { label: "Facture fournisseur" }]} />}>
          <div className="flex gap-3">{supplier}<Panel title="Document" className="w-[270px]"><Box label="Date" value="21/12/2026" /></Panel></div>
          <div className="mt-3"><Lines lines={[LED]} /></div>
          <div className="mt-3 flex justify-end"><Totals lines={[LED]} label="Total TTC" /></div>
        </Screen>
      );
    }
    const line = { ...LED, qty: n > 3 ? 24 : 30 };
    const done = n >= 7;
    return (
      <Screen nav="Réceptions" title="Bon de réception" number={done ? "BR26-00084" : undefined} status={done ? "validated" : "draft"} back
        actions={!done && <><Spot id="save"><Btn keys="mod+s">Enregistrer</Btn></Spot><Spot id="validate"><Btn primary>Valider</Btn></Spot></>}
        over={<>
          {n === 6 && <Modal title="Valider la réception ?" footer={<><Btn>Annuler</Btn><Spot id="confirm"><Btn primary keys="enter">Valider</Btn></Spot></>}>Un numéro définitif lui sera attribué et le document ne pourra plus être modifié. Le stock et le coût moyen seront mis à jour.</Modal>}
          {n === 5 && <Toast>Enregistré</Toast>}
        </>}>
        <div className="flex gap-3">{supplier}<Panel title="Document" className="w-[290px]"><div className="grid grid-cols-2 gap-2"><Box label="Date" value="28/12/2026" /><Spot id="ref" block><Box label="N° BL fournisseur" value={typed(2)} caret={n === 2} /></Spot></div></Panel></div>
        <div className="mt-3"><Lines lines={[line]} qty={() => done ? <>{formatQty(24_000)} pc</> : <Spot id="qty" block><Box value={n === 3 && typed(3) ? typed(3) : String(line.qty)} right caret={n === 3} /></Spot>} /></div>
        <div className="mt-3 flex justify-end"><Totals lines={[line]} label="Total TTC" /></div>
      </Screen>
    );
  },
};

export const inventaire: Demo = {
  id: "inventaire",
  title: "Compter un rayon avec la douchette",
  summary: "Trois articles à compter. L'application trouve les écarts.",
  steps: [
    { say: "Le curseur est dans la recherche. Scannez le marteau (ici, tapez son code).", on: "scan", type: "MART-500" },
    { say: "Il est ajouté avec la quantité 1. Il y en a 5 : corrigez la quantité.", on: "q0", type: "5" },
    { say: "Pour une boîte pleine, tapez la quantité avant le code : `12*METRE-5M`.", on: "scan", type: "12*METRE-5M" },
    { say: "Le marteau montre un écart de −1. Recomptez-le, puis enregistrez.", on: "save", keys: "mod+s" },
    { say: "Le compte est bon : validez l'inventaire.", on: "validate", keys: "mod+shift+enter" },
    { say: "Seul l'écart sera enregistré. Confirmez.", on: "confirm", keys: "enter" },
  ],
  end: { text: "Le stock du marteau est passé de 6 à 5. Le mètre ruban était juste : rien n'a changé.", to: "/stock/operations/new/count", label: "Commencer un inventaire", right: "stock.counts.manage", tour: "inventaire", article: "faire-inventaire" },
  view: ({ n, typed }) => {
    const done = n >= 6;
    const rows = [
      ...(n >= 1 ? [{ sku: "MART-500", name: "Marteau de menuisier 500 g", theory: 6, count: n >= 2 ? 5 : 1 }] : []),
      ...(n >= 3 ? [{ sku: "METRE-5M", name: "Mètre ruban 5 m", theory: 12, count: 12 }] : []),
    ];
    return (
      <Screen nav="État du stock" title="Inventaire" number={done ? "INV26-00009" : undefined} status={done ? "validated" : "draft"} back
        actions={!done && <><Spot id="save"><Btn keys="mod+s">Enregistrer</Btn></Spot><Spot id="validate"><Btn primary>Valider</Btn></Spot></>}
        over={<>
          {n === 5 && <Modal title="Valider l'inventaire ?" footer={<><Btn>Annuler</Btn><Spot id="confirm"><Btn primary keys="enter">Valider</Btn></Spot></>}>Les écarts constatés seront enregistrés dans le stock.</Modal>}
          {n === 4 && <Toast>Enregistré</Toast>}
        </>}>
        <Panel><div className="grid grid-cols-3 gap-3"><Box label="Dépôt" value="Magasin" /><Box label="Date" value="28/12/2026" /><Box label="Motif" value="Rayon outillage" /></div><div className="mt-3"><Tick on={false}>Inventaire complet du dépôt</Tick></div></Panel>
        <Panel flush className="mt-3">
          <Table head={["Référence", "Article", "Théorique", "Compté", "Écart"]} widths={["110px", undefined, "90px", "100px", "80px"]} rows={rows.map((r, i) => [
            <span className="font-mono text-[10.5px] text-fg-muted">{r.sku}</span>, r.name, <span className="text-fg-muted">{r.theory}</span>,
            i === 0 && !done ? <Spot id="q0" block><Box right value={n === 1 && typed(1) ? typed(1) : String(r.count)} caret={n === 1} /></Spot> : r.count,
            <span className={cn("font-medium", r.count === r.theory && "text-fg-subtle")}>{r.count === r.theory ? "=" : `−${r.theory - r.count}`}</span>,
          ])} />
          {!done && <div className="p-1.5"><Spot id="scan" block><SearchLine value={n === 0 ? typed(0) : n === 2 ? typed(2) : ""} caret={n === 0 || n === 2} hint="Scannez ou recherchez un article…" /></Spot></div>}
        </Panel>
      </Screen>
    );
  },
};

export const palette: Demo = {
  id: "palette",
  title: "Trouver n'importe quoi en deux secondes",
  summary: "Un client au téléphone demande où en est sa facture.",
  steps: [
    { say: "Où que vous soyez, ouvrez la recherche.", on: "open", keys: "mod+k" },
    { say: "Tapez le début de son nom.", on: "q", type: "corn" },
    { say: "Client et documents apparaissent ensemble. Ouvrez sa dernière facture.", on: "hit", keys: "enter" },
  ],
  end: { text: "La recherche lance aussi des actions : essayez « nouveau devis » ou « inventaire ».", article: "premiers-pas" },
  view: ({ n, typed }) => n >= 3 ? (
    <Screen nav="Factures" title="Facture" number="FA26-00373" status="validated" back actions={<Btn icon={<Printer size={12} />}>Imprimer</Btn>}>
      <div className="flex gap-3"><Panel title="Client" className="flex-1"><Box value="Hôtel La Corniche" picker /></Panel><Panel title="Règlements" className="w-[300px]"><div className="flex items-center justify-between"><Badge tone="warn">Partiel</Badge><span className="text-fg-muted">Reste à payer <span className="font-semibold text-fg tnum">922,650</span></span></div></Panel></div>
    </Screen>
  ) : (
    <Screen nav="Tableau de bord" title="Bonjour" over={n > 0 && (
      <div className="absolute inset-0 z-30 flex justify-center bg-black/20 pt-[48px] dark:bg-black/50">
        <div className="h-fit w-[460px] overflow-hidden rounded-xl border border-border bg-panel shadow-pop animate-pop">
          <Spot id="q" block className="rounded-none"><div className="flex h-11 items-center gap-2 border-b border-border px-3.5 text-[13px]"><Search size={14} className="text-fg-subtle" />{typed(1) || <span className="text-fg-subtle">Rechercher un produit, un client, un document…</span>}<Kbd className="ml-auto">escape</Kbd></div></Spot>
          <div className="p-1.5">
            {n === 2 ? <>
              <Heading>Documents</Heading>
              <Spot id="hit" block><Hit a="Facture FA26-00373" b="Hôtel La Corniche" on /></Spot>
              <Heading>Clients</Heading>
              <Hit a="Hôtel La Corniche" b="C0002 · Hammamet" />
            </> : <><Heading>Créer</Heading>{["Nouveau devis", "Nouvelle facture", "Nouveau client"].map((x) => <Hit key={x} a={x} />)}</>}
          </div>
        </div>
      </div>
    )}>
      <Spot id="open" block className="w-[260px]"><div className="flex h-8 items-center gap-2 rounded-md border border-border bg-panel px-2.5 text-fg-subtle shadow-soft"><Search size={13} />Rechercher…<Kbd className="ml-auto">mod+k</Kbd></div></Spot>
      <div className="mt-4 grid grid-cols-3 gap-3">{[["Chiffre d'affaires HT du mois", "12 935,593"], ["Facturé TTC du mois", "15 402,100"], ["Factures validées ce mois", "31"]].map(([k, v]) => <Panel key={k}><div className="text-fg-muted">{k}</div><div className="mt-1 text-[18px] font-semibold tracking-[-0.02em] tnum">{v}</div></Panel>)}</div>
    </Screen>
  ),
};
const Heading = ({ children }: { children: string }) => <div className="px-2 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{children}</div>;
const Hit = ({ a, b, on }: { a: string; b?: string; on?: boolean }) => <div className={cn("flex h-8 items-center gap-3 rounded-md px-2 text-[12.5px]", on && "bg-hover")}>{a}<span className="text-[11.5px] text-fg-subtle">{b}</span></div>;

export const utilisateur: Demo = {
  id: "utilisateur",
  title: "Créer le compte d'un vendeur",
  summary: "Une nouvelle personne commence lundi. Elle fera des devis et des livraisons.",
  steps: [
    { say: "Dans Paramètres → Utilisateurs, cliquez sur {{Nouvel utilisateur}}.", on: "new", keys: "n" },
    { say: "Tapez son nom complet.", on: "name", type: "Sami Gharbi" },
    { say: "Choisissez un identifiant court, sans espace.", on: "login", type: "sami" },
    { say: "Donnez un premier mot de passe : 8 caractères au moins.", on: "pass", type: "••••••••••" },
    { say: "Cochez le rôle **Commercial** : devis, commandes, livraisons et clients.", on: "role" },
    { say: "Enregistrez.", on: "save", keys: "mod+enter" },
  ],
  end: { text: "Le compte est prêt. Conseillez à la personne de choisir son propre mot de passe dans {{Mon compte}}.", to: "/admin/users/new", label: "Créer un vrai compte", right: "core.users.manage", article: "creer-utilisateur" },
  view: ({ n, typed }) => (
    <Screen nav="Utilisateurs" title="Utilisateurs" actions={<Spot id="new"><Btn primary keys="n">Nouvel utilisateur</Btn></Spot>}
      over={<>
        {n > 0 && n < 6 && (
          <Modal title="Nouvel utilisateur" footer={<><Btn>Annuler</Btn><Spot id="save"><Btn primary keys="mod+enter">Enregistrer</Btn></Spot></>}>
            <div className="grid grid-cols-2 gap-2.5 text-fg">
              <Spot id="name" block><Box label="Nom complet" value={typed(1)} caret={n === 1} /></Spot>
              <Spot id="login" block><Box label="Identifiant" value={typed(2)} caret={n === 2} /></Spot>
              <Box label="E-mail" />
              <Spot id="pass" block><Box label="Mot de passe" value={typed(3)} caret={n === 3} /></Spot>
            </div>
            <div className="mt-3 text-[11px] font-medium">Rôles</div>
            <div className="mt-1.5 flex flex-col gap-2 rounded-lg border border-border p-2.5 text-fg">
              <Spot id="role"><Tick on={n > 4}>Commercial</Tick></Spot><Tick on={false}>Comptable</Tick><Tick on={false}>Gérant</Tick><Tick on={false}>Magasinier</Tick>
            </div>
          </Modal>
        )}
        {n >= 6 && <Toast>Utilisateur créé</Toast>}
      </>}>
      <Panel flush><Table head={["Nom", "Identifiant", "Rôles", "Statut"]} rows={[
        ["Leïla Mansour", "@leila", "Gérant", "Actif"], ["Karim Jaziri", "@karim", "Magasinier", "Actif"], ...(n >= 6 ? [["Sami Gharbi", "@sami", "Commercial", "Actif"]] : []),
      ]} /></Panel>
    </Screen>
  ),
};

const NOVEMBER = { invoiced: 14_500_000, vat: 2_755_000, bought: 8_000_000, vatBought: 1_520_000, stamps: 28 };
const LATE: MockLine = { ...LED, qty: 100 };
/** Calculated by the application's own declaration. */
function november(found: boolean, payroll: number) {
  const t = totalsOf([LATE]);
  return computeDeclaration({
    sales: { invoiceCount: NOVEMBER.stamps, creditCount: 0, invoiced: [{ rateBp: 1900, base: NOVEMBER.invoiced, vat: NOVEMBER.vat }], credited: [], suspended: 0, exempt: 0, fodecBase: 0, fodec: 0, stampCount: NOVEMBER.stamps, stamp: NOVEMBER.stamps * 1000, turnover: NOVEMBER.invoiced + NOVEMBER.vat },
    purchases: { invoiceCount: 9, creditCount: 0, invoiced: [{ rateBp: 1900, base: NOVEMBER.bought + (found ? t.net : 0), vat: NOVEMBER.vatBought + (found ? t.tax : 0) }], credited: [], untaxed: 0 },
    withheld: [], suffered: { count: 0, base: 0, amount: 0, missing: 0 },
  }, { ...emptyInputs(), payrollGross: payroll }, DEFAULT_TAX_SETTINGS, 0);
}

export const declaration: Demo = {
  id: "declaration",
  title: "Préparer et clôturer un mois",
  summary: "Novembre est terminé. Vous vérifiez les chiffres, puis marquez la déclaration déposée.",
  steps: [
    { say: "Commencez par les contrôles : une facture fournisseur est restée en brouillon. Ouvrez-la.", on: "check" },
    { say: "Elle est juste : validez-la. Sa TVA sera déduite.", on: "validate", keys: "mod+shift+enter" },
    { say: "La TVA à payer a baissé. Ajoutez les salaires bruts, que l'application ne connaît pas.", on: "pay", type: "4 500,000" },
    { say: "Enregistrez, puis faites relire. Déposez ensuite la déclaration à l'administration.", on: "save", keys: "mod+s" },
    { say: "C'est déposé et payé ? Cliquez sur {{Marquer déposée}}.", on: "file", keys: "mod+shift+enter" },
    { say: "Notez le numéro de quittance.", on: "ref", type: "Q-2026-1187" },
    { say: "Confirmez : novembre est clôturé.", on: "confirm", keys: "mod+enter" },
  ],
  end: { text: "Les chiffres sont gardés tels quels. Plus aucun document de novembre ne peut changer.", to: "/accounting/declarations", label: "Ouvrir mes déclarations", right: "accounting.declaration.view", article: "declaration-mensuelle" },
  view: ({ n, typed }) => {
    if (n === 1) {
      return (
        <Screen nav="Factures fourn." title="Facture fournisseur" status="draft" back actions={<><Btn keys="mod+s">Enregistrer</Btn><Spot id="validate"><Btn primary>Valider</Btn></Spot></>}>
          <div className="flex gap-3"><Panel title="Fournisseur" className="flex-1"><Box value="Matériaux Carthage" picker /></Panel><Panel title="Document" className="w-[290px]"><div className="grid grid-cols-2 gap-2"><Box label="Date" value="24/11/2026" /><Box label="N° facture fournisseur" value="F-2210" /></div></Panel></div>
          <div className="mt-3"><Lines lines={[LATE]} /></div><div className="mt-3 flex justify-end"><Totals lines={[LATE]} stamp={1000} label="Total TTC" /></div>
        </Screen>
      );
    }
    const d = november(n >= 2, n >= 3 ? 4_500_000 : 0);
    const filed = n >= 7;
    return (
      <Screen nav="Déclarations" title="Novembre 2026" back
        actions={<><Badge tone={filed ? "ok" : "neutral"}>{filed ? "Déposée" : "À déposer"}</Badge>{!filed && <><Spot id="save"><Btn keys="mod+s">Enregistrer</Btn></Spot><Spot id="file"><Btn primary icon={<Lock size={11} />}>Marquer déposée</Btn></Spot></>}</>}
        over={<>
          {(n === 5 || n === 6) && <Modal title="Déclaration de novembre 2026" footer={<><Btn>Annuler</Btn><Spot id="confirm"><Btn primary>Confirmer et clôturer le mois</Btn></Spot></>}>
            <div className="grid gap-2.5 text-fg"><Box label="Date de dépôt" value="15/12/2026" /><Spot id="ref" block><Box label="N° de dépôt ou de quittance" value={typed(5)} caret={n === 5} /></Spot></div>
          </Modal>}
          {n === 4 && <Toast>Enregistré</Toast>}
        </>}>
        <div className="flex gap-3">
          <Panel title="Déclaration" flush className="flex-1 self-start">
            <Table head={["Impôt", "Montant"]} rows={d.sections.filter((x) => ["vat", "tfp", "foprolos", "stamp", "tcl"].includes(x.key)).map((x) => [x.title, formatAmount(x.due)])} />
          </Panel>
          <div className="flex w-[290px] flex-col gap-3">
            <Panel title="À payer"><span className="text-[20px] font-semibold tracking-[-0.02em] tnum">{formatAmount(d.total)}</span> <span className="text-fg-muted">DT</span></Panel>
            {!filed && <Panel title="Contrôles avant dépôt">{n === 0
              ? <Spot id="check" block><div className="flex gap-2 p-1"><TriangleAlert size={13} className="mt-0.5 shrink-0 text-warn" /><span><span className="font-medium">1 document en brouillon</span><span className="block text-fg-muted underline underline-offset-2">Matériaux Carthage</span></span></div></Spot>
              : <span className="text-fg-muted">Rien à signaler.</span>}</Panel>}
            <Panel title="Salaires"><Spot id="pay" block><Box label="Salaires bruts du mois" value={typed(2) || "0,000"} right caret={n === 2} /></Spot></Panel>
          </div>
        </div>
      </Screen>
    );
  },
};

const STEPS = ["Fichier", "Correspondance", "Vérification", "Import"];
const HEAD = [["Ref", "MART-500 · METRE-5M", "Référence"], ["Libellé article", "Marteau… · Mètre…", "Désignation"], ["PV TTC", "24,500 · 9,900", "Prix : Détail"], ["Rayon", "Outillage", ""]];
export const importer: Demo = {
  id: "import",
  title: "Importer un fichier Excel",
  summary: "Votre catalogue de 1 240 articles est dans un tableau. Il sera dans l'application en quatre étapes.",
  steps: [
    { say: "Déposez le fichier, ou cliquez pour le choisir.", on: "drop" },
    { say: "Les lignes sont lues. Continuez.", on: "next", keys: "mod+enter" },
    { say: "Trois colonnes sont reconnues. Dites que « Rayon » est la **catégorie**.", on: "map" },
    { say: "Toutes les colonnes ont un sens. Lancez la vérification.", on: "next", keys: "mod+enter" },
    { say: "Rien n'est encore écrit : 1 238 articles seront créés, 2 lignes ont une erreur, avec la raison. Importez.", on: "next", keys: "mod+enter" },
  ],
  end: { text: "Les 1 238 articles sont dans le catalogue. Corrigez les 2 lignes dans votre fichier et réimportez-le : rien ne sera créé en double.", to: "/products/import", label: "Importer mon fichier", right: "products.items.create", article: "importer-articles" },
  view: ({ n }) => {
    const step = n < 2 ? 0 : n < 4 ? 1 : n < 5 ? 2 : 3;
    return (
      <Screen nav="Produits" title="Importer des produits" back actions={<div className="flex items-center gap-1.5 text-[11.5px]">{STEPS.map((s, i) => <Fragment key={s}>{i > 0 && <span className="h-px w-4 bg-border-strong" />}<span className={cn("flex items-center gap-1.5", i === step ? "font-medium" : "text-fg-subtle")}><span className={cn("flex size-4 items-center justify-center rounded-full text-[10px]", i <= step ? "bg-accent text-accent-fg" : "bg-muted")}>{i + 1}</span>{s}</span></Fragment>)}</div>}>
        {step === 0 && (n === 0
          ? <Spot id="drop" block><div className="flex h-[190px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong bg-panel"><FileUp size={22} className="text-fg-subtle" /><span className="font-medium">Déposez un fichier .xlsx ou .csv</span><span className="text-fg-subtle">ou cliquez pour le choisir</span></div></Spot>
          : <Panel title={<span className="flex items-center gap-2"><FileSpreadsheet size={13} className="text-fg-subtle" />catalogue.xlsx · 1 240 ligne(s) de données</span>} flush><Table head={["Ref", "Libellé article", "PV TTC", "Rayon"]} rows={[["MART-500", "Marteau de menuisier 500 g", "24,500", "Outillage"], ["METRE-5M", "Mètre ruban 5 m", "9,900", "Outillage"], ["LED-9W", "Ampoule LED E27 9 W", "7,500", "Électricité"]]} /></Panel>)}
        {step === 1 && <Panel title="Correspondance des colonnes" flush><Table head={["Colonne du fichier", "Exemples", "Champ"]} widths={["170px", undefined, "210px"]} rows={HEAD.map(([a, b, c], i) => [<span className="font-medium">{a}</span>, <span className="text-fg-muted">{b}</span>, i === 3 ? <Spot id="map" block><Box value={n >= 3 ? "Catégorie" : "— Ignorer —"} picker /></Spot> : <Box value={c} picker />])} /></Panel>}
        {step >= 2 && <>
          <div className="grid grid-cols-3 gap-3">{[[step === 3 ? "Créés" : "À créer", "1 238", ""], ["Ignorées", "0", ""], ["En erreur", "2", "text-danger"]].map(([k, v, c]) => <Panel key={k}><div className="text-fg-muted">{k}</div><div className={cn("text-[20px] font-semibold tnum", c)}>{v}</div></Panel>)}</div>
          <Panel title="Erreurs" flush className="mt-3"><Table head={["Ligne", "Référence", "Raison"]} widths={["70px", "130px"]} rows={[["418", "VISS-18V", "Unité inconnue : « bt »"], ["902", "—", "Désignation manquante"]]} /></Panel>
        </>}
        <div className="mt-3 flex justify-end">{n > 0 && n < 5 && <Spot id="next"><Btn primary keys="mod+enter">{step === 2 ? "Importer" : "Continuer"}</Btn></Spot>}</div>
      </Screen>
    );
  },
};
