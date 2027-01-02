# UI audit (front end, cross-cutting)

### UI-01 · high · fixed · Without Internet the whole application stops, and lists claim to be empty
Reproduced: open Factures, cut the network (`navigator.onLine` false), open Clients → "0 élément · Rien pour l'instant, appuyez sur N pour créer le premier". Saves wait for ever without a message. The browser reports "offline" as soon as the PC has no network link, even when the server is that very PC (the usual Docker install in a shop).
Cause: TanStack Query default `networkMode: "online"` pauses queries and mutations (`web/src/main.tsx`). Fix: `networkMode: "always"` for both: requests are sent, and fail with "Chargement impossible · Réessayer" when the server really is away. Checked in the browser (`ui-fail.mjs`, step offline).

### UI-02 · high · fixed · One error in a screen replaced the whole application by an English technical page
No error boundary existed. Reproduced: a customer list with one damaged row → React Router's default "Unexpected Application Error!", no menu, no way out. Fix: `web/src/components/crash.tsx`: the screen alone is replaced by a French message with "Recharger la page", the menu stays, another address tries again; the incident goes in the message for the support. The router has the same page as last resort.

### UI-03 · high · fixed · After an upgrade a browser may keep the previous page, whose scripts are gone
`index.html` was served with `Last-Modified` and no `Cache-Control` (browsers may then reuse it for a while), and a missing `/assets/x.js` answered 200 with the HTML page. Result: blank page until a forced refresh. Fix in `api/src/app.ts`: `no-cache` on the page, 404 for missing assets. Test: `api/src/web-files.test.ts` (3 tests).

### UI-04 · medium · fixed · Server error at opening looks like being logged out (UXC-09 of 2026-12-28)
`/api/auth/me` answering 500 or 502 showed the login form. Now "Chargement impossible · Réessayer" (`lib/auth.tsx`, `app.tsx`). Checked with 500 JSON and with the HTML 502 of a proxy.

### UI-05 · medium · fixed · 2.25 MB sent uncompressed at each new version
Neither the server nor Traefik compressed anything. Scripts are now compressed at build (`web/vite.config.ts`, node:zlib, no dependency) and served as such. Each screen is a file of its own (`web/src/lib/pages.ts`). Entry: 2 253 KB → 1 647 KB raw, 510 KB gzip, 410 KB brotli, i.e. 5.5 times less to download.
Upgrade with an old tab open: the other screens are fetched while idle right after sign-in, so the tab has them all (checked: every asset request answered 404 after 6 s, products, journals and help still open). If a file is missing all the same, the page reloads itself once, unless something is typed; else a message asks for it.

### UI-06 · low · fixed · The current entry of the menu was out of sight
At 1366x768 the menu is longer than the window. Opened with a shortcut, the palette or a reload, Comptabilité, Impôts, Produits and Stock screens showed no current entry. Now scrolled into view.

### UI-07 · low · fixed · Refused requests were sent twice
404/403/409 answers were retried after 1 s, with a spinner meanwhile. Only network and server errors are retried now.

### UI-08 · medium · fixed · Warnings in orange and amounts in red or green were too pale in the light display
WCAG contrast of the status colours against page, sheet, hovered row and badge, in the 4 themes + a custom colour: orange 2.80 to 3.6, green from 3.31, red from 3.95 (AA asks 4.5). The danger button in the dark display had white on orange: 2.60. Fix: darker orange, green, red in `web/src/styles.css`, all ≥ 4.5; dark display unchanged (≥ 5.7). Test added in `shared/src/theme.test.ts`. The shades of each theme were already tested for 228 colours.

### UI-09 · low · fixed · Ctrl+S in a window opened the "save page" dialog of the browser (UXC-07 of 2026-12-28)
It saves the form now; in a question ("Quitter sans enregistrer ?") it does nothing. `components/ui/dialog.tsx`.

### UI-10 · low · fixed · The activity journal showed codes and dates without a year
"purchases.document #593", "sales.document", action "allocate"; "02 janv., 11:44" for any year. Now the year shows when it isn't this one (every date with a time in the application). The French names were also done by the catalogue audit (`shared/src/audit.ts`): that version, with its test in `catalog.test.ts`, was kept at the merge.

### UI-11 · low · fixed · Small faults of fields
Products list: the price list filter said "Choisir…" while the default list was shown. Searchable choices (category, brand) were 28 px high next to fields of 32. The button that removes a characteristic had no name for a screen reader.


### UI-12 · low · fixed · Lists too wide at 1366 x 768
Purchase invoices needed 1204 px for 1118 available (orders 1154): « Créé par » was off screen, and supplier or client names took 3 lines. Same squeeze in payments and stock. Column widths tightened, state badges may wrap. Checked on screenshots; no list scrolls sideways at 1366 any more.

### UI-13 · medium · fixed · « Page 1 / 3 » was never printed
Every built-in template has a page number, but no printed document showed it: a 5-page invoice came out with unnumbered sheets. Cause: the rows at the bottom were kept or dropped before knowing the page, when « Page x / y » is still empty (`shared/src/print/layout.ts`, `edge`). Same cause for a customer's own template that uses {Page.Pagination} in a row hidden when empty. Single-page documents still print none. Test: `print.test.ts`, all kinds and presets.

### UI-14 · low · fixed · Totals alone on the last page
Supplier statement: the totals line was alone on page 3, without column titles; same for invoices at certain lengths. The last line now goes with them, under its titles (`paginate`). Test in `print.test.ts`.

### UI-15 · low · fixed · A net to pay of 100 000 DT or more stuck out of the page margin
« 101 129,505 DT » was wider than its column (26 mm, never cut). It now has two columns (39 mm). Templates « Classique » and « Bandeau ». A template already copied by a customer keeps its own columns. Test in `print.test.ts`.

### UI-16 · low · fixed · Logging in lost the filter of the link
A link to a filtered list opened without a session showed the whole list after the login: only the path was kept (`web/src/app.tsx`).

### UI-17 · medium · fixed · Nothing checked every screen before a release
`make screens` (`web/scripts/screens.mjs`, README « Tests ») opens every route in Chrome, without any package to install. It fails on console errors, CSP violations, 5xx, missing files, blank screens and load failures, and blocks every request that would write. Result on the demo with the books started: 134 screens, 0 fault.

### UI-18 · low · fixed · Fields without a name for a screen reader
axe-core (WCAG 2.1 A and AA) on 15 screens and a window: 489 unnamed fields (4 per document line, the tables of the product form), searchable choices whose active option was not announced, dashboard tiles whose spoken name left out the amount. All named; axe now reports 0 on the same 16.

### UI-19 · low · fixed · Links to a screen the role can't open
Commercial, on `/stock` (Enter or double click on a row) and on the card of a product with variants: the stock movements answered « Accès refusé ». Same for « Voir les mouvements » of an operation. The links are only there with `stock.movements.view`. Found by comparing the links of every visited page with the refused ones, for each role.

### UI-20 · low · fixed · The keyboard lost its place when a dialog closed
After Esc or Annuler, the focus went to the page: a keyboard user started again from the top. It now returns to the field, or to the button if it was reached with the keyboard; not to a button that was clicked, so that Enter still opens the line of a list (`web/src/components/ui/dialog.tsx`). Checked in Chrome for the three cases; there is no automatic test, the web package has no test runner.

### UI-21 · low · fixed · New document screen open to a role that can only read
Magasinier typing `/sales/new/livraisons` got a form (with 403s behind it) that the server would refuse to save. Nothing in the menus leads there. Now « Accès refusé ».

### UI-22 · low · open · Plurals written « ligne(s) »
Left in the product import, the sales line actions, the payment editor and the roles page. Cosmetic; about ten sentences to rewrite.

## Checked and found correct
On the merged build (audit/production-2027-01 included), in Chrome, database of demonstration with the books started:
- Every route as admin, gerant, commercial, magasin and compta at 1366 x 768 (149 addresses each), 67 as admin at 1920 x 1080: no console error, no CSP violation, no 5xx, no blank screen, no endless spinner, no "undefined/NaN". The 403s are all from addresses typed by hand that the role can't open. Screenshots of all admin screens looked at before the last merge, samples after it.
- Empty company: 103 screens, no fault; lists, dashboard, settings and the start of the books read well.
- Failures: 500 and 502 on load and on save, server down, offline then back, session expired while typing an invoice (nothing lost), screen that crashes, missing file after an upgrade (one reload, then a message), old tab with every file gone.
- Dialogs: focus stays inside, Esc asks before losing a typed form, double click on Enregistrer sends one request, Ctrl+S. Leaving a modified document asks (menu, Back, refresh).
- Dates: 29/02/2027, 31/04, "abc" refused with a message; 5/12, 051226, +30, demain, 2027-03-04 read. Numbers: 1 234,5 / 1.5 / 1,234.5 read, letters refused.
- Filters stay in the address and come back with Back; 35 `g`/`c` shortcuts, `?`, F1, Ctrl+K, `j x PageDown`.
- Printing to PDF, every kind, 1 / 30 / 120 lines, before the last merge: column titles on each page, draft and cancelled marks, amount in words, long names.
- axe-core WCAG 2.1 A/AA: 0 violation on 15 screens and one window. Contrast of the status colours on the four themes: unit test.

## Not covered
- Firefox, Safari, Edge; a real printer; a screen reader (only axe and the markup).
- axe with the three other themes and a customer's own colour (the contrast of their shades is unit-tested, not measured on screen).
- Two tabs on the same document (the API tests cover concurrent edits), memory over a long day, lists of tens of thousands of rows.
- Load time before/after the split: sizes were measured, not seconds.
- Dialog focus, login filter and right-dependent links have no automatic test: the web package has no test runner.
- Pages 2 and more of « Classique » carry the page number but not the document number.
