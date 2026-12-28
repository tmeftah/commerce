# Tax and invoicing rules against Tunisian law - findings

Sources (official text read, unless said otherwise). Base J = https://jibaya.tn/wp-content/uploads
- TVA code 2026: J/2026/05/Code-TVA-2026.pdf
- IRPP/IS code 2026: J/2026/03/Code_IRPP_IS_2026_fr.pdf
- Fiscal procedures code (CDPF): J/2025/02/cdpf-2025.pdf
- Registration and stamp code 2025: J/2025/04/Code-des-Droits-dEnregistrement-et-de-Timbre-2025.pdf
- Local tax code: J/2025/11/Code_FISCALITE-LOCALE-2025.pdf
- Monthly return form 2026: J/2026/05/mensuelle2026.pdf
- TEJ specification: J/2026/09/cahier%20des%20chargesRS_TEJ_09_26.pdf
- Suspension list specification (2007): J/2023/11/cah_charg_dep_fact_compressed.pdf
- Note commune 2/2026 (e-invoice, repeats art. 18 mentions), jibaya.tn 2026/01
- Finance law 2027 (law 2026-22): https://www.finances.gov.tn/sites/default/files/2026-12/LF2027_compressed.pdf
Test: /tmp/claude-1000/s/794026663978/scratchpad/work/tax/scen.test.ts (in-process app, temporary database), output out.txt in the same folder.

## TAX-1 - B - CONFIRMED - An invoice in suspension of TVA does not state the suspended amount, and the rate is lost
- Location: api/src/modules/sales/service.ts:132 (taxBp = 0); web/src/modules/sales/print.tsx:79 ("Exonéré de TVA"); api/src/modules/sales/schema.ts:23-25 (only vatExempt, exemptionRef, stampExempt).
- Law: TVA code art. 18-II requires the amount of the suspended TVA on the invoice, and a quarterly electronic list within 28 days with rate, suspended TVA, number and date of the attestation. CDPF art. 95: 250 to 10 000 DT per missing mandatory mention. CDPF art. 84 sexies: 50 % of the suspended TVA when selling on a general attestation without the visaed purchase order.
- Reproduction: customer vatExempt, line 1 000 DT at 19 % plus FODEC, validated: line taxBp 0, tax 0, FODEC 10 DT, suspended base 1 010 DT in the declaration; no warning. 191.900 DT of suspended TVA appears nowhere.
- Consequence: invoice open to a fine; the quarterly list cannot be prepared from the app, since the original rate is not stored.
- Also: all untaxed sales of any vatExempt customer (exports, true exemption) go to the "suspended" line; these are three separate lines on the official form.
- Fix: keep the normal rate in a second column (suspendedTaxBp), print "TVA suspendue : x DT, attestation n° ... du ...", add attestation date/expiry and purchase order number, add a kind (suspension / export / exonéré). Then a quarterly export. Effort M.

## TAX-2 - B - CONFIRMED - The 25 % of TVA withheld by a public customer cannot be recorded on its payment
- Location: api/src/modules/payments/service.ts (one withholding only), web/src/modules/payments/payment-editor.tsx; the manual field exists only in the return (shared/src/accounting.ts:215).
- Law: TVA code art. 19 bis (25 % from 1 000 DT TTC), art. 5-6 (chargeable on collection).
- Reproduction: invoice 11 901 DT, TVA 1 900; customer pays 11 306.990 plus income tax withheld 119.010. 475 DT remain owed and overdue on the customer card, and the return is not informed.
- Consequence: customer shown as owing 475 DT forever; if the user puts 475 DT in "Retenue", it is reported as income tax credit instead of TVA. The deduction is lost if not typed by hand. (The timing part, TVA counted at invoice date, is a known limit in OBLIGATIONS.md:43 and is not reported as new.)
- Fix: "Organisme public" flag on the customer; second field "TVA retenue (25 %)" on the payment, which settles the invoice and pre-fills vatWithheld. Effort M.

## TAX-3 - A - CONFIRMED - Advice on uninvoiced deliveries leads to TVA declared twice (same as ACC-01, found independently)
- Location: api/src/modules/accounting/service.ts:207.
- Law: TVA code art. 5-2: goods chargeable at delivery (so the warning itself is right).
- Reproduction: BL of October, 1 000 DT HT. October: 190 DT typed in "TVA à reverser", as advised: collected 190. BL invoiced 25 November: November collected 2 090 = 1 900 (other invoice) + the same 190. No reminder in November.
- The warning also gives only the BL total including tax, not the TVA to type.
- Fix: include the TVA of month-end uninvoiced BLs automatically and deduct it in the month of invoice; at least show the TVA amount, and warn in the later month. Effort M.

## TAX-4 - B - PLAUSIBLE - The 1 % and 3 % advances to charge to small customers are unknown to the app
- Location: no code (search for "forfait", "51 quater": nothing); absent from docs/fiscalite/OBLIGATIONS.md.
- Law: IRPP/IS code art. 51 quater: industrial and WHOLESALE businesses add 1 % of the TTC price on invoices to natural persons under the forfait regime (except price-homologated goods). Art. 51 sexies: industrial and trading businesses, 3 % on sales to distribution intermediaries with no other commercial income, buying up to 20 000 DT a year. Both are paid with the monthly return (lines 22 and 30 of the form). CDPF art. 83 bis: penalty of double the advance not invoiced.
- Consequence: applies only if the owner sells wholesale to shopkeepers on the forfait regime, or to such intermediaries. To ask the expert and the owner; the customer mix is not known.
- Fix: first document it and ask; then a customer tax regime and an extra line under the total, reported in the return. Effort S (document) / M (code).

## TAX-5 - B - CONFIRMED - Invoices miss "Droit de timbre payé sur déclaration"
- Location: web/src/modules/sales/print.tsx:141 prints only "Timbre fiscal".
- Law: stamp code art. 127, when the stamp is paid on declaration (compulsory for companies, art. 124).
- Reproduction: code reading of the print and search for "sur déclaration": none. 
- Fix: print the sentence when stamp > 0. Effort S.

## TAX-6 - B - CONFIRMED - An invoice is validated without the customer's address, with no warning
- Location: api/src/modules/sales/service.ts:294-299 (only the MF is checked).
- Law: TVA code art. 18-II: customer identification AND address; CDPF art. 95. Note commune 2/2026 repeats it.
- Reproduction: company with MF, address null, invoice 11 901 DT: validated, number given, no warning.
- Also: a sole trader with a patente recorded as "Particulier" is not asked for an MF, though art. 18-II requires it for any customer bound by the déclaration d'existence.
- Fix: a warning, not a block, for a missing address (company, or individual with an MF). Hint near "Particulier": "un commerçant patenté a un matricule fiscal". Effort S.

## TAX-7 - C - CONFIRMED - The printed avoir does not name the invoice it corrects
- Location: web/src/modules/sales/print.tsx:61: "Facture d'origine" appears only when the avoir has no source.
- Reproduction: avoir made from FA26-00003: reference null, number only in internalNotes, which is not printed.
- Law: no explicit text found (inference). Practical: the customer must correct his TVA deduction and the seller must justify his in "déduction complémentaire".
- Fix: print "Facture d'origine : <number> du <date>" from d.sources. Effort S.

## TAX-8 - C - CONFIRMED - 1 % is preselected when the supplier's regime is unknown
- Location: api/src/modules/payments/service.ts:46-62 (first rate of the list); web/src/modules/payments/payment-editor.tsx:90-93.
- Law: IRPP/IS code art. 52-I g: 1.5 % is the general case; 1 % for beneficiaries taxed at 20 % (listed companies under law 2010-29 excluded). CDPF art. 83: penalty equal to the amount not withheld.
- Mitigated: a hint tells the user. 
- Fix: put 1.5 % first when the regime is unset, or require a choice. Effort S. Ask the expert which is preferred: over-withholding is recoverable by the supplier, under-withholding is fined.

## TAX-9 - C - CONFIRMED - OBLIGATIONS.md section 6 misses points of the finance law 2027
- docs/fiscalite/OBLIGATIONS.md:113 "Aucun changement trouvé sur les taux de TVA": art. 66 sets 7 % for lawyers, notaries, bailiffs and judicial experts. Affects supplier invoices entered by the user (default rate, not blocked).
- Art. 82-II, useful to the owner: late penalties (CDPF 81, 82, 85) are waived for returns due before 31 October 2026 and filed from 1 January to end September 2027, if the principal is paid. The app's estimate (shared/src/accounting.ts:289, latePenalty) would show a penalty on them.
- Line 35: TCL 0.1 % also applies to homologated products with margin up to 6 % and to operations taxed like exports (local tax code art. 38, monthly form).
- Fix: complete the document; add "hors amnistie LF 2027 art. 82" to the penalty line for these months. Effort S.

# Verified OK
Official text read:
- TVA 19/13/7 %, goods at delivery, services at completion or earlier payment (TVA code 5, 7).
- FODEC 1 % only for manufacturers and importers, included in the TVA base (LF 2000 art. 37; TVA code 6-I); the app warns a reseller.
- Stamp 1 DT per invoice, export exempt (stamp code 117-I-6, 118-29). Avoirs are not listed; the app puts none.
- TCL 0.2 %, exports 0.1 %.
- Withholding 1 / 1.5 / 0.5 %, from 1 000 DT TTC, on the TTC amount (52-I g).
- Monthly deadlines 15 / 20 / 28 (52-IV, 18-IV); November 2026 gives 21 December (the 20th is a Sunday). Instalments; 25 March; 25 April; 30 April.
- Minimum return 30 DT company / 20 DT individual (setting with a hint).
- Late penalty 1.25 % per month + 3 % after 60 days, capped (CDPF 81).
- Uninterrupted numbering (18-III-1).
- E-invoice statement, fines postponed to 1 January 2028 (LF 2027 art. 69); auto-entrepreneurs without withholding from 1 January 2027 (art. 24).
- TEJ: codes, rates, file name, deadline. A file generated by the app (3 certificates, 9 operations, rates 0/7/13/19) is VALID against the published XSD and all amounts match within 1 millime. The published TEJISOPaysDevises.xsd has a stray closing tag (line 1580); it was removed on a copy to be able to validate.
Secondary source:
- Shift of a Saturday deadline to Monday: the DGI's page mentions only Sundays and holidays, but the press reported 22 June 2026 for Saturday 20 June. Safer to file on the Friday.

# Not covered / could not be verified
- TCL base with tax included (the code says "chiffre d'affaires brut"); stamp inside the withholding base; no stamp on avoirs (silence of the text, no doctrine found).
- CSS 2027 rates: the press reports 1 % on salaries from January 2027; companies' rate is contradictory between sources. The app only takes a typed amount.
- TEJ: real upload to the platform, modify/cancel files, beneficiaries with a CIN or non-resident.
- El Fatoora / TTN: the app issues none; format not studied. Whether the owner's activity is concerned (services, medicines, fuel) is not known.
- Local tax code and stamp code are 2025 editions; no changing article found in the LF 2027.
- Withholding certificate print read in code only, not rendered. Only the TEJ certificate is legally valid (IRPP/IS code art. 54-55).
