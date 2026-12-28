import { formatAmount, formatQty } from "@app/shared";
import { Printer, Shuffle } from "lucide-react";
import { Badge, Box, Btn, Lines, Menu, Modal, Options, Panel, Screen, SearchLine, Table, Tick, Toast, Totals, totalsOf, type MockLine } from "./kit";
import { Spot, type Demo } from "./player";

const CIMENT: MockLine = { sku: "CIM-CPA", name: "Ciment CPA 42,5 — sac 50 kg", qty: 3, unit: "sac", price: 16_807 };
const PEINTURE: MockLine = { sku: "PEINT-BL", name: "Peinture blanche 10 L", qty: 2, unit: "pc", price: 58_000 };
const STAMP = 1000;
const CLIENT = "Entreprise Ben Salah BTP";

const Client = ({ name = CLIENT, code = "C0001" }: { name?: string; code?: string }) => (
  <Panel title="Client" className="flex-1">
    <Box value={name} picker />
    <div className="mt-2 flex gap-6 text-[11px] text-fg-muted"><span>Code : <span className="font-mono text-fg">{code}</span></span><span>MF : <span className="font-mono text-fg">0000001/A/M/000</span></span></div>
  </Panel>
);
const DocDate = ({ label, value }: { label: string; value: string }) => (
  <Panel title="Document" className="w-[270px]"><div className="grid grid-cols-2 gap-2"><Box label="Date" value="28/12/2026" /><Box label={label} value={value} /></div></Panel>
);

export const facture: Demo = {
  id: "facture",
  title: "Facturer et encaisser un client",
  summary: "Un client prend trois sacs de ciment et paie en espèces.",
  steps: [
    { say: "Vous êtes dans la liste des factures. Cliquez sur {{Nouvelle facture}}.", on: "new", keys: "n" },
    { say: "Tapez le début du nom du client.", on: "client", type: "ben sal" },
    { say: "Choisissez-le dans la liste.", on: "pick-client", keys: "enter" },
    { say: "Ajoutez l'article. `3*cim` veut dire : 3 fois l'article « cim… ».", on: "line", type: "3*cim" },
    { say: "Le bon article est en premier. Validez votre choix.", on: "pick-line", keys: "enter" },
    { say: "Le total est prêt, timbre compris. Enregistrez : c'est encore un brouillon.", on: "save", keys: "mod+s" },
    { say: "Tout est juste ? Demandez la validation.", on: "validate", keys: "mod+shift+enter" },
    { say: "L'application rappelle que c'est définitif. Confirmez.", on: "confirm", keys: "enter" },
    { say: "La facture a son numéro, et le ciment est sorti du stock. Encaissez maintenant.", on: "pay", keys: "e" },
    { say: "Client, montant et facture sont déjà remplis. Il paie en espèces : enregistrez.", on: "save-pay", keys: "mod+s" },
  ],
  end: { text: "La facture est validée et réglée. Dans la vraie vie, comptez moins d'une minute.", to: "/sales/new/factures", label: "Faire une vraie facture", right: "sales.invoice.edit", tour: "facture", article: "vendre-au-comptoir" },
  view: ({ n, typed }) => {
    const lines = n >= 5 ? [CIMENT] : [];
    const total = totalsOf([CIMENT], STAMP).total;
    if (n === 0) {
      return (
        <Screen nav="Factures" title="Factures" actions={<Spot id="new"><Btn primary keys="n">Nouvelle facture</Btn></Spot>}>
          <Panel flush>
            <Table head={["Numéro", "Client", "Date", "État", "Total TTC"]} rows={[
              ["FA26-00374", "Ali Trabelsi", "26/12/2026", <Badge tone="ok">Réglé</Badge>, "9,200"],
              ["FA26-00373", "Hôtel La Corniche", "26/12/2026", <Badge tone="warn">Partiel</Badge>, "1 845,300"],
              ["FA26-00372", "Plomberie Moderne", "24/12/2026", <Badge>Non réglé</Badge>, "640,000"],
            ]} />
          </Panel>
        </Screen>
      );
    }
    if (n === 9) {
      return (
        <Screen nav="Encaissements" title="Encaissement" back actions={<Spot id="save-pay"><Btn primary keys="mod+s">Enregistrer</Btn></Spot>}>
          <div className="flex gap-3">
            <Panel title="Client" className="flex-1"><Box value={CLIENT} picker /></Panel>
            <Panel title="Règlement" className="w-[340px]">
              <div className="grid grid-cols-2 gap-2"><Box label="Montant" value={`${formatAmount(total)} DT`} right /><Box label="Date" value="28/12/2026" /></div>
              <div className="mt-2 flex gap-1 rounded-md bg-muted p-0.5 text-[11px] text-fg-muted">{["Espèces", "Chèque", "Traite", "Virement"].map((m, i) => <span key={m} className={i ? "px-2 py-1" : "rounded bg-panel px-2 py-1 font-medium text-fg shadow-soft"}>{m}</span>)}</div>
            </Panel>
          </div>
          <Panel title="Lettrage — documents réglés" className="mt-3" flush>
            <Table head={["Numéro", "Échéance", "Reste", "Montant"]} rows={[["FA26-00375", "28/12/2026", formatAmount(total), formatAmount(total)]]} />
          </Panel>
        </Screen>
      );
    }
    const done = n >= 8;
    return (
      <Screen
        nav="Factures" title="Facture" back number={done ? "FA26-00375" : undefined} status={n >= 6 ? (done ? "validated" : "draft") : undefined}
        actions={done ? <><Btn icon={<Printer size={12} />}>Imprimer</Btn><Btn icon={<Shuffle size={12} />} keys="t">Transformer en…</Btn></> : (
          <>
            <Spot id="save"><Btn primary={n < 6} keys="mod+s">Enregistrer</Btn></Spot>
            {n >= 6 && <Spot id="validate"><Btn primary>Valider</Btn></Spot>}
          </>
        )}
        over={
          <>
            {n === 7 && <Modal title="Valider la facture ?" footer={<><Btn>Annuler</Btn><Spot id="confirm"><Btn primary keys="enter">Valider</Btn></Spot></>}>Un numéro définitif lui sera attribué et le document ne pourra plus être modifié.</Modal>}
            {n === 6 && <Toast>Brouillon enregistré</Toast>}
            {n >= 10 && <Toast>Encaissement enregistré</Toast>}
          </>
        }
      >
        <div className="flex gap-3">
          {n < 3 ? (
            <Panel title="Client" className="relative flex-1">
              <Spot id="client" block><Box value={typed(1)} caret placeholder="Rechercher un client (nom, code, ville, matricule…)" picker /></Spot>
              {n === 2 && <Options className="left-3 right-3 top-[74px]" items={[{ a: "C0001", b: CLIENT, c: "Sousse", spot: "pick-client" }]} />}
              <div className="mt-2 h-[17px]" />
            </Panel>
          ) : <Client />}
          <DocDate label="Échéance" value="28/12/2026" />
        </div>
        <div className="relative mt-3">
          <Lines lines={lines}>{!done && <Spot id="line" block><SearchLine value={n < 5 ? typed(3) : ""} caret={n === 3 || n === 4} /></Spot>}</Lines>
          {n === 4 && <Options className="left-1.5 right-1.5 top-[78px]" items={[{ a: "CIM-CPA", b: CIMENT.name, c: "133 disponibles · 16,807", spot: "pick-line" }, { a: "CIM-BLANC", b: "Ciment blanc — sac 25 kg", c: "40 disponibles · 21,500" }]} />}
        </div>
        <div className="mt-3 flex justify-between gap-3">
          {done ? (
            <Panel flush className="flex-1 self-start">
              <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[12px] font-semibold">Règlements <Badge tone={n >= 10 ? "ok" : "neutral"}>{n >= 10 ? "Réglé" : "Non réglé"}</Badge><span className="ml-auto" />{n < 10 && <Spot id="pay"><Btn keys="e">Encaisser</Btn></Spot>}</div>
              <div className="flex justify-between px-3 py-2 text-fg-muted">{n >= 10 ? <><span>RC26-00431 · Espèces</span><span className="tnum text-fg">{formatAmount(total)}</span></> : <span>Aucun règlement.</span>}</div>
            </Panel>
          ) : <div className="flex-1" />}
          <Totals lines={lines} stamp={STAMP} />
        </div>
      </Screen>
    );
  },
};

const ORDERED: MockLine = { ...CIMENT, qty: 10 };
export const livraison: Demo = {
  id: "livraison",
  title: "Livrer une partie d'une commande",
  summary: "Le client a commandé dix sacs, mais six seulement partent aujourd'hui.",
  steps: [
    { say: "La commande est validée : dix sacs sont réservés. Cliquez sur {{Transformer en…}}.", on: "transform", keys: "t" },
    { say: "Choisissez {{Bon de livraison}}.", on: "to-bl" },
    { say: "Les dix sacs sont proposés. Tapez ce qui part vraiment : 6.", on: "qty", type: "6" },
    { say: "Enregistrez le brouillon.", on: "save", keys: "mod+s" },
    { say: "Validez : c'est à ce moment que la marchandise sort du stock.", on: "validate", keys: "mod+shift+enter" },
    { say: "Confirmez.", on: "confirm", keys: "enter" },
    { say: "Le bon est numéroté. Revenez à la commande par le lien {{Origine}}.", on: "source" },
  ],
  end: { text: "Six sacs livrés, quatre encore réservés. La prochaine livraison ne proposera que ces **quatre**.", to: "/sales/t/commandes", label: "Voir mes commandes", right: "sales.delivery.edit", article: "devis-commande-livraison" },
  view: ({ n, typed }) => {
    if (n < 2 || n >= 7) {
      const after = n >= 7;
      return (
        <Screen nav="Bons de commande" title="Bon de commande" number="BC26-00120" status="validated" back
          actions={<><Btn icon={<Printer size={12} />}>Imprimer</Btn><Spot id="transform"><Btn icon={<Shuffle size={12} />} keys="t">Transformer en…</Btn></Spot></>}
          over={n === 1 && <Menu className="right-4 top-[44px]" items={[{ label: "Bon de livraison", spot: "to-bl" }, { label: "Facture" }]} />}>
          {after && <div className="mb-3 text-[11.5px] text-fg-muted">Transformé en : <Chip>Bon de livraison BL26-00098</Chip></div>}
          <div className="flex gap-3"><Client /><DocDate label="Livraison prévue" value="30/12/2026" /></div>
          <div className="mt-3"><Lines lines={[{ ...ORDERED, note: after ? "6 en bon de livraison" : undefined }]} /></div>
          <div className="mt-3 flex justify-end"><Totals lines={[ORDERED]} label="Total TTC" /></div>
        </Screen>
      );
    }
    const qty = n > 2 ? 6 : 10;
    const line = { ...CIMENT, qty };
    const done = n >= 6;
    return (
      <Screen nav="Bons de livraison" title="Bon de livraison" number={done ? "BL26-00098" : undefined} status={done ? "validated" : "draft"} back
        actions={done ? <Btn icon={<Printer size={12} />}>Imprimer</Btn> : <><Spot id="save"><Btn keys="mod+s">Enregistrer</Btn></Spot><Spot id="validate"><Btn primary>Valider</Btn></Spot></>}
        over={<>
          {n === 5 && <Modal title="Valider le bon de livraison ?" footer={<><Btn>Annuler</Btn><Spot id="confirm"><Btn primary keys="enter">Valider</Btn></Spot></>}>Un numéro définitif lui sera attribué et le document ne pourra plus être modifié.</Modal>}
          {n === 4 && <Toast>Enregistré</Toast>}
        </>}>
        <div className="mb-3 text-[11.5px] text-fg-muted">Origine : <Spot id="source"><Chip>Bon de commande BC26-00120</Chip></Spot></div>
        <div className="flex gap-3"><Client /><Panel title="Document" className="w-[270px]"><Box label="Date" value="28/12/2026" /></Panel></div>
        <div className="mt-3"><Lines lines={[line]} qty={() => done ? <>{formatQty(qty * 1000)} sac</> : <Spot id="qty" block><Box value={n === 2 && typed(2) ? typed(2) : String(qty)} right caret={n === 2} /></Spot>} /></div>
        <div className="mt-3 flex justify-end"><Totals lines={[line]} label="Total TTC" /></div>
      </Screen>
    );
  },
};

const Chip = ({ children }: { children: React.ReactNode }) => <span className="inline-flex h-6 items-center rounded-md border border-border bg-panel px-2 text-[11.5px] text-fg">{children}</span>;

export const avoir: Demo = {
  id: "avoir",
  title: "Reprendre un article vendu",
  summary: "Le client rend un des deux pots de peinture, déjà facturés.",
  steps: [
    { say: "Ouvrez la facture d'origine, puis {{Transformer en…}}.", on: "transform", keys: "t" },
    { say: "Choisissez {{Avoir}}.", on: "to-av" },
    { say: "Les deux pots sont proposés. Un seul est rendu : tapez 1.", on: "qty", type: "1" },
    { say: "Le pot revient en rayon : laissez {{Retour en stock}} coché, et enregistrez.", on: "save", keys: "mod+s" },
    { say: "Validez l'avoir.", on: "validate", keys: "mod+shift+enter" },
    { say: "Confirmez.", on: "confirm", keys: "enter" },
  ],
  end: { text: "Le pot est revenu en stock, et ce que le client doit sur sa facture a baissé d'autant.", to: "/sales/t/factures", label: "Choisir une facture", right: "sales.credit_note.edit", article: "faire-avoir" },
  view: ({ n, typed }) => {
    if (n < 2) {
      return (
        <Screen nav="Factures" title="Facture" number="FA26-00360" status="validated" back
          actions={<><Btn icon={<Printer size={12} />}>Imprimer</Btn><Spot id="transform"><Btn icon={<Shuffle size={12} />} keys="t">Transformer en…</Btn></Spot></>}
          over={n === 1 && <Menu className="right-4 top-[44px]" items={[{ label: "Avoir", spot: "to-av" }, { label: "Bon de livraison" }]} />}>
          <div className="flex gap-3"><Client name="Peinture & Déco Mahdia" code="C0005" /><DocDate label="Échéance" value="20/01/2027" /></div>
          <div className="mt-3"><Lines lines={[PEINTURE]} /></div>
          <div className="mt-3 flex justify-end"><Totals lines={[PEINTURE]} stamp={STAMP} /></div>
        </Screen>
      );
    }
    const qty = n > 2 ? 1 : 2;
    const line = { ...PEINTURE, qty };
    const done = n >= 6;
    return (
      <Screen nav="Avoirs" title="Avoir" number={done ? "AV26-00012" : undefined} status={done ? "validated" : "draft"} back
        actions={done ? <Btn icon={<Printer size={12} />}>Imprimer</Btn> : <><Spot id="save"><Btn keys="mod+s">Enregistrer</Btn></Spot><Spot id="validate"><Btn primary>Valider</Btn></Spot></>}
        over={<>
          {n === 5 && <Modal title="Valider l'avoir ?" footer={<><Btn>Annuler</Btn><Spot id="confirm"><Btn primary keys="enter">Valider</Btn></Spot></>}>Un numéro définitif lui sera attribué et le document ne pourra plus être modifié.</Modal>}
          {n === 4 && <Toast>Enregistré</Toast>}
        </>}>
        <div className="mb-3 text-[11.5px] text-fg-muted">Origine : <Chip>Facture FA26-00360</Chip></div>
        <div className="flex gap-3"><Client name="Peinture & Déco Mahdia" code="C0005" /><Panel title="Document" className="w-[270px]"><div className="flex flex-col gap-2.5"><Box label="Date" value="28/12/2026" /><Tick on>Retour en stock</Tick></div></Panel></div>
        <div className="mt-3"><Lines lines={[line]} qty={() => done ? <>{formatQty(qty * 1000)} pc</> : <Spot id="qty" block><Box value={n === 2 && typed(2) ? typed(2) : String(qty)} right caret={n === 2} /></Spot>} /></div>
        <div className="mt-3 flex justify-end"><Totals lines={[line]} label="Total TTC" /></div>
      </Screen>
    );
  },
};
