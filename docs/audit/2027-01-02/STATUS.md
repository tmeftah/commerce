# Audit before production, 2 January 2027

Eight areas were audited and corrected on branch `audit/production-2027-01`, from commit 6d64b84. Every fixed bug that could be
tested automatically has a test; the few checked only in a browser are named in their area's file.

| Area | Found | Fixed | Questions | Open |
|---|---|---|---|---|
| [Sales](sales.md) | 24 | 18 | 4 | 2 |
| [Stock and purchases](stock-purchases.md) | 19 | 13 | 5 | 1 |
| [Payments and taxes](payments-taxes.md) | 20 | 14 | 5 | 1 |
| [Books](books.md) | 13 | 10 | 3 | 0 |
| [Security](security.md) | 14 | 9 | 3 | 2 |
| [Operations](operations.md) | 17 | 14 | 0 | 3 |
| [Screens](screens.md) | 22 | 21 | 0 | 1 |
| [Catalogue and handbook](catalogue-handbook.md) | 32 | 28 | 4 | 0 |
| **Total** | **161** | **127** | **24** | **10** |

Three of the sales entries were leads confirmed and fixed in another area, so they are counted twice.

## Critical, all fixed

| Finding | What happened |
|---|---|
| GDS-02 | A receipt cancelled twice at once took the goods out of the stock twice |
| GDS-03 | The average cost kept traces of cancelled receipts: stock value and margins wrong |
| GDS-04 | An article on two count sheets was corrected twice, sometimes below zero |
| PAY-01 | An advance refunded by a cheque that bounced could be used, then counted again |

## Open

None blocks a release.

| Finding | Severity | Subject |
|---|---|---|
| PAY-14 | medium | Presenting a bounced cheque again erases the bounce from the statement and the slip. Needs a table and a migration, described in the file |
| SAL27-20, SAL27-22, UI-22 | low | Wording: « Partiel / Transformé », « Net à payer TTC » on an avoir, « ligne(s) » |
| GDS-19 | low | Three rare cases of stock |
| SEC-12 | low | TVA rate of a free-text line, for a seller without the price right |
| SEC-13 | low | One password tried on many accounts is not limited; login waits are lost at a restart |
| OPS-15, OPS-16, OPS-17 | low | Activity log written apart on a dozen routes; a few slow pages at ten times the demo data; a harmless schema difference |

## Questions

The owner answered on 2 January 2027 that the recommendations made with the questions are **not** to be implemented. The app keeps its
behaviour on all of them. They stay here for later.

For the owner:

- Sales: same prefix for factures and avoirs (SAL27-16), dates of the exemption attestation (17), same matricule fiscal twice (18), draft of a deactivated customer (19).
- Stock and purchases: stocked article changed to a service (GDS-14, CAT-30), threshold per depot (GDS-15), supplier price per variant (GDS-16), smaller choices (GDS-18).
- Payments: date of « Encaissé » and « Impayé » (PAY-15), warning on large cash payments (PAY-16), comfort (PAY-19).
- Books: future asset in the list of an earlier year (LED-11), American dates in a statement (LED-12), bank lines set aside (LED-13).
- Security: moving the closing date back before a declared month (SEC-09), turnover of customers seen by those who only make quotes (SEC-10), cost guessed from a cost-based list (SEC-11).
- Catalogue: « 1.234 » in an import (CAT-29), log of imported prices (CAT-31), first month of declaration of a new company (CAT-32).
- Existing data: old versions may have left stock movements on services, or costs from receipts without a price (see stock-purchases.md, GDS-01 and GDS-03). The production database was not opened to look.

For the expert-comptable:

- The TVA credit of a month not filed in the app is now shown as calculated, marked as able to change, instead of 0 (PAY-08).
- After a month is reopened, only the difference is shown as due, with the estimated penalty on it alone (PAY-09).
- Supplier credit note dated in a closed month (PAY-17); rates and rules, 2027 finance law included (PAY-18).
- Articles without an average cost are valued differently by the closing and by the stock screen (GDS-17).
- TVA on the sale of an asset (books.md); the points already listed in `docs/fiscalite/COMPTABILITE.md`.

## What was compared with an independent calculation

- 200,000 random sales documents, and the 1,718 of the demo company: no difference.
- 4,465 stock movements and 593 purchase documents: no difference in quantities.
- Every customer and supplier balance, and 25 monthly declarations: no difference.
- Three years of books, with two closings, a loss carried forward and a reopening.
- Databases of every version from v0.1.0 to v0.8.0, migrated: no row lost or changed.

## Not covered

- Firefox, Safari, Edge, a real printer, a real screen reader.
- The real Traefik and HTTPS, a second copy of the backups on a network share or USB disk, a real power cut.
- The TEJ file against the official XSD or the platform; the exports opened in Excel itself.
- The real production database.
- The GitHub workflow: it runs for the first time once the branch is pushed.

## For the update

- Behind another proxy than the bundled Traefik, set `TRUST_PROXY=true` in `.env`, or all visitors share one address for the login limits.
- No migration was added by this audit. The first `make prod` recreates both containers, as the compose file changed.
- Follow [docs/release.md](../../release.md).

## Final checks

On the merged version:

- Typecheck clean; 343 shared and 675 API tests pass.
- The deep test of damaged requests (`FUZZ=1/8` to `8/8`) ran on every route: two internal errors found and fixed (SEC-14).
- The production image was built and tried with `docker/smoke.sh`: start, backup, restore, stop, start again.
- That image, on the demo company, opened every screen as admin (134), gerant (132), commercial (112), magasin (112) and compta (115):
  no error in the console, no violation of the content policy, no 5xx, no blank screen. The check first reported price and cost
  lookups on drafts as writes; they only read, and the script now knows them.
