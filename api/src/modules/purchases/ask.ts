import { PURCHASE_LABELS, PURCHASE_TYPES, type AskFact, type PurchaseType, type Question, type StoryPart } from "@app/shared";
import { isClosed } from "../../core/services";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { agree, asked, documentTitle, dt, during, lastFacts, lastOf, lifeEvents, many, periodOr, periodTag } from "../../lib/ask";
import { frDate } from "../../lib/http";
import { awaitedOrders, uninvoicedReceipts } from "./radar";
import { loadPurchase, purchasePostingDate } from "./service";

const label = (type: string) => PURCHASE_LABELS[type as PurchaseType].one;
const LAST: [RegExp, PurchaseType][] = [[/^factures?$/, "invoice"], [/^commandes?$/, "order"], [/^(receptions?|livraisons?)$/, "receipt"], [/^avoirs?$/, "credit_note"]];

/* ───────────────────────────── questions ───────────────────────────── */

interface Named { id: number; type: PurchaseType; number: string | null; reference: string | null; status: string; date: string; total: number; name: string }

/** Our number, or the number the supplier wrote on his paper. */
function namedDocuments(question: Question, how: boolean): Named[] {
  const rows = raw().all<Named>(
    `select d.id, d.type, d.number, lower(d.supplier_reference) as reference, d.status, d.date, d.total, f.name from purchase_documents d join suppliers f on f.id = d.supplier_id
     where d.number in (select value from json_each(?)) or (length(d.supplier_reference) >= 4 and instr(?, lower(d.supplier_reference)) > 0) order by d.id desc`, JSON.stringify(question.documents), question.plain);
  return rows.filter((d) => {
    if (d.number && question.documents.includes(d.number)) return true;
    if (how || !d.reference || !/\d/.test(d.reference)) return false;
    // digits alone may be anything, unless they are said to be the number of a paper
    const said = d.reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`${/^\d+$/.test(d.reference) ? "\\b(?:facture|bl|bon|avoir|reference|ref|numero|n°) ?(?:n° ?|numero )?" : "(?:^|[^a-z0-9])"}${said}(?![a-z0-9])`).test(question.plain);
  });
}

export function purchasesFacts(sees: (t: PurchaseType) => boolean, today: string, question: Question): AskFact[] {
  const q = asked(question);
  const s = q.plain;
  const named = namedDocuments(question, q.how).filter((d) => sees(d.type)).slice(0, 4);
  if (named.length || q.how) {
    return named.map((d) => ({
      id: `purchases.document.${d.id}`, score: 1, title: `${documentTitle(d, label(d.type))} : ${dt(d.total)}, ${d.name}`, url: `/purchases/${d.id}`,
      detail: `Du ${frDate(d.date)}${d.reference ? `, numéro du fournisseur : ${d.reference.toUpperCase()}` : ""}.${d.status === "cancelled" ? ` ${agree("Annulé", label(d.type))}.` : ""}`, tone: d.status === "cancelled" ? "warn" : undefined,
    }));
  }

  const out: AskFact[] = [];
  if (sees("invoice") && /\b(achats?|achete[es]*)\b/.test(s) && !q.has("client") && !q.rest("achat achete facture fournisseur ht fait").length) {
    const p = periodOr(question, "ce mois", today);
    const r = raw().get<{ net: number; n: number }>(
      `select coalesce(sum(case when type = 'credit_note' then -net else net end), 0) as net, count(case when type = 'invoice' then 1 end) as n
       from purchase_documents where type in ('invoice', 'credit_note') and status = 'validated' and date between ? and ?`, p.from, p.to)!;
    out.push({ id: "purchases.bought", score: question.period || /\bcombien\b/.test(s) ? 0.95 : 0.6, title: r.n || r.net ? `Vous avez acheté pour ${dt(r.net)} HT ${during(p)}` : `Aucun achat facturé ${during(p)}`, detail: r.n ? `${many(r.n, "facture fournisseur validée", "factures fournisseurs validées")}, avoirs déduits.` : undefined, url: `/purchases/t/factures?${periodTag(p)}` });
  }
  if (sees("order") && !q.has("client") && /\b(commandes?|marchandise)\b/.test(s) && /\b(attente|attendues?|cours|recevoir|recues?|ouvertes?)\b/.test(s) && !q.rest("commande fournisseur marchandise attente attendue recevoir recue ouverte non").length) {
    const rows = awaitedOrders();
    const late = rows.filter((o) => o.dueDate && o.dueDate < today).length;
    out.push({
      id: "purchases.awaited", score: 0.9, title: rows.length ? `Vous attendez ${many(rows.length, "commande fournisseur", "commandes fournisseurs")}, pour ${dt(rows.reduce((n, o) => n + o.amount, 0))} HT` : "Aucune commande fournisseur en attente", detail: late ? `Dont ${late} en retard.` : undefined, tone: late ? "warn" : undefined,
      items: rows.slice(0, 5).map((o) => ({ label: `${o.name} · ${o.number}`, note: o.dueDate ? `prévue le ${frDate(o.dueDate)}` : undefined, amount: o.amount, url: `/purchases/${o.id}` })), url: "/purchases/t/commandes",
    });
  }
  const last = lastOf(q, LAST);
  if (last && sees(last) && !q.has("client")) {
    // only the names that the lists show to this user
    const known = raw().all<{ id: number; name: string; also: string }>("select id, name, code as also from suppliers where id in (select supplier_id from purchase_documents where type in (select value from json_each(?)))", JSON.stringify(PURCHASE_TYPES.filter(sees)));
    out.push(...lastFacts("purchases.last", q.rest("facture commande reception livraison avoir bon fournisseur"), known, label(last), "/purchases",
      (id) => raw().get("select id, number, date, total from purchase_documents where type = ? and supplier_id = ? and status = 'validated' order by date desc, id desc limit 1", last, id)));
  }
  return out;
}

/* ───────────────────────────── story ───────────────────────────── */

const DRAFT: Record<PurchaseType, { text: string; article: string }> = {
  order: { text: "Valider lui donne son numéro : elle est alors prête à envoyer au fournisseur.", article: "commander-fournisseur" },
  receipt: { text: "Validez-le quand la marchandise est contrôlée. La facture du fournisseur vient ensuite.", article: "receptionner" },
  invoice: { text: "Valider l'enregistre pour de bon : elle compte alors dans vos achats.", article: "facture-fournisseur" },
  credit_note: { text: "Valider l'enregistre pour de bon : il diminue alors vos achats.", article: "avoir-fournisseur" },
};

export function purchasesStory(sees: (t: PurchaseType) => boolean, mayCancel: boolean, today: string, id: number): (StoryPart & { title: string }) | null {
  const d = loadPurchase(id);
  if (!d || !sees(d.type)) return null;
  const own = label(d.type);
  const out: StoryPart & { title: string } = { title: documentTitle(d, own, d.supplier?.name), events: lifeEvents(d, "/purchases", label, (t) => sees(t as PurchaseType)), state: [], next: [] };
  const { state, next } = out;
  if (d.status === "draft") {
    state.push({ text: "C'est un brouillon : il n'a encore aucun effet." });
    if (isClosed(purchasePostingDate(d, db))) next.push({ text: "Son mois est clôturé : gardez la date du document et indiquez le jour où vous l'avez reçu, avant de valider.", url: `/purchases/${id}`, article: "periode-cloturee" });
    next.push({ ...DRAFT[d.type], url: `/purchases/${id}` });
    return out;
  }
  if (d.status === "cancelled") {
    state.push({ text: `${agree("Annulé", own)} : ${agree("x", own) === "xe" ? "elle" : "il"} ne compte plus nulle part.`, tone: "warn" });
    return out;
  }
  if (d.receivedOn && d.receivedOn > d.date) out.events.push({ date: d.receivedOn, text: "Reçue du fournisseur" });

  if (d.type === "order") {
    const open = d.closedAt ? undefined : awaitedOrders().find((o) => o.id === id);
    const late = !!open && !!d.dueDate && d.dueDate < today;
    if (open && d.dueDate) out.events.push({ date: d.dueDate, text: late ? "La livraison était prévue ce jour" : "Livraison prévue", expected: !late, tone: late ? "warn" : undefined });
    state.push(d.closedAt ? { text: "Elle est soldée : le reste ne viendra pas." } : open ? { text: `Il reste ${dt(open.amount)} HT à recevoir.`, tone: late ? "warn" : undefined } : { text: "Tout est reçu.", tone: "ok" });
    if (open) next.push({ text: late ? "Relancez le fournisseur. À l'arrivée, faites la réception, même d'une partie. Si le reste ne viendra pas, soldez la commande." : "À l'arrivée de la marchandise, faites la réception, même d'une partie.", url: `/purchases/${id}`, article: "receptionner" });
  }
  if (d.type === "receipt" && !d.sources.some((x) => x.type === "invoice")) {
    const open = uninvoicedReceipts("9999").find((x) => x.id === id);
    state.push(open ? { text: `Il reste ${dt(open.amount)} que le fournisseur n'a pas facturés.` } : { text: "Tout est facturé par le fournisseur.", tone: "ok" });
    if (open) next.push({ text: "Quand la facture arrive, faites-la à partir de cette réception. Si elle tarde, réclamez-la : sans elle, la TVA n'est pas déductible.", url: `/purchases/${id}`, article: "facture-fournisseur" });
  }

  const invoice = d.type === "invoice";
  const closed = isClosed(purchasePostingDate(d, db));
  if (d.type === "order" && closed) return out;
  if (closed) {
    next.push(invoice
      ? { text: "Cette facture ne peut plus être annulée : son mois est clôturé. Si elle est fausse, demandez un avoir au fournisseur et enregistrez-le à la date d'aujourd'hui.", url: `/purchases/${id}`, article: "avoir-fournisseur" }
      : { text: "Ce document ne peut plus être annulé : son mois est clôturé.", article: "periode-cloturee" });
  } else if (d.derived.some((x) => x.status !== "cancelled")) {
    next.push({ text: `${invoice ? "Cette facture ne peut pas être annulée" : "Ce document ne peut pas être annulé"} tant qu'un document fait à partir ${invoice ? "d'elle" : "de lui"} existe.` });
  } else if (invoice && mayCancel) {
    next.push({ text: "Une erreur de saisie ? Annulez-la, puis refaites-la. Si c'est le fournisseur qui s'est trompé, enregistrez son avoir.", url: `/purchases/${id}`, article: "avoir-fournisseur" });
  }
  return out;
}
