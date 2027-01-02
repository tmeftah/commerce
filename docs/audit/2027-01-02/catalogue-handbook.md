# Catalogue, settings, dashboard, handbook (CAT)

Regression tests: `api/src/catalog.test.ts` (18 of its first 20 tests failed before the fixes).

### CAT-01 · high · fixed · Editing an attribute erased its unused values
The attribute list returned no values, so the edit dialog opened empty; saving « Taille » deleted every value not yet used (and failed on the used ones). Cause: `crud.ts` list returned bare rows. Fix: `withAll` option, attributes list returns its values. Commit 9f535f3 (crud option in b346f51).

### CAT-02 · high · fixed · A promotion could be hidden by a quantity price or a newer tariff, or the dearer of two promotions won
Price 100, promotion 80 until tomorrow, quantity break 95 from 10: 10 pieces were sold at 95. Cause: `findPrice` in products/service.ts took the first match. Fix: lowest promotion of the same scope below the usual price. Commit 9f535f3.

### CAT-03 · high · fixed · Two people on one product sheet: the second silently erased the first
Also a receipt that had just written the supplier's new price. Fix: the sheet sends `updatedAt`, 409 `stale`, sheet reloads. Seen working in the browser with two windows. Commit 9f535f3.

### CAT-04 · high · fixed · Renaming a variant's reference, or swapping two, lost its prices and suppliers or failed
Variants were matched by reference only. Fix: by id first. Commit 9f535f3.

### CAT-05 · high · fixed · Regenerating the combinations removed variants that had stock
Saving was then refused, or the prices were lost. They are now switched off after a confirmation (checked in the browser: size M with 5 in stock stays, inactive). Commit 9f535f3.

### CAT-06 · high · fixed · Import: the row of one size changed the whole model
A file with one row « TS-M, name X, TVA 7 % » renamed and re-taxed every size; « Actif = non » archived the model. Now that row changes that variant only, the rest is left out with a message. Commit 9f535f3.

### CAT-07 · high · fixed · Import: codes ruined by Excel were stored
`6,19E+12` became a barcode or a reference, the same for many articles. Refused now, for reference, model, barcode and supplier reference. Commit 9f535f3.

### CAT-08 · medium · fixed · Import: supplier discount `0,1` was read as 0,1 %
Excel stores 10 % as 0,1. Ambiguous, so refused unless written with `%`. Commit 9f535f3.

### CAT-09 · medium · fixed · Import: categories, brands, suppliers of failed rows were created anyway
Commit 9f535f3 (`settle()`).

### CAT-10 · medium · fixed · Import: `/` in a category split it (« Vis/écrous » gave two levels); new attribute values were created without the right or the option
Commit 9f535f3.

### CAT-11 · medium · fixed · Import files: UTF-16 unreadable, line numbers shifted after blank lines, titles not found under a logo, remembered mapping wrong with two identical titles, prices and quantities without limit
Commit 9f535f3.

### CAT-12 · medium · fixed · Deleting a used unit, brand or other reference gave « error 500 »
SQLite reports RESTRICT as SQLITE_CONSTRAINT_TRIGGER; `errors.ts` only knew the other code. Now 409 with a sentence. Commit 9f535f3.

### CAT-13 · medium · fixed · A cancelled receipt did not put the supplier's former price back once the sheet had been saved
Supplier rows were deleted and recreated at each save, so the receipt's memory pointed nowhere. They keep their id. Commit 9f535f3.

### CAT-14 · medium · fixed · A supplier price of 0 counted as a cost of 0
Cost-based lists sold at 0 and margins were 100 %. 0 = unknown everywhere (products, stock, shared `supplierNetCost`). Commit 9f535f3.

### CAT-15 · medium · fixed · Two price lists could be based on each other
Endless calculation. Refused, with a depth guard for old data. New handbook message. Commit 9f535f3.

### CAT-16 · medium · fixed · Product search: `%` and `_` matched everything, « 4x40 » did not find « 4 × 40 », and typing « 4x40 » in a document meant 4 pieces of « 40 »
Commit 9f535f3.

### CAT-17 · medium · fixed · Renamed brand or category was still found under its old name only
Commit 9f535f3.

### CAT-18 · medium · fixed · Keywords: a comma or a space could not be typed in the field
Checked in the browser after the fix. Commit 9f535f3.

### CAT-19 · low · fixed · A price period ending before it starts was accepted; same reference in another case accepted for a variant
Commit 9f535f3.

### CAT-20 · medium · fixed · Activity log: old and new selling prices, and names of deleted items, were not recorded
PRD audit trail. Commit 9f535f3.

### CAT-21 · medium · fixed · Activity log showed codes (« impute », « sales.document #12 », « company ») and could not be searched in French
32 action and 38 entity names in `shared/src/audit.ts`, a test checks that every code of the code base has one. Commit b346f51.

### CAT-22 · medium · fixed · Categories, brands, units, depots and users were only found with exact accents
« electricite » did not find « Électricité »; `%` returned all. `lib/search.ts`. Commit b346f51.


### CAT-23 · medium · fixed · The handbook named three reserved rights, there are four, and misdescribed the Gérant role
« Donner les bons droits » said « Trois droits ne sont pas compris dans Tout le module ». `EXPLICIT_PERMISSIONS` holds four: reopening a validated month or a closed year (`ledger.books.reopen`) was missing, so a manager could believe the role covered it. The same page said that the Gérant has « Tout, sauf les utilisateurs et les rôles »: the supplied role has neither the backup download nor the reserved rights.
Fix: text corrected, README too. Test: `handbook.test.ts` « counts the rights that « Tout le module » leaves out ».

### CAT-24 · medium · fixed · The handbook said an article can't be deleted because it is on documents
« Je ne peux pas supprimer un article : il figure sur des documents ». No screen deletes an article, used or not: the only action is « Archiver ». Someone with a wrong new article looked for a button that does not exist.
Fix: the question is now « Comment supprimer un article ? », with archiving and correcting the reference.

### CAT-25 · low · fixed · Small untrue or uneven texts
- The example of the message « Stock insuffisant » showed « (2 disponibles) »; the real one reads « il manque 8 ».
- « la FODEC » and « le FODEC » were both used: « le » everywhere.
- README: two rows for the same dashboard, the first describing the one that is gone; the closed period is in Paramètres → Clôture et sauvegarde, not in Société.
- New test: every `g …` / `c …` shortcut named in the handbook exists in a menu or a command (all did).

### CAT-26 · low · fixed · Two roles could be named « Commercial » and « commercial »
POST /core/roles {name:"commercial"} → 201 next to the supplied « Commercial »; in the user form nobody can tell which has the rights. Fix: refused (create and rename), « Un autre rôle porte déjà ce nom. ». Test: catalog.test.ts « tells two roles apart by more than a capital ».

### CAT-27 · low · fixed · The import cut long names without saying so
A name of 201 characters was stored with 200, the name of a variant and a supplier reference (64) likewise; the report said « créé ». A description that is too long was already refused. Fix: same refusal with the limit in the message. Test: catalog.test.ts « refuses them instead of cutting them ».

### CAT-28 · low · fixed (after the merge) · `%` and `_` typed in the lists of documents are wildcards
Typing `%` in sales, purchases, payments or stock operations returns everything instead of nothing (no right is bypassed, no error). Products, customers in small lists and the log are right since CAT-19 (`escapeLike` in api/src/lib/search.ts). The same helper can be used in the `like(...)` of these four modules; left, as other audits are changing them.

## Questions (nothing changed)

### CAT-29 · low · question · A cell « 1.234 » in an amount
The import reads 1,234 DT (one dinar 234 millimes), as money has three decimals here. A file written the English or Italian way means 1 234 DT. « 1.234,500 » and « 1,234.50 » are read right. The preview shows the price before anything is written. Should such a cell be refused, or a warning shown?

### CAT-30 · low · question · A stocked article changed to a service
Allowed today, its stock stays in the movements but leaves the lists. Already asked by another audit; the owner said no change.

### CAT-31 · low · question · The prices changed by an import are not in the log one by one
Changing a price on the sheet writes the old and the new price in the log. An import writes one line for the whole file. Writing each price would make thousands of lines per import. Is one line enough?

### CAT-32 · low · question · A brand-new company is asked for last month's declaration
On an empty database the dashboard shows at once « Déclaration de décembre 2026 à déposer, 30,000 DT » (the minimum due). True if the company existed, puzzling if it started in January. A start month for the declarations would settle it.

## Checked and found correct
- Import: CSV with `;`, `,`, tab, `|`; UTF-8 with BOM, UTF-16, Windows-1252; xlsx with title rows, merged cells, dates, numbers as text, errors: same right values. Empty, fake and binary files: clear message. Same file twice: nothing created twice. 20 000 rows in 5–6 s. Server killed in the middle: database intact, the same file finishes the work. Prices and costs refused without the right.
- Search (accents, case, quotes, 5 000 characters, rights of each role). Nobody finds what the role hides.
- Dashboard: every figure for 5 users × 4 periods × 2 comparisons recomputed by separate SQL: same, except the stock value and the margin, where the app uses the supplier price when there is no CMP (by design; that part not recomputed). Empty company: no error, no false trend.
- Settings changed through the API and tried on real documents, both ways: stamp 0/1/2,5, FODEC 1 %/2 %, quote validity 0/15/30, number format, loss/free/negative stock/credit limit in off, warn and block (with a user without the override rights), invalid values refused, everything put back identical.
- Guided setup on an empty database in the browser: forced password change, the 7 steps, odd matricule saved (the screen warns, seen in the code). Then customer, article and invoice FA27-00001 made through the API, and printed in the browser: 91,985 DT right to the millime, in words too.
- Print templates: 10 real documents printed in the browser (invoice with several rates, FODEC, discount, cancelled, draft, avoir, delivery, order, quote, purchase order): number, every line, base per rate, totals equal to the database, no formula error. Formula functions, carried totals, page cuts and merged cells read and covered by tests.
- Roles and users: unknown rights dropped, used role not deletable, own account protected, duplicates, short passwords.
- Handbook: every article, message, assistant, tour, simulator, playable example, all situations with their figures, and the change log read and compared with the code; the calculations checked by hand in the situations where a figure looked worth it, not one by one (cases.test.ts replays their entries). What was wrong is in CAT-23 to CAT-25 and the earlier entries.
- README: my sections, make targets, keyboard table.

## Not covered
- Settings of the tax declaration and the withholding were checked for being used, not recomputed (money and books audits).
- Ledger articles read, their accounting choices not judged. Legal statements not judged.
- The template editor by hand in the browser (copy from Excel, images); themes only through their tests.
- Articles of the operations and screens audits, not merged here yet.
