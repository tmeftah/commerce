import { backMonths, DOCUMENT_LABELS, DOCUMENT_TYPES, type AskFact, type DocumentType, type Question, type StoryPart } from "@app/shared";
import { isClosed } from "../../core/services";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { agree, asked, documentTitle, dt, during, lastFacts, lastOf, lifeEvents, many, periodOr, periodTag } from "../../lib/ask";
import { frDate } from "../../lib/http";
import { runHook } from "../hooks";
import { invoicesOf, openOrders, openQuotes, turnover, uninvoicedDeliveries } from "./figures";
import { loadDocument } from "./service";

const label = (type: string) => DOCUMENT_LABELS[type as DocumentType].one;
const sum = (rows: { amount: number }[]) => rows.reduce((n, r) => n + r.amount, 0);
const items = (rows: { id: number; number: string; name: string; amount: number }[]) => rows.slice(0, 5).map((d) => ({ label: `${d.name} · ${d.number}`, amount: d.amount, url: `/sales/${d.id}` }));

/* ───────────────────────────── questions ───────────────────────────── */

const LAST: [RegExp, DocumentType][] = [[/^factures?$/, "invoice"], [/^devis$/, "quote"], [/^commandes?$/, "order"], [/^(livraisons?|bl)$/, "delivery"], [/^avoirs?$/, "credit_note"]];

export function salesFacts(sees: (t: DocumentType) => boolean, today: string, question: Question): AskFact[] {
  const q = asked(question);
  const s = q.plain;
  const named = raw().all<{ id: number; type: DocumentType; number: string; status: string; date: string; total: number; name: string }>(
    `select d.id, d.type, d.number, d.status, d.date, d.total, c.name from sales_documents d join customers c on c.id = d.customer_id
     where d.number in (select value from json_each(?))`, JSON.stringify(question.documents)).filter((d) => sees(d.type));
  if (named.length || q.how) {
    return named.map((d) => ({
      id: `sales.document.${d.id}`, score: 1, title: `${label(d.type)} ${d.number} : ${dt(d.total)}, ${d.name}`, url: `/sales/${d.id}`,
      detail: `Du ${frDate(d.date)}.${d.status === "cancelled" ? ` ${agree("Annulé", label(d.type))}.` : ""}`, tone: d.status === "cancelled" ? "warn" : undefined,
    }));
  }

  const out: AskFact[] = [];
  const invoices = sees("invoice");
  if (invoices && /\b(ventes?|vendus?|chiffre d'affaires?|ca)\b/.test(s) && !q.rest("vente vendu ca chiffre affaire realise fait ht").length) {
    const p = periodOr(question, "ce mois", today);
    const before = periodOr({ ...question, period: null }, "mois dernier", today);
    const net = turnover(p.from, p.to);
    const n = raw().get<{ n: number }>("select count(*) as n from sales_documents where type = 'invoice' and status = 'validated' and date between ? and ?", p.from, p.to)!.n;
    out.push({ id: "sales.turnover", score: question.period || /\b(combien|chiffre)\b/.test(s) ? 0.95 : 0.6, title: n || net ? `Vous avez vendu pour ${dt(net)} HT ${during(p)}` : `Aucune vente facturée ${during(p)}`, detail: n ? `${many(n, "facture validée", "factures validées")}, avoirs déduits.` : undefined,
      items: question.period ? undefined : [{ label: `${during(before)[0].toUpperCase()}${during(before).slice(1)}`, amount: turnover(before.from, before.to), url: `/sales/t/factures?${periodTag(before)}` }], url: `/sales/t/factures?${periodTag(p)}` });
  }
  if (invoices && /\b(meilleurs?|gros|top|principa(l|ux)|fideles?)\b/.test(s) && q.has("client") && !q.rest("meilleur gros top principal principaux fidele plus client achete bon").length) {
    const p = question.period ?? { from: backMonths(today, 12), to: today, label: "" };
    const rows = raw().all<{ id: number; name: string; amount: number }>(
      `select c.id, c.name, sum(case when d.type = 'credit_note' then -d.net else d.net end) as amount from sales_documents d join customers c on c.id = d.customer_id
       where d.type in ('invoice', 'credit_note') and d.status = 'validated' and d.date between ? and ? group by c.id having amount > 0 order by amount desc limit 5`, p.from, p.to);
    const when = question.period ? during(p) : "sur 12 mois";
    out.push({ id: "sales.best", score: 0.95, title: rows.length ? `Votre meilleur client ${when} est ${rows[0].name} : ${dt(rows[0].amount)} HT` : `Aucune vente facturée ${when}`, detail: rows.length ? "Factures moins avoirs, hors taxes." : undefined, items: rows.map((c) => ({ label: c.name, amount: c.amount, url: invoicesOf(c.id) })), url: "/sales/t/factures" });
  }
  if (sees("quote") && /\bdevis\b/.test(s) && /\b(reponse|repondus?|attente|relancer|ouverts?|acceptes?)\b/.test(s) && !q.rest("devis client sans reponse repondu attente relancer relance ouvert accepte non").length) {
    const rows = openQuotes(today);
    out.push({ id: "sales.quotes", score: 0.95, title: rows.length ? `${rows.length} devis ${rows.length > 1 ? "attendent" : "attend"} une réponse, pour ${dt(sum(rows))} HT` : "Aucun devis n'attend de réponse", items: items(rows), url: "/sales/t/devis" });
  }
  if (sees("delivery") && /\b(non|pas|jamais|sans|a|reste) (encore )?(ete )?factur/.test(s) && q.has("livraison") && !q.rest("livraison bon bl facture facturer facturee non jamais reste client").length) {
    const rows = uninvoicedDeliveries("9999");
    out.push({ id: "sales.uninvoiced", score: 0.95, title: rows.length ? `${many(rows.length, "livraison n'est pas encore facturée", "livraisons ne sont pas encore facturées")}, pour ${dt(sum(rows))}` : "Tout ce qui est livré est facturé", tone: rows.length ? undefined : "ok", items: items(rows), url: "/sales/t/livraisons", case: rows.length ? "livre-pas-facture" : undefined });
  }
  if (sees("order") && !q.has("fournisseur") && /\bcommandes?\b/.test(s) && /\b(attente|cours|livrer|ouvertes?)\b/.test(s) && !q.rest("commande bon client attente ouverte livrer livraison").length) {
    const rows = openOrders();
    out.push({ id: "sales.orders", score: q.has("client", "livraison") ? 0.95 : 0.7, title: rows.length ? `${many(rows.length, "commande client reste", "commandes clients restent")} à livrer, pour ${dt(sum(rows))} HT` : "Aucune commande client à livrer", items: items(rows), url: "/sales/t/commandes" });
  }
  const last = lastOf(q, LAST);
  if (last && sees(last) && !q.has("fournisseur")) {
    // only the names that the lists show to this user
    const known = raw().all<{ id: number; name: string; also: string }>("select id, name, code as also from customers where id in (select customer_id from sales_documents where type in (select value from json_each(?)))", JSON.stringify(DOCUMENT_TYPES.filter(sees)));
    out.push(...lastFacts("sales.last", q.rest("facture devis commande livraison bl bon avoir client"), known, label(last), "/sales",
      (id) => raw().get("select id, number, date, total from sales_documents where type = ? and customer_id = ? and status = 'validated' order by date desc, id desc limit 1", last, id)));
  }
  return out;
}

/* ───────────────────────────── story ───────────────────────────── */

const DRAFT: Record<DocumentType, string> = {
  quote: "Valider lui donne son numéro : il est alors prêt à envoyer. Un devis n'engage ni le stock ni la TVA.",
  order: "Valider lui donne son numéro et confirme la commande au client.",
  delivery: "Valider lui donne son numéro. La facture reste à faire ensuite.",
  invoice: "Valider lui donne son numéro définitif : elle compte alors dans vos ventes, et ne se modifie plus librement.",
  credit_note: "Valider lui donne son numéro définitif : il diminue alors vos ventes.",
};

export function salesStory(sees: (t: DocumentType) => boolean, may: { correct: boolean; cancel: boolean }, today: string, id: number): (StoryPart & { title: string }) | null {
  const d = loadDocument(id);
  if (!d || !sees(d.type)) return null;
  const own = label(d.type);
  const out: StoryPart & { title: string } = { title: documentTitle(d, own, d.customer?.name), events: lifeEvents(d, "/sales", label, (t) => sees(t as DocumentType)), state: [], next: [] };
  const { state, next } = out;
  if (d.status === "draft") {
    state.push({ text: "C'est un brouillon : il n'a encore aucun effet." });
    if (isClosed(d.date)) next.push({ text: "Son mois est clôturé : changez sa date avant de valider.", url: `/sales/${id}`, article: "periode-cloturee" });
    next.push({ text: DRAFT[d.type], url: `/sales/${id}`, article: d.type === "invoice" ? "facture" : d.type === "credit_note" ? "faire-avoir" : "devis-commande-livraison" });
    return out;
  }
  if (d.status === "cancelled") {
    state.push({ text: `${agree("Annulé", own)} : ${agree("x", own) === "xe" ? "elle" : "il"} ne compte plus nulle part.`, tone: "warn" });
    return out;
  }

  const active = d.derived.filter((x) => x.status !== "cancelled");
  const closed = isClosed(d.date);
  if (d.type === "quote") {
    if (active.length) state.push({ text: "Le client a accepté : la suite est lancée.", tone: "ok" });
    else {
      const expired = !!d.dueDate && d.dueDate < today;
      if (d.dueDate) out.events.push({ date: d.dueDate, text: expired ? "Fin de validité du devis" : "Le devis reste valable jusqu'à ce jour", expected: !expired, tone: expired ? "warn" : undefined });
      state.push({ text: expired ? "Sa date de validité est passée, sans réponse du client." : "Il attend la réponse du client.", tone: expired ? "warn" : undefined });
      next.push({ text: "Si le client accepte, transformez-le en commande, en livraison ou en facture : rien n'est à ressaisir.", url: `/sales/${id}`, article: "devis-commande-livraison" });
    }
  }
  if (d.type === "order") {
    const open = d.closedAt ? undefined : openOrders().find((o) => o.id === id);
    const late = !!open && !!d.dueDate && d.dueDate < today;
    if (open && d.dueDate) out.events.push({ date: d.dueDate, text: late ? "La livraison était prévue ce jour" : "Livraison prévue", expected: !late, tone: late ? "warn" : undefined });
    state.push(d.closedAt ? { text: "Il est soldé : le reste ne sera pas livré." } : open ? { text: `Il reste ${dt(open.amount)} HT à livrer.`, tone: late ? "warn" : undefined } : { text: "Tout est livré.", tone: "ok" });
    if (open) next.push({ text: "Livrez ce qui est prêt, même une partie. Si le reste ne partira pas, soldez la commande.", url: `/sales/${id}`, article: "devis-commande-livraison" });
  }
  if (d.type === "delivery" && !d.sources.some((x) => x.type === "invoice")) {
    const open = uninvoicedDeliveries("9999").find((x) => x.id === id);
    state.push(open ? { text: `Il reste ${dt(open.amount)} à facturer.`, tone: "warn" } : { text: "Tout est facturé.", tone: "ok" });
    if (open) next.push({ text: "Faites la facture à partir de ce bon de livraison.", url: `/sales/${id}`, case: "livre-pas-facture", article: "devis-commande-livraison" });
  }

  const invoice = d.type === "invoice";
  if (d.type === "quote" || (d.type === "order" && closed)) return out; // nobody wonders how to undo those
  if (closed) {
    next.push(invoice
      ? { text: "Cette facture ne peut plus être corrigée ni annulée : son mois est clôturé. Faites un avoir daté d'aujourd'hui.", url: `/sales/${id}`, article: "faire-avoir" }
      : { text: "Ce document ne peut plus être annulé : son mois est clôturé.", article: "periode-cloturee" });
  } else if (active.length) {
    next.push({ text: `${invoice ? "Cette facture ne peut être ni corrigée ni annulée" : "Ce document ne peut pas être annulé"} tant qu'un document fait à partir ${invoice ? "d'elle" : "de lui"} existe.`, article: invoice ? "corriger-facture" : undefined });
  } else if (invoice && (may.correct || may.cancel) && correctable(d)) {
    const what = [may.correct && "la corriger", may.cancel && "l'annuler"].filter(Boolean).join(" ou ");
    next.push({ text: `Une erreur ? Si le client n'a pas encore reçu la facture, vous pouvez ${what}. Sinon, faites un avoir.`, url: `/sales/${id}`, article: "corriger-facture" });
  }
  return out;
}

/** The other modules have nothing against it. The one that does says why in its own part. */
function correctable(d: NonNullable<ReturnType<typeof loadDocument>>): boolean {
  try {
    runHook("sales.document.correcting", db, d);
    return true;
  } catch {
    return false;
  }
}
