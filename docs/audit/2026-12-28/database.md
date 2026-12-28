# Database and operations audit (instance database, port 4318)
Scripts: $S/work/database (b1.sh backup, r1.sh restore, m1.sh migrations, ov.mjs/ov2.mjs overflow, fu.sh disk full, scale.mjs clone, time.mjs timings, t.mjs/res*.sql plans).

## DB-01 · A · CONFIRMED · Open-order quantity query is quadratic; whole server freezes
Where: api/src/lib/chain.ts:118-131 (openQuantitySql), used by api/src/modules/stock/service.ts:515-533 (reservedQuantities) -> /products/lookup (every article search in a document line), /stock/levels, product stock tab, replenishment. api/src/db/client.ts:11-14: ANALYZE / PRAGMA optimize is never run, no sqlite_stat1.
Cause: without statistics SQLite drives the inner query from `sales_documents` by type (all deliveries + invoices) for EACH order line, instead of the 0-2 child lines.
Measured (inner SQL, 15 variants): demo year 288 ms; x2 959; x5 2397; x10 3646; x20 8096 ms.
Endpoints: demo year (815 sales docs) /stock/levels 1077 ms, lookup 34-96 ms. x5 (4,075 docs): levels 3.4 s, radar 1.5 s, lookup 0.8-1.2 s, balances 0.6 s. x20 (16,300 docs): lookup 11-12 s, levels 28-45 s. better-sqlite3 is synchronous: everybody waits.
Fix: `+cd.type in (...)` in openQuantitySql (unary plus): x20 8096 -> 15 ms, demo 288 -> 2 ms, identical results over all variants of the demo year, without statistics. Also `PRAGMA optimize=0x10002` after migrations and daily: 0.2 s to run, x20 query 1 ms; after ANALYZE all x20 endpoints under 1 s (radar 942 ms the slowest). Effort S. Not run through the test suite.

## DB-02 · A (latent: no data lost by the 14 existing migrations) · CONFIRMED · First table-rebuild migration silently deletes child rows
Where: api/src/db/migrate.ts:5-7, with foreign_keys=ON (client.ts:12). drizzle's migrator wraps everything in BEGIN; the `PRAGMA foreign_keys=OFF` that drizzle-kit generates is ignored inside a transaction; DROP TABLE of the parent then cascades.
Repro: in a copy, added one CHECK on sales_documents, ran real `drizzle-kit generate`, applied through drizzle's `migrate` on the demo DB: sales_document_lines 2508 -> 0, sales_document_links 392 -> 0, no error.
Any CHECK, NOT NULL/default change, or FK change triggers it. Runs automatically at start, see OPS-03.
Fix: in runMigrations turn foreign_keys OFF before migrate(), run foreign_key_check, turn ON in finally. Add a test comparing row counts. Effort S.

## DB-03 · B · CONFIRMED · No upper limit on quantity/price: a barcode scanned in the quantity field can break the sales lists for all
Where: api/src/lib/http.ts:75 (zInt), sales/validation.ts:33-34, purchases/validation.ts:13-14, sum() in sales/module.ts:128.
Repro through the API as `commercial`: two draft quotes, quantity 6191234567890, price 1200.000 DT. Both 201. Then GET /sales/documents and ?type=quote -> 500 "integer overflow" until a draft is removed directly by its URL. A single one is saved with a total around 1.8e14 DT or more, no warning. At larger values totals become REAL (typeof(total)='real'), i.e. floats.
Not tested by typing in the UI (parseQty has no cap: shared/src/money.ts:54).
Fix: max quantity (e.g. 1e9 thousandths) and price (e.g. 1e11 millimes) plus a cap on the computed total. Effort S.

## OPS-01 · A · CONFIRMED · BACKUP_KEEP empty or not a number deletes ALL backups, including the one just written
Where: api/src/scripts/backup.ts:9, api/src/lib/backup.ts:17-28. Number("")=0, Number("30 jours")=NaN; slice(0/NaN) = everything.
Repro: 3 backups, BACKUP_KEEP= -> "Backup written ... Pruned 4 old backup(s).", exit 0, 0 files left. Same with "30 jours". By code the copy folder is pruned with the same value.
Needs a mistake in .env (empty values are the style of BACKUP_COPY_PATH= there). Only sign: radar signal, for holders of core.backup.download.
Fix: integer >= 1, otherwise 30 with a warning; never prune the file just written. Effort S.

## OPS-02 · B · CONFIRMED · After a crash, restore loses the latest entries, even from the "safety copy"
Where: api/src/scripts/restore.ts:25-31: copies only commerce.db, then deletes -wal.
Repro: 20 customers added, kill -9, restore: live DB had 20, before-restore copy has 0 (integrity ok).
A clean stop checkpoints the WAL and is fine; affected: crash, power cut, crash loop, SIGKILL after the 10 s stop delay.
Also: the target is overwritten in place (disk full = truncated DB; by code), and the only validation is integrity_check: a 0-byte file and an unrelated SQLite file were both "Restored", exit 0; the app then starts on an empty company.
Fix: open the current DB and checkpoint (or copy -wal too); check that `users` and `sales_documents` exist; copy to .part then rename. Effort S.

## OPS-03 · B · CONFIRMED (code) · No backup before automatic migrations
Where: api/src/index.ts:8, docker-compose.yml:21-22. The backup container starts only after the app is healthy, so already migrated, and skips if a backup is under 12 h old. A bad upgrade can only go back to the last periodic backup. README has no upgrade/rollback procedure.
Fix: in runMigrations, when a migration is pending and the DB is not empty, take a backup first. Effort S.

## OPS-04 · B · CONFIRMED · Failure of the second copy is invisible and not retried
Where: scripts/backup.ts:13-26, core/radar.ts:26-31. Copy to an unwritable folder: EACCES, exit 1, only "BACKUP FAILED" in container logs. Next --auto: "A recent backup exists: nothing to do". The radar reads only the local folder, so it stays "Sauvegarde récente". The same-disk warning (e.g. USB not mounted) also goes only to the logs. Missed files are never copied later.
Fix: copy every missing file at each run, even when no new backup is due; radar signal on age of newest copy. Effort M (the app container does not mount the copy folder: write a status file in /backups).

## OPS-05 · B · CONFIRMED · Backups are not verified; partial and corrupt ones count as good
Where: lib/backup.ts:9-14, 30-34.
- killed mid-backup: a partial commerce-*.db (7-9 MB of 39) remains, counts as recent, --auto skips, and it takes a retention slot. restore.ts does refuse it (raw stack trace).
- source with one damaged page: "Backup written", exit 0, result malformed. After BACKUP_KEEP days no good file is left.
Fix: write to .part, quick_check, rename; on failure do not prune, exit 1, tell the radar. Effort S.

## OPS-06 · C · CONFIRMED · /api/health says ok whatever the database does
app.ts:43 returns a constant. With writes failing (file size limit): 20 of 20 failed creations gave 500 "Erreur interne du serveur", health 200. The user is not told that nothing can be saved. No corruption: integrity ok, committed rows kept.
Fix: `select 1` and free-space check in health, clear French message for SQLITE_FULL / IOERR. Effort S.

## Verified OK
- PRAGMAs: WAL, foreign_keys ON, busy_timeout 5000, synchronous NORMAL (a power cut can lose the last commits, not corrupt).
- Demo DB: integrity_check ok, foreign_key_check empty. 0 anomalies: stock_levels vs ledger, movement sources, allocation orphans, allocations on non-validated docs, over-allocated docs/payments, payment party, validated without number, invoice numbering gaps, tax_groups vs tax, net/fodec/gross vs lines, total = net+tax+fodec+stamp. Line TVA sum differs from document TVA by at most 1 millime (204 docs): TVA is rounded per rate, normal.
- Schema vs migrations: drizzle-kit "No schema changes"; only drift is sales_documents.corrected_by NO ACTION instead of SET NULL (users are never deleted, no effect).
- Migration 0007 -> 0013 on populated data: same counts, fk ok, 10 ms. Failing migration: fully rolled back.
- Transactions: synchronous, one process, no await inside: no interleaving seen in code.
- Backup during 400 writes from another process: completed, integrity ok. Restore drill on a clean backup: 815 docs, integrity ok, app starts.
- SIGTERM: clean close, WAL gone. A failed backup (write limit) leaves no file. Article/variant deletion guarded by usage hook.
- Prod has no request log, so container logs stay small. .env and data excluded from the image; app runs as node.

## Not covered
Docker build/run, real volumes and ownership, NFS/USB, Traefik, TZ inside the container; true full disk (simulated with a file size limit); old app version on a new DB (rollback); scale beyond x20 or a single very large customer; endpoint write timings at scale; large product import; concurrent HTTP load. Scale DB is cloned data (parties and articles cloned too, spread over 5 years).
