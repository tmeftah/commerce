# Sales audit (SAL) — instance copy, port 4311, 28/12/2026
Scripts: work/sales/s1.mjs … s4.mjs, fuzz.mjs, ui.mjs, w.mts. Amounts in DT.

## SAL-01 — A — CONFIRMED — A taxable customer is invoiced at 0 % TVA after an exempt customer or an old exemption, with no warning
Location: api/src/modules/sales/service.ts:132 (only exempt → 0, never the reverse), :201 validateDocument (does not recheck), convert and duplicate keep taxBp; web/src/modules/sales/document-editor.tsx:196 `changeCustomer` / applyTerms (price and discount only), :420 addItem stores taxBp 0.
Repro (each: 1 000 or 100 DT HT, article at 19 %):
- UI, gérant: new invoice for an exempt customer, add article, change the customer to a taxable one, save → TVA 0 (expected 19). `check` empty.
- « Corriger la facture » exempt → taxable customer (the feature's main use): accepted, TVA 0, snapshot vatExempt=false.
- BC made while exempt, exemption removed, BC → facture: FA validated with TVA 0, expected 190. Same with « Dupliquer » as gérant.
- Draft saved, then the exemption changes, validate: TVA stays 0 for a taxable customer; or TVA 190 for a customer whose snapshot says exempt.
The declaration's checks do not mention these invoices ("vente sans TVA sans n° d'attestation" looks at exempt customers only).
Consequence: undeclared TVA, owed by the company with penalties.
Fix: (1) at validation of quote/order/BL/invoice, compare each catalogue line with the product rate and the customer's exemption: warn « TVA à 0 % alors que le client n'est pas exonéré » (and the reverse); (2) changeCustomer: restore the product's TVA when leaving an exempt customer; addItem keeps item.taxBp (taxOf already displays 0); (3) same check in taxChecks. Effort M.

## SAL-02 — A — CONFIRMED — After a full avoir the BL or order can never be invoiced again; the hand-typed replacement takes the goods out twice, silently
Location: api/src/lib/chain.ts:52 `carried()` (credited invoices still count), :163 linkCandidates (quota 0 → no candidate, so no warning).
Repro: stock 100. BC 10 → BL → FA. Avoir total, « Retour en stock » unticked (customer keeps the goods). BL → facture: 409 « Tout a déjà été transformé en factures », same from the BC. New invoice by hand: check = [] ; stock 80, expected 90.
With « Retour en stock » left ticked although nothing came back, stock ends right (90), but nothing says so and the hint says the opposite.
This is the path the owner's own rule imposes (invoice already given → avoir) for a price too low, wrong wording, wrong matricule.
Fix: in `carried` for type invoice, deduct quantities credited without goods back (restock=false, not a price correction) so that BL/BC can be re-invoiced, linked, with no movement. Smallest step meanwhile: linkCandidates warns on a BL whose invoice was credited. Check the return/creditable maths and the same function for purchases. Effort M.

## SAL-03 — B — CONFIRMED — Return, then price correction, then return of the rest: wrong price, refused or over-credited
Location: api/src/lib/chain.ts:102 correctedPrice divides the correction by the whole invoiced quantity, not by the quantity it covered. (V11, reported fixed, works only when the correction comes first.)
Repro: FA 10 × 100. Avoir 4 returned. Correction −20 on the 6 proposed. Return of the 6: proposed price 88 (expected 80), validation refused: 628,320 > 571,200.
Workaround: type 80 by hand. Fix: deduct per unit = correction net / quantity corrected (weighted when several). Effort S.

## SAL-04 — B — CONFIRMED — Saving a return without the price right puts the full price back
Location: service.ts:96 (unitPrice taken from src, not correctedPrice).
Repro: FA 10 × 100, correction −20. User with credit_note rights, no sales.prices.override: avoir proposed at 80; quantity changed to 5, save → price 100, validated: 500 credited instead of 400. No default role has this combination (needs a custom role).
Fix: for credit_note use correctedPrice(tx,"sales",src). Effort S.

## SAL-05 — B — CONFIRMED — Avoir can bring back goods that were never sold
Location: api/src/modules/stock/service.ts:303 quantityToReturn: a line without sourceLineId returns its full quantity; service.ts checkSalesRules has no rule for it. The editor allows adding or duplicating lines on an avoir (document-editor.tsx addItem, duplicateLine).
Repro: FA 10 × 100 of article A; its avoir replaced by 900 × article B at 1 DT: no issue, B 5 → 905. FA of 1 × 1000; avoir of 9 unlinked at 100: 9 returned for 1 sold.
README says an avoir from an invoice "never brings back more than what had left".
Fix: on an avoir with an invoice source, warn on unlinked stock lines and move nothing for them. Effort S.

## SAL-06 — B — CONFIRMED — Cancelling a BL after an avoir adds phantom stock
Location: api/src/modules/stock/service.ts:355 onSalesDocumentCancelled (reverses the sale without looking at returns of the chain).
Repro: stock 100. BC 10 → BL and BC → FA directly. Avoir with return: 100. Cancel BL: accepted, stock 110.
Fix: reverse at most stillOut() of the chain, or refuse « des articles ont déjà été rendus par AV… ». Effort S.

## SAL-07 — B — CONFIRMED — Invoice fully credited, then BL made from it: goods leave without a movement
Location: stock/service.ts:235 chainState (`moved` counts sales, not returns).
Repro: direct FA 10 (90), avoir with return (100), FA → BL validates with no warning, stock stays 100, expected 90 or refusal.
Fix: warn or refuse FA → BL for quantities already credited. Effort S.

## SAL-08 — B — CONFIRMED — A BL whose order was invoiced directly is reported as not invoiced, with advice to pay its TVA
Location: api/src/modules/accounting/service.ts:199-205; same direct-children logic in sales/radar.ts (« livraison non facturée ») and in the list's pendingLines (module.ts:118).
Repro: BC 10 → BL, BC → FA 10. BL → facture answers « Tout a déjà été transformé ». The declaration still lists the BL in « livraisons du mois non facturées … ajoutez leur TVA » (BL26-00153). The radar was read in code, not run.
Consequence: TVA paid twice if the advice is followed. unbilledDeliveries (credit limit) does it right with ChainQuota.
Fix: use ChainQuota("sales","invoice",{validatedOnly:true}) in the three places. Effort S/M.

## SAL-09 — B — CONFIRMED — The printed avoir does not name its invoice
Location: web/src/modules/sales/print.tsx:61 (the invoice number shows only when there is no source).
Repro: AV26-00144 made from FA26-00592, print page: the invoice number is absent; it is only in the internal notes. It also reads « Net à payer ».
Fix: « Avoir sur facture FA… du … » from d.sources (add BL numbers on an invoice); « Net à votre crédit ». Effort S.

## SAL-10 — B — CONFIRMED — A barcode in the quantity field can make the whole document list fail
Location: api/src/modules/sales/validation.ts:33-34 (no upper bound); sum() in module.ts:127.
Repro: two draft orders of 6 191 234 567 890 × 850: accepted. GET /documents?type=order → 500 (integer overflow) for everyone until the drafts are deleted. One such draft already falsifies the list total, and amounts above 2^53 are no longer exact.
Fix: max quantity (e.g. 1 000 000 units), max price, and refuse a line above 2^53. Effort S.

## SAL-11 — B — CONFIRMED — A seller without the price right can still set prices
Location: service.ts:78 (priceListId taken from the client), writeDocument (free lines not controlled); editor: price list select and free lines open to all.
Repro, account commercial: same article 82,353 / 77,430 / 74,118 by choosing Détail / Gros / Revendeur, no issue raised. Free line « Perceuse » at 0,001 DT, TVA 0 %: no issue; and no stock moves.
Fix: warn when the list is not the customer's or a free line has a price, or require sales.prices.override for the list. Owner to decide. Effort S.

## SAL-12 — C — CONFIRMED — Amount in words
shared/src/words.ts:33,45. « quatre-vingts mille dinars » (should be quatre-vingt mille), « un million dinars » (un million de dinars). Effort S.

## SAL-13 — C — CONFIRMED — Totals that include more than they say
- Invoice list « Total TTC (hors annulés) » includes drafts: 1 validated at 120 + draft 596 → 716 (module.ts:127).
- Customers API `invoiced` ignores avoirs: fully credited invoice still 1 191 (module.ts:337), shown as « Facturé TTC » in the customer list (customers.tsx:57).

## Verified OK
- Document maths: 20 000 random documents against BigInt: line gross, TVA per rate, sums exact. Printed line TVA is not shown, so the ≤ 5 millimes gap line/group has no effect.
- Random sequences: 6 seeds, about 1 400 operations (create, convert partial/merged, link, validate, delete, cancel, close, correct). After each: ledger = levels, delivered/invoiced ≤ origin, credited ≤ invoiced, totals = lines, no number gap. Three runs without BL cancellation also matched an independent stock model. One alert (more out than max(delivered, invoiced)) was examined and is right: separate units on separate branches.
- 24 concurrent validations of 12 invoices: 12 consecutive numbers, 12 refusals. 3 concurrent conversions: one accepted.
- Closed period: cancel, correct and backdated avoir refused.
- Dashboard month = invoices − avoirs in SQL.
- Printed: seller name, address, MF, RC; customer name, address, MF, exemption number; TVA per rate; timbre; total in words; draft and cancelled marks.

## Not covered
Purchases side of chain.ts; payments; multi-page or paper print; year change with the clock moved (read only); radar run; change of FODEC rate or timbre setting; legal texts not re-read (whether the customer's address is mandatory on the invoice should be asked: an empty address raises nothing).
