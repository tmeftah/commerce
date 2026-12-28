# Purchases and stock (STK)
Scripts: `$S/work/stock/` (h.mts harness, s1..s4.mts scenarios, rand.mts/rand2.mts random model). Run from `api/`: `node --import tsx <script>`. All in-process on throwaway databases. Tested as admin unless stated.

## STK-01 · A · CONFIRMED · A supplier avoir never corrects the CMP
`api/src/modules/stock/service.ts:415-428` (credit_note branch: only posts purchase_return, no cost work); `module.ts` hook calls `repriceReceipts` for invoice/receipt only.
Repro (s1 #2, s2 C, s3):
- Buy 10 @10, then 10 @100 by mistake: CMP 55. Full avoir of the 2nd invoice: 10 left, CMP still 55, stock value 550 DT. Cancelling the same invoice instead gives CMP 10, value 100 DT. A sale at 30 is then reported "Vente à perte ... coût de 55,000" (blocks a user without the override).
- Price-correction avoir (rebate, 10 units kept, 100 -> 80): CMP stays 100, expected 80.
Consequence: stock value, margin, floor price and loss control wrong until enough later receipts dilute it. README says "the supplier's invoice has the last word", but not its correction.
Note: taking a *normal* return out at the current CMP is an accepted convention; the rebate case and the avoir that cancels an invoice are not explained by it.
Fix: in `repriceReceipts`, deduct validated price-correction avoirs from the invoice cost, and call it on validation/cancellation of a credit_note. For a goods return, let `recomputeAverageCost` take purchase_return units off at the cost they came in at (or treat a full avoir like a cancellation). Effort M.

## STK-02 · B · CONFIRMED · Cancelling an invoice made from a BL/receipt moves its *services* in stock
`stock/service.ts:268-287` `takeOver` has no `products.type = 'stock'` filter (validation has one, lines 330 and 400).
Repro: BL (3 goods + 1 service) -> invoice -> cancel invoice: ledger gets `sale -1` for the service, level -1 (s1 #1b). Same after "Corriger la facture" (s4). User with sales.* but no stock.negative.override: 409 "Stock insuffisant — ART5 : il manque 1", ART5 being the service (s2 B): cancellation blocked. Purchases: receipt with service -> invoice -> cancel: `receipt +1`, and a CMP of 50 stored for the service, which then overrides a newer supplier price of 20 in the loss control (s4).
Demo data has 39 service/consumable lines on BL, so the pattern is ordinary. Goods quantities stay right.
Fix: join variants/products in `chainState` or skip non-stock variants in `takeOver`; clean-up migration for movements/levels/costs of non-stock products. Effort S.

## STK-03 · B · CONFIRMED · Two count sheets of the same article apply the same difference twice
`stock/service.ts:642` + `levelAfter` 155.
Repro (s1 #3): stock 20, two draft counts at 18, validate both: 18 then 16. Same with count 18 + adjustment -2 entered before validating the count: 16.
The editor does show "-2 depuis le comptage / Déjà compris" if the second sheet is opened again, but validation raises no warning (operations have no issues/check step).
Fix: ignore `count` movements in `levelAfter` when computing a count's expected quantity (they are corrections, not physical moves); warn when an adjustment was posted since the count. Effort S.

## STK-04 · B · CONFIRMED · With "invoice moves stock" off, an invoice still frees the reservation / awaited quantity
`api/src/lib/chain.ts:118-130` `openQuantitySql` counts invoices whatever the setting, while `chainState` (service.ts:246) does not.
Repro (s1 #4), both settings off: customer order 10, stock 10, reserved 10 -> invoice from the order: on hand 10, reserved 0, so all 10 can be sold again. Supplier order 10 -> invoice: on hand 0, awaited 0, Réapprovisionner orders the 10 again.
Also with default settings: order -> receipt and order -> invoice, cancel the receipt: on hand 0 and awaited 0 (s1 #13).
Fix: pass the setting (count invoices only when they move stock or have moved). Effort S/M.

## STK-05 · B · CONFIRMED (missing function) · No stock valuation at a past date, no export
`stock/module.ts:58-117` (levels: no date parameter), no csv use in `web/src/modules/stock`. `/movements` does not return `unit_cost`.
Consequence: the 31/12 inventory value can only be read on the day itself. Entries dated December but typed in January, normal here, change it, and nothing rebuilds the year-end figure for the accountant. The dossier fiscal has no stock sheet either.
Data exists: quantity = sum of movements with date <= D; CMP = replay as in `recomputeAverageCost` limited to that date.
Fix: `?at=YYYY-MM-DD` on levels, CSV export, one sheet in the yearly dossier. Effort M. Timely: the year ends in three days.

## STK-06 · B · CONFIRMED · Supplier invoice cannot be made equal to the paper to the millime
`purchases/service.ts:177` and `validation.ts`: totals always recomputed, no adjustment field.
Repro (s2 I): 2 lines of 100,005 at 7 %: app 215,011; a supplier rounding TVA per line prints 215,010. Paying the paper amount leaves 0,001 open (see known R10) and the TVA declared differs from the invoice.
Fix: optional "TVA de la facture" per rate, allowed within a few millimes of the computed amount. Effort M.

## STK-07 · B · CONFIRMED · Merging orders of two depots puts everything in the first one, silently
`purchases/service.ts:327` (`ext: first.ext`), same line in `sales/service.ts:442`.
Repro (s1 #9): order 5 for D1 + order 5 for D2 merged into one receipt: both lines in D1, /check returns no issue. The sales side was read, not run.
Related: a draft whose depot was deactivated before validation goes to the default depot without a word (`stock/service.ts:53-61`, s3 last scenario).
Fix: warn (or refuse to merge) when depots differ; warn when the chosen depot is inactive. Effort S.

## STK-08 · B · CONFIRMED · Radar claims a missing supplier invoice that exists
`purchases/radar.ts:7-13`: only looks at invoice lines whose source is the receipt line.
Repro (s1 #5): order -> receipt (90 days ago) and order -> invoice: radar "1 réception sans facture ... 119,000", "Réclamez la facture". The invoice covers the whole order.
Fix: use the chain (max received vs invoiced from the root), as ChainQuota does. Effort S.

## STK-09 · B (rare) · CONFIRMED · CMP wrong after some cancellations
`stock/service.ts:97-122`.
a) Opening stock with no known cost (no supplier price), wrong receipt @130, one sale, cancel the receipt: CMP stays 130 (`avg ??=` picks the sale's cost, itself derived from the cancelled receipt), then 10 @13 gives 68.421 instead of 13 (s2 A).
b) Order invoiced (10 @10) and received, all sold, 10 @30 received, invoice cancelled: the receipt that takes over is appended at the end of the ledger, CMP goes 30 -> 10 while the goods on hand were bought at 30 (s1 #10).
Fix: a) only take a fallback cost from adjustment/count movements; b) replay the take-over at the position of the movement it replaces. Effort S/M.

## STK-10 · C · CONFIRMED · Small ones
- "Sous le seuil", all depots: thresholds and stocks are summed, so 100 in D1 hides 0/10 in D3 (all: 0 article, D3: 1). `stock/module.ts:66-68`, `stock/radar.ts`. Reported as documented by the code comment, but a depot shortage never reaches the radar.
- CMP is an integer in millimes: 10 000 pcs @0,012 then 20 x 400 @0,015: CMP 12, exact 13,33 (-10 % of value). Only matters for articles worth a few millimes. Storing CMP in thousandths of a millime would fix it.
- Reference cost before the first receipt ignores FODEC (`products/service.ts:48-57`) while the CMP includes it: 1 % low.
- API accepts 1,5 pc for a unit without decimals (`allow_decimal`).
- `PUT /stock/levels/min` with an unknown article: 500 instead of 404.

## Owner decisions to confirm (not bugs)
- 10 + 1 free unit (line at price 0): CMP 10, value 110 for 100 paid. Documented ("price 0 leaves the CMP unchanged"); a line discount avoids it.
- Transport or other fees on the supplier invoice never enter the cost (10 @100 + 200 transport: CMP 100, not 120).
- Known A11 still true: FA 77 / FA-77 / FA077 all accepted, no alert.

## Verified OK
- Random model: 446 runs, about 3 900 steps, 2 seeds: orders, partial receipts and invoices in any order with price/FODEC changes, avoirs, cancellations, sales, transfers, counts. Quantity per depot always equal to an independent model; cached levels always equal the ledger; CMP identical to the model (max difference 0) in all runs with a known opening cost. The 19 differences with an unknown opening cost are STK-09a and the FODEC point in STK-10. The model uses the app's own conventions (avoir out at CMP, entry order), so it does not see STK-01 and STK-09b.
- Invoice dearer than receipt, invoice before receipt, price-0 receipt then priced invoice, cancellation giving the receipt price back.
- Closed period: receipt, receipt cancellation and stock operation refused; late invoice needs a reception date and brings goods in on that day.
- Closed order: awaited 0, transformation refused, reopening restores the rest.
- Cost hidden from a user without products.costs.view in the levels; movements and purchases refused without the right.
- Demo database: no level different from the ledger, no negative, no movement on a service.

## Not covered
Browser screens (code read only), non-deductible TVA in cost (the app has no such notion on purchase lines: goods bought with non-deductible TVA are costed HT), customs/import costs, concurrency, speed, backdated receipts beyond the documented entry-order CMP, « Rattacher » on purchases, supplier timbre beyond the 1 DT tick box, fiscal treatment.
