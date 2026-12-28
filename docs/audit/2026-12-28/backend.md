# Backend and security audit (backend, port 4317)
Scripts: work/backend/{matrix,t2..t8}.mjs, sub.mts. Instance on a copy of the demo base.

## Findings

### SEC-01 · B · CONFIRMED · The month closing can be lifted without the right to reopen a declaration
- `api/src/core/module.ts:234-241` (PUT /core/settings/closing) only asks `core.settings.manage`, held by the default Gérant role (`db/seed.ts:13`). `accounting.declaration.reopen` is in EXPLICIT_PERMISSIONS, "reserved to the administrator".
- Repro as gerant: POST /accounting/declarations/2026-10/reopen -> 403. Cancel FA26-00291 (21/10/2026) -> 409 closed. PUT /core/settings/closing {closedUntil:null} -> 200. Cancel -> 200. October stays "filed" with drift (HT 19 %: 2 953 661 filed, 2 822 097 now).
- Lifting by hand is known (accounting.test.ts:161, drift shown), but the test does it as admin; nothing covers a user without the reopen right. The owner's rule "correct/cancel only until the declaration" does not hold for the Gérant.
- Fix: in PUT /closing, when the new date is before the end of the latest filed month, require `accounting.declaration.reopen` (hook, since core must not import accounting). Effort S.

### SEC-02 · B · CONFIRMED · A role manager can grant the three "explicit" rights without holding them
- `core/module.ts:164-166` assertMayGrant skips a permission when the role already holds `<module>.*`; `sales.*` does not include the explicit rights.
- Repro: account with core.roles.manage + core.users.manage. New role with sales.invoice.correct -> 403. PUT on a role already holding `sales.*`, adding sales.invoice.correct and sales.credit_note.free -> 200, active at once for its members. Same code path for accounting.declaration.reopen.
- Needs a custom role (no default non-admin role has core.roles.manage).
- Fix: do not apply the wildcard exemption to EXPLICIT_PERMISSIONS. Effort S. Add to controls.test.ts:336.

### SEC-03 · C · CONFIRMED · A user manager can take over a stronger account in two steps, or strip/disable it
- `core/module.ts:62-77`: the password check uses the target's current rights, removal of roles is unchecked.
- Repro: same RH account. Reset gerant's password -> 403. PUT gerant with roleIds [] and a new username -> 200. Then password -> 200. Giving the role back -> 403, so the account is left without rights: sabotage and impersonation in the log, not direct escalation. If an admin just gives the role back, the attacker knows the password.
- Fix: refuse any change (roles, username, isActive, password) to an account holding rights the actor lacks. Effort S.

### SEC-04 · C · CONFIRMED (guard bypass) / PLAUSIBLE (exploit) · CSRF guard accepts "simple" content types
- `app.ts:34`: `includes("application/json")`. `text/plain; x=application/json` needs no CORS preflight.
- Repro: POST /sales/customers with that type and a foreign Origin -> 201. SameSite=Lax still blocks other sites; what remains is another host under the same registrable domain (typical with Traefik subdomains). Not tried in a browser.
- Fix: compare the MIME essence (`split(";")[0].trim()`), and refuse a Sec-Fetch-Site other than same-origin/none. Effort S.

### SEC-05 · C · CONFIRMED · Failed logins leave no trace; anybody can lock an account
- `core/auth.routes.ts:48-60`. 30 wrong passwords with invented X-Forwarded-For -> 429 for the owner with the right password, repeatable every 10 min. The per-account limit is a deliberate choice, but there is no log entry and no signal. The port is published directly (docker-compose.yml), so without a proxy the claimed address is trusted and the 8-per-address limit does not hold.
- Fix: audit `login_failed` (aggregated) and `throttled`; trust X-Forwarded-For only with a TRUST_PROXY setting. Effort S.

### SEC-06 · B · CONFIRMED · The log does not let anyone see what changed
- a) GET /core/audit never returns `data` (`core/module.ts:269-287`), and no screen reads it. README promises "the audit log keeps both versions and the reason" for a corrected invoice: stored, but unreadable without SQL.
- b) Nothing is recorded about the content for: user changes (roles, administrator flag, password reset: summary = username only, module.ts:127), company settings incl. RIB (l.230), sales/stock/purchases/payments settings, product and price changes, client/supplier cards (`lib/crud.ts:92`, `:104`), deletion of a role/product/client (no name). Known C06 covers only deleted drafts.
- Fix: store before/after in crud() and these routes (the pattern exists in accounting settings), and add a detail view. Effort M.

### SEC-07 · B · CONFIRMED · Free-text lines escape the right "Modifier prix, remises et TVA"
- `sales/service.ts:94-124`: without override only catalogue lines are re-priced; a line without variantId keeps the client's price, discount and TVA.
- Repro as commercial: BL with {description:"Perceuse", 50 DT, taxBp 0} -> validated (BL26-00150, TVA 0), no warning. The same article as a catalogue line was reset to 182,211 DT and 19 %.
- A free price on a free line is intended (the screen allows it, document-editor.tsx:761); the TVA rate and the missing warning are the problem: goods can leave without stock movement and with TVA 0.
- Fix: without override, force the default TVA rate on free lines (unless client exempt) and warn at validation. Effort S.

### BCK-01 · B · CONFIRMED · Absurd quantities are accepted; five of them block the sales lists for everyone
- `lib/http.ts` zInt and `quantity: z.number().int().positive()` have no maximum.
- Repro as commercial: quote with quantity 9007199254740991 -> 201, total 1.88e18 millimes, validated as DV26-00125; list total becomes that figure. After 5 such drafts GET /sales/documents (all, or ?type=quote) -> 500 `SqliteError: integer overflow` for every user (invoice-only list still works). Deleting drafts by id repairs it. Same for payments (9e15 accepted, balances false) and a stock adjustment (validated: level 9007199254753992, value 1.27e18), which cannot be cancelled (known S01).
- The block needs a deliberate act; ONE such entry is enough to falsify totals and stock value (plausible slip: barcode scanned into the quantity field).
- Fix: maxima in shared zod helpers (quantity <= 1e10 thousandths, i.e. 10 million units, price/amount <= 1e12 millimes) plus a check on the document total. Effort S.

### BCK-02 · B · CONFIRMED · Two backup downloads in the same second: errors, or a 0-byte file with status 200
- `lib/backup.ts:6-13` names the file to the second; `core/module.ts:288-296` then reads it.
- Repro: 5 pairs of parallel GET /core/backup: 4 pairs 500/500 (ENOENT, no file left), 1 pair 200 (2,397,568 bytes) + 200 (0 bytes). A single one works. A double click can hand over an empty "backup".
- Fix: random suffix / single flight, check the size, stream the file. Effort S.

### BCK-03 · B · CONFIRMED · A manual backup replaces the automatic one and its off-disk copy, and pushes out old ones
- `scripts/backup.ts:13-26`: --auto does nothing when any backup is younger than 12 h, including one downloaded from the app; the copy to BACKUP_COPY_DIR is in the skipped branch. pruneBackups counts files, not days.
- Repro: --auto after a recent file -> "nothing to do", nothing new in the copy folder. 30 daily + 5 same-day files, then a run -> "Pruned 6": the 6 oldest days are gone. The loop then sleeps 24 h. The radar says "Sauvegarde récente" meanwhile, and never looks at the copy.
- Fix: write downloads to a temporary file outside BACKUP_DIR (deleted after sending). Effort S.

### BCK-04 · B · CONFIRMED (script) · The safety copy made by restore ignores the WAL
- `scripts/restore.ts:26-31` copies only commerce.db, then deletes -wal. Repro: write in WAL, process killed (SIGKILL), restore -> the row is absent from `*.before-restore-*` and lost for good. After a clean stop SQLite has emptied the WAL; after a crash or power cut, exactly when one restores, it has not.
- Fix: open the current base and use `backup()` / `wal_checkpoint(TRUNCATE)` before copying. Effort S.

### BCK-05 · B · CONFIRMED · Saving a product card reverts supplier prices written meanwhile
- `products/service.ts` saveProduct deletes and rewrites suppliers and prices from the form; PUT /products/items/:id has no version check (unlike documents).
- Repro: load card (149,350). Validate a receipt at 154,350 -> card 154,350. Save the card loaded before, only the note changed -> 200, price back to 149,350, silently. Affects the cost fallback, cost-based price lists and orders. Same last-write-wins on clients, suppliers and settings (crud()).
- Fix: send updatedAt and use assertFresh; have the receipt touch the product's version. Effort S/M.

### BCK-06 · B · CONFIRMED · Slow reads freeze the application for everyone
- Single thread, synchronous SQLite. Demo base (48 articles, 2 508 sales lines): GET /stock/levels 700-890 ms, another user's /health waits 752 ms; product lookup while typing 240-410 ms (blocks 374 ms). `?filter=low` with few rows takes 60 ms, so the cost is the reservation query (`stock/service.ts:515-533`, recursive openQuantitySql for every validated order line, served and closed ones included). It grows with order history, not with the catalogue; the exact curve was not measured.
- Also: import body of 16.5 MB (60 000 lines) -> other requests wait up to 1.2 s in JSON/zod parsing, before the 40 ms slices.
- Fix: stop at orders with something open (stored open quantity or `served` flag), or one set-based query; memoise per request. Effort M.

### BCK-07 · C · CONFIRMED · Requests that give 500 instead of a clear 4xx
- page=1e999, page=1e300, pageSize=1.5 on 15+ lists (`lib/http.ts:49-52`), limit=1.5 (lookup), filter/sort/groupBy=toString or constructor (prototype keys: stock/module.ts levelsQuery, products/module.ts sortCol, payments/module.ts groupBy), unknown priceListId on a document (FOREIGN KEY: fromSqliteError is not used on document routes), duplicate roleIds. No internals leak in the answer.
- Fix: integer + bounds in pageQuery, Object.hasOwn, call fromSqliteError in app.onError. Effort S.

### BCK-08 · C · CONFIRMED · Cancellation decides on a state read before the body arrives
- `sales/module.ts:227-248`, `purchases/module.ts:170`, `payments/module.ts:213` read the row, then `await body()`, then use the old row.
- Repro with a slowed body: two cancels of one invoice -> 200 and 200, second reason overwrites the first, two log lines (stock stays right: the hook reverses only what is left). A cheque deposited during its cancel -> "cancelled" yet "deposited" on slip 38, total 5,000 still counted. Window of milliseconds in real life.
- Fix: re-read inside the transaction. Effort S.

### BCK-09 · C · CONFIRMED · Saving a role with fewer MODULES enabled erases its other rights
- `core/module.ts:157-162` cleanPerms drops keys of disabled modules. Repro: MODULES=products, save the Gérant role unchanged -> 10 rights become 5; re-enabling the modules does not bring them back.
- Fix: keep the existing unknown keys. Effort S.

### BCK-10 · C · CONFIRMED · Archiving through the edit route
- PUT /products/items/:id accepts isActive with only products.items.edit: magasin has 403 on /archive but 200 with isActive:false. Fix: ignore isActive without the archive right. Effort S.

### BCK-11 · C · CONFIRMED · No Content-Security-Policy, no `no-store` on /api and the backup
- app.ts:24. No XSS found (React escapes, no dangerouslySetInnerHTML), so defence in depth only. Fix: `default-src 'self'` with the hash of the inline theme script; Cache-Control no-store on /api. Effort S.

## Test gaps (critical, untested)
1. Closing lifted by a non-admin (SEC-01); wildcard + explicit rights (SEC-02).
2. A generated route x role matrix (work/backend/matrix.mjs can be the base).
3. restore.ts, backup.ts --auto and pruning, backup download.
4. Any MODULES subset (nothing covers it).
5. Upper bounds of numbers; stale save of a product, client or setting.
6. Concurrent cancel/validate; content of the audit log.

## Verified OK
- Matrix: 175 routes, 254 calls x (anonymous + 5 profiles incl. a user without rights) = 1 524 calls. No missing check. Only oddity: DELETE /payments/imputations/<unknown id> gives 404 before 403.
- Costs: crawl of all GETs as commercial and magasin: no cost, margin or list formula. Magasin sees purchase prices in receipts/orders (documented). Loss message hides the cost.
- No cross-type access (PUT with another type refused), import job readable by its owner only, search/stats/radar follow rights.
- Mass assignment ignored (isSuperadmin by non-admin 403, passwordHash/id/mustChangePassword dropped).
- Dates (2026-02-31, 0000-00-00, with time), negatives, floats, strings, NaN, 1e999, bad JSON, too long: 4xx. SQL all parameterised, sql.raw only on constants; 1 066 hostile query strings gave no injection.
- Sessions: 256-bit token, hashed in base, HttpOnly, Lax, expiry; closed on password change/deactivation; rights re-read on each request. scrypt, constant time, decoy for unknown users.
- XLSX text always inline text; CSV formulas protected. Errors: no stack or SQL in answers.
- Document/payment writes and their audit are in one transaction.
- Module subsets: 8 valid combinations: every GET 200/404 (one 403), no 500; invoice validate + cancel fine; missing dependency refused at start.

## Not covered
Browser exploitation of SEC-04, real XSS test in the browser, HTTPS/Traefik configuration, dependency CVEs, volume beyond the demo, import interrupted by a stop, web-side guards. A cash payment posted twice creates two payments (RC26-00387/388): known R11, no server idempotency key.
