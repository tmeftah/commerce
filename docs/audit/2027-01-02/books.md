# Ledger (« Comptabilité »)

Branch audit/ledger. API tests: `api/src/ledger-safeguards.test.ts` (regressions), `api/src/ledger-consistency.test.ts` (seeded, independent SQL).

### LED-01 · high · fixed · Entries typed by hand on a bank account were invisible to the reconciliation
A rent of 1 190 DT typed with « Loyer » on the bank account, then the statement with -1 190 DT: no match, no proposal, absent from « Pas encore sur le relevé », and matching it by hand answered 409 « déjà rapprochée, ou n'est pas sur ce compte ». The only way on was to book the line again, which counts the expense twice. Every guided operation (rent, salaries, loan, deposit of cash, payment of a declaration) was concerned; only payments of « Règlements » worked.
Cause: `openEntries` (api/src/modules/ledger/bank.ts) filtered with `having amount <> 0`; SQLite read `amount` as the joined `payments.amount` (NULL for a typed entry), not as the alias.
Fix: `having sum(l.debit - l.credit) <> 0`. Test "finds the entries typed here on the statement". Commit 214e36c.

### LED-02 · medium · fixed · « Ce que la banque devrait afficher » wrong in two cases
(a) matched entry changed afterwards (1 000 DT matched, entry corrected to 900): showed 1 900 instead of 1 000. (b) line of a validated month booked on the first open day: the amount disappeared from the expected balance (showed 1 000 instead of 988,100), so a false gap.
Cause: bankView added the whole statement line, not what was left of it, and ignored entries dated after the last statement line. Fixed in bank.ts, test "says what the bank should show…". Commit 214e36c.

### LED-03 · medium · fixed · Bank statement: real operations dropped without a word
« TOTAL ENERGIES… », « REPORT ECHEANCE… », « SOLDE FACTURE 12 » were taken for totals; an unreadable amount (« 1O,500 ») was dropped without being counted; a negative debit (a fee given back) was read as another debit.
Cause: shared/src/ledger/files.ts `readBankStatement`. Fixed, tests in files.test.ts. Commit cc188e0.

### LED-04 · high · fixed · Depreciation skipped in a closed year was lost, and the disposal then left the accounts wrong
Asset of 3 000 DT at 20 %, year closed without its depreciation (the screen warns but allows it). The next year listed 600 DT as « amorti avant » that is not in the books; scrapping it left account 28282 with a debit balance of 600 DT for ever, and the loss 600 DT too small.
Cause: `planOf` (assets.ts) took past years as booked. Fix: a closed year with no credit on a 28x account goes to the next year that books it, the rule the handbook already gives for an asset entered late. Closing also warns when the booked depreciation differs from the list. Commit 6c91420.

### LED-05 · medium · fixed · A disposal could not be undone, and a sold asset could still be changed
Wrong date or price: the entry answered « corrigez le document », but no screen could. Changing the cost of a sold asset was accepted (200) and made the list disagree with the books.
Fix: « Annuler la cession » on the asset (refused when its month is validated or its money reconciled), cost/rate/date frozen while sold. Commit 6c91420.

### LED-06 · medium · fixed · Correcting the stock of a year silently changed the stock counted the year after
Stock of N-1 booked at 1 000, N at 3 000; N-1 corrected to 1 500: N became 3 500. Same when the opening balances were saved after the stock.
Cause: the entry holds a variation (closing.ts). Fix: later counts are kept and their variation worked out again. Commit 6c91420.

### LED-07 · medium · fixed · Reversing entries that should not be, or not that way
A validated cut-off entry (408/418/471/472) could be reversed although 1 January already does it: 408 left at 40 DT for an accrual of 40. Reversing the opening entry went to journal AN, so reports counted it as opened on 1 January whatever its date.
Fix: the first is refused with the reason, the second goes to OD. Commit 6c91420.

### LED-08 · medium · fixed · Changes unseen after the computer's clock was wrong
The books compare `max(updated_at)`: with one row dated ahead (clock wrong for a moment), a cheque then cashed stayed « à encaisser » in the books until that date passed. Fix: sum instead of max. Commit 6c91420.

### LED-09 · low · fixed · Small ones
Reopening beyond 99 999 entries per journal and year gave numbers out twice (text max); wrong month/year in an address answered 500 instead of 404; the account of an own journal could be deleted, after which the settings could no longer be saved. Commit 6c91420.

### LED-10 · medium · fixed · « Fin d'exercice » blocks the server for 9 seconds on large data
Demo base multiplied by 10 (17 180 sales documents, 5 930 purchase documents, 10 310 payments; 23 313 entries): `GET /ledger/closing/years/2025` 8.7 s, accounting home 1.2 s. The API has one thread, so everybody waits.
Cause: `cutoffLines` (closing.ts) followed the chain of every delivery line, invoiced or not; the payments of declarations were looked for with `like`, without index (declarations.ts).
Fix: lines wholly invoiced, with nothing back on the invoice, are set aside in SQL; key range instead of `like`. 9 149 -> 472 ms (2025), 1.4 s for 2026 (many open deliveries), home 1 241 -> 120 ms, same amounts for 2025 and 2026. Test compares with the chain of every line, including credit notes with goods back or kept. Commit d1085a0.
Not touched: `accounting/service.ts:177` uses the same slow way of following deliveries (taxes area).

### LED-11 · low · question · An asset bought in 2027 appears in the 2025 list with its full remaining value
The list of « Immobilisations » shows every asset whatever the year chosen (2025: « PC », mis en service 02/01/2027, reste 3 000,000), so its total exceeds the balance sheet of that year. The screen opens on the year to close, so simply hiding it would make a new asset vanish just after it is saved.
Recommendation: show the future asset greyed out, outside the total.

### LED-12 · low · question · Statements with American dates (MM/DD/YYYY)
Lines such as 06/15/2026 are reported as unreadable, but 06/05/2026 is read as 6 May 2026. Recommendation: nothing for Tunisian banks; if a customer has such a file, a choice of the date format in the import dialog.

### LED-13 · medium · question · « Laisser de côté » a bank line
A line set aside leaves the « À traiter » list but not the expected balance of the bank, so a difference may remain with no line to explain it. Recommendation: show « dont lignes laissées de côté : n DT » beside the expected balance.

For the accountant, already listed in docs/fiscalite/COMPTABILITE.md: mapping of accounts, catch-up of depreciation (point 4). Not checked there: TVA on the sale of an asset, which the screen only hints at.

## Checked and found correct
- 3 years of demo, recomputed with my own SQL, before the fixes and again after closing 2025 and 2026: entries balanced, customers/suppliers equal to the payments module, assets = liabilities, same result in both statements, cash flow ends on the cash accounts, grand livre, CSV and Excel agree.
- Random operations: seeds 1-10 x 300 steps (before the fixes) and 21-26 x 400 steps (after them): books = documents, second sync changes nothing, validated entries frozen, and, all reopened, same books as rebuilt from zero. Kept as a fast test (`ledger-consistency.test.ts`).
- Year end over 2025 and 2026 through the API: result, allocation, loss (-62 631,975) carried to 135, every balance sheet account carried per party, entry in a closed year 409, accountant reopening 403, 2025 not reopenable before 2026, reopen and close again = same statements and same numbers.
- Bank import in the browser: `;` Windows-1252, comma + BOM with (5.250), twice the same fee, same file again (0 added, 4 already there), answer « Oui » and « Rapprochées ».
- Disposal undone in the browser. 12 screens as `compta`: no console error, no failed call (except the expected 401 before login).
- Sync on 10x data: 2.9 s at the start, about 0.6-0.9 s after a change, 8 ms when nothing changed.
- The books only count declarations with status « filed »: a reopened one that keeps its snapshot and reference (branch audit/money) does not count. By reading.
- Taxes and books never import each other, except the declaration table that the README documents.

## Not covered
- Excel statement in the browser (only the reader's unit tests), printed statements on paper size, several people working at the same time, a first year that starts after January.
- Third year (2027) of the cut-off before/after comparison on large data: that run was stopped by the memory limit; the chain comparison is covered by the test.
