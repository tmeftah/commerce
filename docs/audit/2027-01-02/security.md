# Security audit (branch audit/security)

### SEC-01 · medium · fixed · A user manager could strip, rename or disable an account stronger than their own
Someone with `core.users.manage` could not reset the Gérant's password (403), but could save that account with no roles or another username (200), then set its password (200), or simply deactivate it (`DELETE /core/users/:id`, 200). Result: owner locked out, or actions recorded under someone else's name. No extra rights gained.
Cause: `assertMayManage` in `api/src/core/module.ts` only checked the password; the delete route only protected administrators. (Open since SEC-03 of 28/12/2026.)
Fix: username, password, roles taken away and deactivation all need every right the target holds. Test: controls.test.ts "protects administrators and stronger accounts". Commit 885e165.

### SEC-02 · medium · fixed · A role manager could grant a right reserved to administrators
On a role that already held `sales.*`, adding `sales.invoice.correct` (or `sales.credit_note.free`, `accounting.declaration.reopen`, `ledger.books.reopen`) was accepted from someone without it. Cause: `assertMayGrant` treated the wildcard as including EXPLICIT_PERMISSIONS. Test: "does not give a right reserved to administrators…". Commit 885e165.

### SEC-03 · low · fixed · Archiving an article without the right to
`POST /products/items/:id/archive` gave 403, `PUT /products/items/:id` with `isActive:false` gave 200. Fixed in `api/src/modules/products/module.ts`; test "archives an article only with the right to". Commit 885e165.

### SEC-04 · medium · fixed · Login limits: forged addresses, no trace, and a stranger could lock the owner out
(a) `X-Forwarded-For` was believed even without a proxy, so the limit of 8 per address did not hold. (b) Wrong passwords left no trace. (c) 30 wrong passwords from anywhere kept the real owner out for 10 minutes, repeatable for ever.
Fix: the header counts only with `TRUST_PROXY=true` (set by docker-compose.traefik.yml); the first wrong password and the start of each wait are in the activity log; the limit of 30 does not apply to an address where the account already has a session. Test: "limits wrong passwords…". Commit 17afcbd.
Deployment note: with a proxy other than the bundled Traefik, set `TRUST_PROXY=true`, otherwise all visitors share the proxy's address.

### SEC-05 · low · fixed · A print template could freeze the browser of whoever prints
`=A1&A1` repeated over 40 rows doubles a text each time (1,000 characters become 5·10^14). Needs the right to manage templates. Texts now stop at 50,000 characters with `#VALEUR!`. Test in shared/src/print/print.test.ts. Commit 7f5e2d6.

### SEC-06 · medium · fixed · Some damaged addresses gave « Erreur interne du serveur » (500)
`/ledger/closing/months/abc/validate`, `/ledger/closing/years/abc` (and three more ledger routes), `/ledger/bank/lines/1/party/x`: ZodError. Lists: `page=1e999`, `pageSize=1.5`, lookup `limit=1.5`; `/stock/levels?filter=constructor`; `/payments/withholdings/customer?groupBy=constructor` (names inherited from Object). No internals leaked. Now a 404 or the default. Cause: lib/http.ts `pageQuery`, ledger/routes.ts `.parse`, `in` instead of `Object.hasOwn`. Test: routes.test.ts "damaged requests". Commit b564a6c.

### SEC-07 · low · fixed (test) · No permanent check that every route has a permission decision
New `api/src/routes.test.ts`: 275 routes, one line each with the rights that open it. Called without a session, with every right but the needed one, with only the needed one, and with `module.*`. A new route without a line fails the test. Result on the current app: no missing check.

### SEC-08 · medium · fixed · No Content-Security-Policy, API answers and backups kept in the browser cache, CSRF guard could be fooled
No XSS was found, so the policy is a second barrier. `text/plain; x=application/json` passed the JSON check without a CORS preflight, and another application under the same domain counts as same-site for the cookie (open since SEC-04/BCK-11 of 28/12/2026). JSON, exports and the backup download had no Cache-Control.
Fix in `api/src/app.ts`: policy limited to the application itself (inline script by hash, `blob:` workers for large Excel files), `no-store` on /api, exact content type, refusal of `Sec-Fetch-Site: same-site|cross-site` on changes. Test: "refuses changes sent by another site…". Commits 280440d and the one after.
Verified in Chrome on a production server: 78 pages (every menu entry, prints, settings, handbook with its live pictures), logo, theme, print dialog, PDF, CSV download, 12,000-row Excel import: no violation; an injected inline script does not run. The first version blocked the Excel worker; found and corrected before commit of the final policy.

### SEC-09 · low · question · The closing date can be lifted without the right to reopen a declared month
`PUT /core/settings/closing` needs only `core.settings.manage`, which the Gérant role has; `accounting.declaration.reopen` is reserved to administrators. So a Gérant can move the closing date back and change documents of a month already filed. The change is recorded in the activity log with before/after. By reading (`api/src/core/module.ts`, PUT /closing).
Question: should moving the date back before the last declared month need the reopen right? Recommendation: yes.

### SEC-10 · low · question · A customer's invoiced turnover is shown without any right on invoices
Column « Facturé TTC » of `GET /sales/customers` is shown to everyone who may open the customer list, including a user who may only edit quotes. `/payments/parties/customer/:id` also gives such a user the customer's balance and overdue amounts. Measured: invoices changed in the database, answers compared for a user without rights on invoices. Cause: `api/src/modules/sales/module.ts` (`invoiced`).
Question: is this wanted (a salesperson should know whether the customer pays), or should it need « consulter les factures »?

### SEC-11 · low · question · A cost-based price list lets someone without the cost right estimate the cost
The cost and the way the list is calculated are hidden, but the resulting selling price follows the cost: whoever knows the usual margin can work back. Likewise the « Vente à perte » warning (amount hidden) tells when a price is under cost. Inherent to showing these prices and warnings; recorded so the owner knows. Recommendation: leave.

### SEC-12 · low · open · Tax rate on a free-text line
A seller without the right to change prices can choose the TVA rate, 0 % included, on a free-text sales line. Known from the audit of 28/12/2026, not re-tested now. Business rule, belongs to sales.

### SEC-13 · low · open · Remaining limits, known and accepted for now
- Login waits are counted per account: trying one password on many accounts from one address is not limited (but each account's first failure is logged).
- Waits are kept in memory: restarting the application clears them.
- Backup download: the file name has a precision of one second, the file is read whole in memory, and manual backups count with the periodic ones. By reading only; belongs to operations.
- npm audit: 4 moderate, all esbuild <= 0.24.2 through drizzle-kit (development server only, not in the production image). The fix is a breaking upgrade; left.

## Checked and found correct
By running:
- 275 routes: no missing right (anonymous; every right but the needed one; only the needed one; `module.*`). Damaged identifiers, filters and bodies (permanent set of values): no 500 after SEC-06.
- Information leaks, by changing hidden figures in a copy of the demo database and comparing the answers of 335 addresses per profile (73 to 320 of them answered 200, depending on the profile): no purchase cost, margin, supplier payment, customer payment, payroll or ledger amount reaches a user without the right, apart from SEC-10 and SEC-11. A storekeeper sees supplier prices in the article search because the role may write purchase orders.
- Policy in Chrome: see SEC-08.
- Secrets in git history: only `.env.example` and test/demo passwords.
By reading:
- Passwords: scrypt, constant-time comparison, same work for an unknown user. Sessions: 256-bit tokens stored hashed, HttpOnly, SameSite=Lax, Secure with a domain; rights read again on each request; sessions closed on password change and deactivation.
- SQL parameterised; no raw HTML in React; logo and print images only PNG/JPEG/WebP; colours strict; formulas without eval; CSV/Excel exports protected against formulas; restore refuses foreign files; private notes only for their author.

## Not covered
- The deep version of the fuzz (`FUZZ=1`) never completed: stopped by the 1.6 GB limit or by interruptions. Only the permanent, smaller set of values is proven. The ledger addresses were fuzzed with books not started.
- Real HTTPS behind Traefik: cookie flags, HSTS (includeSubDomains) and TRUST_PROXY were read and unit-tested, not tried on a real domain.
- Very large imports or many simultaneous requests as a denial of service.
- Firefox and Safari: the policy was tried in Chrome only.
- Leak test: only GET addresses, only the profiles above, and only figures present in the demo data.

### SEC-14 · low · fixed · Two requests ended in an internal error
Found by the deep test of damaged requests (`FUZZ=1`, now run to the end in eight parts by the coordinator). A new payment whose only allocation is 0 answered 500 (nothing saved): it is now recorded as an advance, as when the allocation is changed later. A books operation with an account that is not a text answered 500: now 422. Files: `payments/service.ts`, `ledger/routes.ts`; tests in `money.test.ts` and `routes.test.ts`.
The earlier memory failure of that test was the test itself: it never paused, so SQLite statements were not freed.
