# Accounting module (software) - findings
Scripts and outputs: /tmp/claude-1000/s/794026663978/scratchpad/work/accounting (recompute.py, xl.py, sc1..sc4.mjs, shot.mjs). All run on a private copy of the demo year.

## ACC-01 - A - CONFIRMED - Following the on-screen advice for uninvoiced deliveries declares the TVA twice
Location: api/src/modules/accounting/service.ts:199-209.
Repro (sc2.mjs A): BL 28/11, 1 000 DT HT at 19 %. The November check says to add its TVA in "TVA à reverser : autres régularisations". Typed 190,000, filed November. BL invoiced 05/12. November collected +190,000 AND December collected +190,000. The December checks say nothing; November shows no drift.
Expected: December reminds or deducts. Observed: 190 DT too much unless the accountant remembers to type it in "TVA à déduire" in December.
Caveat: depends on the user following the advice by hand.
Fix: in the month of the invoice, a check listing invoices whose BL is in an earlier, filed month: "si leur TVA a été ajoutée en novembre, déduisez-la ici", with the amount. Also show the TVA, not only the TTC, of each BL. Effort S.

## ACC-02 - B - CONFIRMED - A filed month can end up open again without anybody deciding it
Location: api/src/modules/accounting/module.ts:113,119,145 (previousClosedUntil).
Repro (sc1.mjs): reopen Oct (closing 30/09), file Nov (closing 30/11, remembers 30/09), file Oct again (closing stays 30/11), reopen Nov -> closing goes back to 30/09 while October is "Déposée". An invoice dated 15/10 was then validated (200) and the filed October drifts by 190 DT of TVA. Same if a later month is filed first when starting to use the app.
Mitigation: drift is displayed afterwards.
Fix: on reopen, closing = max(previousClosedUntil, end of the latest month still filed). Effort S.

## ACC-03 - B - CONFIRMED - Changing a tax rate marks every filed month as changed
Location: service.ts:264-268,283; shared/src/accounting.ts:252.
Repro (sc1.mjs): TCL 0,20 % -> 0,25 %. All 10 filed months show "Des montants ont changé depuis le dépôt ... une déclaration rectificative est à déposer"; the radar says "10 mois déclarés ont changé". No document changed. Real drifts are then lost among false ones. Same for TFP/FOPROLOS. The settings have no effective date, so any legal rate change causes it.
Fix: store the settings in the snapshot when filing, and compute the drift with them (fallback for old rows: current settings). Effort S.

## ACC-04 - B - CONFIRMED - The Excel dossier hides that a filed month has changed, and drops its points to check
Location: service.ts:281 (checks: filed ? []), dossier.ts:131-137, 166-170.
Repro (sc3.mjs): October filed, closing lifted, invoice of 5 000 HT added at 15/10. Dossier for October: summary "Déposée", TVA collected 2 980,753 (frozen); the "Ventes" sheet is live and includes the new 950 DT of TVA; "Points à vérifier" is empty. Also (sc4.mjs, shot.mjs) December, filed with 3 uninvoiced BL, a draft invoice and FODEC warnings, shows "Rien à signaler". An annual dossier of filed months therefore loses e.g. the cash receipts "à reprendre dans la déclaration annuelle".
Consequence: the expert gets sheets that disagree without explanation; contradicts the comment at dossier.ts:8-11 ("both always agree").
Fix: compute checks also for filed months in the dossier (without the block/previous month ones) and add a line per drift "déposé / actuel". Effort S.

## ACC-05 - B - CONFIRMED - TVA credit is not chained over unfiled months; provisional totals are overstated
Location: service.ts:257-260, 303; dossier.ts:141; radar.ts:80-85.
Repro (sc2.mjs D): July-December reopened. July shows a credit of 138,508, August opens at 0; September shows 1 241,497 TVA to pay instead of 259,286 and a total of 2 369,811 instead of 1 387,600 (+982,211). The workbook displays the credit of one column and ignores it in the next. The normal case is hit every month: until last month is filed, the current month (list, radar figure, cash forecast) ignores its credit.
Mitigation: a check warns that the credit is taken as 0; the declaration list and the radar do not.
Fix: for display, chain the provisional credit of the previous unfiled month (label it "provisoire"), keep the filed one for filing. Effort M.

## ACC-06 - B - CONFIRMED - Reopening a month filed on time shows it as late, with a penalty on the whole amount
Location: service.ts:285; radar.ts:40-47.
Repro (sc1.mjs): October filed 20/11 (deadline 20/11), reopened 28/12. Screen and radar: "Déclaration de octobre 2026 en retard. Pénalité estimée : 39,517 DT" on 1 580,683 DT, already paid. The whole amount also returns to "late money out" in the radar cash figures.
Fix: on reopen keep the previous filing (date, total); label "rectificative à déposer"; penalty and cash only on the difference. Effort M.

## ACC-07 - B - CONFIRMED - A supplier avoir of a closed month cannot be recorded with its real date
Location: api/src/modules/purchases/service.ts:175-181, 235-248.
Extends the open point already noted (late avoirs count at their own date).
Repro (sc2.mjs B): November filed, avoir dated 20/11 arrives in December. Validation: 409 "période clôturée"; a receivedOn sent for an avoir is silently dropped. The invoice has a way out, the avoir has none, and the message gives none. The user must type a false date or leave it out, and then the TVA to repay is never declared.
Fix: accept the date de réception on avoirs too, same rule as invoices. Effort S-M.

## ACC-08 - B - CONFIRMED - A typed opening credit that contradicts the filed previous month is not reported
Location: service.ts:245-248 (only checks when openingCredit is null).
Repro (sc2.mjs C): August filed with a credit of 982,211. September typed with 1 982,211: TVA to pay disappears, credit of 740,714, no check. Likely after a typing error, or when a credit was typed before the previous month was filed or rectified.
Fix: warn when the previous month is filed and the typed credit differs, showing both. Effort S.

## ACC-09 - C - CONFIRMED - TEJ: accepted certificates come back as "Incomplet" or "À corriger" after an edit of the supplier card
Location: api/src/modules/accounting/tej.ts:112-119; shared/src/tej.ts:153-156.
Repro (sc3.mjs): supplier's e-mail emptied -> certificate already accepted by TEJ shown "Incomplet" and counted by the radar as to be filed, although nothing has to be sent. Renaming the supplier (adding SARL) turns accepted certificates of the past month into "À corriger".
Fix: a known certificate whose date, amounts and identifier are unchanged stays "declared" even when contact data is missing; ask before reopening past months for a name. Effort S.

## ACC-10 - C - CONFIRMED - TEJ: a prepared file that has become wrong is offered without a warning
Location: tej.ts:104-120; web/src/modules/accounting/tej.tsx:185-197.
Repro (sc3.mjs): file prepared, then one of its payments cancelled. The API gives no sign (cancelled empty, other rows "prepared"), so the screen still says "Envoyez-le". After acceptance the cancellation is correctly proposed.
Fix: compare the pending file with the current certificates and show "le fichier n'est plus à jour : retirez-le et refaites-le". Effort S.

## ACC-11 - C - CONFIRMED - In January the declarations list hides December, the one to file
Location: service.ts:298; web/src/modules/accounting/declarations.tsx:27-28.
Repro (sc4.mjs, clock at 05/01/2027): the page shows one row, "Janvier 2027 En cours". December (due 20/01) and a late November are only under "2026". The radar does show them.
Fix: always add unfiled months of the previous year at the bottom. Effort S.

## Verified OK
- 12 months recomputed from lines/payments in SQL: base per rate, withholdings, TFP, FOPROLOS, FODEC, timbre, TCL, total, credit carried. Only differences: 1 to 6 millimes a month of TVA because my first pass summed line TVA; all 548 document/rate groups equal base x rate rounded once per document.
- Sales, purchases and withheld journals equal the declaration in all 12 months; each row HT + FODEC + TVA + timbre = TTC.
- xlsx year, Q3, Q4 (nothing drifted): totals, per-rate TVA net of avoirs, counts and total rows agree with declarations and journals.
- Late supplier invoice: refused without reception date, deducted in the reception month, also over the year change. Late sales invoice in a closed month refused.
- Bounced supplier cheque after filing: drift shown, TEJ cancellation proposed; presented again: drift gone, certificate added again.
- TEJ XML: well-formed, hostile characters cleaned, HT+TVA=TTC, operations = totals = recorded withholding, over 4 rates, FODEC, timbre, several invoices, advance; rectification holds only differences.
- Year change (clock at 05/01/2027): file November and December, credit to January, numbering, 2026 invoice credited in 2027, dossier over two years, deadlines 20/01 and 22/02/2027.
- Rights: 22 endpoints as gérant, commercial, magasin, compta: no unexpected access; reopen refused to gérant and compta; anonymous 401.

## Not covered
- Legal correctness (other auditor); official XSD validation; the late-invoice rule itself.
- Withholdings suffered with real rows (none in the demo) and mixed exempt/taxed customers: read in code only, not run.
- Cash basis for services and public customers: known documented limit, not retested.
- Exports, vatWithheld and free tax rows with values; CSV export of journals; print; two users filing at once; large data volumes.
- Holidays: only fixed ones exist (documented).
