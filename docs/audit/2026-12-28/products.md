# Audit catalogue, prix, import, fiches (PRD)
Scripts: `$S/work/products/` (t1..t6.mjs API runs, pw.mjs browser run, round.mts rounding sweep, csv.mjs file decoding). Instance 4316, demo copy.
Times: all "observed" values below come from runs, unless "code only".

## PRD-01 — A — CONFIRMED — Changing an exempt customer for a taxable one leaves the invoice at TVA 0 %
- Where: web/src/modules/sales/document-editor.tsx:429 (addItem writes taxBp 0 for an exempt customer), :196-206 and :144-187 (changeCustomer/applyTerms restore price list and discount, not TVA); api/src/modules/sales/service.ts:120-132 (server recomputes TVA only without sales.prices.override; :132 also stores 0 in a saved draft).
- Repro (browser, gerant): new invoice for C0007 (exonéré), add MEUL-125 and VISS-18V, change the customer to C0003 Ali Trabelsi (not exempt), save. Expected TVA 19 %. Observed: lines at 0 %, tax=0, total 646.379. `/check` gave no TVA issue (only a warning on the back-date I had typed). By API: an equivalent invoice (C0003, article at 19 %, line sent at TVA 0) validated as FA26-00386, tax 0, issues [].
- Consequence: TVA not collected but due on declaration. Users without price override are not affected (server resets the rate).
- Fix: in applyTerms set taxBp from the article (return taxBp in /prices/resolve) when exemption differs; in checkSalesRules warn when a catalogue line's rate differs from the product's and the customer is not exempt. Effort S.

## PRD-02 — A — CONFIRMED — Importing with the model reference of a product with variants adds a phantom variant, and the price is not updated
- Where: api/src/modules/products/import.ts:306 (product found by products.sku = key) then the variant is looked up by r.sku only and inserted when absent (row loop of writeGroup), scopeVariant = the new variant.
- Repro: import {Référence: PRISE-MOS, Prix Détail: 13.5} (the reference the product list shows). Expected: price of the product, or an error. Observed: preview and import say "Mis à jour"; a 4th active variant PRISE-MOS without name appears, price 13.500 on it only; Blanc/Gris stay 12.900, Noir 14.900.
- Consequence: the tariff update is believed done and is not; a sellable article without stock appears (and exact-match lookup on the model reference now returns it).
- Fix: when the product exists with has_variants and r.sku = product sku and no such variant: apply product-level fields/prices with variant_id null, no variant insert (or error naming the variants). Effort S.

## PRD-03 — A — CONFIRMED — Deleting a price list erases every price typed in it, without saying so
- Where: api/src/modules/products/module.ts:398-401 (crud, no beforeDelete); schema.ts product_prices.price_list_id onDelete cascade, customers and base_list_id set null; dialog in web/src/components/simple-crud.tsx only says "Supprimer cet élément ?".
- Repro: gerant deletes "Détail", the default list. 200. Fresh demo: 42 price rows for list 1. Observed: priced articles 43 -> 0 out of 59 (first run). Deleting "Gros": 200, customer C0001 priceListId 2 -> null, so silently on the default tariff. Deleting the base of a derived list: baseListId null, all its prices null.
- Same pattern, smaller: deleting the unit "Pièce" or a brand in use returns 200 and blanks it on all products (25 demo products use "Pièce").
- Consequence: the retail tariff is lost; only a full restore brings it back.
- Fix: beforeDelete that refuses when prices, customers, derived lists or documents use it ("désactivez-la"), and refuses the default list; same for units/brands in use. Effort S.

## PRD-04 — B — CONFIRMED — A row about one variant renames or archives the whole product
- Where: import.ts writeGroup, product-level fields patched from a row found through a variant SKU; is_active exists only at product level (parseRow p.isActive).
- Repro: {PEINT-GLY-ROU, Désignation "Peinture glycéro rouge", Actif "non"}. Observed: product renamed for the 3 variants and product.isActive=false; the variant itself stays active. Reported "Mis à jour".
- Consequence: a price file exported from another system, one line per variant, takes products off sale.
- Fix: when the row matched a variant of a multi-variant product, `active` goes to product_variants.is_active, and name/type/TVA are skipped with a message. Effort S.

## PRD-05 — B — CONFIRMED — Supplier discount below 1 % is read as 50 %
- Where: import.ts rate() (`n > 0 && n < 100 && no "%"` -> x100), also used for "Remise fournisseur".
- Repro: PA 100, remise "0,5" or 0.5 -> 5000 bp, cost 50.000; "0,5 %" -> 50 bp, cost 99.500. Column label is "Remise fournisseur (%)".
- Consequence: cost halved, so cost-based prices and loss control are wrong.
- Fix: use the fraction rule for TVA only. Effort S.

## PRD-06 — B — CONFIRMED — An open product sheet overwrites prices changed meanwhile
- Where: module.ts PUT /items/:id (no version check), service.ts saveProduct deletes and re-inserts all prices and suppliers; editor.tsx buildPayload always sends both.
- Repro: read MART-500 (32.500, PA 19.060); import sets 40.000 / 25.000; PUT of the earlier content with only a note changed -> 200, back to 32.500 / 19.060.
- Consequence: silent loss of a tariff update. A validated receipt writes the supplier price to the same rows (purchases/service.ts:67-95), so it should be undone the same way (receipt path: code only, not run). Documents have the `stale` check, products do not. Customer/supplier cards have no check either (code only).
- Fix: send updatedAt, 409 `stale` like documents; import and receipts must bump products.updated_at. Effort S/M.

## PRD-07 — B — CONFIRMED — A supplier imported without a purchase price counts as cost 0, and cost-based lists sell at 0.000
- Where: import.ts `s.purchasePrice ?? 0`; service.ts bestCost does not ignore 0; editor.tsx buildPayload also sends `purchasePrice ?? 0`.
- Repro: new article NV-1 with Fournisseur F001 and a supplier ref, no PA -> cost 0, price in "Gros" 0.000 (should be "sans prix"). No effect when another preferred supplier has a price (CHEV-8 kept 5.275).
- Consequence: price 0 for customers on "Gros"; the free-line control blocks at validation by default, but the below-cost control sees no cost.
- Fix: bestCost/supplierNetCost/unitCostSql ignore purchase_price = 0. Effort S.

## PRD-08 — B — CONFIRMED — A TTC price does not come back on quantities
- Where: service.ts findPrice (HT rounded to the millime), shared/src/sales.ts computeDocument.
- Results: 10.000 TTC x1 = 10.000 (OK); x3 = 29.999; x100 = 999.957; 1.200 x500 = 599.760 instead of 600.000; 0.780 x1000 = 779.450 instead of 780.000; six articles x1 for 47.000 = 46.998. Sweep of 10 000 prices (0.005 to 50.000) at qty 1: 16 % off by 1 millime at 19 %, 34 % with FODEC.
- Consequence: the counter price and the invoice differ; small balances remain (and R10 says a remainder is hard to clear).
- Fix: keep the TTC unit price on lines coming from a TTC list and derive line HT = round(qty x TTC / (1+t)). Effort M/L; decision for the owner.

## PRD-09 — B — CONFIRMED — Drafts keep an old TVA rate or an expired promotion without a warning
- Where: validateDocument / checkSalesRules never compare with the catalogue; date field (document-editor.tsx:720) does not reprice.
- Repro a: draft with TOURN-6 (gerant) and METRE-5M (commercial, no override); product then moved from 19 to 7 % and repriced; check -> issues [], both validate at 1900 bp and the old price.
- Repro b (browser): VISS-18V at promo 398.536 HT, date changed to 02/12 (promo starts 08/12): badge disappears, price stays, no message. README says the document's date decides.
- Keeping an agreed price is defensible; the wrong TVA rate and the silent promo are not signalled.
- Fix: warn in checkSalesRules (rate differs from the product; price equals a promotion no longer valid); on date change offer « Prix recalculés ». Effort S.

## PRD-10 — B — CONFIRMED — Promotion beaten by a quantity break, a new tariff or a variant price
- Where: service.ts findPrice orderBy (variant, then min_qty, then dated, then valid_from).
- Repro (TTC list 1): usual 10.000, 8.000 from 10, promo 5.000: qty 1 -> 5.000, qty 10 -> 8.000 each. Tariff 10.000 "du 01/01/2026" + promo 5.000 with only an end date -> 10.000, no promo. PRISE-MOS promo 9.900 on "Toutes": Noir (own price 14.900) stays 14.900; same for a break at 50.
- README documents "variant-specific over product-wide, highest break, promotion", so the variant case follows the stated rule; the first two are surprising: buying more costs more per unit.
- Fix: among applicable prices of the same scope, take the lowest valid promotion if below the other price; treat null valid_from of a dated price as "always". Effort S.

## PRD-11 — B — CONFIRMED — "4x40" in the line search means 4 units of "40"
- Where: web/src/modules/products/line-search.tsx QTY_PREFIX.
- Repro (browser): typing 4x40 listed every article containing "40", first one highlighted (Enter would add it, qty 4; Enter not pressed). By API "4x40" finds nothing while "4 × 40" finds VIS-BOIS-440; "perceuse 600w" finds nothing (name has "600 W").
- Consequence: wrong article and quantity in a hardware catalogue full of dimensions.
- Fix: accept `*` as prefix; for x/× search the full text first; normalise × to x and digit-unit spaces in search text. Effort S.

## PRD-12 — B — CONFIRMED — Barcodes turned into scientific notation by Excel are accepted
- Where: import.ts parseRow barcode split `[;,\s]+`, no format check.
- Repro: "6,19123E+12" -> barcodes "6" and "19123E+12"; the next row fails with "Le code-barres 6 est déjà utilisé par un autre article".
- Fix: row error on `\d[.,]\d+E\+\d+` with advice to format the column as text. Effort S.

## PRD-13 — C — CONFIRMED — Circular or deep lists are saved and give no price
- LA on LB and LB on LA: 200, price null; a list based on itself: 200. Chain of derived lists: price null from the 6th. Categories have a cycle check (module.ts afterWrite), price lists do not. Fix: same check. Effort S.

## PRD-14 — C — CONFIRMED — Any seller can pick any price list
- commercial (no sales.prices.override) on C0003: 1.008 HT with the customer's list, 0.908 by choosing "Revendeur"; validated as DV26-00125. README says price comes "from the catalogue and the customer's terms". May be intended: question for the owner. Effort S.

## PRD-15 — C — CONFIRMED — Technical error 500 when deleting something in use
- TVA rate, category with children, attribute, supplier in use -> "Erreur interne du serveur". Same family as C04, wider. The log shows "FOREIGN KEY constraint failed", but fromSqliteError only maps code SQLITE_CONSTRAINT_FOREIGNKEY (likely another extended code for RESTRICT; code not printed). An unknown priceListId on a document also gives 500. Effort S.

## PRD-16 — C — CONFIRMED — Smaller import points
- Attribute values are created with « Créer les éléments manquants » off (Fuchsia added; README says otherwise).
- A row in error still leaves its new category (Orpheline).
- "Vis 1/2 pouce" becomes "Vis 1 › 2 pouce" ("/" splits categories; README only mentions ">").
- "1.234" is read 1.234 DT, not 1 234 (ambiguous; the mapping step shows raw text, not the amount understood).
- Line numbers shift after a blank CSV line (Papa skips it before numbering).
- UTF-16 "Texte Unicode" from Excel is read as garbage, no message.

## PRD-17 — C — CONFIRMED — Price changes leave no trace of the old price
- audit_log for a product update has only the name (data null), for an import only counts. Fix: store old/new prices when they change. Effort S.

## PRD-18 — C — CONFIRMED — Variant matching by reference before id
- service.ts saveProduct `existing.find(id || sku)`: remove PRISE-MOS-NOI (30 in stock) and give its reference to the new variant "Vert": 200, the 30 pieces now belong to "Vert"; the "déjà utilisée" block is bypassed. Swapping two barcodes between variants of one product: 409. Fix: match by id first, delete all barcodes before inserting. Effort S.

## PRD-19 — C — CONFIRMED — Matricule fiscal and duplicates
- MF "ABC" on a company: saved, and `/check` on its invoice gives no issue (the rule only tests non-empty). The card shows a format hint only. Two customers with the same MF written 1234567/A/M/000 and 1234567AAM000, and a second supplier with an existing name and MF: accepted silently (C01 covers customers; suppliers too). Fix: warn on format at validation, warn on same normalised MF. Effort S.

Also seen: V22/V23 family (known): an archived product is still returned by exact reference/barcode lookup, and check says nothing.

## Verified OK
- Dry run = real run: 5000 rows, identical rows and created lists. Dry 8.9 s, real 16.5 s with another client polling; slowest concurrent list request 449 ms. Two real imports at once: both complete; integrity_check ok, foreign_key_check empty.
- French decimals, "1 234,500", "12 DT", numeric cells; "1.234,500", negatives and text refused. BOM, Windows-1252, quoted newlines, `;` detection.
- Duplicate references and barcodes in a file: refused per line. Formula text `=1+1` stored as text (toCsv protects on export: code read).
- TVA import 0,07 / 0.07 / 19% / 0. Leading zeros of references kept.
- commercial, magasin, compta: costs endpoint 403 and no purchasePrice in the product; commercial also 403 on suppliers and price lists, list rules hidden. (supplierCount and the ?supplierId= filter do work for commercial: shows which articles come from supplier n.)
- A validated invoice keeps its own lines after product changes (stored copies: code read).

## Not covered
- .xlsx files read through the real wizard, 15 MB files, the wizard screens; supplier CRUD screens; floor price in depth (code read only); type/unit change on stocked articles (S06 known); FODEC rate changed in settings (findPrice assumes 1 %); concurrent import versus sheet edit in the browser; purchase price logic.
