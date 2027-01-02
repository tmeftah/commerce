# Sales (SAL27): devis, commandes, BL, factures, avoirs, pricing, customers

### SAL27-01 · medium · fixed · A TVA of 0,001 DT at the 0 % rate
An article at 0 % TVA with FODEC, sold from a TTC list: 2 916 × 1,223 TTC less 5 % gave net 3 371,100, FODEC 16,856 and **TVA 0 % = −0,001** (or +0,001 with other figures); the line and the TVA recap of the document showed it, and it went into the TVA of the month.
Cause: `exactLines` in shared/src/sales.ts puts the rounding of an exact TTC price in the TVA, whatever the rate. Found by fuzzing 60 000 documents against a BigInt oracle.
Fix: at 0 % the HT takes the rounding. Test: shared/src/sales.test.ts "never make a TVA at 0 %". After the fix, 200 000 random documents match the oracle with no negative amount.

### SAL27-02 · low · fixed · Total in words misspelt (SAL-12 of December)
« quatre-vingts mille dinars », « un million dinars » on printed invoices. Now « quatre-vingt mille », « un million de dinars ». shared/src/words.ts, tests in shared/src/sales.test.ts.

### SAL27-03 · high · fixed · A pasted or mistyped price silently becomes 0
Pasting `1.234,500` or `1,234.500` (bank, Excel) in a price, discount or any amount field gave 0,000 without a message; so did a letter typed by mistake. In a discount it means no discount, in a price a free article (blocked at validation by default, but not when the control is off).
Cause: web/src/components/ui/input.tsx kept the former value only for fields that take a scan (quantities); `parseScaled` refused grouped numbers.
Fix: both separators are read when the groups of three are right; other text shows the field in red and keeps the former value. Test for the parsing: shared/src/sales.test.ts; for the field: checked in a browser (see the end).

### SAL27-04 · medium · fixed · The printed avoir does not name its invoice (SAL-09 of December)
An avoir made from FA26-00592 printed only the customer's own reference, and « Net à payer ». It now prints « Facture d'origine : FA26-00592 du 14/02/2026 » and « Net à votre crédit ». shared/src/print/data.ts, test in print.test.ts. Custom templates that use {Document.Reference} follow.

(SAL27-05 to -13: one commit, "Avoirs: right price after returns…"; tests in api/src/sales-audit.test.ts, all 10 seen failing without the fix.)

### SAL27-05 · high · fixed · Return, then price correction, then return of the rest: refused (SAL-03 of December)
Invoice 10 × 100. Avoir of 4 returned, avoir of −20 on the 6 left, avoir for the 6: proposed at 88 instead of 80, and refused (628,320 > 571,200). A correction on 3 pieces of 10 also lowered the price of all ten.
Cause: `correctedPrice` (api/src/lib/chain.ts) spread the correction over the whole invoiced quantity. Now: what is left to credit ÷ quantity left, rounded down, only when there was a correction. Same function for purchases.

### SAL27-06 · high · fixed · Without the price right, saving an avoir puts the full price back (SAL-04 of December)
Corrected price 80, quantity changed, saved by a user without « Modifier prix »: 100 credited per piece. `writeDocument` now uses the corrected price.

### SAL27-07 · high · fixed · Cancelling a BL after an avoir creates stock (SAL-06 of December)
Stock 100; BC 10 → BL, BC → FA, avoir with return (100), cancel the BL: stock 110. Now 100. `onSalesDocumentCancelled` in api/src/modules/stock/service.ts gives back at most what is still out of the chain.

### SAL27-08 · high · fixed · Invoice (or order) whose goods came back could still make a BL, with no stock movement (SAL-07 of December)
FA 10, avoir with return, FA → BL or BC → BL: validated without a warning, the goods leave and the stock stays at 100. `ChainQuota` now counts goods returned before any BL as no longer to deliver; the message says « ou rendu par un avoir » and the handbook says to make a new BL. Purchases get the same rule (receipt after a supplier credit note).

### SAL27-09 · medium · fixed · An avoir can bring in articles that are not on its invoice, silently (SAL-05 of December)
Avoir of a 10-piece invoice, its line replaced by 900 × another article at 1 DT: no message, stock 5 → 905. A warning now names these lines and quantities before validation (not refused: a mixed return is possible).

### SAL27-10 · high · fixed · An avoir could be moved to another customer and keep the link to the invoice
Avoir draft from the invoice of A, customer changed to B, lines typed by hand: validated for B, linked to (and limiting) A's invoice. The same way a BC of A could no longer be cancelled because of an invoice of B. Links to a former customer's documents are now removed on saving, and the avoir is refused like any avoir without invoice.

### SAL27-11 · medium · fixed · Links missing or too many
Through the API, a line with `sourceLineId` in a new document made no link: the order could be cancelled under its invoice. And merging BL of which one was already fully invoiced linked that one too: it was printed in « Origine » and could no longer be cancelled. `linkSources` derives the links from the lines.

### SAL27-12 · medium · fixed · BL reported as not invoiced although their order was (SAL-08 of December)
BC 10 → BL, BC → FA: the dashboard, « Demander » and the story of the BL said 1 190,000 DT to invoice, "act". `uninvoicedDeliveries` now follows the whole chain, like the declaration and the credit limit.

### SAL27-13 · medium · fixed · « Facturé TTC » of the customer list ignored avoirs (SAL-13 of December)
Invoice 1 191,000 fully credited: still 1 191,000 in the column and the total. Now less the avoirs.

### SAL27-14 · low · fixed · Two cancellations at the same moment are both accepted
Status read before the body was received: both 200, two audit entries, the second reason replaced the first. Stock was not touched twice. Now 200 + 409.

### SAL27-15 · low · fixed · « Erreur interne du serveur » when the chosen price list was deleted meanwhile
Draft open with a price list, another user deletes the list, save: 500. Cause: the database refused the unknown id and the error was not translated outside the generic screens. Now 422 « Liste de prix introuvable : elle a été supprimée. Choisissez-en une autre. », and `app.onError` translates every unique/foreign key refusal of the database into a 409 (api/src/app.ts). Test in sales-audit.test.ts, seen failing (500) without the fix.

## Questions (owner or expert)

### SAL27-16 · medium · question · The same number on a facture and an avoir
Paramètres accepts the same prefix for two document types, or a format without {PREFIX}: an invoice and an avoir can then both be FA27-00001. Recommended: refuse identical prefixes between types of the same module (purchases have their own numbers).

### SAL27-17 · medium · question · The exemption attestation has no dates
A customer exempt from TVA carries an attestation number only; nothing says when it expires and invoices stay at 0 %. Recommended: from/to dates and a warning at validation outside them. Needs a migration (two nullable text columns on `customers`) and the expert's word on the rule (date of invoice or of delivery).

### SAL27-18 · low · question · Customer twice with the same matricule fiscal
Accepted without a word. Recommended: a hint « existe déjà : C0012 … », not a refusal (branches of one company share it).

### SAL27-19 · low · question · Draft of a deactivated customer
Validates without a word. Recommended: a warning, in the permissive spirit of the other checks.

## Open

### SAL27-20 · low · open · List badge « Partiel / Transformé »
`pendingLines` (api/src/modules/sales/module.ts) counts direct children only: an order invoiced directly still shows as to deliver from its point of view. Display only; quantities and refusals follow the whole chain.

### SAL27-21 · low · fixed (see CAT-28) · `%` and `_` in the search of a list match everything
No data at risk. To treat at once in all lists.

### SAL27-22 · low · open · The editor says « Net à payer TTC » on an avoir
The print is right. On screen the label stays.

### SAL27-23 · medium · fixed (see GDS-02 and GDS-11) · Purchases, by analogy with SAL27-10, -11, -14
Read in api/src/modules/purchases: links kept after a change of supplier, a finished source linked in a merge, cancel route reading the status before the body. For whoever audits purchases.

### SAL27-24 · low · fixed (see PAY-05) · Default date of a payment between midnight and 1 h
web/src/modules/payments/components.tsx:118 uses `new Date().toISOString().slice(0, 10)`: yesterday in Tunis during that hour. Payments area.

## Checked and found correct
- Totals: independent BigInt oracle, 200 000 random documents after SAL27-01: 0 difference, TVA at most 2 millimes from base × rate. Amount typed → shown → typed again: 300 000 round trips.
- Stored data: 1 718 documents of the three-year demo: net = lines, total = net + FODEC + TVA + timbre, no gap in the numbers.
- Random sales (api/src/sales-random.test.ts, kept with a fixed seed), 500 steps × 8 seeds: totals, numbering, validated documents unchanged, links, each unit delivered and invoiced once, avoirs ≤ invoice, stock = movements, turnover, balances.
- Concurrency over HTTP: 3 validations at once → 1 accepted and 2 × 409; 2 transformations → 201 + 409; correct + cancel → right stock.
- Numbering: documents dated 30/12, 31/12 and 01/01 entered out of order take the series of their own year, without gap or double.
- Lists (HTTP): each type × 6 filters × 10 sorts, paginated: ids, count, totals and order right, no page above 400 ms. No export of the sales lists exists.
- Credit limit: warning with the right amount on an order above it. Deleted price list: the draft falls back on the default, its prices stay.
- Articles and customers used in documents cannot be deleted (409); duplicate customer code 409.
- Editor in Chrome as gerant and commercial: quantity 12,5, double Ctrl+S, unsaved guard on Escape, draft changed in another tab (message + Recharger), Ctrl+Maj+Entrée: as documented, and the total on screen = the API's. As gerant also: price 1.234,500 pasted → 1234,500, « 12x » marked invalid and the former price kept (SAL27-03), free line with 7,5 % discount. commercial: prices read-only, « Transformer en… » without Facture. Change of customer on a transformed draft: refused with its reason (both users), nothing saved.

## Not covered
- The clock itself at midnight and on 31 December: dates were given, the server time was not moved; the time zone was checked by reading (TZ=Africa/Tunis in Dockerfile and dev compose).
- Changing the number format in the middle of a year with documents already issued: read, not run.
- Undo in the editor fields, and a real clipboard paste (the value was set in the field, not pasted with Ctrl+V).
- An article or a warehouse archived while a draft uses it: not run in this audit.
- Credit limit in « block » mode, and on invoices and BL: read only.
- PDF output compared with the stored totals document by document: the print data was tested, not the rendered pages.
