# Goods: stock, purchases, replenishment (GDS)

Tests: `api/src/goods.test.ts` (one scenario per finding, each seen failing on 6d64b84) and `api/src/stock-random.test.ts` (random sequences against an independent model).

### GDS-01 · high · fixed · Cancelling the invoice of a BL or receipt moved its services in stock
BL or receipt with 3 articles + 1 service, invoiced, invoice cancelled: the ledger got `sale -1` / `receipt +1` for the service, and a CMP of 50,000 was stored for it. A user without the negative-stock override was refused the cancellation ("il manque 1" of a service). Was STK-02 of 2026-12-28, still open.
Cause: `takeOver` in `api/src/modules/stock/service.ts` did not look at the product type. Fixed in `chainState`/`takeOver`; test "services"; commit "Keep services out of the stock…".
Left as is: movements already recorded on services in an existing database (see "Existing data" below).

### GDS-02 · critical · fixed · Two simultaneous cancellations of a receipt took the goods out twice
Stock 10 + receipt of 4; two `POST /purchases/documents/:id/cancel` at once (double click, two users): both answered 200 and the stock went to 6 instead of 10, with no trace but two `receipt_cancel` rows.
Cause: `purchases/module.ts` read the status before `await body()` and never again. Now read after it; test "cancel a receipt once"; commit "Cancel a purchase once…". Same defect in sales: fixed by the sales agent in the same way (there the stock was already protected). Same read-before-await in `payments/module.ts` (`/:id/cancel`, `/:id/certificate`): reported to the money area, not tested here.

### GDS-03 · critical · fixed · The average cost (CMP) kept traces of cancelled receipts, and moved on zero-price documents
The CMP was computed one way on a receipt (from the stored average) and another way on a cancellation (from the ledger), and a receipt without price stored the average of the moment as if it were a purchase price. Reproduced:
- 10 @10,000, then 10 @90,000 by mistake, then 10 free, mistake cancelled: CMP 30,000 instead of 10,000.
- 10 @10,000, 10 free, 10 @70,000 (CMP 30,000); the free receipt invoiced at 0: CMP 36,667.
- Stock of 10 with no known cost, 10 @130,000 by mistake, one sale, cancelled, then 10 @13,000: CMP 68,421 instead of 13,000 (STK-09a of 2026-12-28).
- Opening stock entered at 10,000, supplier price then 20,000, 8 @30,000 (CMP 25,000); entering and cancelling any other receipt: CMP 20,000.
- An article never received got a frozen "CMP" after such a cancellation and no longer followed its supplier's price.
Consequence: stock value, margins, floor prices and the loss control wrong. Cause: `updateAverageCost`/`costOnHand` against `recomputeAverageCost`, and `repriceReceipts`, in `stock/service.ts`. Now one replay of the ledger for all. Tests "costs" (4) and the do/undo check of `stock-random.test.ts`.
Existing databases: a CMP already off is corrected at the next receipt, invoice, credit note or cancellation touching the article, not before. Two articles of the demo differ from a naive replay (4,703 / 4,678 and 4,717 / 4,704): that is the convention "goods held before the first receipt are worth their last reference cost", kept.

### GDS-04 · critical · fixed · Two count sheets with the same article applied the same difference twice
Stock 20, two draft sheets counting 18, both validated: 18, then 16. Worse with a complete inventory: 20 recorded, a complete sheet sets the uncounted article to 0, a second sheet counting 19 of it is validated: stock -1 instead of 19. Was STK-03.
Cause: `levelAfter` in `stock/service.ts` took the differences of other counts for goods that moved. Fixed there; tests "counts" (2) and the random sequences (12 of 25 long sequences failed on it before); commit "Correct an article counted on two sheets once". A count twice in two places (one article on two shelves) must be on one sheet: written in the handbook.

### GDS-05 · high · fixed · Cancelling a receipt after a supplier credit note took the goods out twice
Order of 10, received and invoiced from the order; credit note returning 6 on the invoice; then the receipt is cancelled: 16 units left for 10 received (stock 14 -> 4 instead of 10). Mirror of SAL27-07, found by comparing with it.
Cause: `onPurchaseDocumentCancelled`. What a credit note already sent back stays out once, and the CMP replay follows. Test "credit notes"; the random model applies the rule to sales and purchases. The commit contains the identical hunk of audit/sales in `onSalesDocumentCancelled`, so that the model holds on this branch too: it should merge without conflict.

### GDS-06 · high · fixed · Orders of a closed depot reserved nothing where the goods would leave from
Order of 4 for depot B, B then deactivated: the delivery takes the goods from the default depot, but the 4 stayed reserved in B, so the default depot showed 10 available instead of 6 (they can be promised twice). Awaited supplier orders likewise: replenishment of the default depot ordered them again.
Cause: `reservedQuantities`, `onOrderQuantities`, `needs` read the depot of the document without checking that it is active, `warehouseForDocument` does. Now one rule (`documentWarehouseSql`). Test "depots" 1.

### GDS-07 · medium · fixed · Goods silently recorded in another depot
Merging orders of depots A and B puts everything in A (STK-07); a draft whose depot was deactivated goes to the default one. Neither was said. Both are now a warning at validation (sales and purchases), explained in the handbook. Test "depots" 2. Merging itself is unchanged.

### GDS-08 · medium · fixed · Archived variants were proposed for replenishment
A size archived with a threshold still came up in "sous le seuil" of a new order and would be ordered; the stock list itself hides it. Cause: `purchases/needs.ts` checked only the product. Test "replenishment" 1. Also: a threshold on an unknown article or depot answered 500, now 404 (STK-10).

### GDS-09 · high · fixed · With "les factures directes sortent le stock" off, an invoice still freed the reservation
Settings off: customer order 6 of 10 in stock, invoiced from the order: on hand 10, reserved 0, so all 10 could be promised again (should be 6 reserved until the BL). Supplier order of 10, invoiced: nothing awaited, and the 10 were proposed again for replenishment. Was STK-04. Cause: `openQuantitySql` in `lib/chain.ts` ignored the settings. Test "replenishment" 3. The lists of orders still to deliver/receive follow the same rule. Left open (rare): order -> receipt and order -> invoice, receipt cancelled, default settings: on hand 0 and awaited 0, because the invoice still counts as served.

### GDS-10 · medium · fixed · The dashboard claimed supplier invoices that exist
Order of 10, receipt, and the invoice made from the order instead of the receipt: "1 réception sans facture … 1 190,000, réclamez la facture". Was STK-08. Also with partial quantities (order 10, received 4, those 4 invoiced from the order). Now the whole chain is compared (`uninvoicedGoods` in `lib/chain.ts`), used by the radar and « Demander ». Tests "radar" (2).
For the sales area: `uninvoicedDeliveries` (audit/sales) still claims the partial case (order 10, BL 4, invoice of 4 from the order: 4 claimed). By reading only; `uninvoicedGoods(db, "sales", before)` is written for both modules and could replace it after the merge.

### GDS-11 · medium · fixed · Purchase documents linked to documents they have nothing to do with
(1) A receipt made from an order, then moved to another supplier (lines typed again), stayed linked to the order of the first one, which could no longer be cancelled ("Des documents ont été générés…"). (2) Merging a finished order with an open one linked and quoted ("Origine : …") both, and took the depot of the finished one. Mirror of SAL27-10/11. Cause: `writePurchase`, `convertPurchases`. Tests "links between purchases" (2).

### GDS-12 · medium · fixed · ABC class wrong after a cancelled sale or a return when the cost had changed
Sold 1,000 at a cost of 400 and 900 by mistake, cost then 2,200, mistake cancelled, 200 returned: the value "sold" became negative and the best seller fell from A to C (and was no longer first in "à commander"). A cancellation is recorded at the cost of its own day, and was subtracted from sales at another one. Cause: `abcClasses` in `stock/abc.ts`. Test "ABC". On the demo the 37 classes are unchanged (largest difference of value 0.01 %).

### GDS-13 · medium · fixed · Adjustments and transfers went below zero without a word
README: whoever may override negative stock "gets a warning and can confirm". For stock operations there was none: an admin or manager validating -3 on an empty article got stock -3 and a success message (the same for everybody in "avertir" mode). Cause: operations had no `/check`, and `validateOperation` dropped the warnings. Added `GET /stock/operations/:id/check` and the usual confirmation window. Test "stock operations".

### GDS-14 · medium · question · A stocked article can be changed into a service while it still has stock
Reproduced through the API: PUT /products/items/:id with type "service" on an article with stock answers 200 without a word. What happens next, by reading: its levels and CMP stay, its later documents no longer move stock. Choice: refuse while stock is not zero (recommended), or warn. Code is in products (catalog area), not touched.

### GDS-15 · medium · question · "Sous le seuil" for all depots hides a depot that is short
Stocks and thresholds are added up over the depots. Demo: 2 low articles in the list and dashboard, but the new-order screen offers 6 more that are below the threshold of the main depot (was STK-10). Recommended: low = low in at least one depot, for filter, radar and ask alike.

### GDS-16 · medium · question · The supplier price is per product, and the last document typed wins
Reproduced, `updateSupplierPrices` in purchases/service.ts:
- a receipt with two variants at 10,000 and 15,000: both variants then propose 15,000. Recommended: a price per variant when they differ.
- a receipt dated 60 days ago at 12,000, typed after a newer one at 20,000: the proposed price becomes 12,000. Recommended: keep the price of the latest date.

### GDS-17 · medium · question (accountant) · Stock value: closing and stock screen differ
Articles without CMP: closing.ts `stockValue` takes the highest unit cost of their movements, the stock screen the supplier reference. Demo: 27,720.949 against 27,807.069 DT. For a past date, closing uses today's CMP. There is no dated valuation or export of the stock (was STK-05).

### GDS-18 · low · question · Smaller choices
- A supplier invoice cannot be matched to the millime of the paper (was STK-06).
- The CMP is a whole number of millimes: coarse for articles costing a few millimes (was STK-10).
- The API accepted 1.5 piece on an article without a unit. Not retested with a unit that refuses decimals.
- A depot that still holds stock can be closed (reproduced, 200); its goods then cannot be transferred (422) until it is reopened. A handbook tip says so; recommended: a warning.

### GDS-19 · low · open · Not fixed
- CMP position of a receipt that takes over the stock after cancelling an invoice validated before it (was STK-09b). Rare.
- Operation screen: live quantities for the first 500 lines only, all ids in the address. By reading, not reproduced.
- Receipt cancelled while its order is already invoiced: awaited quantity shows 0 (see GDS-09).

## Existing data (decision of the coordinator, no migration generated)
Databases used before GDS-01 may hold `stock_movements`, `stock_levels` and `stock_costs` rows for products of type service or consumable; closing.ts counts them, as it does not filter on the type. Count first: `select count(*) from stock_movements m join product_variants v on v.id=m.variant_id join products p on p.id=v.product_id where p.type<>'stock'` (0 on the demo). An article changed from stock to service (GDS-14) also shows up there and is not an error of GDS-01: do not delete blindly. CMP values falsified by GDS-03 stay until the article is next recomputed, and zero-price receipts recorded before the fix keep the average stored as their cost, so those are not corrected by a recomputation.

## Checked and found correct
- Demo ledger, 4,465 movements recomputed in Python: no level differs, none negative, no service. CMP equal for 42 of 44 articles; the 2 others differ by 25 and 13 millimes, explained by the order convention.
- 593 demo purchase documents recomputed (net, FODEC, TVA per rate, stamp, total): no difference.
- Stock value: list = recomputation = dashboard.
- Random sequences with invariants: 25 seeds x 150 steps passed on df7d78b and 12 x 150 after GDS-05; 12-13 of 25 failed before the fixes. Since the later fixes only the default 3 x 70 was run.
- Concurrency: double validation 200/409; two operations on the same stock, second 409; double cancel 200/409.
- Cost visibility as magasin: no cost in levels, sorts, ABC, movements, operations, lookup, product; needs 403. `stock.value` in /core/radar was not checked one by one.
- Edges: 9,000,000 x 800 DT receipt correct; above the limit 422. Needs follow order, partial receipt, close and reopen (10, 0, 0, 6, 0). Offers sorted by preferred supplier, then net price, unknown price last; minimum quantity applied.
- Browser as gerant and magasin: orders for 2 suppliers from the selection, receipt validated by double click once, count draft, warning below zero. No page error, no 4xx/5xx.
- Server under about 1,900 requests: 202-240 MB RSS.

## Not covered
Deleting several drafts by clicking (API test only), lead time in the offers (reading only), phone, heavy load, customs costs, decimals refused by a unit. RADAR-2 test was not run against the old code.
