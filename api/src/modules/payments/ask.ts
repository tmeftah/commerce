import { daysBetween, INSTRUMENT_METHODS, NORMAL_DIRECTION, PAYMENT_LABELS, PAYMENT_METHOD_LABELS, type AskFact, type PartyKind, type Question, type StoryPart, type StorySubject } from "@app/shared";
import { can } from "../../core/auth";
import { isClosed } from "../../core/services";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { asked, closest, dayOf, dt, many } from "../../lib/ask";
import { frDate } from "../../lib/http";
import type { AuthUser } from "../types";
import { documentSettlement, loadPayment, MODULE_OF, partyBalances, partySummary, type BalanceRow, type DocModule } from "./service";

const SLUG: Record<PartyKind, string> = { customer: "clients", supplier: "fournisseurs" };
const statement = (kind: PartyKind, id: number) => `/payments/statement/${SLUG[kind]}/${id}`;
const TABLE: Record<DocModule, string> = { sales: "sales_documents", purchases: "purchase_documents" };
const sum = <T>(rows: T[], of: (r: T) => number) => rows.reduce((n, r) => n + of(r), 0);

/* ───────────────────────────── questions ───────────────────────────── */

function partyFact(kind: PartyKind, id: number): AskFact {
  const b = partySummary(db, kind, id);
  const customer = kind === "customer";
  const title = b.balance > 0 ? (customer ? `${b.name} vous doit ${dt(b.balance)}` : `Vous devez ${dt(b.balance)} à ${b.name}`)
    : b.balance < 0 ? (customer ? `${b.name} a ${dt(-b.balance)} d'avance chez vous` : `Vous avez ${dt(-b.balance)} d'avance chez ${b.name}`)
    : customer ? `${b.name} ne vous doit rien` : `Vous ne devez rien à ${b.name}`;
  const detail = [b.overdue > 0 && `${dt(b.overdue)} en retard.`, b.pending > 0 && `${dt(b.pending)} de chèques et traites pas encore passés en banque sont déjà déduits.`].filter(Boolean).join(" ");
  return { id: `payments.balance.${kind}`, score: 0.95, title, detail: detail || undefined, tone: b.overdue > 0 ? "warn" : b.balance > 0 ? undefined : "ok", url: statement(kind, id), case: customer && b.overdue > 0 ? "client-ne-paie-pas" : undefined };
}

/** Everyone who owes, or whom we owe; `late`: only what is past its date. */
function owedFact(kind: PartyKind, late: boolean): AskFact {
  const customer = kind === "customer";
  const of = (b: BalanceRow) => (late ? b.overdue : b.balance);
  const rows = partyBalances(db, kind).filter((b) => of(b) > 0).sort((a, b) => of(b) - of(a));
  const [total, overdue] = [dt(sum(rows, of)), sum(rows, (b) => b.overdue)];
  const title = late
    ? rows.length ? (customer ? `${many(rows.length, "client est", "clients sont")} en retard de paiement, pour ${total}` : `Vous êtes en retard chez ${many(rows.length, "fournisseur", "fournisseurs")}, pour ${total}`) : customer ? "Aucun client n'est en retard de paiement" : "Aucune facture fournisseur n'est en retard"
    : rows.length ? (customer ? `Vos clients vous doivent ${total}` : `Vous devez ${total} à vos fournisseurs`) : customer ? "Aucun client ne vous doit d'argent" : "Vous ne devez rien à vos fournisseurs";
  return {
    id: `payments.${late ? "late" : "owed"}.${kind}`, score: 0.95, title, tone: !rows.length ? "ok" : late ? "warn" : undefined,
    detail: late || !rows.length ? undefined : overdue ? `Dont ${dt(overdue)} en retard.` : "Rien n'est en retard.",
    items: rows.slice(0, 5).map((b) => ({ label: b.name, amount: of(b), url: statement(kind, b.id) })),
    url: `/payments/balances/${SLUG[kind]}${late ? "?filter=overdue" : ""}`, case: late && customer && rows.length ? "client-ne-paie-pas" : undefined,
  };
}

interface Paper { id: number; number: string; name: string; amount: number; dueDate: string | null; status: string }
/** Cheques and traites received: same list as the portfolio. */
const received = (kinds: PartyKind[], ...states: string[]) => raw().all<Paper>(
  `select p.id, p.number, coalesce(c.name, f.name) as name, p.amount, p.due_date as dueDate, p.instrument_status as status
   from payments p left join customers c on c.id = p.customer_id left join suppliers f on f.id = p.supplier_id
   where p.party_kind in (select value from json_each(?)) and p.direction = 'in' and p.status = 'validated' and p.method in ('check', 'draft') and p.instrument_status in (select value from json_each(?)) order by coalesce(p.due_date, p.date), p.id`, JSON.stringify(kinds), JSON.stringify(states));
const paperItems = (rows: Paper[]) => rows.slice(0, 5).map((p) => ({ label: `${p.name} · ${p.number}`, note: p.dueDate ? `échéance ${frDate(p.dueDate)}` : undefined, amount: p.amount, url: `/payments/${p.id}` }));

const BALANCE = "combien client fournisseur solde reste rester payer argent dette compte du devoir regler doivent devait";
const WHO = `${BALANCE} retard paiement facture impaye impayee creance relance echu plus beaucoup`;
const PAPER = "cheque traite effet encaisser encaisse remettre portefeuille banque impaye liste combien client valeur attente non";

export function paymentsFacts(kinds: PartyKind[], question: Question): AskFact[] {
  const q = asked(question);
  const [customers, suppliers] = [kinds.includes("customer"), kinds.includes("supplier")];
  const named = raw().all<{ id: number; kind: PartyKind }>("select id, party_kind as kind from payments where number in (select value from json_each(?))", JSON.stringify(question.documents))
    .filter((p) => kinds.includes(p.kind)).map(({ id }): AskFact => {
      const p = loadPayment(id)!;
      return { id: `payments.payment.${id}`, score: 1, title: `${PAYMENT_LABELS[p.partyKind][p.direction].one} ${p.number} : ${dt(p.amount)}, ${p.party?.name ?? ""}`, detail: `Du ${frDate(p.date)}. ${standing(p).text}`, tone: standing(p).tone, url: `/payments/${id}` };
    });
  if (named.length || q.how) return named;

  const out: AskFact[] = [];
  const s = q.plain;
  if (customers && /\b(cheques|traites|effets)\b|\b(combien|quels?|liste) .*\b(cheque|traite)\b|شيكات|كمبيالات/.test(s) && !q.rest(PAPER).length && !/\b(emis|donnes|fournisseurs?)\b/.test(s)) {
    if (q.has("impaye")) {
      const rows = received(kinds, "rejected");
      out.push({ id: "payments.bounced", score: 0.95, title: rows.length ? `${many(rows.length, "chèque ou traite impayé", "chèques et traites impayés")}, pour ${dt(sum(rows, (p) => p.amount))}` : "Aucun chèque impayé", tone: rows.length ? "warn" : "ok", detail: rows.length ? "La banque les a rejetés : ils ne règlent plus rien." : undefined, items: paperItems(rows), url: "/payments/portfolio?tab=receivable", case: rows.length ? "cheque-impaye" : undefined });
    } else if (/\b(a (encaisser|remettre|deposer)|en portefeuille|en attente|(non|pas( encore)?) (encaisses?|remis))\b/.test(s)) {
      const held = /portefeuille|remettre|deposer|remis/.test(s);
      const rows = received(kinds, "pending", ...(held ? [] : ["deposited"]));
      const sent = rows.filter((p) => p.status === "deposited").length;
      out.push({ id: "payments.cheques", score: 0.95, title: rows.length ? `Vous avez ${many(rows.length, "chèque ou traite", "chèques et traites")} ${held ? "en portefeuille" : "à encaisser"}, pour ${dt(sum(rows, (p) => p.amount))}` : held ? "Aucun chèque en portefeuille" : "Aucun chèque à encaisser", detail: sent ? `Dont ${sent} déjà remis en banque.` : undefined, items: paperItems(rows), url: "/payments/portfolio?tab=receivable" });
    }
  }
  if (out.length) return out;

  // who owes whom: "me doit", or "je dois"
  const we = /\b(je|on) (doi[st])\b|\bnous devons\b|\bdois[- ]je\b|\bdoit[- ]on\b/.test(s);
  const they = !we && /\b(me|nous|m') ?(doi(t|vent)|devait)\b|\b(doit|doivent)\b/.test(s);
  const late = q.has("retard") || /\b(echues?|impayees?)\b/.test(s);
  const everyone = !q.rest(WHO).length;
  if (everyone) {
    const clients = /\b(clients|creances)\b/.test(s);
    const unpaid = /\b(factures|impayes)\b/.test(s) && (late || q.has("impaye")); // "factures impayées": those of the customers, unless said otherwise
    if (customers && unpaid && !/\b(clients|fournisseurs?)\b/.test(s)) out.push({ ...owedFact("customer", true), score: 0.85 });
    else if (customers && ((they && /\b(qui|combien|quels?)\b/.test(s)) || (clients && (late || q.has("impaye") || /\bcreances\b/.test(s))))) out.push(owedFact("customer", late || (clients && q.has("impaye"))));
    else if (suppliers && ((we && /\b(qui|combien|quels?)\b/.test(s)) || (/\bfournisseurs\b/.test(s) && (late || /\bdettes?\b/.test(s))))) out.push(owedFact("supplier", late));
    return out;
  }
  const balance = /\bsolde\b/.test(s);
  if (!balance && !((we || they) && /\bcombien\b|\b9?[gk]?ad+ech\b/.test(s))) return out;
  for (const kind of kinds.filter((k) => (k === "customer" ? !we && !q.has("fournisseur") : !they && !q.has("client")))) {
    const found = closest(q.rest(BALANCE), raw().all<{ id: number; name: string; also: string }>(`select id, name, code as also from ${kind}s`));
    if (found.sure) out.push(partyFact(kind, found.rows[0].id));
    else if (found.rows.length) {
      const rows = partyBalances(db, kind, { partyIds: found.rows.map((r) => r.id) });
      out.push({ id: `payments.balance.${kind}`, score: 0.8, title: `${rows.length} ${kind === "customer" ? "clients" : "fournisseurs"} ont un nom proche`, items: rows.map((b) => ({ label: b.name, note: kind === "customer" ? "vous doit" : "vous lui devez", amount: b.balance, url: statement(kind, b.id) })), url: `/payments/balances/${SLUG[kind]}` });
    }
  }
  return out;
}

/* ───────────────────────────── stories ───────────────────────────── */

type Payment = NonNullable<ReturnType<typeof loadPayment>>;
type Told = StoryPart & { title?: string };
const paperName = (p: Pick<Payment, "method" | "instrumentNumber">) => `${p.method === "draft" ? "Traite" : "Chèque"}${p.instrumentNumber ? ` n° ${p.instrumentNumber}` : ""}`;
const lower = (x: string) => x[0].toLowerCase() + x.slice(1);
const isPaper = (p: Pick<Payment, "method">) => INSTRUMENT_METHODS.includes(p.method);

/** Where a payment stands, in one sentence. */
function standing(p: Payment): { text: string; tone?: "ok" | "warn" } {
  const e = p.method === "draft" ? "e" : "";
  const the = p.method === "draft" ? "La traite" : "Le chèque";
  if (p.status === "cancelled") return { text: "Annulé : il ne règle plus rien.", tone: "warn" };
  if (!isPaper(p)) return { text: p.direction === "in" ? "L'argent est reçu." : "L'argent est parti.", tone: "ok" };
  if (p.instrumentStatus === "rejected") return { text: `${the} est revenu${e} impayé${e} : ${e ? "elle" : "il"} ne règle plus rien.`, tone: "warn" };
  if (p.instrumentStatus === "paid") return { text: `${the} est ${p.direction === "in" ? "encaissé" : "débité"}${e}.`, tone: "ok" };
  return { text: p.direction === "out" ? `${the} n'est pas encore débité${e}.` : p.instrumentStatus === "deposited" ? `${the} est en banque, pas encore encaissé${e}.` : `${the} est en portefeuille, à remettre en banque.` };
}

/** What happened to a cheque or a traite after it was given. */
function paperEvents(p: Payment, url?: string): StoryPart["events"] {
  if (!isPaper(p) || p.status === "cancelled") return [];
  const e = p.method === "draft" ? "e" : "";
  const out: StoryPart["events"] = [];
  if (p.deposit) out.push({ date: p.deposit.date, text: `${paperName(p)} remis${e} en banque (${p.deposit.number})`, url });
  if (p.paidAt) out.push({ date: p.paidAt, text: `${paperName(p)} ${p.direction === "in" ? "encaissé" : "débité"}${e}`, tone: "ok", url });
  if (p.instrumentStatus === "rejected") out.push({ date: p.rejectedAt ?? p.date, text: `${paperName(p)} revenu${e} impayé${e}${p.rejectReason ? ` : ${p.rejectReason}` : ""}`, tone: "warn", url });
  return out;
}

/** What paid an invoice, and what is left of it. */
function documentStory(module: DocModule, id: number, kind: PartyKind, user: AuthUser, today: string): Told | null {
  const s = documentSettlement(module, id);
  if (s.status !== "validated" || (s.type !== "invoice" && s.type !== "credit_note")) return null;
  const [invoice, customer] = [s.type === "invoice", kind === "customer"];
  const doc = raw().get<{ date: string; dueDate: string | null }>(`select date, due_date as dueDate from ${TABLE[module]} where id = ?`, id)!;
  const out: Told = { events: [], state: [], next: [] };
  const payments = s.allocations.flatMap((a) => (a.payment ? [{ amount: a.amount, active: a.active, p: loadPayment(a.payment.id)! }] : []));
  for (const { amount, p } of payments) {
    const url = `/payments/${p.id}`;
    const how = isPaper(p) ? lower(paperName(p)) : lower(PAYMENT_METHOD_LABELS[p.method]);
    out.events.push({ date: p.date, text: `${PAYMENT_LABELS[p.partyKind][p.direction].one} ${p.number} : ${dt(amount)}, ${how}${p.status === "cancelled" ? " (annulé)" : ""}`, tone: p.status === "cancelled" ? "warn" : undefined, url }, ...paperEvents(p, url));
  }
  for (const a of s.allocations) if (a.credit) {
    const credit = raw().get<{ date: string }>(`select date from ${TABLE[module]} where id = ?`, a.credit.id)!;
    out.events.push({ date: credit.date > doc.date ? credit.date : doc.date, text: invoice ? `Avoir ${a.credit.number} : ${dt(a.amount)} en moins à ${customer ? "encaisser" : "payer"}` : `${dt(a.amount)} déduits de la facture ${a.credit.number}` });
  }

  const due = doc.dueDate;
  const days = invoice && due && s.remaining > 0 ? daysBetween(due, today) : 0;
  const verb = customer === invoice ? "encaisser" : "payer";
  if (s.remaining > 0) {
    if (invoice && due) out.events.push(days > 0 ? { date: due, text: `Échéance dépassée depuis ${many(days, "jour", "jours")}`, tone: "warn" } : { date: due, text: `Échéance : ${dt(s.remaining)} à ${verb}`, expected: true });
    out.state.push(invoice ? { text: `Il reste ${dt(s.remaining)} à ${verb}${days > 0 ? `, en retard de ${many(days, "jour", "jours")}` : ""}.`, tone: days > 0 ? "warn" : undefined } : { text: `Il reste ${dt(s.remaining)} à utiliser de cet avoir, ou à rembourser.` });
  } else out.state.push({ text: invoice ? "Elle est entièrement réglée." : "Cet avoir est entièrement utilisé.", tone: "ok" });
  const waiting = payments.filter((x) => x.active && isPaper(x.p) && x.p.instrumentStatus !== "paid");
  if (waiting.length) out.state.push({ text: `${dt(sum(waiting, (x) => x.amount))} sont payés par chèque ou traite, pas encore ${customer === invoice ? "encaissés" : "débités"}.` });

  const bounced = invoice && payments.find((x) => x.p.status === "validated" && x.p.instrumentStatus === "rejected");
  if (bounced && s.remaining > 0) out.next.push({ text: customer ? `${paperName(bounced.p)} n'a pas été payé${bounced.p.method === "draft" ? "e" : ""} : représentez-${bounced.p.method === "draft" ? "la" : "le"} à la banque, ou demandez un autre règlement au client.` : `${paperName(bounced.p)} n'a pas été payé${bounced.p.method === "draft" ? "e" : ""} : réglez la facture autrement.`, url: `/payments/${bounced.p.id}`, case: customer ? "cheque-impaye" : undefined, article: "cheques-et-traites" });
  if (invoice && s.remaining > 0 && can(user, `payments.${kind}.edit`)) {
    out.next.push({ text: customer ? "Quand le client paie, enregistrez son règlement sur cette facture." : "Quand vous payez, enregistrez le règlement sur cette facture.", url: `/payments/new/${SLUG[kind]}?partyId=${s.partyId}&documentId=${id}`, article: customer ? "encaisser" : "payer-fournisseur" });
  }
  if (customer && days > 0 && !bounced) out.next.push({ text: "Le paiement est en retard : relancez le client, relevé à l'appui.", url: statement(kind, s.partyId), case: "client-ne-paie-pas", article: "suivre-les-impayes" });
  // a closed month or a document made from it already forbid it, and its module says so
  const followed = raw().get(`select 1 from ${module === "sales" ? "sales" : "purchase"}_document_links k join ${TABLE[module]} t on t.id = k.target_id where k.source_id = ? and t.status <> 'cancelled'`, id);
  const kept = payments.filter((x) => x.p.status !== "cancelled");
  if (kept.length && !followed && !isClosed(doc.date)) {
    const active = kept.some((x) => x.active);
    const what = invoice ? "Cette facture" : "Cet avoir";
    if (active) out.next.push({ text: customer && invoice ? "Cette facture ne peut être ni corrigée ni annulée tant qu'un règlement y est affecté : retirez-le d'abord, ou faites un avoir." : `${what} ne peut pas être annulé${invoice ? "e" : ""} tant qu'un règlement y est affecté.`, article: customer && invoice ? "corriger-facture" : undefined });
    else if (customer && invoice) out.next.push({ text: "Cette facture ne peut plus être corrigée : un règlement y est affecté, même impayé.", article: "corriger-facture" });
  }
  return out;
}

function paymentStory(id: number, kinds: PartyKind[], user: AuthUser, today: string): Told | null {
  const p = loadPayment(id);
  if (!p || !kinds.includes(p.partyKind)) return null;
  const customer = p.partyKind === "customer";
  const usual = p.direction === NORMAL_DIRECTION[p.partyKind];
  const module = MODULE_OF[p.partyKind];
  const out: Told = { title: `${PAYMENT_LABELS[p.partyKind][p.direction].one} ${p.number} · ${p.party?.name ?? ""}`, events: [], state: [standing(p)], next: [] };
  out.events.push({ date: p.date, text: `${dt(p.amount)} ${p.direction === "in" ? "reçus" : "payés"}, ${isPaper(p) ? lower(paperName(p)) : lower(PAYMENT_METHOD_LABELS[p.method])}` });
  if (p.withholding) out.events.push({ date: p.date, text: `Retenue à la source de ${dt(p.withholding)} ${customer ? "gardée par le client" : "gardée pour l'État"}` });
  for (const a of p.allocations) {
    const doc = `${a.type === "invoice" ? "la facture" : "l'avoir"} ${a.number}`;
    out.events.push({ date: p.date, text: `${dt(a.amount)} affectés à ${doc}`, url: can(user, `${module}.${a.type}.view`) ? `/${module}/${a.documentId}` : undefined });
  }
  out.events.push(...paperEvents(p));
  for (const r of p.refunds) out.events.push({ date: r.date > p.date ? r.date : p.date, text: usual ? `${dt(r.amount)} rendus par ${r.number}` : `${dt(r.amount)} pris sur l'avance ${r.number}`, url: `/payments/${r.id}` });
  if (p.status === "cancelled") {
    out.events.push({ date: dayOf(p.cancelledAt ?? p.updatedAt), text: `Annulé${p.cancelReason ? ` : ${p.cancelReason}` : ""}`, tone: "warn" });
    return out;
  }
  const open = isPaper(p) && (p.instrumentStatus === "pending" || p.instrumentStatus === "deposited");
  if (open && p.dueDate) out.events.push(p.dueDate < today ? { date: p.dueDate, text: `Échéance passée depuis ${many(daysBetween(p.dueDate, today), "jour", "jours")}`, tone: "warn" } : { date: p.dueDate, text: p.direction === "in" ? "Échéance : date de remise en banque" : "Échéance : la banque le débitera", expected: true });

  const rejected = p.instrumentStatus === "rejected";
  const [it, e] = p.method === "draft" ? ["la", "e"] : ["le", ""];
  if (!rejected && usual && p.unallocated > 0) {
    out.state.push({ text: `${dt(p.unallocated)} ne sont affectés à aucune facture : c'est une avance.` });
    if (can(user, `payments.${p.partyKind}.edit`)) out.next.push({ text: "Affectez l'avance à une facture dès qu'il y en a une.", url: `/payments/${id}`, article: customer ? "encaisser" : "payer-fournisseur" });
  }
  if (rejected) out.next.push({ text: customer ? `Représentez-${it} à la banque, ou enregistrez un nouveau règlement si le client paie autrement.` : "Enregistrez un nouveau règlement si vous payez autrement.", case: customer ? "cheque-impaye" : undefined, article: "cheques-et-traites", url: "/payments/portfolio" });
  else if (open && p.direction === "in" && p.instrumentStatus === "pending") out.next.push({ text: p.dueDate && p.dueDate > today ? `Gardez-${it} jusqu'au ${frDate(p.dueDate)}, puis remettez-${it} en banque.` : `Remettez-${it} en banque.`, url: "/payments/portfolio?tab=receivable", article: "cheques-et-traites" });
  else if (open) out.next.push({ text: p.direction === "in" ? `Quand la banque a crédité votre compte, marquez-${it} encaissé${e}.` : `Quand ${e ? "elle" : "il"} passe sur votre compte, marquez-${it} débité${e}.`, url: `/payments/portfolio?tab=${p.direction === "in" ? "receivable" : "payable"}`, article: "cheques-et-traites" });
  if (customer && p.withholding && !p.withholdingRef && !rejected) out.next.push({ text: "Réclamez au client son certificat de retenue : sans lui, elle ne se déduit pas de votre impôt.", article: "retenue-source" });
  if (isClosed(p.date)) out.next.push({ text: "Ce règlement ne peut plus être annulé : son mois est clôturé.", article: "periode-cloturee" });
  else if (p.instrumentStatus === "deposited") out.next.push({ text: "Pour l'annuler, retirez-le d'abord de son bordereau de remise.", article: "cheques-et-traites" });
  else if (usual && p.refunded) out.next.push({ text: "Pour l'annuler, annulez d'abord son remboursement." });
  return out;
}

export function paymentsStory(kinds: PartyKind[], user: AuthUser, today: string, module: StorySubject, id: number): Told | null {
  if (module === "payments") return paymentStory(id, kinds, user, today);
  const kind: PartyKind = module === "sales" ? "customer" : "supplier";
  if (!kinds.includes(kind) || !raw().get(`select 1 from ${TABLE[module]} where id = ?`, id)) return null;
  return documentStory(module, id, kind, user, today);
}
