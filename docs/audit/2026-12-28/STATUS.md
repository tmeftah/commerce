# Status of the serious findings

Fixed on branch `fix/audit-serious`; tests in `api/src/integrity.test.ts`, except UXC-01, checked in a browser.

| Finding | Subject | Status |
|---|---|---|
| SAL-01, PRD-01 | TVA stays at 0 % after an exempt customer | Fixed |
| ACC-01, TAX-3, SAL-08 | TVA of uninvoiced deliveries declared twice | Fixed: amount given, then a reminder in the month of the invoice |
| SAL-02 | Delivery not invoiceable again after a full credit note | Fixed |
| UXC-01, DB-03 | Scanned barcode goes into the quantity; no maximum quantity | Fixed |
| STK-01 | Supplier credit note never corrects the CMP | Fixed |
| PRD-02 | Import with the model reference creates a phantom variant | Fixed |
| PRD-03 | Deleting a price list erases prices | Fixed |
| OPS-01 | Bad `BACKUP_KEEP` deletes all backups | Fixed |
| DB-02 | Rebuilding a table in a migration deletes rows | Fixed |
| DB-01 | Slow stock query | Fixed |
| UXC-06 | Phone and tablet | Out of scope: desktop only for now |

Also fixed:

| Finding | Subject | Status |
|---|---|---|
| OPS-02 | Restore loses the latest entries after a crash | Fixed; also refuses wrong files, and a database in use |
| OPS-03 | No backup before migrations | Fixed; a migration that breaks links is now undone |
| OPS-04 | Failure of the second copy is invisible and not retried | Fixed: retried every hour, missing copies caught up, shown on the radar |
| OPS-05 | Partial and damaged backups count as good | Fixed: checked before they get their name; no pruning after a failure |
| PRD-08 | A TTC price does not come back on quantities | Fixed, with a setting (on by default) |
| SAL-11 | A seller can choose a price list or type a free price | Allowed: decision of the owner, no change |
| TAX-4 | Wholesale to *forfait* customers and small distributors | Waiting for the owner's answer |

The other medium and minor findings are still open.
