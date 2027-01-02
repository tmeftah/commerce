import { AGING_BUCKETS, backMonths, daysBetween, formatAmount, lastMonths, movers, shiftDate, type PartyKind, type RadarFigure, type RadarFlow, type RadarPart, type RadarRange, type RadarSettings, type RadarSignal } from "@app/shared";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { openDocuments, partyBalances, paymentSettings, unbilledDeliveries } from "./service";

const SLUG: Record<PartyKind, string> = { customer: "clients", supplier: "fournisseurs" };
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

interface Instrument { id: number; number: string; name: string; partyId: number; amount: number; dueDate: string | null; status: string; rejectedAt: string | null }
/** Cheques and traites in the usual direction: received from customers, given to suppliers. */
const instruments = (kind: PartyKind) =>
  raw().all<Instrument>(
    `select p.id, p.number, coalesce(c.name, s.name) as name, coalesce(p.customer_id, p.supplier_id) as partyId, p.amount, p.due_date as dueDate, p.instrument_status as status, p.rejected_at as rejectedAt
     from payments p left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id
     where p.party_kind = ? and p.direction = ? and p.status = 'validated' and p.instrument_status in ('pending', 'deposited', 'rejected') order by p.due_date, p.id`, kind, kind === "customer" ? "in" : "out");

const sum = <T>(rows: T[], of: (r: T) => number) => rows.reduce((s, r) => s + of(r), 0);
const top = <T extends { amount: number }>(rows: T[]) => [...rows].sort((a, b) => b.amount - a.amount).slice(0, 5);

/** Payments of customers less what was refunded to them. A bounced cheque brought nothing. */
const RECEIVED = "p.party_kind = 'customer' and p.status = 'validated' and p.instrument_status <> 'rejected'";
const RECEIVED_SUM = "sum(case when p.direction = 'in' then p.amount else -p.amount end)";
function collected(today: string, { from, to, before }: RadarRange): RadarFigure {
  const rows = raw().all<{ key: number; label: string; now: number; before: number; paper: number }>(
    `select c.id as key, c.name as label, ${RECEIVED_SUM.replace("sum(", "sum((p.date >= ?) * ")} as now, ${RECEIVED_SUM.replace("sum(", "sum((p.date <= ?) * ")} as before,
       sum(case when p.date >= ? and p.direction = 'in' and p.instrument_status in ('pending', 'deposited') then p.amount else 0 end) as paper
     from payments p join customers c on c.id = p.customer_id where ${RECEIVED} and (p.date between ? and ? or p.date between ? and ?) group by c.id`,
    from, before.to, from, from, to, before.from, before.to).map((r) => ({ ...r, url: `/payments/statement/clients/${r.key}` }));
  const paper = sum(rows, (r) => r.paper);
  return {
    id: "payments.collected", area: "money", label: "Reçu des clients", value: sum(rows, (r) => r.now), unit: "amount", previous: sum(rows, (r) => r.before), better: "up",
    note: paper ? `dont ${formatAmount(paper)} en chèques et traites pas encore encaissés` : undefined, url: `/payments/t/clients?tag=from:${from}`,
    trend: lastMonths(raw().all<{ month: string; value: number }>(`select substr(p.date, 1, 7) as month, ${RECEIVED_SUM} as value from payments p where ${RECEIVED} and p.date between ? and ? group by 1`, backMonths(`${today.slice(0, 7)}-01`, 11), today), today),
    drivers: [{ title: "Clients qui font la différence", signed: true, items: movers(rows) }],
  };
}

/** Money owed to us and by us, for the kinds of party the user may see. */
export function paymentsRadar(kinds: PartyKind[], today: string, settings: RadarSettings, range: RadarRange): RadarPart {
  const signals: RadarSignal[] = [];
  const figures: NonNullable<RadarPart["figures"]> = [];
  const flows: RadarFlow[] = [];
  const soon = shiftDate(today, settings.aheadDays);

  for (const kind of kinds) {
    const customer = kind === "customer";
    const open = openDocuments(db, kind);
    const balances = partyBalances(db, kind);
    const nameOf = new Map(balances.map((b) => [b.id, b.name]));
    const statement = (id: number) => `/payments/statement/${SLUG[kind]}/${id}`;

    // as the balances say: whoever has paid in advance, or has a credit note, is not late for that part
    const byParty = new Map(balances.filter((b) => b.overdue > 0).map((b) => [b.id, b.overdue]));
    const late = open.filter((d) => d.dueDate && d.dueDate < today && byParty.has(d.partyId));
    const overdue = sum([...byParty.values()], (n) => n);
    const veryLate = late.filter((d) => daysBetween(d.dueDate!, today) > settings.lateDays);
    const capped = (docs: typeof late) => {
      const by = new Map<number, number>();
      for (const d of docs) by.set(d.partyId, (by.get(d.partyId) ?? 0) + d.remaining);
      return sum([...by], ([id, n]) => Math.min(n, byParty.get(id)!));
    };
    const url = `/payments/balances/${SLUG[kind]}?filter=overdue`;
    if (late.length) {
      const old = capped(veryLate);
      signals.push({
        id: `payments.overdue.${kind}`, area: "money", level: veryLate.length ? "act" : "watch", amount: overdue, url,
        title: customer ? plural(byParty.size, "client en retard de paiement", "clients en retard de paiement") : plural(late.length, "facture fournisseur échue", "factures fournisseurs échues"),
        detail: old
          ? `Dont ${formatAmount(old)} DT depuis plus de ${settings.lateDays} jours. ${customer ? "Relancez ces clients en premier." : "Réglez-les ou convenez d'une date avec le fournisseur."}`
          : `Aucune depuis plus de ${settings.lateDays} jours.`,
        items: top([...byParty].map(([id, amount]) => ({ label: nameOf.get(id) ?? "", amount, url: statement(id) }))),
      });
    } else signals.push({ id: `payments.overdue.${kind}`, area: "money", level: "ok", title: customer ? "Aucun client en retard de paiement" : "Aucune facture fournisseur échue", url });

    const paper = instruments(kind);
    const waiting = paper.filter((p) => p.status !== "rejected");
    if (customer) {
      const mode = paymentSettings().creditLimitMode;
      const limited = balances.filter((b) => b.creditLimit != null);
      if (mode !== "off" && limited.length) {
        const over = limited
          .map((b) => ({ label: b.name, amount: b.balance + b.pending + unbilledDeliveries(db, b.id) - b.creditLimit!, url: statement(b.id) }))
          .filter((b) => b.amount > 0);
        signals.push(over.length
          ? { id: "payments.credit", area: "money", level: "watch", title: plural(over.length, "client au-dessus de son plafond de crédit", "clients au-dessus de leur plafond de crédit"), amount: sum(over, (o) => o.amount), detail: "Montant du dépassement, chèques en attente et livraisons non facturées compris.", url: "/payments/balances/clients", items: top(over) }
          : { id: "payments.credit", area: "money", level: "ok", title: "Plafonds de crédit respectés", url: "/payments/balances/clients" });
      }
      // settled since, or replaced: nothing is owed any more
      const owes = new Set(balances.filter((b) => b.balance > 0).map((b) => b.id));
      const bounced = paper.filter((p) => p.status === "rejected" && owes.has(p.partyId) && p.rejectedAt && daysBetween(p.rejectedAt, today) <= 90);
      if (bounced.length) {
        signals.push({ id: "payments.bounced", area: "money", level: "act", title: plural(bounced.length, "chèque ou traite impayé", "chèques ou traites impayés"), amount: sum(bounced, (p) => p.amount), detail: "Rejetés par la banque ces 90 derniers jours, chez des clients qui doivent encore de l'argent.", url: "/payments/portfolio?tab=receivable", items: top(bounced.map((p) => ({ label: `${p.name} · ${p.number}`, amount: p.amount, url: `/payments/${p.id}` }))) });
      } else signals.push({ id: "payments.bounced", area: "money", level: "ok", title: "Aucun chèque impayé en attente", url: "/payments/portfolio?tab=receivable" });
      const ready = waiting.filter((p) => p.status === "pending" && (!p.dueDate || p.dueDate <= today));
      if (ready.length) signals.push({ id: "payments.deposit", area: "money", level: "watch", title: plural(ready.length, "chèque ou traite à remettre en banque", "chèques ou traites à remettre en banque"), amount: sum(ready, (p) => p.amount), detail: "Leur échéance est atteinte et ils sont encore en portefeuille.", url: "/payments/portfolio?tab=receivable" });
      else signals.push({ id: "payments.deposit", area: "money", level: "ok", title: "Aucun chèque échu en portefeuille", url: "/payments/portfolio?tab=receivable" });
    } else {
      const bills = open.filter((d) => d.dueDate && d.dueDate >= today && d.dueDate <= soon);
      const drafts = waiting.filter((p) => p.dueDate && p.dueDate <= soon);
      if (drafts.length) signals.push({ id: "payments.instruments.supplier", area: "money", level: "watch", title: plural(drafts.length, "chèque ou traite à honorer", "chèques ou traites à honorer"), amount: sum(drafts, (p) => p.amount), due: drafts[0].dueDate! < today ? undefined : drafts[0].dueDate!, detail: "Vérifiez que le compte est approvisionné, et marquez ceux que la banque a débités.", url: "/payments/portfolio?tab=payable", items: top(drafts.map((p) => ({ label: `${p.name} · ${p.number}`, amount: p.amount, url: `/payments/${p.id}` }))) });
      if (bills.length) signals.push({ id: "payments.due.supplier", area: "money", level: "watch", title: plural(bills.length, `facture fournisseur à régler sous ${settings.aheadDays} jours`, `factures fournisseurs à régler sous ${settings.aheadDays} jours`), amount: sum(bills, (d) => d.remaining), due: bills[0].dueDate!, url: "/payments/balances/fournisseurs", items: top(bills.map((d) => ({ label: `${nameOf.get(d.partyId)} · ${d.number}`, amount: d.remaining, url: statement(d.partyId) }))) });
      if (!bills.length && !drafts.length) signals.push({ id: "payments.due.supplier", area: "money", level: "ok", title: `Rien à régler sous ${settings.aheadDays} jours`, url: "/payments/balances/fournisseurs" });
    }

    const owed = sum(balances, (b) => Math.max(0, b.balance));
    const older = sum(balances, (b) => Math.min(b.overdue, sum(AGING_BUCKETS.slice(2), (k) => b.aging[k.key])));
    if (customer) figures.push(collected(today, range));
    figures.push({
      id: `payments.owed.${kind}`, area: "money", better: "down",
      drivers: [{ title: customer ? "Qui doit le plus" : "À qui vous devez le plus", items: balances.filter((b) => b.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 5).map((b) => ({ label: b.name, amount: b.balance, url: statement(b.id) })) }],
      insight: overdue ? { text: customer ? `${formatAmount(overdue)} DT que vos clients auraient déjà dû payer.` : `${formatAmount(overdue)} DT de factures fournisseurs sont échus.`, impact: overdue, tone: "bad" } : undefined,
      label: customer ? "Dû par les clients" : "Dû aux fournisseurs", value: owed, unit: "amount", note: overdue ? `dont ${formatAmount(overdue)} en retard${older ? `, ${formatAmount(older)} depuis plus de 30 j` : ""}` : "Aucun retard", url: `/payments/balances/${SLUG[kind]}` });
    const direction = customer ? "in" as const : "out" as const;
    // what was paid in advance or credited will not come again: the oldest documents use it first
    const ahead = new Map(balances.map((b) => [b.id, sum(Object.values(b.aging), (n) => n) - Math.max(0, b.balance)]));
    for (const d of open) {
      const covered = Math.min(d.remaining, Math.max(0, ahead.get(d.partyId) ?? 0));
      ahead.set(d.partyId, (ahead.get(d.partyId) ?? 0) - covered);
      if (d.remaining > covered) flows.push({ date: d.dueDate ?? d.date, direction, amount: d.remaining - covered });
    }
    // a cheque without a date, or past it, is cashed any day now
    for (const p of waiting) flows.push({ date: p.dueDate && p.dueDate > today ? p.dueDate : today, direction, amount: p.amount });
  }
  return { signals, figures, flows };
}
