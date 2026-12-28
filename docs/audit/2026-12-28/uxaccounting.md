# uxaccounting: money and admin screens, frontend code
Method: real Chrome (Playwright) on an isolated demo copy, as compta, gerant and admin; code read in web/src. Screenshots in findings/shots/. Scripts in work/uxaccounting/ (t1..t12).
No A finding.

## Money and figures

### FE-01 · B · CONFIRMED · "Encaisser/Régler" on an invoice opens with stale amounts
- Where: web/src/modules/payments/payment-editor.tsx:92-106 (preset used once, on the first data received), web/src/main.tsx:16 (15 s staleTime, 5 min cache), web/src/modules/sales/document-editor.tsx:316 and purchases/document-editor.tsx:158 (validation does not invalidate /payments/open).
- Repro 1 (t3): open the payment form of client 2; Factures > draft > validate FA26-00386 (781,045) > `e`. Observed: empty amount, and FA26-00386 is not in the lettrage list ("2 documents ouverts") although the balance above already counts it. After F5: 781,045 proposed. Typing the amount now would settle FA26-00321 and FA26-00385 instead.
- Repro 2 (t4): `e` on the invoice, Esc. Another session records 400 DT on it. 16 s later `e` again: amount 781,045 proposed, Reste dû 381,045; the 400 too many are spread over two other invoices.
- For a supplier the same preset decides whether the retenue is ticked (code; the supplier case was not played).
- Fix: gcTime 0 and staleTime 0 on /payments/open and the party query of this form, and apply the preset only when `!open.isFetching`; invalidate /payments/open on validation. Effort S.
- Shots: UXA-stale-payment-form.png, UXA-stale-remaining-overpay.png

### FE-02 · B · CONFIRMED · Balances stay old after validating an invoice
- Where: each screen has its own invalidation list: sales/document-editor.tsx:316 and :375, purchases/document-editor.tsx:158, components/document-menu.ts:48, payments/api.ts:145. The editors omit /payments/balances and /payments/statement; purchases omits every /payments key.
- Repro (t10): Soldes clients (Ben Salah 2 299,361) > validate FA26-00387 (361,868) > Soldes clients 3 s later: still 2 299,361, and it does not refresh while the screen stays open. After F5: 2 661,229.
- Fix: one shared `invalidateBusiness(qc)` used by editors, menus and payments. Effort S.

### UXA-01 · B · CONFIRMED · A cancelled payment prints a clean certificat de retenue
- Where: web/src/modules/payments/print.tsx, certificate branch of PrintPayment. The receipt branch has the "annulé" banner; the certificate branch has none. No print shows "impayé".
- Repro (t5): cancel RF26-00070, print: full certificate, 20,806 retained, no mention. The receipt of bounced cheque RC26-00272 also says "Reçu ... la somme de 2 480,079 DT", only "Sous réserve d'encaissement".
- Consequence: the supplier can hold a certificate for a withholding that is not declared.
- The certificate also lists our internal number (FF26-00071), not the supplier's own invoice number.
- Fix: same banner in both branches, plus "Impayé le ..."; print the supplier reference. Effort S.
- Shots: UXA-certificat-annule-sans-mention.png, UXA-recu-cheque-impaye.png

### UXA-02 · B · CONFIRMED · The statement sent to customers says "Dont effets", which is wrong
- Where: print.tsx, end of PrintStatement.
- Repro (t12): client 6: "Solde en notre faveur : 1 383,260 DT. Dont effets remis non encore encaissés : 1 025,709 DT". The table above has already deducted those cheques, so they are not part of the 1 383,260.
- Fix: "Effets remis, déjà déduits, non encore encaissés : ...". Effort S.
- Shot: UXA-releve-dont-effets.png

### UXA-03 · B · CONFIRMED · No date can be given for a cashed or bounced effect
- Where: payments/payment-actions.tsx:49-50 always sends todayISO(); the API accepts a date (api payments/service.ts:390-393).
- Repro (t5): "Encaissés" acts in one click, with no question, dated 28/12; "Impayé" asks only for a reason. The statement and "Encaissé le" show the day of typing, not the bank's date.
- Related to known R06 (no undo of "Encaissé").
- Fix: small dialog with a date (default today) for both. Effort S.

### FE-03 · B · CONFIRMED · Amounts with a dot for thousands are misread silently
- Where: shared/src/money.ts parseScaled; web/src/components/ui/input.tsx makeNumeric (null becomes 0 in callers).
- Repro (t1), Salaires bruts: "7.500" gives 7,500 DT; "7.500,000" gives 0,000. No message in either case.
- Fix: read "1.234,500" as thousands plus decimals; keep unreadable text on screen, marked invalid, instead of replacing it. For "7.500", at least show the value read. Effort S.

## Declaration, journals, TEJ

### UXA-04 · B · CONFIRMED · Declaration amounts are hidden below about 1100 px
- Where: declaration.tsx grid `minmax(0,1fr)_380px`; same pattern in radar.tsx and dossier.tsx; fixed 248 px sidebar in layout.tsx; shared/src/money.ts formatAmount replaces no-break spaces with ordinary ones.
- Observed at 1024x768: the right column covers the amounts ("794,8", "572,3" visible) and figures break in two lines ("14 / 709,958"). A 1366 px laptop zoomed to 133 % is about 1024 px wide. At 820 px the amounts are gone and "Marquer déposée" is cut. At 390 px the sidebar leaves 142 px and no screen is usable (RAPPORT.md lists phones as not covered).
- Fix: one column below 1280 px, collapsible sidebar below 900 px, keep U+202F or nowrap on amounts. Effort M.
- Shots: UXA-declaration-1024px-montants-masques.png, UXA-declaration-820px.png, UXA-390px-tous-ecrans.png

### UXA-05 · B · CONFIRMED · A declaration line does not lead to a matching total
- Where: accounting/sheet.tsx (links by journal only), journals.tsx (JournalRow.fodec is received but never shown or exported).
- Repro (t1), November: line "Chiffre d'affaires imposable 19 %" 8 613,882 / 1 636,639 opens the whole sales journal, whose footer says 8 569,638 / 1 628,233 (credit notes netted). "FODEC 15,025" opens the same journal, which has no FODEC column, on screen or in the CSV.
- Fix: FODEC column; footer split into factures, avoirs, net; pass rate and type in the link. Effort S/M.
- Shot: UXA-journal-ventes-sans-fodec.png

### UXA-06 · B · CONFIRMED · The gérant can reopen a filed month from Société, without warning
- Where: web core/company.tsx ClosingCard; api/src/core/module.ts:234 checks only core.settings.manage. Reopening is meant for accounting.declaration.reopen, which the gérant lacks.
- Repro (t9, t10): November filed; gérant sets the closing date to 30/06/2026 (200, by API call with his session; the card sends the same request), then validates a November invoice in the UI. The filed TVA line goes 1 636,639 > 1 694,257. The declaration page and the radar report the change; the list of declarations still shows a plain "Déposée".
- Fix: refuse a closing date before the last filed month without the reopen right (or at least warn), and add a "Modifiée depuis" badge to the list. Effort S.
- Shot: UXA-novembre-depose-puis-modifie.png

### UXA-07 · B · CONFIRMED · Late TEJ months are invisible from the TEJ screen
- Where: accounting/tej.tsx (one month, last month by default).
- Observed: the radar says 20 certificates, "en retard de 211 jours", over 7 months. The TEJ screen opens on November, "À déposer avant le 31/12/2026", with no sign of the 18 others. In the radar the months do link to the right place, but look like plain text (underlined on hover only).
- Fix: list of months with their state, as for declarations, or at least a line "6 mois antérieurs à déposer"; make the radar links visible. Effort S/M.

### UXA-08 · C · CONFIRMED · Printing a declaration ignores what is typed
- declaration.tsx `print`: the new window reads the server. Repro (t11): 8000 of salaries typed, screen 1 646,394, print 1 406,394, no warning. Same as known U08, on a tax paper. Fix: save first, as "Marquer déposée" does. Effort S.

### UXA-09 · C · CONFIRMED · The filing dialog does not say who can undo it
- declaration.tsx FileDialog. Enter in the reference field files and closes the month; neither compta nor gérant then sees "Rouvrir". The dialog says the month is closed, not that only an administrator can reopen it. After filing, the card still reads "À payer". Effort S.

### UXA-10 · C · CONFIRMED · Échéances: "Prête" can be read as "ready to file"
- obligations.tsx: the badge describes what the app covers. TEJ shows "Prête" while a November certificate is incomplete. The page lists only future dates: the late November declaration (21/12) was absent. Fix: rename to "Géré par l'application", show late items on top. Effort S.

## Everyday use

### FE-04 · B · CONFIRMED · The period of a statement can't be typed
- payments/statement.tsx: `if (st.isLoading) return <Spinner/>` replaces the page, so the date field disappears at each valid partial date. Repro (t11): keys 12312025 in "Du": focus lost after "2", the field stays at 01/12/2026. Fix: keepPreviousData, or keep the header mounted. Effort S. Shot: FE-releve-date-au-clavier.png

### FE-05 · B · CONFIRMED · Changes to a lettrage are lost without a question
- payment-editor.tsx Relettrage uses useState, not useForm. Repro (t2): change an amount, click Radar: the page leaves, no dialog. The README promises the question for a changed form. By code the same holds for the small dialogs (certificate, deposit, filing). Fix: markUnsaved in Relettrage. Effort S.

### FE-06 · C · CONFIRMED · `g x` and `g r` are each given to two screens
- accounting/index.tsx vs purchases/index.tsx, and in the README. `g x` opens Factures fournisseurs for compta and gérant, never Dossier fiscal; `g r` opens Réceptions for the gérant, not TEJ. The menu shows the wrong keys. Fix: two free letters, and a check for duplicates at start-up. Effort S.

### UXA-11 · C · CONFIRMED · "Who owes most" is not answered
- Soldes clients is ordered by name with a binary sort ("Électricité" after "Société"), no sort by amount (api payments/service.ts:461). The radar says "Dû par les clients 25 125,097", Soldes says 23 491,920: the radar leaves out clients in credit and does not say so. Fix: sort by balance or by column; one label for each figure. Effort S. Shot: UXA-soldes-non-tries.png

### UXA-12 · C · CONFIRMED · The activity log is hard to use for control
- core/audit.tsx: untranslated codes ("instrument.rejected", "accept", "export"); "1 effet(s)" without the payment number (api payments/module.ts:361); no link to the record, no filter by user or date. lib/utils.ts formatDateTime has no year, here and in "Saisi par". Effort S/M. Shot: UXA-journal-activite-codes.png

### FE-07 · C · CONFIRMED · UTC date in two places
- payments/print.tsx:254 and payments/components.tsx:118 use toISOString() instead of todayISO(). Seen live at 00:25 on 28/12: the statement is dated 27/12/2026. Fix: todayISO(). Effort S. Shot: FE-releve-date-veille-UTC.png

### FE-08 · C · CONFIRMED · No error boundary of our own
- main.tsx, app.tsx. With a field removed from the radar answer, the whole app is replaced by "Unexpected Application Error!", in English, with a stack trace and no way back. I found no natural case that triggers it. Fix: errorElement in French with "Recharger", plus one boundary around the Outlet. Effort S. Shot: FE-crash-sans-error-boundary.png

### FE-09 · C · CONFIRMED · Silent loading and silent failed refresh
- Radar, Dossier and Échéances are blank while loading. When a refresh fails, the declaration keeps the old figures with no notice (t12); by code radar and statement do the same. Only ListPage says "Actualisation impossible". Effort S.

### FE-10 · C · CONFIRMED · Accessibility
- List rows can't take focus (0 of 50) and the active row is not announced: lists work with the app's keys, not with a screen reader.
- No label on lettrage amounts, statement dates, list search boxes, selection checkboxes, and 17 fields of Paramètres > Règlements.
- Badge contrast under 4.5: orange 3.1 to 3.6, green 3.7 to 3.9 (11-12 px text).
- After closing "Seuils d'alerte", focus goes to the page body. 39 Tab presses to reach the content, no skip link.
- Effort M.

### FE-11 · C · CONFIRMED · Bundle and frontend tests
- One 1 029 KB script (305 KB gzipped); only the import libraries are split. The app itself serves it uncompressed; whether the production proxy compresses it was not checked. It is cached for a year, so the cost is one download per release.
- No test file in web/. FE-01, FE-02, FE-06 and FE-07 would each be caught by a small one. Effort M.

## Verified OK
- November filed end to end as compta: live total, saved, checks repeated in the dialog, month closed to 30/11.
- Customer payment of 3 000 with 1 % retenue: spread oldest first over three invoices, net 2 970, "Certificat manquant" shown.
- Bounce: reason required, effect moves to Impayés, banner on the payment.
- TEJ: warning about the incomplete certificate, XML downloaded, supplier can be completed in place, accepted state recorded.
- Server error 500 on 19 screens: a French message, with "Réessayer" on those whose text I saw in full. U03 of RAPPORT.md is fixed on the lists I tested, though the report still lists it.
- Provisional or filed state is clear on the declaration, its print and the dossier. Changes after filing are shown line by line.
- Unknown year, tab or account in the address does not crash. Focus stays inside an open dialog.
- Speed on the demo: radar 145 ms, dossier of a year 57 ms, its Excel file 110 ms.
- At 1366x768 the screens I looked at are readable, with consistent French tax terms.

## Not covered
Content of the Excel file and validity of the XML against the XSD; correctness of the tax rules; dark mode; real paper, print margins and page breaks; real screen reader; Firefox and Safari; supplier payment entered on screen; saving in users, roles and settings screens; sales, purchase, stock and product editors beyond their data refresh; a systematic comparison of hidden actions with API rights.
