# Payments audit (PAY)
Scripts: $S/work/payments/{recon.sql,lib.mjs,scen.mjs,fuzz.mjs,s7.mjs,ui.mjs,r.mjs}. Paths relative to the repo; svc = api/src/modules/payments/service.ts.

## PAY-01 — B — CONFIRMED — Retenue not proposed when a supplier payment does not start from an invoice
web/src/modules/payments/payment-editor.tsx:105-122 (`if (!doc) return`)
Repro (browser, compta): supplier with one 5 951 DT invoice, "Régler" from the supplier (?partyId=), type 5951. Expected: retenue ticked, as README l.423 and the form's own hint say. Observed: unticked, hint "Proposée à partir de 1 000,000 DT TTC". From the invoice (&documentId=) it is ticked.
Consequence: retenue forgotten; a fine of the same amount (OBLIGATIONS §3). The monthly check catches it, after the money has left. Different from R15 (remainder under the threshold).
Fix: derive the default from value, largest total of the allocated invoices, supplier habit, until the user touches the box; this also fixes R15. Effort S.

## PAY-02 — B — CONFIRMED — Certificate and receipt of a cancelled or bounced payment print as valid
web/src/modules/payments/print.tsx:98-155 (certificate branch has no status check), 157-162 (receipt: cancelled only)
Repro: supplier payment with 59,510 retenue, cancel, print: normal certificate, no mention. Same for a bounced cheque. Customer receipt of a bounced cheque: only "Sous réserve d'encaissement".
Consequence: a tax certificate for a retenue that is not in the declaration or TEJ.
Fix: shared "Règlement annulé" / "Effet impayé le ..." banner in both branches. Effort S.

## PAY-03 — B — CONFIRMED — Re-presenting a bounced refund cheque uses the same advance twice
svc instrumentAction "pending" / assertAllocationsStillFit: checks allocations, not payment_refunds
Repro: advance 100; refund 100 by cheque; refund bounced (advance is free again); advance allocated to a 239 invoice; refund re-presented -> 200. Observed: advance allocated 100 AND refunded 100, unallocated -100; invoice remaining 139 while balance is 239.
Expected: refused, or refund re-matched. Party balance stays right; invoice state, overdue and "acompte" are wrong. Rare path, hence B, although it is on the "block" list (same money used twice).
Fix: on "pending" from rejected for a reverse-direction payment, run matchRefund again; for a normal one, refuse if allocations + active refund links exceed its value. Effort S.

## PAY-04 — B — CONFIRMED — Re-presenting a bounced cheque erases the bounce, even in a closed month
svc instrumentAction last branch: clears rejectedAt, rejectReason, depositId; only opts.date is checked against closing
Repro: cheque 500 of 10/11, deposited 12/11, bounced 20/11, November closed, re-presented 28/12. Statement to 30/11: before 0 (payment, impayé), after -500 (payment only). Deposit slip: 1 effect / 500 -> 0 effect / 0.
Consequence: a statement already sent and a printed bordereau no longer match the app; bounce history survives only in the audit log.
Fix: keep bounces/presentations in a small table (payment, deposit, rejected date, reason, re-presented date), used by statement and slip. Effort M.

## PAY-05 — B — CONFIRMED — Dead end: re-presentation refused with an instruction that is impossible
svc assertAllocationsStillFit message vs setAllocations ("annulé ou impayé : il ne règle plus rien"); UI hides the button too
Repro: invoice paid by cheque, bounced, 100 DT paid in cash, cheque re-presented -> 409 "modifiez son lettrage avant de le représenter"; changing the lettrage -> 409. Only way: cancel and retype.
Fix: on re-presentation trim allocations to what is left and leave the rest as an advance, with a message. Effort S.

## PAY-06 — B — CONFIRMED — No cash warning at entry; split cash payments never flagged
payment-editor.tsx (nothing on cash); api/src/modules/accounting/service.ts:232 (`p.amount >= cashThreshold`, per payment)
Repro: supplier paid 5 951 DT cash in the form: saved, no warning. A 9 521 DT invoice paid 4 900 + 4 621 cash the same day: absent from "payé en espèces au-dessus du seuil", while the single payment is listed.
Consequence: fine of 20 %, 2 000 DT minimum (OBLIGATIONS §4), learnt after the event. Whether the law adds up instalments: to confirm with the expert-comptable.
Fix: warning in the form from the accounting threshold; add up cash per invoice in the check. Effort S.

## PAY-07 — B — CONFIRMED — Customers who owe nothing are listed as late payers
svc partyBalances (overdue = open invoices only); radar.ts:41-57
Repro: overdue invoice and an unallocated advance of the same amount: balance 0, overdue = full amount; radar puts this customer first under "Relancez ces clients en premier". With an open credit note instead: balance 0, overdue 119, "Acomptes non lettrés" 0, absent from "Soldes ouverts" but present in "En retard".
Consequence: chasing a customer who has paid; radar total overstated.
Fix: radar and overdue KPI capped at max(0, balance), or show "avance/avoir à lettrer" next to it; include open credit notes. Effort S.

## PAY-08 — C — CONFIRMED — Printed statement: wrong sentence about cheques, wrong dates
print.tsx PrintStatement; statement.tsx tfoot
"Solde en notre faveur : 0,000 DT. Dont effets remis non encore encaissés : 1 191,000 DT": the effects are already deducted, not part of the balance. The pending amount is today's even for a past period. "Solde au" shows the last movement (or today if none), not the end of the period. The print date is UTC: 27/12 printed on 28/12 just after midnight.
Fix: "Effets non encore encaissés, déjà déduits du solde"; use `to`; todayISO(). Effort S.

## PAY-09 — C — CONFIRMED — Supplier certificate quotes our internal invoice number
svc loadPayment (d.number); print.tsx certificate "Factures :"
Printed "FF26-00083" where the supplier's invoice is "SUP-REF-603657". Journals and dossier use supplier_reference. Fix: coalesce(supplier_reference, number) for suppliers. Effort S.

## PAY-10 — C — CONFIRMED (code) — Cashed / bounced always dated today
web/src/modules/payments/payment-actions.tsx `instruments(... date: todayISO())`. The API accepts a date, the screen never asks. A bounce of November typed in December is a December movement. Fix: date field, today by default. Effort S.

## Verified OK
- Demo year, independent SQL: for every customer and supplier, documents - payments + refunds = documents remaining - free money = balance shown = statement closing. Closing(d) = opening(d+1) and opening + movements = closing at 5 dates. No over-settled document, over-used payment, cross-party allocation or allocation on a non-validated document. Every retenue = round(base x rate).
- Fuzz: 804 + 444 random steps, 2 customers + 2 suppliers, checked every 12 steps: no violation, no 5xx. The first run skipped refund re-presentation; the second did not and did not happen to hit PAY-03.
- Refused: over-allocation, duplicate line, other party, cancelled document, negative, future, impossible date, closed period. 5 simultaneous payments of one invoice: 1 accepted. Cancel/deposit race: consistent.
- Invoice with active payments can't be cancelled. Permissions: commercial and magasin get 403 on statements, balances, payments, effects, settings.
- Credit limit counts a new invoice; TEJ and declaration code detect a retenue that disappears after filing (read, not run).

## Not covered
- Correcting an invoice after payment (my fuzz calls got 422: wrong request shape), duplicate-cheque prompt (already R12), stamp excluded from the base (read only), import, volume, paper output, multi-user UI.
- Credit limit ignores other open orders: 3 orders of 833 DT under a 1 000 DT limit raise nothing. Matches the README definition, so not a finding.
- Known gaps R04, R06, R07, R10, R11, R15 not re-reported.
