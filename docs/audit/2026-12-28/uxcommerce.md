# UX/UI audit, daily commercial screens (uxcommerce)
Isolated instance, Chrome via Playwright, roles commercial / magasin / gerant, 2026-12-28. Shots: findings/shots/.

## Findings

### UXC-01 | A | CONFIRMED | Scanning two articles in a row writes the second barcode into the quantity of the first
- Where: sales `web/src/modules/sales/document-editor.tsx:432,818-827` (setFocusKey then focus qty); purchases `modules/purchases/document-editor.tsx:229,289`; stock `modules/stock/operation-editor.tsx:198,203,232-236`; `components/ui/input.tsx:101-140` (unparseable text becomes 0).
- After an article is added, focus goes to its quantity, selected. The scanner's next code + Enter is typed there. Scans 1,3,5 add an article; scans 2,4 are lost.
- Repro (delay 1 ms/key, same result with 1200 ms or 150 ms between scans), codes 3165140371711, 3253561510527, 3165140371711, 3000000000001, 3000000000001:
  - new invoice: PERC-GSB13 qty 3253561510528, PRISE-MOS-BLA qty 3000000000001. Reception: the same.
  - inventory: PERC-GSB13 qty 3.25e25.
  - inventory with alphanumeric labels (CIM-CPA, LED-9W, MEUL-125, PERC-GSB13): two lines only, CIM-CPA counted 0 and MEUL-125 counted 0; LED-9W and PERC-GSB13 missing, no message.
- Validated as gerant: CIM-CPA stock 164 -> 0 (INV26-00010). EAN case also accepted: stock 3 253 561 510 533, stock value 460 486 321 290 554 DT (INV26-00011). The validation dialog has no warning in either case. A validated inventory cannot be cancelled (RAPPORT S01).
- README promises the opposite ("makes inventory counts a matter of scanning shelf by shelf").
- Expected: each scan adds or increments an article.
- Fix: in the qty field, on Enter, if the text is not a plausible quantity (contains letters, or 8+ digits, or was typed in under ~50 ms per key), restore the previous quantity and pass the text to the line-search lookup. Simpler for counts: keep the focus on the search field after an exact-code match. Never turn unparseable text into 0: keep the old value and mark the field. Add a maximum quantity on the server. Effort M.
- Shots: scan-inventaire, scan-facture, scan-achat, scan-inventaire-lettres, scan-stock-apres.

### UXC-02 | B | CONFIRMED | Every one-page document prints a blank second page
- Where: `min-h-[297mm]` is kept in print: `sales/print.tsx:42`, `purchases/print.tsx:43`, `payments/print.tsx:32`, `accounting/print.tsx:33`; no `@page` rule in `styles.css:135-145`.
- Repro: PDF A4 with 0.4in or 5 mm margins: 3-line invoice, seeded invoice, BL, devis and supplier order all give 2 pages, the second empty. With 0 margin: 1 page. Payments and accounting have the same class, not printed by me.
- With browser headers on, the app address and the date are also printed on the customer's paper.
- Fix: `print:min-h-0`, and `@page { size: A4; margin: 12mm }`. Effort S. Shot: print-page-blanche.png.

### UXC-03 | B | CONFIRMED | Pages 2+ of a long invoice or BL carry no number, customer or page count
- `sales/print.tsx:86`. 45-line invoice and BL: 3 pages; pages 2 and 3 only repeat the column headings. Loose sheets cannot be matched to their document. The browser's own header does it only if enabled.
- Fix: a small row in `<thead>` with type, number and customer (it repeats), and page x/y via `@page @bottom-right { content: counter(page) "/" counter(pages) }` (recent Chrome). Effort S.
- Also: "19 %" wraps under itself when a description is long, making each row two lines high; add whitespace-nowrap to the numeric cells. PDFs: print-invoice45.pdf, print-delivery45.pdf.

### UXC-04 | B | CONFIRMED | A full inventory does not say how many articles it will set to zero
- `stock/operation-editor.tsx:166-173`. Repro: count of 2 articles with "Inventaire complet" ticked, Valider: the dialog only says "les articles non comptes sont mis a zero". No number, no list, not styled as risky; Enter confirms. The main warehouse had dozens of other articles (I did not confirm this one). Irreversible in practice (S01).
- Fix: "42 articles non comptes passeront a zero (valeur X DT)", danger style, and a list; also warn on counted 0 and on very large differences, which would have caught UXC-01. Effort S/M. Shot: i4-inventaire-complet-valider.png.

### UXC-05 | B | CONFIRMED | No way to list what is still to deliver, receive or invoice
- `sales/documents.tsx:125` and the purchases equivalent offer Tous / Brouillons / Valides / Annules only. The server already computes `pendingLines` (`sales/module.ts:118`, `purchases/module.ts:96`), but it is only a badge "Partiel" / "Transforme"; an order not yet touched has no badge. The radar has no such signal. With 144 orders on 3 pages the user must read every row.
- "Transforme" is app jargon: "Livree", "Recue", "Facturee" would be understood.
- The magasinier's home shows one card (draft BL) and proposes "G F factures", which he cannot open: nothing on expected receipts, low stock or his draft inventory. `home/dashboard.tsx:33-88`.
- Fix: a tab "A livrer" / "A recevoir" / "A facturer", and the same counts on the home page. Effort M. Shots: r0-magasin-accueil, r1-commandes-fournisseurs, f7-commandes.

### UXC-06 | B | CONFIRMED | Phone unusable, tablet cramped
- Fixed 248 px menu, `components/layout.tsx:81`, no way to fold it. At 390 px the content has 142 px: buttons cut, quantity field cut. At 820 px, on a new invoice the quantity field is 48 px wide with its unit over the figure, date and price fields cut, last column of lists off screen; `sales/document-editor.tsx:678` grid and `:749` columns are fixed.
- Matters for counting stock in the warehouse. RAPPORT listed phone as not covered.
- Fix: collapse the menu under 1024 px behind a button; stack the two cards; hide secondary columns. Tablet first. Effort M. Shots: telephone-390, tab820-*.

### UXC-07 | C | CONFIRMED | Ctrl+S does nothing in the client/supplier window
- The window saves with Ctrl+Enter or Enter; page shortcuts are muted under a dialog (`lib/hotkeys.ts:71`) and the key is not intercepted (`defaultPrevented` false), so a real browser opens "Save page as". Ctrl+Enter means "add a line" in documents but "save" in windows and on the product page.
- Fix: accept mod+s in `ui/dialog.tsx`. Effort S.

### UXC-08 | C | CONFIRMED | Validation dialogs do not say what will happen
- `lib/document-actions.ts:43-51,70-74`: for a sales BL or direct invoice, no mention that stock goes out, while purchases say it. No customer or total to re-read before an irreversible step. Cancelling a BL says only "Sa numerotation est conservee". The cancel window offers "Annuler" next to "Annuler le document". "Valider inventaire ?" lacks its article. No confirmation message after validating a sale or a purchase, only the small status text changes (inventories have one).
- Fix: "BL pour Ben Salah, 281,113 DT. Le stock sortira."; use "Retour" as the dismiss label; add a success toast. Effort S.

### UXC-09 | C | CONFIRMED | A server error at opening looks like being logged out
- `lib/auth.tsx:28-45`. With /api answering 500, reloading any page shows the login form with no message. Fix: LoadError with "Reessayer" unless the status is 401. Effort S. Shot: e-500-liste-reload.png.

### UXC-10 | C | CONFIRMED | Small items
- A line removed with Ctrl+Backspace has no "Retablir", unlike discounts and price lists (`sales/document-editor.tsx:481`).
- Palette: "facture salah" finds nothing; number search works.
- Import: a file with a purchase price and no supplier puts every such line in error at step 3, without saying what to do (map a supplier or ignore the column).
- BL always prints prices and total; no option for a BL without prices (`sales/print.tsx:86`).
- At 1366 px the supplier name wraps on 3 lines while two nearly empty columns keep their width (`purchases/documents.tsx`).
- Every browser tab is titled "Gestion commerciale".

## Task results
- Devis -> facture, 3 articles, gerant, keyboard only: 46 key presses including typed text, no mouse, both validations included.
- Commercial: devis -> BL, 52 presses. His demo role cannot create invoices.
- Client on the fly: name typed, Enter, Enter; document kept; missing matricule fiscal flagged at once with "Completer la fiche".
- Reception from an order: 5 shortcuts. Over-receipt refused with the remaining quantity.

## Verified OK
- U03 of the RAPPORT is fixed: lists show "Chargement impossible" and "Reessayer" on a 500.
- 500 on save: message shown, input kept. Slow lookup: the article is still added.
- Leaving a dirty form asks. Expired session: password window over the form, input kept.
- Article typing, `3*ref`, free line, menu type-ahead, focus after each step.
- Blocking and warning dialogs (matricule, stock, credit limit) are precise. Invoice cancellation asks if the customer has it.
- Table header repeats on printed pages; long names wrap; no row cut in two in my PDFs.
- Dark theme readable on the 3 screens seen. 1366x768 usable.

## Not covered
- Real printer, real scanner (simulated by fast typing), Firefox/Safari, screen reader, contrast measurement.
- Product editor in depth (variants, price lists), a successful import, transfers, adjustments, supplier invoice and its avoir, merging orders.
- Date fields showed mm/dd/yyyy in the test browser: they follow the browser's language, so check that shop PCs run Chrome in French.
