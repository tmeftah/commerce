# Money: payments and taxes

Branch `audit/money`. IDs in brackets are those of `docs/audit/2026-12-28` that were still open.

## Findings

### PAY-01 · critical · fixed · An advance could be used twice after its refund bounced and was presented again
Customer pays 100 in advance, is refunded 100 by cheque, the cheque bounces, the advance then pays an invoice of 100, the cheque is presented again: the same 100 was both refunded and used on the invoice. Found by random sequences (40 seeds; seed 15 step 34: 149,760 DT used twice, customers and suppliers alike); [old PAY-03].
Cause: `instrumentAction` "pending" in `api/src/modules/payments/service.ts` put the refund back without redoing its link to the advances.
Fix: `matchRefund` runs again. Tests: `api/src/money.test.ts` "bounced refunds" and the random sequences. Commit f7ec696.

### PAY-02 · high · fixed · A bounced cheque whose invoices were paid otherwise could never be presented again
The app answered 409 "modifiez son lettrage avant de le représenter", but the allocation of a rejected effect cannot be edited: dead end; [old PAY-05].
Fix: it settles what its invoices still have left, the rest becomes an advance, and a message names the amount. Test: `controls.test.ts` "does not settle an invoice twice…" (rewritten for the new behaviour). Commit f7ec696.

### PAY-03 · medium · fixed · Customers who owe nothing were listed as late
An invoice overdue for 1 190 DT and an unallocated advance of 1 190 DT: balance 0, yet 1 190 DT "en retard" in the balances, the dashboard, the cash forecast; [old PAY-07].
Cause: `partyBalances` and `payments/radar.ts` added up open invoices without the advance. Fix: overdue never exceeds the balance; the forecast takes advances and credit notes off the oldest documents. Test: `radar.test.ts` "does not call late…". Commit 312cbb0.

### PAY-04 · medium · fixed · Withholding was proposed only when coming from the invoice
A supplier payment of 1 190 DT entered from the list, or paid in parts below the threshold, was proposed without the withholding the same payment got from the invoice; [old PAY-01]. Fix: proposed from the payment or the largest invoice it pays, until the user touches the box (`web/src/modules/payments/payment-editor.tsx`). Rate and threshold unchanged. No automated test (screen only; checked in the browser). Commit d921e42.

### PAY-05 · medium · fixed · Printed papers that said something false
- a bounced payment and its withholding certificate printed as valid: now "IMPAYÉ" with date and reason; [old PAY-02]
- the certificate and the receipt cited our internal number, unknown to the supplier: now their invoice number; [old PAY-09]
- a statement asked up to 30/11 was headed with the date of its last line; effects pending today were shown on a statement of the past; [old PAY-08]
- the late date in the allocation table used UTC instead of the local day (an invoice due yesterday was not yet red between 00:00 and 01:00; no other such use left in payments or accounting)
Files: `web/src/modules/payments/print-data.ts`, `statement.tsx`, `components.tsx`, `shared/src/print/presets.ts`. No automated test for the web part. Commit eb8cc15.

### PAY-06 · low · fixed · "Il ne reste que 1190.000 DT": English decimal format in an error message
Commit f7ec696.

### PAY-07 · high · fixed · Reopening a month could reopen months still filed
File December, then November, then reopen December: the closing date went back to what it was before December was filed, so November, still filed, accepted documents again; [old ACC-02]. Cause: `accounting/module.ts` reopen. Fix: never before the end of the latest month still filed. Test: `api/src/tax-months.test.ts` "stays closed when…". Commit 8024c47.

### PAY-08 · high · fixed · TVA credit lost when the month before was not filed in the app
October leaves a credit of 190, November (38 due) not filed, December (19 due): December showed 19 to pay instead of 0, and the radar and forecast too; [old ACC-05]. The app already warned, but took 0. Fix: the credit is calculated through unfiled months (24 at most) and marked as still able to change; the warning stays (reworded, commit 9c2a7b7). The carry rule itself is unchanged. Also: a credit typed by hand that contradicts the filed one is pointed out; [old ACC-08]. Tests: `tax-months.test.ts` "TVA credit". Commit 8024c47.

### PAY-09 · medium · fixed · A reopened month forgot what had been declared and paid
It was shown as never filed, late, with a penalty on the whole amount; [old ACC-06]. Fix: date, reference and figures stay on the row; only the difference is shown as due and counted in the radar and the estimated penalty. Test: same file, "once reopened…". Commit 8024c47. No migration: existing columns, only kept instead of cleared (the change in `accounting/schema.ts` is a comment). Months reopened before this version keep the old display.

### PAY-10 · medium · fixed · Changing a tax rate marked every filed month as changed
[old ACC-03]. Drift is now computed with the rates the month was filed with. Commit 8024c47, tested.

### PAY-11 · medium · fixed · The dossier for the accountant hid the changes of filed months
Declaration frozen, journals live: the sheets disagreed without a word; [old ACC-04]. Now listed in the points to check. Commit 8024c47, tested.

### PAY-12 · medium · fixed · In January, December disappeared from the list of declarations
[old ACC-11]. Unfiled months of last year stay in the list. Commit 8024c47, tested with the date fixed at 10/01/2027.

### PAY-13 · medium · fixed · TEJ: accepted certificates became "Incomplet"; an outdated file was not reported
Removing the supplier's e-mail after TEJ accepted the certificate showed it as incomplete; [old ACC-09]. A prepared file no longer matching the payments could be uploaded without warning; [old ACC-10]. Commit 77739cc; tests in `tax-months.test.ts` "TEJ file".

### PAY-14 · medium · open · Presenting a bounced cheque again erases the bounce (needs a migration)
Statement, deposit slip and journal no longer show that it bounced, even in a closed month; [old PAY-04]. `payments.rejected_at`, `reject_reason` and `deposit_id` are cleared. Proposed table, not generated: `payment_rejections(id, payment_id → payments, deposit_id → payment_deposits null, rejected_at text not null, reason text, represented_at text null, created_by)`, filled on "rejected", closed on "pending", read by statement, slip and ledger. The audit log keeps the facts meanwhile.

## Questions

### PAY-15 · medium · question · Dates of « Encaissé » and « Impayé » are always today
A cheque the bank returned on 30/12 and recorded on 02/01 is dated 02/01, in the next month and year. The API accepts a date, the screen does not ask. Recommendation: a date field, today by default, in both dialogs (workflow change).

### PAY-16 · medium · question · Large cash payments are only reported when preparing the declaration
Too late for the user to choose another method. Recommendation: a note in the payment form from the configured threshold. Also, several payments below the threshold for one purchase are not added up [old PAY-06]: does the law add them? For the expert-comptable.

### PAY-17 · medium · question · Supplier credit note dated in a closed month has no reception date
Invoices have one, credit notes do not [old ACC-07]. Which month must take the TVA back? For the expert-comptable.

### PAY-18 · medium · question · Rules and rates for the expert-comptable (nothing changed)
Location: `shared/src/accounting.ts` (`DEFAULT_TAX_SETTINGS`, `computeDeclaration`), `shared/src/tej.ts`, `docs/fiscalite/OBLIGATIONS.md`.
1. Default withholding rate proposed when the supplier's regime is unknown: 1 % comes first, 1,5 % is said to be the general case.
2. 25 % of TVA withheld by public customers is typed by hand; TVA on services counts at the invoice, not at payment.
3. Sales under suspension of TVA: amounts to report separately.
4. Timbre on credit notes; TCL computed on turnover with TVA.
5. Measures of the 2027 finance law to compare with the defaults.
6. After a reopening, the penalty is estimated on the difference only: confirm.

### PAY-19 · low · question · Comfort and safety nets
Warn when the same cash payment is entered twice; write off differences of a few millimes; undo « Encaissé ». Policy choices, not done.

## Checked and found correct

- Recalculated from the raw rows by a separate Python/SQL script, on the 25-month demo company, before and after the fixes: 833 customer and 203 supplier documents, every balance, remaining amount, aged balance, statement (running balance, opening and closing at 4 dates), pending effects, unallocated amounts, list totals, dashboard figures; 25 declarations (TVA per rate, FODEC, timbre, TCL, withholdings, credit carried) and their journals: 0 differences. 222 sales TVA groups differ by 1 millime from base x rate: this is the "exact TTC price" setting.
- Random sequences after the fixes (pay, over-allocate, reallocate, bounce, present again, refund, cancel, credit notes), invariants after each step: 12 seeds x 90 steps for customers and for suppliers pass. Permanent version: 4 x 60 (`MONEY_SEEDS`, `MONEY_STEPS`). A run of 30 seeds was killed by the memory cap, not by a failure.
- Same payment sent 5 times at once: 1 accepted, 4 refused (permanent test). Ctrl+S three times in the form: 1 request.
- TEJ XML: escaping (`L'Oeil & Fils <SARL>`), sum of `MontantRS` = withholding of the payment, date 31/12, file name.
- Closed month refuses documents; filed figures stay frozen; deadlines on week-ends and fixed holidays; January/December boundary with a fixed date.
- Browser as compta and gerant: balances, effects, statement, declarations, TEJ, dossier, journals, deadlines, withholdings, new supplier payment: no error in the console. As admin: prints of a bounced receipt, a certificate and a statement, reopening of November, presenting a cheque again.
- The new tests were run against the old code: 8 fail there, all pass now.

## Not covered

- The TEJ file was not validated against the official XSD nor sent to the platform.
- The Excel files were not opened in Excel; their content is covered by the existing tests only.
- PAY-04 and the web part of PAY-05 have no automated test.
- Leap years: month ends use calendar functions (read, and 25 months recalculated), no dedicated test on 29 February.
- Religious holidays are not known to the app (documented limit).
- Payments sent by two separate server processes (the app runs as one).

### PAY-20 · low · fixed · Two cancellations of a payment at the same moment were both accepted
Lead from the stock audit, reproduced by the coordinator: both answered 200, two entries in the activity log, the second reason replaced the first. `payments/module.ts` read the payment before waiting for the request body; now after it (also for the withholding certificate). Tests: `money.test.ts` "a payment cancelled while something else happens to it". The mix cancel + deposit slip could not be reproduced; it is guarded by the same change and a test.
