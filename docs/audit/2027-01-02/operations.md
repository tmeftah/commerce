# Operations audit (area: ops, branch audit/ops)

Scale used for performance: demo cloned 11 times (18 898 sales documents, 60 665 lines, 11 341 payments, 3 528 articles, 47 MB).

### OPS-01 · high · fixed · With ten times the demo data, some pages took seconds to half a minute, and everybody waited
- The API has one thread and SQLite answers synchronously: one slow page freezes all users. Measured: closing of the year
  (`/ledger/closing/years/2026`) 28 to 33 s, dashboard 4.1 s (the start page of everyone), accountant's file 2.9 to 3.9 s, accounting home 2 s.
- Cause: `lib/chain.ts` walked up the chain of each line with a join that SQLite, once it has statistics, runs by reading *every* sales
  document; and declaration and closing did it line by line (52 000 queries for the closing). `ledger/declarations.ts` searched with `like ? || ':%'`, which no index serves.
- Fix: `cross join` (fixed order), `ChainQuota.preload` (two queries for all lines) and a range on the key. Commits 35ceaf8, 74ffc25.
- After: closing 1.1 to 2.4 s, dashboard 0.8 to 1 s, accountant's file about 1 s, accounting home 0.1 s (1.7 s just after a change). At the time of the change the answers were byte for byte identical (sha1) before and after.
- Tests: `src/chain.test.ts` (all at once = line by line on every line; the query plan does not read all documents, fails without the fix).

### OPS-02 · low · fixed · List of cheque deposits: one reading of all payments per deposit, three times
- 968 deposits: 880 ms, now 20 ms, same answer. `payments/module.ts`, commit 35ceaf8. No index needed.

### OPS-03 · high · fixed · Stopping or updating the server cut off the requests under way
- `src/index.ts` closed the database and left at once on SIGTERM (`make prod`, `prod-restart`, reboot). Reproduced: a request being sent gets a cut
  connection. Someone whose payment was saved without an answer sees « Erreur réseau » and types it again.
- Fix: no new connections, the requests under way are answered, then the database is closed; 8 s at most (Docker kills after 10). Test in `src/operations.test.ts`.

### OPS-04 · medium · fixed · A backup downloaded from the screen took the place of the automatic one
- It was written among the automatic backups: the backup service then skipped its run (so no second copy that day), and each click pushed an old day out.
  Two downloads in the same second gave an error, or an empty file with status 200 (old BCK-02 and BCK-03 of 28/12).
- Fix: temporary file, streamed instead of loaded in memory, deleted at once; the button shows progress and errors. Test in `src/operations.test.ts`. Handbook and changelog updated.

### OPS-05 · medium · fixed · Disk full or database unreadable: « Erreur interne du serveur », health still « ok »
- Reproduced with a full database (`max_page_count`): each save gives « Erreur interne », the log line does not say which request, `/api/health` answers a constant (old OPS-06).
- Fix: clear 503 messages (full, unusable, busy), request in the log, health reads the database, and the dashboard warns below 1 GB free (signal `core.disk`).
  Nothing is half saved, and saving works again once there is room. Handbook messages added (also « Erreur interne », which had none), changelog line. Tests in `src/operations.test.ts`.

### OPS-06 · high · fixed · An older version opened, and wrote in, a database already updated by a newer one
- The documented way back after a bad update is: previous version, then restore. In between, the old code ran on the new schema without a word; the same with a restored backup of a newer version.
- Fix: in production the start stops with a message that says what to do; `restore.js` refuses such a file and changes nothing. Only from this version on: older tags do not have the check.
  Development only warns (branches come and go). Tests in `src/operations.test.ts`. README adapted.

### OPS-07 · medium · fixed · A wrong BACKUP_INTERVAL_HOURS stopped or exhausted the backup service
- "12h" gave `sleep 12hh`: the loop then ran without pause, and never made another backup (NaN). "0" made backups without end, pushing the old ones out.
- Fix: 1 to 720, else 24 with a warning (`backupHours`, `backup.js --hours`). Test in `src/integrity.test.ts`.

### OPS-08 · medium · fixed · Container logs without limit; stopping the backup container took 10 s and a kill
- Docker keeps every log line for ever by default: now 5 files of 10 MB. The loop ran as process 1 and ignored the order to stop: `init: true`.

### OPS-09 · medium · fixed · The start changed the owner of every file in the folder of the second copy
- `chown -R` on `BACKUP_COPY_PATH`, often a shared disk with other files. Now only the folder itself and our `commerce-*.db` files (`docker/entrypoint.sh`).

### OPS-10 · medium · fixed · Nobody could tell which version runs on a server
- package.json says 0.1.0, the image is always `latest`. Now `/api/health` and the first log line give the version (first release of the change log, written by `build.mjs`) and the commit.
  Checklist in `docs/release.md`. Users still read the version in the handbook (Nouveautés).

### OPS-11 · low · fixed · .env: readable by every account of the server, and `$` in a password silently changed
- Verified with `docker compose config`: `pa$HOME` becomes `pa/home/...`, `pa$$x` becomes `pa$x`; between single quotes it is kept. Explained in `.env.example`; `make prod` creates the file with mode 600 (an existing one is not touched).
  `make prod` also printed a wrong address with `APP_PORT=127.0.0.1:8080` or a domain.

### OPS-12 · medium · fixed · No CI
- `.github/workflows/ci.yml`: types, tests, both builds; `npm audit` of production packages; production image tried by `docker/smoke.sh` (start, page, not root, backup, restore refused while running, restore, restart). Read-only token, nothing published.

### OPS-13 · high · fixed · A power cut could take back entries already confirmed, even a printed invoice
- SQLite ran in WAL mode with `synchronous = NORMAL`: no corruption, but the last transactions before a power cut may vanish, and the next invoice takes the same number as the
  one the customer holds. Not reproduced (it needs a real power cut): documented SQLite behaviour. Fix: `synchronous = FULL` (`db/client.ts`). Cost measured on this machine's disk: below.
- Cost of a commit on this machine's disk: 3.1 ms instead of 0.02 ms, not noticeable (an invoice of 8 lines is created in 25 ms at ten times the demo). Commit ed50173.

### OPS-14 · low · fixed · Reading a backup left empty `-wal` and `-shm` files next to it in `backups/`
- Each restore or check added them, easily mistaken for a backup. Backups are now plain single files. Test in `src/operations.test.ts`.

### OPS-15 · low · open · The action and its line in the activity log are two writes for a dozen routes
- Found by running the whole test suite with a probe that reports each request writing twice outside a transaction. Every business write is in one transaction; only the log line comes apart
  in: settings (company, closing, sales, stock, payments, radar), minimum stock, deletion of an article, a brand, a price list, a draft, a printing image, login, password. A crash in that instant (microseconds) loses the log line, never data. Left as is.

### OPS-16 · low · open · Heavy pages that remain at ten times the demo data
- While they run everybody waits: accounting workbook of a year 2.8 s, accountant's file 1.1 s, closing of a year 1.1 s, dashboard 0.85 s, first accounting page after a change about 1 s (`syncLedger` compares everything).
  At the size of the demo all are under 0.3 s. Worth a worker thread only for a much larger company. No index migration is needed.

### OPS-17 · low · open · One harmless difference between the Drizzle schema and the migrated database
- `sales_documents.corrected_by` says `SET NULL` in the schema, `NO ACTION` in the database. Users are never deleted, so no effect. All 58 tables, columns, indexes and other links are equal.

## Checked and found correct
- **Upgrades.** Databases made by the own code and seed of v0.1.0 to v0.8.0 (157 to 11 164 rows), migrated by the current code: every row and every old column identical in all tables (only rights of the new
  modules are added), integrity and foreign keys clean, one backup before each update, app starts, 155 GET answers without a 5xx, accounting can be started and every entry balances. Migrations already released were never edited.
- **Failing migration.** Undone entirely, same backup reused at each restart, no migration without a backup (existing tests, read and run).
- **Crash.** 8 parallel clients creating and validating invoices, 6 rounds of kill -9 and SIGTERM: about 1 100 confirmed invoices, none lost, no duplicate or missing number, no half document, integrity ok. After a SIGTERM nothing is saved without an answer.
- **Backup under that load** from another process, 3 times: complete and sound. Full disk and read-only folder: clear message, exit 1, old backups kept.
- **Restore in Docker**: refused while the app runs, refused for a wrong, damaged or newer file, previous database kept, app starts again; the documented way back works.
- **Image** (built as commerce-audit:test): 271 MB, app runs as node, 84 MB of memory, health check, log limits, second copy, `$` and `#` in the password, domain file valid, missing `.env` created by make.
- **Ten users at once** at ten times the data, 40 s, 432 requests: no error, no « database is locked »; median 45 to 650 ms, worst 3.5 s while an accounting or dashboard page was computed.
- **Time zone**: `TZ` is set in image and compose; dates come from Node in local time, no `localtime` or `now` in SQL.

## Not covered
- A real power cut, a real Traefik, a network share or USB disk for the second copy, other processors than x86.
- The GitHub workflow itself never ran (nothing was pushed). Its steps were run here one by one, except `npm ci` and `npm audit`, which sends the list of packages to npm.
- An import cut off by a stop: whole articles are kept and the file can be imported again (read in the code, not played). A very large import file (60 000 lines) still blocks the others about a second while it is read (measured on 28/12).
