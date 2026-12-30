import { useState, type ReactNode } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { computeDocument, formatAmount, formatQty, formatRate, roundHalfUp, withholdingBase } from "@app/shared";
import { Button } from "@/components/ui/button";
import { AmountInput, Checkbox, Field, IntInput, RateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { LabId } from "./types";

// Small simulators: change a figure, see what follows. They calculate with the functions of the application.

function Lab({ title, lead, children, onReset }: { title: string; lead: string; children: ReactNode; onReset?: () => void }) {
  return (
    <section className="rounded-xl border border-border bg-panel shadow-soft" aria-label={`Simulateur : ${title}`}>
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div><h4 className="text-[13.5px] font-semibold tracking-[-0.01em]">{title}</h4><p className="mt-0.5 text-[12.5px] text-fg-muted">{lead}</p></div>
        {onReset && <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={onReset}>Recommencer</Button>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

const Line = ({ k, v, strong, tone, sub }: { k: ReactNode; v: ReactNode; strong?: boolean; tone?: string; sub?: ReactNode }) => (
  <div className={cn("flex items-baseline justify-between gap-4 py-[3px] text-[13px]", strong ? "font-semibold" : "text-fg-muted")}>
    <span>{k}{sub && <span className="ml-1.5 text-[11.5px] font-normal text-fg-subtle">{sub}</span>}</span>
    <span className={cn("tnum", tone)}>{v}</span>
  </div>
);

function PriceLab() {
  const [price, setPrice] = useState(100_000);
  const [qty, setQty] = useState(3);
  const [discount, setDiscount] = useState(0);
  const [tax, setTax] = useState(1900);
  const [fodec, setFodec] = useState(false);
  const [stamp, setStamp] = useState(true);
  const t = computeDocument([{ quantity: qty * 1000, unitPrice: price, discountBp: discount, taxBp: tax, fodec }], { stamp: stamp ? 1000 : 0 });
  return (
    <Lab title="Du prix au total à payer" lead="Changez une valeur : le total suit, comme dans un document.">
      <div className="grid gap-6 sm:grid-cols-[1fr_1.05fr]">
        <div className="grid grid-cols-2 content-start gap-3">
          <Field label="Prix unitaire HT"><AmountInput value={price} onValue={(n) => setPrice(Math.max(0, n ?? 0))} suffix="DT" /></Field>
          <Field label="Quantité"><IntInput value={qty} onValue={(n) => setQty(Math.max(0, n ?? 0))} /></Field>
          <Field label="Remise"><RateInput value={discount} onValue={(n) => setDiscount(Math.min(10_000, Math.max(0, n ?? 0)))} suffix="%" /></Field>
          <Field label="TVA"><Select value={tax} onChange={(e) => setTax(Number(e.target.value))}>{[1900, 1300, 700, 0].map((r) => <option key={r} value={r}>{formatRate(r)}</option>)}</Select></Field>
          <div className="col-span-2 flex flex-col gap-2 pt-1"><Checkbox checked={fodec} onChange={setFodec} label="Article soumis au FODEC" /><Checkbox checked={stamp} onChange={setStamp} label="C'est une facture (timbre fiscal)" /></div>
        </div>
        <div className="rounded-lg bg-subtle/60 px-4 py-3" aria-live="polite">
          <Line k="Prix × quantité" v={formatAmount(t.gross)} />
          {t.discount > 0 && <Line k="Remise" v={`−${formatAmount(t.discount)}`} />}
          <Line k="Total HT" v={formatAmount(t.net)} />
          {fodec && <Line k="FODEC" sub="1 % du HT" v={`+${formatAmount(t.fodec)}`} />}
          <Line k={`TVA ${formatRate(tax)}`} sub={`sur ${formatAmount(t.taxGroups[0].base)}`} v={`+${formatAmount(t.tax)}`} />
          {stamp && <Line k="Timbre fiscal" sub="une fois par facture" v="+1,000" />}
          <div className="mt-2 border-t border-border pt-2"><Line strong k="Net à payer TTC" v={`${formatAmount(t.total)} DT`} /></div>
        </div>
      </div>
      {fodec && <p className="mt-3 text-[12.5px] text-fg-muted">La FODEC s'ajoute <strong className="text-fg">avant</strong> la TVA : elle est donc taxée elle aussi.</p>}
    </Lab>
  );
}

const FLOW = [
  { id: "quote", label: "Devis", stock: "Rien ne bouge", money: "Le client ne doit rien", text: "Une proposition de prix. Elle n'engage ni le stock, ni le compte du client." },
  { id: "order", label: "Bon de commande", stock: "Réservé, mais encore là", money: "Le client ne doit rien", text: "Le client a dit oui. La marchandise est mise de côté : elle n'est plus disponible pour un autre." },
  { id: "delivery", label: "Bon de livraison", stock: "Sort du stock", money: "À facturer", text: "La marchandise part. Elle n'est pas encore facturée, mais elle compte déjà dans le plafond de crédit." },
  { id: "invoice", label: "Facture", stock: "Sort, si aucun BL ne l'a déjà fait", money: "Le client doit la somme", text: "Le montant entre dans le solde du client et dans la déclaration de TVA du mois." },
  { id: "credit", label: "Avoir", stock: "Revient, si vous le cochez", money: "Le client doit moins", text: "Annule tout ou partie d'une facture. Il part toujours de cette facture." },
] as const;
function FlowLab() {
  const [at, setAt] = useState(1);
  const s = FLOW[at];
  return (
    <Lab title="Ce que change chaque document" lead="Cliquez sur une étape. Les effets arrivent à la validation, jamais au brouillon.">
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Documents de vente">
        {FLOW.map((f, i) => (
          <span key={f.id} className="flex items-center gap-1.5">
            {i > 0 && <ArrowRight size={12} className="text-fg-subtle" />}
            <button type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)} className={cn("h-8 rounded-md border px-2.5 text-[12.5px] font-medium transition-colors", i === at ? "border-accent bg-accent text-accent-fg" : "border-border bg-panel text-fg-muted hover:border-border-strong hover:text-fg")}>{f.label}</button>
          </span>
        ))}
      </div>
      <div className="mt-4 rounded-lg bg-subtle/60 px-4 py-3" aria-live="polite">
        <p className="text-[13.5px] leading-relaxed">{s.text}</p>
        <div className="mt-3 grid grid-cols-2 gap-4 border-t border-border pt-3 text-[13px]"><div><div className="text-[11.5px] text-fg-subtle">Stock</div><div className="font-medium">{s.stock}</div></div><div><div className="text-[11.5px] text-fg-subtle">Compte du client</div><div className="font-medium">{s.money}</div></div></div>
      </div>
    </Lab>
  );
}

const STOCK_START = { hand: 20, ordered: 0, log: [] as string[] };
function StockLab() {
  const [s, setS] = useState(STOCK_START);
  const available = s.hand - s.ordered;
  const act = (label: string, hand: number, ordered: number) => setS((x) => ({ hand: x.hand + hand, ordered: x.ordered + ordered, log: [label, ...x.log].slice(0, 4) }));
  const actions: { label: string; run: () => void; off?: string }[] = [
    { label: "Un client commande 5", run: () => act("Commande de 5 validée : réservé +5", 0, 5) },
    { label: "Livrer une commande de 5", run: () => act("Livraison de 5 : en stock −5, réservé −5", -5, -5), off: s.ordered < 5 ? "Aucune commande à livrer" : s.hand < 5 ? "Pas assez de stock" : undefined },
    { label: "Vendre 3 au comptoir", run: () => act("Facture de 3 : en stock −3", -3, 0), off: s.hand < 3 ? "Pas assez de stock" : undefined },
    { label: "Recevoir 10", run: () => act("Réception de 10 : en stock +10", 10, 0) },
  ];
  const max = Math.max(30, s.hand, s.ordered);
  return (
    <Lab title="Jouez avec le stock" lead="Vingt pièces au départ. Regardez ce que chaque document fait bouger." onReset={() => setS(STOCK_START)}>
      <div className="flex flex-wrap gap-2">{actions.map((a) => <Button key={a.label} size="sm" onClick={a.run} disabled={!!a.off} title={a.off}>{a.label}</Button>)}</div>
      <div className="mt-4 flex flex-col gap-2.5" aria-live="polite">
        {([["En stock", s.hand, "bg-fg"], ["Réservé", s.ordered, "bg-fg-subtle"], ["Disponible", available, available < 0 ? "bg-danger" : "bg-ok"]] as const).map(([k, v, c]) => (
          <div key={k} className="grid grid-cols-[84px_1fr_36px] items-center gap-3 text-[13px]">
            <span className={cn(k === "Disponible" ? "font-semibold" : "text-fg-muted")}>{k}</span>
            <span className="h-3 overflow-hidden rounded-sm bg-muted"><span className={cn("block h-full rounded-sm transition-[width] duration-300 motion-reduce:transition-none", c)} style={{ width: `${(Math.max(0, Math.abs(v)) / max) * 100}%` }} /></span>
            <span className={cn("text-right font-semibold tnum", v < 0 && "text-danger")}>{v}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 min-h-[20px] text-[12.5px] text-fg-muted">
        {available < 0 ? "Vous avez promis plus que vous n'avez : il faut commander au fournisseur." : s.log[0] ?? "Essayez : une commande, puis sa livraison."}
      </p>
    </Lab>
  );
}

function CostLab() {
  const [held, setHeld] = useState(10);
  const [cost, setCost] = useState(20_000);
  const [qty, setQty] = useState(30);
  const [paid, setPaid] = useState(24_000);
  // as addCost in api/src/modules/stock/service.ts
  const avg = held + qty > 0 ? Math.round((held * cost + qty * paid) / (held + qty)) : 0;
  return (
    <Lab title="Le coût moyen après une réception" lead="Le nouveau coût tient compte de ce que vous aviez déjà, et à quel prix.">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Déjà en stock"><IntInput value={held} onValue={(n) => setHeld(Math.max(0, n ?? 0))} /></Field>
        <Field label="À un coût de"><AmountInput value={cost} onValue={(n) => setCost(Math.max(0, n ?? 0))} suffix="DT" /></Field>
        <Field label="Vous recevez"><IntInput value={qty} onValue={(n) => setQty(Math.max(0, n ?? 0))} /></Field>
        <Field label="Au prix de"><AmountInput value={paid} onValue={(n) => setPaid(Math.max(0, n ?? 0))} suffix="DT" /></Field>
      </div>
      <div className="mt-4 rounded-lg bg-subtle/60 px-4 py-3" aria-live="polite">
        <Line k={`${formatQty(held * 1000)} × ${formatAmount(cost)}`} v={formatAmount(held * cost)} />
        <Line k={`${formatQty(qty * 1000)} × ${formatAmount(paid)}`} v={`+${formatAmount(qty * paid)}`} />
        <Line k="Divisé par le total en stock" v={`÷ ${formatQty((held + qty) * 1000)}`} />
        <div className="mt-2 border-t border-border pt-2"><Line strong k="Nouveau coût moyen" v={`${formatAmount(avg)} DT`} /></div>
      </div>
      <p className="mt-3 text-[12.5px] text-fg-muted">Vendre en dessous de ce coût, c'est vendre à perte : l'application vous prévient.</p>
    </Lab>
  );
}

const THRESHOLD = 1_000_000;
function WithholdingLab() {
  const [value, setValue] = useState(1_191_000);
  const [bp, setBp] = useState(100);
  const [withStamp, setWithStamp] = useState(true);
  const base = withholdingBase(value, [{ id: 1, stamp: 1000 }], { 1: value }, withStamp);
  const due = base >= THRESHOLD;
  const kept = due ? roundHalfUp((base * bp) / 10_000) : 0;
  return (
    <Lab title="Combien verser au fournisseur ?" lead="La facture est réglée par deux morceaux : ce que vous versez, et ce que vous retenez.">
      <div className="grid gap-6 sm:grid-cols-[1fr_1.15fr]">
        <div className="flex flex-col gap-3">
          <Field label="Facture à régler, TTC"><AmountInput value={value} onValue={(n) => setValue(Math.max(0, n ?? 0))} suffix="DT" /></Field>
          <Field label="Taux de retenue"><RateInput value={bp} onValue={(n) => setBp(Math.min(10_000, Math.max(0, n ?? 0)))} suffix="%" /></Field>
          <Checkbox checked={withStamp} onChange={setWithStamp} label="Compter le timbre dans la base" hint="Réglage de votre société" />
        </div>
        <div className="rounded-lg bg-subtle/60 px-4 py-3" aria-live="polite">
          <Line k="Base de la retenue" v={formatAmount(base)} />
          <Line k={`Retenue ${formatRate(bp)}`} sub="pour l'État" v={due ? `−${formatAmount(kept)}` : "aucune"} />
          <div className="mt-2 border-t border-border pt-2"><Line strong k="Vous versez" v={`${formatAmount(value - kept)} DT`} /></div>
          <p className="mt-2 text-[12.5px] text-fg-muted">{due ? `Vous reversez ${formatAmount(kept)} DT avec la déclaration du mois, et donnez un certificat au fournisseur.` : "Sous 1 000 DT, l'application ne propose pas de retenue. Ce seuil se règle dans les paramètres."}</p>
        </div>
      </div>
    </Lab>
  );
}

function VatLab() {
  const [sales, setSales] = useState(10_000_000);
  const [purchases, setPurchases] = useState(6_000_000);
  const [credit, setCredit] = useState(0);
  const out = roundHalfUp(sales * 0.19);
  const back = roundHalfUp(purchases * 0.19);
  const balance = out - back - credit;
  return (
    <Lab title="TVA à payer, ou crédit ?" lead="Vous versez la différence entre la TVA de vos ventes et celle de vos achats. Exemple à 19 %.">
      <div className="grid gap-6 sm:grid-cols-[1fr_1.15fr]">
        <div className="flex flex-col gap-3">
          <Field label="Ventes du mois HT"><AmountInput value={sales} onValue={(n) => setSales(Math.max(0, n ?? 0))} suffix="DT" /></Field>
          <Field label="Achats du mois HT"><AmountInput value={purchases} onValue={(n) => setPurchases(Math.max(0, n ?? 0))} suffix="DT" /></Field>
          <Field label="Crédit du mois précédent"><AmountInput value={credit} onValue={(n) => setCredit(Math.max(0, n ?? 0))} suffix="DT" /></Field>
        </div>
        <div className="rounded-lg bg-subtle/60 px-4 py-3" aria-live="polite">
          <Line k="TVA facturée aux clients" v={formatAmount(out)} />
          <Line k="TVA payée aux fournisseurs" v={`−${formatAmount(back)}`} />
          {credit > 0 && <Line k="Crédit reporté" v={`−${formatAmount(credit)}`} />}
          <div className="mt-2 border-t border-border pt-2"><Line strong k={balance >= 0 ? "TVA à payer" : "Crédit de TVA"} v={`${formatAmount(Math.abs(balance))} DT`} tone={balance < 0 ? "text-ok" : undefined} /></div>
          <p className="mt-2 text-[12.5px] text-fg-muted">{balance >= 0 ? "Une facture fournisseur oubliée vous ferait payer plus que nécessaire." : "Rien à payer pour la TVA : ce crédit passe au mois suivant. Il ne réduit pas les autres impôts."}</p>
        </div>
      </div>
    </Lab>
  );
}

export const LABS: Record<LabId, { title: string; summary: string; article: string; Component: () => ReactNode }> = {
  prix: { title: "Du prix au total à payer", summary: "Remise, FODEC, TVA et timbre", article: "prix-et-remises", Component: PriceLab },
  parcours: { title: "Ce que change chaque document", summary: "Du devis à l'avoir : stock et compte client", article: "devis-commande-livraison", Component: FlowLab },
  stock: { title: "Jouez avec le stock", summary: "En stock, réservé, disponible", article: "comprendre-stock", Component: StockLab },
  cmp: { title: "Le coût moyen", summary: "Ce qu'une réception change à votre coût", article: "receptionner", Component: CostLab },
  retenue: { title: "Retenue à la source", summary: "Ce que vous versez, ce que vous retenez", article: "retenue-source", Component: WithholdingLab },
  tva: { title: "TVA à payer ou crédit", summary: "Ventes, achats et report", article: "declaration-mensuelle", Component: VatLab },
};
