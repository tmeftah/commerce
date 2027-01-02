# Gestion commerciale

Modular commercial management app for a Tunisian business: product catalogue (suppliers,
price lists, variants), sales documents (devis → bon de commande → bon de livraison →
facture → avoir), stock (warehouses, movements, transfers, inventories) and purchases
(commande fournisseur → réception → facture fournisseur → avoir, replenishment) and payments
(encaissements, règlements fournisseurs, chèques et traites, retenue à la source, soldes et
relevés), the books (écritures, banque, immobilisations, bilan et résultat) and taxes (déclaration mensuelle, journaux fiscaux, TEJ, échéances). French UI, keyboard-first, REST API, SQLite, Docker.

## Quick start

```sh
make dev          # dev stack in Docker: web http://localhost:5173, API on :3000
make seed-demo    # optional, on an empty database: three years of sample business (one to two minutes)
```

First login: `admin` / `admin1234` in dev (or `ADMIN_PASSWORD` when `.env` sets it). The first start
downloads the packages; later ones reuse them until `package-lock.json` changes. In production the account comes from
`ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env`.

Without Docker: `make install`, then `npm -w api run dev` and `npm -w web run dev`
(the web dev server proxies `/api` to `API_URL`, default `http://localhost:3000`).

The dev database is `data/dev/commerce.db` and its backups go to `backups/dev`, apart from
production's `data/commerce.db` and `backups`. Both stacks can run on one machine.

## Demo data

`make seed-demo` plays a fictional hardware dealer over the two years before this one and this one, ending today:
32 products, 14 customers, 6 suppliers, 2 warehouses, and about 2,500 sales documents, 850 purchase documents and
1,550 payments. Sales are drawn at random: every load is different, with good and bad months, articles in fashion for
a year, customers who arrive or leave, and prices that rise every January. The load prints its number:
`make seed-demo SEED=1234` plays the same one again on the same day. It needs an empty database and every module, and is refused in production. All names, tax numbers and
banks are invented.

| Account (password `demo1234`) | Role |
|---|---|
| `gerant` | Everything except users, roles, downloading a backup and the rights kept for the administrator |
| `commercial` | Quotes, orders, deliveries, customers; no purchase prices |
| `magasin` | Receipts, stock, inventories |
| `compta` | Payments, cheques, balances, statements, tax declarations |

What to look at (search the customer code with `Ctrl K`):

| Where | What it shows |
|---|---|
| Tableau de bord | Key figures, what needs action, what to watch, money expected over six weeks |
| Factures → draft of C0006 | Sale at a loss and free article: press *Valider* as `gerant` to see the warnings |
| Bons de livraison → draft of C0004 | More than the stock: refused to `commercial`, `gerant` can confirm |
| C0011 Chantiers du Littoral | Overdue invoices of several ages, a bounced cheque, credit limit exceeded, *relevé de compte* |
| C0001 Ben Salah BTP | Order `CHANTIER-NORD` delivered in two parts, a balance to deliver, nothing invoiced: select both BL with `x` to invoice them together |
| C0008 Peinture & Déco | Credit note available: press `i` on the open invoice |
| C0002 Hôtel La Corniche | Invoice half paid, and an advance to allocate (`l` on the payment) |
| C0007, C0009 | Customer exempt from VAT; customer exempt from the stamp |
| Effets | Cheques in the portfolio, at the bank, cashed and bounced; traites; post-dated cheque |
| État du stock → Sous le seuil | Articles to select, then reorder with *Réapprovisionner* |
| Opérations | Transfers to the shop, breakage, monthly counts, one count in progress |
| Achats | Order partly received (`OFFRE-118`), supplier credit note, 1 % withholding on payments |
| Produits | Colours and sizes, barcodes, quantity prices, a promotion (`VISS-18V`), an archived article |
| Déclarations | Every month filed but the last one: open it, enter the payroll, read the checks, *Marquer déposée* |
| Paramètres → Clôture et sauvegarde | A closed period: documents of the months declared can't be cancelled |
| Journal d'activité | Who did what, on each day |
| C0013 Ancien Client | Bought during the first year, then stopped: archived, with its history |

The story is in `api/src/db/demo.ts`. It calls the real API as each user, with the clock set to the
day, so it obeys every business rule.

## Production

```sh
make prod         # creates .env from .env.example if missing, builds, starts on :8080
```

**Before going live:**
1. In `.env`, set `ADMIN_PASSWORD`. The administrator chooses another one at the first login, and so
   does any account whose password is easy to guess (`demo1234`, `admin123`, the username…).
2. In *Paramètres → Société*, enter the matricule fiscal. Invoices and credit notes can't be
   validated without it.
3. In `.env`, set `BACKUP_COPY_PATH` to a folder on another disk or a network share.
4. Production runs behind Traefik, which handles HTTPS: set `DOMAIN` and the three `TRAEFIK_…` names in
   `.env`, then `make prod`. This adds `docker-compose.traefik.yml`: the app joins Traefik's Docker network
   (which must exist), gets its routing labels and publishes no port on the host. Needs Docker Compose
   2.24.4 or newer. Without `DOMAIN`, `APP_PORT` is published, and Docker ports usually bypass `ufw`: set
   `APP_PORT=127.0.0.1:8080` to keep the app off the internet.

One container serves the API and the built web app. A second container runs a backup at startup
(unless a recent one exists), then every `BACKUP_INTERVAL_HOURS`, and keeps the newest
`BACKUP_KEEP` files. Data lives on
the host in `./data` (the SQLite DB) and `./backups`. Migrations run automatically on start.

- `BACKUP_INTERVAL_HOURS` is a number from 1 to 720. Any other value counts as 24.
- `BACKUP_KEEP` must be a whole number of at least 1. Any other value counts as 30.
- Each backup is checked before it gets its name. If it fails, or if the database is damaged, no old backup is deleted.
- The second copy catches up by itself: each run copies every backup that is missing there.
- After a failure the service tries again every hour. The dashboard shows a failed backup, a copy that no longer works, and
  a copy on the same disk, to those who may download backups. It reads this in `backups/etat.json`.
- Migrations run with foreign keys off, so rebuilding a table can't delete the rows that point to it. If a
  migration leaves broken links, all of it is undone and the app stops at startup, saying which.
- On `make prod`, `make prod-restart` or a reboot, the requests under way get their answer before the app stops (8 s at most).
- **What runs:** `curl -s http://localhost:8080/api/health` answers the version (first release of the change log) and the commit
  the image was built from, as does the first line of `make prod-logs`. It answers an error when the database can't be read.
- The logs of each container are kept up to 50 MB. An unexpected error is written there with the request that caused it.
- When the disk has less than 1 GB left, the dashboard says so to those who may download backups.
- **Before a migration, the database is backed up** to `backups/avant-mise-a-jour-*.db` (the newest 5 are kept, apart
  from the periodic ones). If that backup fails, a full disk for example, nothing is migrated and the app doesn't start.
- **Going back after a bad update:** check out the previous version, `make prod`, then
  `make restore FILE=avant-mise-a-jour-….db`. In that order: the newer version would migrate the restored database
  again. What was entered since the update is lost. From 0.9 on, the previous version refuses to open a database of a
  newer one, so `make prod` ends with « unhealthy »: this is expected, the restore that follows starts the app.

| `.env` | Default | |
|---|---|---|
| `APP_PORT` | 8080 | Host port; not used when `DOMAIN` is set |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | admin / change-me-now | Superadmin, created on first start only |
| `MODULES` | all | Comma-separated module ids to enable, e.g. `core,products`. A `-` leaves one out: `all,-ledger` (no books), `all,-accounting` (no taxes) |
| `DOMAIN` | | Domain served through Traefik; empty = no Traefik |
| `TRAEFIK_NETWORK` / `TRAEFIK_ENTRYPOINT` / `TRAEFIK_CERTRESOLVER` | traefik / websecure / letsencrypt | Names used by your Traefik |
| `COOKIE_SECURE` | false | `true` behind HTTPS; always `true` when `DOMAIN` is set |
| `TRUST_PROXY` | false | `true` behind another proxy that adds the visitor's address to `X-Forwarded-For`; always `true` when `DOMAIN` is set |
| `SESSION_DAYS` | 14 | Session lifetime |
| `BACKUP_INTERVAL_HOURS` / `BACKUP_KEEP` | 24 / 30 | Automatic backups |
| `BACKUP_COPY_PATH` | | Second folder that receives a copy of each automatic backup |
| `TZ` | Africa/Tunis | Document dates and numbering use local time |

## Make targets

| Target | |
|---|---|
| `dev`, `dev-up`, `dev-down`, `dev-logs`, `dev-shell` | Dev stack (foreground / background / stop / logs / shell) |
| `seed-demo SEED=…` | Load three years of random demo business into an empty dev DB (see *Demo data*); `SEED` is optional |
| `db-generate NAME=…` | Generate a migration after changing a schema |
| `dev-backup`, `dev-reset` | Back up / delete the dev DB |
| `prod`, `prod-down`, `prod-logs`, `prod-restart`, `prod-shell` | Production stack |
| `backup`, `backups` | Back up production now / list backups |
| `restore FILE=…` | Restore a backup. A damaged file, one that isn't from this app or one from a newer version is refused and nothing changes. The current DB, latest entries included, is kept as `data/commerce.db.before-restore-*` |
| `reset-password LOGIN=… PASS=…` | Reset a user's password |
| `screens URL=…` | Open every screen of a running instance (see *Tests*) |
| `install`, `test`, `typecheck`, `build`, `clean` | Local tooling |

Admins can also download a backup from *Paramètres → Clôture et sauvegarde*.

## Architecture

```
shared/   @app/shared: money, tax and document maths, number-to-words (used by api and web)
api/      Hono REST API, Drizzle ORM, better-sqlite3
web/      React 19, React Router, TanStack Query, Tailwind 4, Vite
```

- **Units.** Amounts are integer millimes (1 DT = 1000). Quantities are integer
  thousandths. Rates are basis points (19 % = 1900). Never use floats for money.
- **Auth.** Session cookie (`sid`, httpOnly, SameSite=Lax). The DB stores only a sha256
  of the token. Mutations must send `Content-Type: application/json` (CSRF guard).
  Passwords are hashed with scrypt.
- **Headers.** A Content-Security-Policy lets the pages load only this application (`contentPolicy` in `app.ts`; the inline script of
  `index.html` is known by its hash). Answers of the API are not kept by the browser (`no-store`), and changes sent by another site
  (`Sec-Fetch-Site`) are refused.
- **Permissions.** Permissions are strings `module.resource.action` and are granted to
  roles. `module.*` wildcards are allowed, and superadmins bypass every check. The API
  enforces all checks. The UI only hides what the user can't use.
- **Tunisian rules.**
  - TVA rates are 19/13/7/0 %.
  - FODEC is 1 % of HT, before TVA, per product.
  - Invoices carry a 1.000 DT timbre fiscal.
  - Customers can be exempt from VAT or the stamp.
  - The total is printed in words.
  - Numbering is gap-free per type and year (`FA26-00001`): a number is assigned only on validation.
    The number format must contain the year (`{YY}` or `{YYYY}`), so that January can restart at 1.

### Controls shared by all modules

- **Block, warn or ignore.** Sales at a loss, free lines and negative stock each have a mode in the
  settings: block (default), warn, or nothing. When blocked, a user with the matching override
  permission gets a warning and can confirm.
- **Check before validation.** `GET /api/sales|purchases/documents/:id/check` (and `/api/stock/operations/:id/check`) runs the validation and
  rolls it back. The confirmation dialog lists what it found.
- **Dates.** Posting dates can't be in the future. *Paramètres → Clôture et sauvegarde*
  closes everything up to a date: no document, payment or stock movement of that period can be
  validated or cancelled.
- **Date fields and lists of choices.** `DateInput` and `Select` (`web/src/components/ui/`), never `<input type="date">` or
  `<select>`. `parseDateInput` (`shared/src/dates.ts`) reads what is typed; `after` gives the date it normally follows, `terms`
  offers 30, 60, 90 days. What can't be read is refused with a message, and the old value stays. `Select` takes `<option>`
  children; above 15 choices it has a search.
- **Two users on one draft.** Saving or validating a version that someone else has changed since is
  refused (409, code `stale`), and the screen offers « Recharger ».
- **Unsaved work.** Leaving a changed form (menu, `Ctrl K`, `g` shortcuts, closing the tab) asks first.
  When the session expires, a dialog asks for the password and the form keeps what was typed.

- **Totals of lists.** The last row adds up the amounts of the whole selection, not of the page: the API sends them as
  `sums`, by column key (`paged(…, sums)`); a table that holds all its rows gives its columns a `sum` instead. Cancelled
  documents and payments are left out. Unit prices, rates, mixed-unit quantities and the TVA credit have no total.
- **Filter tags.** The search of the sales, purchase, payment, cheque and balance lists turns words into tags ("ce mois", "échu",
  "> 1000", a client, a user): `suggestTags` in `shared/src/tags.ts` knows the words, `GET …/tags` finds the names.
  Tags are in the address (`?tag=customer:12&tag=date:month`), relative dates are worked out by the server, and an
  unknown tag is refused. A double click on a tag changes its value (`retypeTag`). Same kind: either; different kinds: both,
  so the limits of dates (`after`, `from`, `before`, `to`) are kinds of their own. The payment state comes from the hooks
  `sales|purchases.documents.payState`.
- **Saved filters.** Per user and list (`user_list_filters`, sent with `/auth/me`): the query string of the page under a
  name. Give `useServerList` a `filtersId` only if everything that filters it is in the address. The starred one is applied
  when the list is opened from a link without parameters; the list waits for it, so the server is asked once. Renaming a parameter or a `filtersId` breaks what users saved.
- **Sorting.** `?sort=total` or `-total`, by column key. Each list says what it can sort by (`sorting()` or `sortRows()` in
  `api/src/lib/sort.ts`) and answers it as `sorts`; only those titles are clickable. Empty values come last both ways.
  Product prices are left out: they are worked out one by one.
- **Selecting rows.** `useSelection` (`web/src/lib/selection.ts`) keeps the ticked rows themselves, across pages and searches, so
  that counts, sums and checks cover those not shown. The box in the header ticks the page and is indeterminate for a part of it.
  `max` is what the API accepts in one request.
- **Deleting drafts.** `POST /api/sales|purchases/documents/delete` takes the ids ticked (100 at most), all or none: one that was validated
  meanwhile refuses them all, one already gone doesn't. The button counts the drafts of the selection and leaves the rest alone.
- **Columns per user.** A list with a `tableId` lets each user hide and move its columns (*Colonnes* at the end of the
  headers, or dragging a header). Saved in `user_table_layouts`, sent with `/auth/me`. Renaming a `tableId` or a column
  key loses what users chose. Exports always hold every column.
- **Moving between screens.** A document, its client or supplier, their invoices and their statement
  link to each other. Coming back to a list finds its search, page and row again.
- **New client from a document.** When the search finds nobody, « Créer le client » opens the card
  with the name filled in and the next free code; saving selects it and the document keeps its
  lines. Suppliers work the same way on purchases. It needs the permission to manage them.

### Settings

`web/src/modules/settings/`. Grouped by what the user wants to settle (controls, numbers, taxes…), not by module.

- **Shared pages** are listed in `pages.ts`; those with a `question` are the steps of the guided setup, in that order. Modules bring
  their sections with `WebModule.settingsSections`: a page shows the ones the user may change, and is gone when there are none.
  Screens of their own (users, warehouses, catalogue) stay in `WebModule.settings`.
- **`items`** names each setting once: `SettingRow` takes its label there, the search and `Ctrl K` find it by its label and
  `keywords`, and `/settings/taxes#stamp` leads to it.
- **One form per page** (`SettingsForm`), whatever the modules. It keeps only what was changed and puts it over the record read
  just before saving, so that two pages of the same module don't undo each other. Pages with several modules save one after the other: a
  refusal leaves the rest to be saved.
- **`useFacts`** gives the present state of a section to the overview.
- **The menu** of the settings takes the place of the main one while they are open.

### Theme of the company

Paramètres → Apparence. One look per installation, stored in the settings `appearance` and `appearance.logo`.

- **Three values** make a look: a colour, how much of it the backgrounds take, the style of the menu. `shared/src/theme.ts` works out every
  shade from them, for the light and the dark display. The templates (`THEMES`) are only such values: to add one, add a line.
- **Always readable.** Text keeps a contrast of 4.5 and shapes 3, whatever the colour; `theme.test.ts` tries hundreds of them. Status colours
  (`ok`, `warn`, `danger`) never change.
- **In the components**, use the tokens of `styles.css`, never a colour: `bg-accent text-accent-fg` for what has letters on it, `mark` for
  bars, switches and outlines. `.app-menu` has shades of its own.
- **`/api/theme`** needs no session: the login page shows the same look. `index.html` loads `style.css` from there before the first paint, so
  there is no flash of other colours. Paper is left out (`@media screen`).
- « Encre » is the look of `styles.css`, which also shows when the theme can't load. A test keeps the two equal.

### Print templates

Every printed document except the tax declaration goes through a template: a sheet of cells (`shared/src/print/`).
The engine has no DOM and is tested in `shared/src/print/print.test.ts`.

- **Kinds.** `PRINT_KINDS` lists what can be printed. Each kind has fields (`fields.ts`), and the module that owns the
  document fills them (`salesPrintData`, `print-data.ts`…). A new field needs its line in `fields.ts`, its value, and a
  sample value in `samplePrintData`.
- **Names are for the user**: no numbered or technical field. What a template often needs in one piece (full address,
  total in words, TVA per rate) is a ready-made field (`readyFields`), so that the factory templates hold no formula.
- **Rows** have a band: printed once, top or bottom of the page, table titles (repeated after a page break), or once
  per document line. The browser measures the rows and `paginate` cuts the pages, in the preview as on paper.
- **Cells** hold text with `{Client.Nom}`, or a formula (`=SI(Totaux.Remise>0;…)`). See `formula.ts`.
- **Factory templates** are code (`presets.ts`) and never in the database. "Classique" prints when no template is the
  default, or when the `printing` module is off. The database only holds the users' own templates and images.
- **Drafts and cancelled documents** always bear a watermark: no template can hide it.
- A template with errors or missing legal mentions can be saved: `checkTemplate` warns.
- A module offers its documents to the editor's preview with `prints` in its `WebModule`.
- **On screen**, pages are drawn at the size of the window by `PageStage` with a CSS transform, never `zoom`: the text
  must break as on paper. Miniatures (`PrintThumb`) are laid out one after the other, so that a click is never held up.
- A route with `focus: true` puts the menu away and gives the whole window to the screen (the template editor).
- **Versions.** A save that changes the sheet keeps the one it replaces (`print_template_versions`, `LIMITS.versions` = 3 at
  most). Taking one back is done in the editor, as an unsaved change: there is no restore in the API. Versions don't
  hold images back; one deleted since leaves an empty cell.
- One permission: `printing.templates.manage`. Everyone who prints can choose among the templates.

### Accounts and rights

- **Nobody gives more than they have.** Someone who manages users or roles can only hand out the
  rights they hold. Administrator accounts are changed by administrators only, and the password of
  an account with more rights can't be reset by someone with fewer.
- **Wrong passwords.** After 8 attempts from one address (30 from anywhere) on the same account,
  login waits 10 minutes. Behind a proxy the address is the last one of `X-Forwarded-For` (`TRUST_PROXY`, on with Traefik); without one,
  that header is ignored. The limit of 30 does not hold back an address the account is already connected from, so that a stranger can't
  keep its owner out. Wrong passwords are in the activity log: the first one, and when login starts to wait.
- **New password.** Changing it disconnects the account's other devices.
- **Purchase costs.** Without *Voir les prix d'achat*, the app does not send costs, suppliers, or how
  a price list is calculated (those who manage price lists still see that). Purchase documents show their prices to whoever may view them.
- **CSV exports.** A text that Excel would run as a formula gets a `'` in front; the import removes it.

### Products

- A product has one or more variants. Each variant has a SKU and barcodes.
- Variants are generated from attributes (Couleur × Taille…).
- Several suppliers per product or variant, each with a purchase price, discount, minimum
  quantity, lead time and a preferred flag.
- **Price lists** are TTC or HT. A list can hold explicit prices, for the whole product or
  one variant, with quantity breaks and validity dates.
- When a list has no explicit price, it derives one, either from another list ±% or from
  the best supplier cost +%. `resolvePrice` in `api/src/modules/products/service.ts`
  implements this.
  - A list based on the purchase cost cannot have a negative adjustment: it would sell
    everything at a loss.
  - **Floor price.** With « Ne jamais descendre sous le coût de revient », a calculated price
    below cost price × (1 + minimum margin) is raised to that floor (`floored: true` in the
    resolved price). Prices typed by hand are never changed. New lists have the floor on; lists
    that existed before migration `0005` keep it off, so their prices did not change.
- **Promotions.** A price with an **end date** that is lower than the usual one is a promotion, also
  through a list based on another. A price with only a start date is a new tariff. `resolvePrice`
  gives the usual price as `regularHt`. Of several promotions on the same day, the lowest wins; one that is
  not below the usual price (a quantity break, a newer tariff) is ignored.
  - On every sales document, the line shows a **Promo** badge (the usual price is in its tooltip)
    and the print adds « Promotion : au lieu de … HT ». The article search shows the badge too.
  - The product list shows it for promotions running today in the price list on screen, and the
    « En promotion » filter keeps only those (`currentPromotions`).
  - The document's date decides, not today's. A price typed by hand removes the mark.
  - The usual price is stored on the line (`regular_price`, set by the server), so the mark stays
    after the promotion ends and follows devis → commande → BL → facture → avoir. Lines saved
    before migration `0007` have no mark.
- Purchase costs and suppliers are only returned to users with `products.costs.view`.
- **Cost price (coût de revient)** is the CMP when the stock module knows it, else the preferred
  supplier's net price (`unitCosts`, `POST /api/products/costs`). Selling prices are compared
  with it **HT against HT** (a TTC price is converted with TVA and FODEC):
  - on the product sheet, each price below cost shows a warning, and so does the block when the
    price its list computes falls below cost. Until the product is saved, the supplier price is
    the one typed in the form.
  - next to each price typed on the product sheet, « Coût + % » fills in the price from the cost, and shows what a
    typed price adds to it (`priceFromCost`, `markupOnCost`). The percentage is not saved: the price stays fixed.
  - on sales documents, a line whose net HT (after discount) is below quantity × cost is flagged,
    and the totals show how many lines are below cost and the estimated loss. Credit notes are
    not checked.
  These on-screen warnings are hidden from users without `products.costs.view`. Validation applies
  the loss control to everyone (see *Sales documents*).
- Products and variants used by a document or a stock movement can't be deleted, only archived.
- **Saving the sheet.** It sends back the `updatedAt` it was opened with: if the product, its prices or its suppliers
  changed since (a colleague, a receipt), the API answers 409 `stale` and the sheet reloads. Variants are matched by
  id, then by reference. The log keeps the old and the new selling prices.
- **Search.** `hasWords` (`api/src/lib/search.ts`) for the small lists, `searchWords` for products: every word, in any
  order, without accents or case; `%` and `_` are plain characters; "4x40" finds "4 × 40" and "600w" finds "600 W".
- A price list can't be deleted while it is the default, holds prices, or is used by a customer or another list;
  nor can a unit, brand or category that has products.

#### Importing products (CSV or Excel)

`Produits → Importer` (or `Ctrl K` → « Importer des produits ») opens a four-step wizard:

1. **Fichier**: drop a `.csv` file (separator `;` `,` tab or `|`, UTF-8 or Windows-1252) or an
   `.xlsx` file, and choose the sheet and header row (proposed: the first row that looks like titles). Old `.xls` files are refused: save them as
   `.xlsx` first. A CSV template can be downloaded.
2. **Correspondance**: map each column to a field. Columns are matched from their French header
   names (Référence, Désignation, Prix d'achat HT, TVA…) and price-list names. The mapping is
   remembered for files with the same headers. An unknown column can become a new attribute.
3. **Vérification**: the server runs the whole import on a throwaway snapshot copy of the
   database. The preview therefore shows exactly what will happen, line by line: create, update,
   skip or error with the reason. It also lists the categories, brands, suppliers and attributes that will be
   created. The error lines can be downloaded as a CSV report.
4. **Import**: the same run, on the real database. Lines in error are left out, and the others are
   imported.

There is no row limit. The server runs an import as a background job, in slices of about 40 ms. Each
slice is a transaction, and other requests are served between slices, so the app stays responsive
during a large import. The wizard shows a progress bar. Each product is written in its own savepoint,
so a failing product never leaves half of itself behind. The per-product work uses prepared SQL
statements, at about 0.5 ms per row: 20 000 rows take about 25 s per pass. Real imports run one at a
time.

Rules:
- Products are matched by reference (SKU), either the product's or one of its variants'.
- The mode is one of three: *créer et mettre à jour*, *créer seulement* or *mettre à jour seulement*.
- An empty cell never erases a value. Updates only change the columns that are mapped and filled.
- Variants: rows that share a **Référence du modèle** (`parentSku`) become variants of one product.
  Their attribute columns (Taille, Couleur…) give the variant values.
  A row whose reference is the model's updates the product itself and its common prices, and creates no variant.
  Variants with their own price keep it, and the preview says so. A barcode, weight or attribute on such a row is an error.
  The row of an existing variant changes that variant only: a different name, TVA or category is left out with a message.
- A reference or barcode that Excel turned into `6,19E+12` is an error, and so is a supplier discount below 1 without `%`
  (is `0,1` 10 % or 0,1 %?). Categories, brands… created for a row that fails are removed.
- Categories accept paths (`Outillage > Clés`). Missing categories, brands, suppliers and
  attribute values are created only when « Créer les éléments manquants » is ticked and the user
  has the matching rights.
- Units and VAT rates must already exist. They are matched by name or symbol, and by rate
  (`19`, `19 %` or `0,19`).
- Prices are imported as the base price of each list: no quantity breaks and no validity dates.
- Rights: you need `products.create` or `products.edit`. Supplier and cost columns also need the
  cost right, and price columns the price right.
- Endpoints:
  - `POST /api/products/import` takes `{fileName, options:{mode, createMissing, dryRun}, rows:[{line, values}]}`
    and returns the job (`ImportJob`). A small file is usually done before this call returns.
  - `GET /api/products/import/:id` returns the job's progress (`phase`, `done`, `total`), then its
    `result`. Only the user who started it can read it, and it is kept for 15 minutes.
  - Real imports are recorded in the audit log.

### Sales documents

- All five types share one `sales_documents` table. `DOCUMENT_FLOW` in
  `shared/src/sales.ts` defines which type converts into which.
- A **conversion** creates a draft from one or more validated documents of the same
  customer, which is how merging works.
- Each line keeps `sourceLineId`. A source can be transformed partially, and later
  conversions only carry what is left for that target type. A carried line can never
  exceed the remaining quantity: the API checks this when saving and again when validating.
- **Each unit is billed once**, whichever path is taken (devis → facture, BC → facture,
  BC → BL → facture). The same applies to purchases. `ChainQuota` in `api/src/lib/chain.ts`
  computes what is left along the whole chain.
- A credit note can't exceed what is left to credit on its invoice, nor be dated before it. Quantities
  are always positive: returns go through a credit note.
  - Partial credit notes round their own TVA, so together they can exceed the invoice by a few
    millimes. Validation then takes the excess off the last one (`trimCreditNote`).
  - It gives back the TVA that was invoiced, even if the customer became exempt since.
- **Goods kept after a credit note.** When « Retour en stock » is unticked, « Le client garde la marchandise, à
  refacturer » makes the BL invoiceable again. The goods do not move twice. The credit note can't be cancelled once
  they are invoiced again. Purchases have the same box, for a new supplier invoice.
- **Turnover** (dashboard) = invoices − credit notes, each in the month of its own date. A credit note
  without goods coming back lowers the amount of an article, not its quantity.
- **Saving.** A form is sent once, even if `Ctrl S` is pressed twice. What is typed during a save stays
  on screen, still to be saved (`useSave` in `web/src/lib/form.ts`).
- **Checks on validation:**
  - selling at a loss: `sales.prices.belowcost` overrides the block
  - price 0 or 100 % discount: `sales.prices.free`
  - an invoice dated before the last validated one: `sales.documents.backdate`
  - an article at 0 % TVA for a customer who is not exempt: `sales.prices.override`. A free-text line at 0 %, or an
    exempt customer charged TVA, is only a warning
- **TVA follows the customer.** Going from an exempt customer to a taxable one (in the form, or by copying a document)
  puts the article's TVA back.
- Validated documents are immutable. Cancelling requires that no active document was
  derived from it.
- Without `sales.prices.override`, the server recomputes price, tax and discount from
  the catalogue and the customer's terms, ignoring whatever the client sent.
- **Linking afterwards** (`Ctrl+Shift+L`, « Rattacher »). A draft typed by hand whose articles also wait on
  another document of the same party says so, and links to it in one step. No order of work is imposed:
  without the link the document can still be validated, after a warning.
  - a BL finds the orders and recent direct invoices (7 days); an invoice finds BL first, then orders;
    receipts and supplier invoices work the same way (30 days)
  - a line covering several documents is split; prices typed by hand are kept
- **Entered twice?** Warnings, never a refusal: the waiting document is already on another draft; the same articles
  and quantities were validated the same day, one from its source and the other by hand; the supplier's BL number
  is already on a receipt.
- **Odd figures.** Also warnings: a purchase price at twice the usual cost or more (or half or less), and a TVA rate
  that is not the article's. The TVA one comes back on the invoice even if the quote was accepted with it.
- **Invoice first, BL after.** A direct invoice can be turned into a BL; the goods leave once.
- **Correcting a validated invoice** (`m`, or *Plus → Corriger la facture*). Only for one the customer never
  received: the app asks. Customer, lines and prices change; the number and the date stay, stock and
  balances follow, and the audit log keeps both versions and the reason.
  - refused once it is paid (even with a bounced cheque), credited, turned into a BL, or in a closed period
  - made from a BL: only prices can change; made from an order and given to another customer: the order waits again
  - needs `sales.invoice.correct`, which `sales.*` does not include: only administrators have it until it
    is ticked in a role (`EXPLICIT_PERMISSIONS` in `shared/src/permissions.ts`)
- **Cancelling an invoice** asks whether the customer received it. If so, only an avoir is possible.
- **Avoir** always comes from an invoice. For an old invoice that is not in the app, the right
  `sales.credit_note.free` (also outside `sales.*`) and the old invoice's number are needed.
- **Matricule fiscal** is required to validate an invoice for a customer of type *Société*.
- **Closing an order** (*Plus → Solder le reste*, with a reason). The rest is no longer reserved or
  awaited; what was delivered or invoiced stays as it is. *Rouvrir la commande* undoes it. A draft made
  from the order must be validated or deleted first. Supplier orders work the same way.
- **Price correction.** A credit note without goods back and with only the difference as its price does not use
  up the quantities: the goods can still be returned later, at the corrected price.
- **Changing the price list re-prices the lines.** This happens when the « Liste de prix » field
  changes, or when a new customer brings another list. Each catalogue line gets its price in the new
  list at its own quantity; free-text lines keep theirs.
- **Prices of a TTC list stay exact**: 100 × 10,000 TTC makes 1 000,000, not 999,957. The line remembers its TTC price
  (`price_ttc`, printed under the HT price); HT is worked out from the total and the TVA is the difference
  (`computeDocument` in `shared/src/sales.ts`). It follows devis → BL → facture → avoir.
  - The TVA can differ by a few millimes from base × rate.
  - A price typed by hand, another TVA rate or an exempt customer puts the line back to HT prices.
  - *Paramètres → Taxes et retenues* can turn it off for new lines. Validated documents never change.
- **Choosing another price list, or typing the price of a free-text line, needs no special right.**
- **Changing the quantity applies the quantity breaks** of the list. A price typed by hand is kept.
- **Changing the customer applies their terms** to the catalogue lines already entered: their price
  list (when it differs) and their discount.
- In both cases a toast says what changed (prices, discounts, articles without a price in the list)
  and offers « Rétablir » to put the previous prices and discounts back. The editor
  resolves all lines in one call: `POST /api/products/prices/resolve` with `{priceListId, date,
  items:[{variantId, qty}]}`.
- Permissions are per type: `sales.<type>.view|edit|validate`.

### Stock

- **Warehouses (dépôts).** One is the default. A sales document can pick another one (stored in
  the document's `ext.stock.warehouseId`).
- **Ledger.** Every change of quantity is a row in `stock_movements`; nothing edits a quantity
  directly. `stock_levels` caches the running sum per article and warehouse, updated in the
  same transaction. `postMovements` in `api/src/modules/stock/service.ts` is the only writer.
- **Sales documents move stock when validated:**
  - a delivery note (BL) takes the goods out
  - an invoice takes them out only for what nothing upstream already took out (counter sale),
    and only if *Paramètres → Contrôles* allows it
  - a credit note (avoir) brings them back, unless "Retour en stock" is unticked; made from an
    invoice, it never brings back more than what had left
  - each unit of a line leaves the stock once, whichever of BL or invoice comes first, across the
    whole devis → BC → BL/facture chain: what has left is the larger of the delivered and the
    invoiced quantity (order 10, BL 4, invoice of those 4 → 4 out)
  - cancelling a document reverses its movements; when an invoice validated before the BL is
    cancelled, the BL that stands takes its goods over in the ledger
- **Reserved** = validated orders not yet delivered or invoiced: ordered minus the larger of the two,
  over the whole chain. A draft BL keeps the reservation; a closed order has none. When direct invoices don't move the stock (setting), an invoice frees nothing:
  the goods are still promised until the BL. **Available** = on hand − reserved.
- **Operations**, all drafts until validated (then numbered `AJ26-…`, `TR26-…`, `INV26-…` and immutable):
  - adjustment: signed changes with a reason (casse, perte, stock initial…)
  - transfer between two warehouses
  - inventory count: posts the difference with the stock **at the time each article was counted**, so
    it can be validated later: sales and receipts made since then stand (count 20, sell 5, validate →
    15). The line shows « −5 depuis le comptage »; « Déjà compris » says that the count already
    includes them (BL typed in after the goods left). When two sheets count the same article, the last one
    validated has the last word, its difference is not added to the first. A *full* count also sets every uncounted
    article of the warehouse to zero, except what came in since the count started.
- Negative stock is blocked by default: validations that would go below zero are refused, except for
  `stock.negative.override`. *Paramètres → Contrôles* can change this to a warning or allow it.
- Reorder thresholds per article and warehouse, with a "Sous le seuil" view.
- **Purchase documents move stock when validated** (with the Purchases module):
  - a receipt (bon de réception) brings the goods in
  - a supplier invoice brings in only what no receipt of its chain brought in, if
    *Paramètres → Contrôles* allows it
  - receipts and supplier invoices follow the same rules as BL and invoices (once per unit, cancellation)
  - a supplier credit note sends goods back, unless "Retour de marchandise" is unticked, never more
    than what came in
- **Valuation** uses the weighted average cost (CMP, `stock_costs`), and needs `products.costs.view`.
  - The CMP is company-wide (all warehouses).
  - Each receipt updates it at the line's actual cost: net HT after discount, plus FODEC, per unit.
  - Articles never received fall back to the reference purchase cost.
  - Cancelling a receipt reverses the quantities and recomputes the CMP without it.
  - Goods returned to the supplier are taken out of the CMP as if never received; a supplier price correction
    lowers it. Cancelling the credit note undoes both.
  - The supplier's invoice has the last word: goods received at 20 and invoiced at 25 are valued at 25.
    Validation warns about the difference, and cancelling the invoice brings the receipt price back.
  - A receipt at price 0 leaves the CMP unchanged, and validation warns about it.
  - There is one computation, a replay of the ledger (`recomputeAverageCost`), so that what is cancelled leaves no trace in the cost.
- Only products of type "Article stocké" are tracked; services and consumables are not.

### ABC analysis

`shared/src/abc.ts` (rules) and `api/src/modules/stock/abc.ts` (figures). Class by value going out over a year (A up to 80 %, B to 95 %, C the
rest), at the cost of the day, from the stock ledger: a BL counts before its invoice. One class per article, all depots together.
The screens use plain names (`ABC_GROUPS`), the letter is only a mark. Articles without a sale count while some is left in stock. Speed is apart: 12 sales in 90 days make a fast mover. The class shows without the right to the costs, the amounts don't.

### Purchases

- Same document engine as sales, with the supplier on the other side:
  - commande fournisseur (`CF`) → bon de réception (`BR`) and/or facture fournisseur (`FF`) → avoir (`AF`)
  - partial receipts, remaining quantities, merging several orders of one supplier
  - drafts, validation, cancellation, and the same `ext` JSON for other modules' data
- **Supplier terms in line entry.** Once the supplier is chosen, line search shows:
  - that supplier's price, discount and reference for each article (product-wide record, or
    the variant's own)
  - an order defaults to the supplier's minimum quantity
- **One list, several suppliers.** A new order without a supplier is a list (`split.tsx`, `split.ts`); receipts and invoices still
  need theirs first.
  - Each line goes to the preferred supplier, or else the cheapest after discount (`rankOffers` in `shared/src/purchases.ts`, also used by the
    replenishment). A supplier's terms for the variant replace those for the whole product. A price of 0 is unknown: nothing is shown.
  - `POST /api/purchases/orders` makes one draft per supplier, all or none. The list itself isn't stored: lines without a supplier stay on screen.
  - Choosing a supplier at the top turns the list into an ordinary order at that supplier's prices.
  - `GET /api/purchases/needs` (`needs.ts`) gives the articles below their threshold, except those on a draft order; with `variantIds`, the
    lines of those articles, `ordered` telling which are already on an order or a draft.
- **Late invoices.** *Date de réception* on a supplier invoice moves its TVA to the month it arrived (journal,
  declaration, dossier); empty means the invoice date. When the month of the invoice date is closed, the reception
  date is required, and the goods the invoice brings in are recorded on that day.
- **Supplier prices.** A validated receipt or invoice writes its price and discount back to the
  article's supplier record, and adds the supplier to the article if it wasn't one yet.
  *Paramètres → Automatismes* can turn this off.
  Cancelling the document puts the previous price back, unless a later one replaced it.
- **Supplier invoices:**
  - need the supplier's invoice number before validation; the same number can't be used twice for
    one supplier in a year
  - carry the timbre fiscal by default (can be unticked per invoice)
  - get a due date from the supplier's payment terms
- **Replenishment.** *État du stock → Réapprovisionner* opens a new order with the articles selected in the list (kept from one
  tab to another and after a look at the movements, 500 at most). There, a click on a row selects it (`clickSelects`), and the quantity in stock
  leads to the movements. Nothing is created before *Générer les commandes*.
  - Any article can be selected. Below the threshold is judged on the projected quantity in the warehouse: on hand − reserved +
    already on order.
  - Each article goes to its preferred supplier, or else the cheapest after discount.
  - The quantity is the shortfall, raised to the supplier's minimum; that minimum alone when nothing is missing.
- **Permissions:**
  - per type: `purchases.<type>.view|edit|validate`
  - plus `purchases.documents.cancel` and `purchases.settings.manage`
  - The *Magasinier* role can view orders and handle receipts.

### Payments

- **One payment, one party.** A payment is received from a customer (*encaissement*, `RC`) or made
  to a supplier (*règlement*, `RF`). Refunds go the other way (`RBC`, `RBF`) and settle credit notes.
  Payments are numbered when saved; a wrong one is cancelled with a reason, never deleted.
- **Lettrage.** A payment is spread over the party's open invoices, oldest first (or manually,
  `Space` in a row fills it). What isn't allocated stays on the account as an advance and can be
  allocated later. An invoice can't be cancelled while active payments are allocated to it.
- **Refunding an advance.** A refund beyond the credit notes it settles is tied to the oldest advances:
  that money can't pay an invoice any more. Cancel the refund before cancelling the advance.
- **Credit notes** made from an invoice are imputed to it when validated; cancelling the credit
  note gives the invoice its amount back. What is left of a credit note can be used on another
  invoice of the same party (`i` on that invoice), and removed again.
- **Duplicate cheques.** Recording a cheque that already exists asks for confirmation.
- **Cheques and traites** go through the portfolio (*Effets*):
  - en portefeuille → remis en banque (bordereau de remise `RB`, printed) → encaissé
  - an impayé no longer settles anything, so its invoices are due again; it can be presented again: it then settles
    what they still have left to pay, and the rest is an advance
  - effects we issue to suppliers are tracked until debited
- **Retenue à la source.** On supplier payments from the threshold (1 000 DT TTC by default) the
  form proposes the first configured rate. The settled amount is net paid + retenue, and the
  payment prints the *certificat de retenue*. A retenue made by a customer is recorded with its
  certificate number. Rates are editable in *Paramètres → Taxes et retenues*.
  - *Inclure le timbre fiscal dans la base* (same page, on by default): when off, the timbre of each
    invoice is taken out of the base, once per invoice, and out of the threshold
  - on a customer payment the base can be corrected to match the customer's certificate
  - the certificate number can be added or corrected later on the payment (`r`)
- **Retenues à la source** (`g w`): withholdings made on suppliers or undergone from customers.
  - filter by year, month, supplier or client, and rate; the dates are payment dates
  - ungrouped, or summed by month, year, supplier/client or rate; `Enter` on a group lists its payments
  - *Certificat manquant* keeps the customer withholdings without a certificate number; grouped by
    client, it tells whom to chase
  - totals (base, retenue, net) cover the whole selection; cancelled payments and bounced cheques are left out
  - *Exporter* writes what is shown, every page included, to a CSV file for Excel
- **Balances and statements:**
  - balance = invoices − credit notes − payments + refunds; effects not yet cashed are shown apart
  - overdue amounts by age (1–30, 31–60, 61–90, > 90 days); the overdue total never exceeds the balance, so an
    advance or a credit note not lettered yet does not make a party late
  - *relevé de compte* with opening balance, running balance and print
- **Credit limit.** The customer's limit (customer form) is compared with their exposure (balance +
  effects not cashed + goods delivered but not invoiced + the document). *Paramètres → Contrôles* chooses: nothing, a warning in the
  sales document, or blocking validation of orders, deliveries and invoices
  (`payments.credit.override` lets someone through).
- **In other screens** (without importing sales or purchases code): payment state next to invoice
  status in the lists, a *Règlements* card with `e` to collect/pay on validated invoices and credit
  notes, and the customer's balance and limit in sales documents.
- **Permissions:** `payments.customer.view|edit`, `payments.supplier.view|edit`,
  `payments.instruments.manage`, `payments.cancel`, `payments.credit.override`,
  `payments.settings.manage`. New databases get a *Comptable* role; the migration grants
  `payments.*` to an existing *Gérant* role.

### Taxes (« Impôts », module `accounting`)

What has to be declared, when, and the official sources are in `docs/fiscalite/OBLIGATIONS.md` (in French).

- **Monthly declaration** (`g n`). Withholdings, TVA, FODEC, timbre and TCL come from validated documents and
  payments. Payroll, imports and expenses paid outside the app are typed in. The app prepares the figures; it
  sends nothing to the tax office.
  - the calculation is `computeDeclaration` in `shared/src/accounting.ts`: the API files with it, the screen
    runs it while typing
  - credit notes have their own TVA lines, in the month of the credit note
  - a TVA credit goes to the next month and never reduces the other taxes; at least 30 DT is due. It also goes through
    months that are not filed yet, as it stands today, and the declaration says it can still change
- **Checks before filing:** drafts of the month, goods delivered but not invoiced, missing matricule fiscal,
  supplier payments without withholding, large cash payments, FODEC charged to customers, invoices without TVA to a
  customer who is not exempt.
  - Goods delivered but not invoiced are listed with their TVA. If « TVA à reverser » was filled in that month, the
    month of the invoice reminds you to deduct it, so that it is not paid twice.
  - Goods invoiced in a later month are listed apart, with their invoice: the TVA is still due in the month of the
    delivery. The warning becomes a simple note once « TVA à reverser » covers it.
- **Marquer déposée** freezes the figures and closes the month (*Clôture de période*): this is what stops
  corrections of its invoices. If documents change all the same, the declaration shows filed and current amounts.
- **Rouvrir** needs `accounting.declaration.reopen`, which `accounting.*` does not include. The latest month is
  reopened first, and the closing date goes back to what it was, never before a month still filed. What had been filed
  stays on the row: the screen, the radar and the penalty count only the difference.
- **Journals** (`g j`): sales, purchases, withholdings made and undergone, per month, with a CSV export. The
  declaration adds up these same rows.
- **TEJ certificates** (`g q`): one XML file per month of payment, one certificate per supplier payment
  (`shared/src/tej.ts`). Accepted files are kept: the next file of the month only holds additions, corrections and
  cancellations. Certificates with missing supplier data stay out of the file, and an accepted one stays accepted when
  only contact data goes missing. A file not sent yet that no longer matches the payments says so. The user uploads it on TEJ.
- **Dossier fiscal** (`g z`): one Excel file for a month, a quarter or a year (`api/src/modules/accounting/dossier.ts`):
  the declarations side by side, points to check, sales, purchases, withholdings, payments. It is meant for the
  accountant who prepares or checks the taxes; the books have their own exports (see below). `api/src/lib/xlsx.ts` writes it.
- **Rights**, one per task: `accounting.declaration.view|edit|file|reopen`, `accounting.tej.file`,
  `accounting.dossier.export`, `accounting.suppliers.fiscal`, `accounting.settings.manage`.
  `accounting.suppliers.fiscal` completes what TEJ asks of a supplier (from the TEJ screen) without the right to
  manage suppliers. Names stay readable, but links to screens the user may not open are not shown.
- **Échéances fiscales:** every obligation with its next date (`shared/src/obligations.ts`). Religious holidays
  are not known: check the DGI calendar around them.
- **Limits:** TVA counts at the invoice date, also for services and public customers; no payroll.

### Books (« Comptabilité », module `ledger`)

Rules, choice of the accounts, sources and what the expert-comptable has to confirm: `docs/fiscalite/COMPTABILITE.md`
(in French). Code: `api/src/modules/ledger/`, `shared/src/ledger/`, `web/src/modules/ledger/`.

- **Nothing happens until it is started** (« Accueil comptable », right `ledger.books.close`), on a 1 January.
- **Entries follow their document.** `syncLedger` (`sync.ts`) derives them from invoices, credit notes, payments, cheques,
  traites and filed declarations when a screen reads the books. `fingerprint` makes it cheap when nothing moved: a new
  source of entries has to be added there too. No other module calls the ledger.
  - Open month: the entry is rewritten or removed with its document. Validated month: it stays, and a reversal plus a
    new entry go to the first open day.
  - `source_key` says where an entry comes from (`sales:12`, `payment:7`, `declaration:2026-03`, `stock:2026`…). Null:
    typed by a user. `#` in it: history.
- **TVA by rate** (option, off by default; `shared/src/ledger/vat.ts`, `saveVatSplit` in `ledger/settings.ts`): one account
  per rate under the account of its type (4367119 = collected, 19 %). `vatPeriods` keeps from when to when it applied, and a
  document takes its account by its own date: validated months never change, and a late correction goes back where it came
  from. A filed declaration empties each account of its month, TVA typed by hand included. Report: `/ledger/vat`.
- **Changes after validation**: `settings.moves` remembers a replaced account (`currentAccount`), and `followAccounts` carries
  over what the validated months left on it. Reopening (`reopenFrom`) drops the corrections still open and puts the documents
  back at their own date. Each case has its test in `api/src/ledger-corrections.test.ts`.
- **Own journals** (`settings.journals`, `journalFor` in shared): a journal tied to a bank takes its entries, automatic and
  typed, while they are not numbered. One that has entries cannot be removed.
- **Models** (`ledger_models`): typed entries kept to start from; a monthly one with no entry (`model_id`) is a to-do.
- **Year-end cut-off**: `cutoffLines` (`closing.ts`) finds goods delivered or received and not invoiced, and invoices of the
  year booked after it. Booked as `cutoff:Y`, with its opposite `uncutoff:Y` on 1 January. Typed ones (`CUTOFFS`) have
  their opposite as `mirror:<id>`, which follows them. HT only. Tests: `api/src/ledger-flexible.test.ts`.
- **Cash flow** (`shared/src/ledger/cashflow.ts`): each account outside the cash is on one line, so the total equals the
  movement of the cash; a difference shows in `gap` of the statements. What balances don't tell (assets bought or sold,
  loans) is read from the entries by `cashYear` (`reports.ts`).
- **Taxable result** (`shared/src/ledger/taxresult.ts`, `ledger/tax.ts`, table `ledger_tax`): an amount typed wins over the
  one the books propose; losses are worked out again from the year before, never stored. The tax of the closing comes from
  it. Tests: `api/src/ledger-tax.test.ts`.
- **Guided operations** (`shared/src/ledger/operations.ts`): the screen and the API build the entry with the same function.
- **It learns** (`ledger_rules`): the account of a supplier, the account of a kind of bank line. A guessed account is
  marked « À confirmer ».
- **Bank**: statements in CSV or Excel, columns found by their titles (`shared/src/ledger/files.ts`). Only what is certain
  is matched alone.
- **Closing**: months in order, numbered per journal and year (`VT26-00001`), then stock, depreciation, tax and the
  opening entry of the next year. `ledger.books.reopen` is not included in `ledger.*`.
- **Exports**: one generic CSV of the entries, for the configurable import of Ciel, Sage…, and an Excel workbook
  (journal, grand livre, balances, bilan, résultat, immobilisations). No format specific to one program.
- **Assets from supplier invoices** (`ledger/asset-lines.ts`): an asset keeps its invoice line and its quantity, and the entry
  of the invoice is worked out from them (`splitLines` in `sync.ts`): the part kept goes to the account of the asset with its
  TVA, the rest stays where it was. No rule is stored, so deleting the asset puts everything back. Picked on the assets page or
  on the validated invoice (web slot `documents.editor.footer`). `recheckPurchases` has validated entries compared again.
- **Rights**: `ledger.books.view|close|export|reopen`, `ledger.entries.edit`, `ledger.bank.manage`,
  `ledger.assets.manage`, `ledger.accounts.manage`.
- **Taxes and books stand alone** (`api/src/modules.test.ts`). Neither imports the other's code; each shows the other's side in place,
  and leaves it out when that module is off:
  - on a declaration: salaries and TVA typed in the books (`declaration.typedInBooks`), taken over by « Reprendre »; its payment
    (`declaration.inBooks`, web slot `declaration.payment`)
  - in the books: the state of each month's declaration (`declaration.months`)
  - the books read the table of the filed declarations themselves (`ledger/declarations.ts`). With the taxes off, their entries
    stay as they are and what was filed can still be paid.
  - books off, then on again: the entries catch up with the documents at the first reading
- **Limits:** one currency; no payroll slips, no cash flow statement, no notes, no tax return forms; the sale of an
  asset can't be undone from its screen.

### Dashboard

The start page of everyone (`g h`; `g g` and `/radar` still lead there). It answers "how is it going, and is there something
I have to do?": up to three sentences on what weighs most, a few figures, what needs action, and the money due in and out over six weeks.
Code: `web/src/modules/home/`, `shared/src/radar.ts`, `api/src/core/radar.ts`. "Radar" remains the name in the code.

- **Each module reports for itself** through the `radar.report` hook (`api/src/modules/*/radar.ts`, `sales/figures.ts`);
  `core` adds the backups and the net of the money expected, and sorts. A new module only has to handle the hook.
- **A figure** (`RadarFigure`) has a value and, when it can, the compared period (`previous`), twelve months (`trend`), who or
  what is behind it (`drivers`) and one sentence with the millimes at stake (`insight`). `briefing` says the heaviest sentences
  first, each area once before any comes back. Its `id` is saved in users' choices: don't rename it.
- **Few figures on purpose:** five by default, seven at most (`MAX_FIGURES`), the first in large. Charts and lists open on a click.
- **Views** (`RADAR_VIEWS`): overview, sales, money, stock. Each user arranges each view; saved in `user_table_layouts` as
  `home.<view>` (`order`: the figures shown, `hidden`: `cash`). View and period are kept in the browser, per user.
- **Periods** (`radarRange`) end today and are compared at the same stage. Signals keep to their own delays, whatever the period.
- **It opens nothing:** every figure and signal needs the right to its own data (margin and stock value need `products.costs.view`).
  Without `core.radar.view`, only the figures and the signals marked `followUp` (daily work: quotes to chase, goods to order) show.
  `core.radar.manage` changes the monthly goal and the thresholds, which are the same for all.
- **Speed:** it is the first page of the day. Leave out what is slow and not shown (`loadDeclaration(…, { checks: false })`).
- **Limits:** the margin uses today's costs, not those of the day of sale. The bank balance is not known. A quote counts as
  accepted when a document was made from it; there is no "lost" status. "Mes commandes" are the orders the user created.

### Handbook (le manuel intégré)

The first support of the customer is in the app: `F1` or the `?` of any screen opens the help of that screen, `/help`
is the whole handbook. It holds articles, playable examples, simulators, guided tours, decision assistants, the
explanation of every refusal, and the change log. It also answers questions (see *Searching* below). All of it is in `web/src/modules/help/`:

| To change | File |
|---|---|
| An article, or the screens where it is offered (`routes`) | `content/<topic>.ts` |
| What a refusal or a warning means, and what to do | `content/messages.ts` |
| Questions that lead to the right action | `content/assistants.ts` |
| A guided tour on the real screens | `content/tours.ts` |
| A playable example (fictional data, no request) | `demo/scenes-*.tsx` |
| A simulator (uses the calculations of `shared/`) | `labs.tsx` |
| The order of the book, and where each situation is told | `content/book.ts` |
| A real-life situation, its figures, entries and « Et si » | `cases/content/<group>.ts` |
| Words people use for the same thing (also Tunisian) | `SAME_WORDS` in `shared/src/ask.ts` |
| **The change log. Its first entry is the version of the app** | `content/changelog.ts` |

The texts take light marks, see `types.ts`: `**bold**`, `[[mod+s]]` a key, `{{Valider}}` a button, `[text](article-id)`.

**With every change a user can notice:** update the article, and add a line to the first release of the change log. For
a new version, add a release on top (same number as the git tag). `api/src/handbook.test.ts` fails when:

- a screen has no article, or an article points to a screen that is gone
- a refusal or warning of the API is not explained
- a button, tab, field or right named in the handbook no longer has that name
- a link, a tour or an assistant leads nowhere

It can't see that a *calculation* or a *rule* changed, nor that an example (`demo/`) no longer looks like its screen:
check those by hand. Reading progress is kept in the browser of each user, not in the database. The message for the
support is only copied, nothing is sent.

**A book.** `/help` is a manual read from start to finish (`pages.tsx`, `shell.tsx`): chapters in the order of the work, always listed on
the left, one page per article. `content/book.ts` is its table of contents, and says on which page each situation is told: a new article
or situation must be placed there (a test checks, and that it sits with its own module). Chat, tabs and lists by category were tried and
refused: don't bring them back. What a page is made of:

- **Its picture** (`picture.tsx`) is the real screen in a frame, with the data and the rights of the reader, so it never gets old. The
  frame is recognised by `lib/picture.ts`: no menu, no focus, and `api.ts` refuses everything but reading. The numbers come from the
  `{{names}}` in the first steps of the article, looked up on the screen. An article with a playable example shows that instead.
- **Its situation**: the first of the page is told inside the text, the others are listed under it; then the refusals of `messages.ts`
  that name this article.
- The opening of a chapter has a drawing (`art.tsx`, plain SVG in the colours of the theme).

`F1` shows the same content in a panel (`panel.tsx`, `views.tsx`).

**Searching.** The search on top of the book, `F1` and `Ctrl K` look in four places. No AI service and no request outside the server: it matches words, it does not reason.

- **The question** (`shared/src/ask.ts`): `parseQuestion` takes out amounts, rate, period and document numbers; `askTerms` widens
  the other words with their synonyms. `help/search.ts` ranks articles, messages and situations with them.
- **Situations** (`cases/`): a `Case` is a function of its figures (`play(values)`), so that everything shown follows from them.
  The entries come from `cases/book.ts`, never typed by hand. `api/src/cases.test.ts` plays them with many figures, and compares
  the entries of `book.ts` with those the real application writes. **When it fails after a change in the books, fix `book.ts`.**
  `signals` ties a situation to the alerts of the dashboard it answers.
- **The company's data**: the hook `ask.facts` (each module answers what it knows, with the rights of the user) and `ask.story`
  (the life of a document, shown by `F1` on it). Code: `api/src/core/ask.ts`, `api/src/modules/*/ask.ts`.
- **The memory** (`help_notes`, `help_questions`, `api/src/core/notes.ts`): private or team notes, tied to a screen, an article or a
  situation. Reminders go to the dashboard. A question is stored only when its author clicks to keep it.

A guided operation of the books opens filled in from an address: `/ledger?operation=expense&kind=energy&amount=240000` (millimes).

## Adding a module

1. **API.** Create `api/src/modules/<id>/` with `schema.ts` (Drizzle tables) and
   `module.ts` exporting an `ApiModule` (see `api/src/modules/types.ts`). It declares:
   - `permissions`
   - `routes()`, mounted under `/api/<id>` behind auth
   - optionally `search` (global ⌘K), `seed` and `seedDemo`, and `dependsOn`.
2. Register it in `api/src/modules/registry.ts` and export its schema from
   `api/src/db/schema.ts`. Then run `make db-generate NAME=<id>_init`.
3. **Web.** Create `web/src/modules/<id>/index.tsx` exporting a `WebModule` with the
   same id: nav items (with `g` shortcuts: a letter opens one screen only, a test checks it), routes, ⌘K commands and settings (see *Settings*).
   Give each screen with `page(() => import("./file"), "Name")` (`web/src/lib/pages.ts`): it is loaded when opened, and a
   screen that fails leaves the menu usable. What another module needs at once (slots, settings) is imported directly.
   Register it in `web/src/modules/registry.ts`.
4. **Handbook.** Add its topic to `TOPICS` and its articles in `web/src/modules/help/` (see above).

Modules never import each other's internals. They meet through two extension points:

- **API hooks** (`api/src/modules/hooks.ts`). A module emits a hook with `runHook(name, …)`, and
  any enabled module handles it through `ApiModule.hooks`. Current hooks:
  - `sales.document.validated|cancelled` and `purchases.document.validated|cancelled`: run
    inside the transaction, so throwing refuses the action
  - `products.lookup`: adds fields to line-entry search results
  - `products.costs`: gives the actual unit cost (CMP) of articles
  - `products.usage`: tells which articles are in use, so they can't be deleted
  - `sales.documents.list` and `purchases.documents.list`: add fields to document list rows
  - `sales.documents.payState` and `purchases.documents.payState`: filter those lists by payment state
  - `declaration.typedInBooks`, `declaration.inBooks` and `declaration.months`: what the taxes and the books say of each other
  - `ask.facts` and `ask.story`: answers to a question from the module's data, and the life of a document (see *Asking*)
  Stock handles the document hooks, adds stock to lookups and gives the CMP; purchases adds supplier terms (or every supplier's offer, with `offers=1`) to lookups;
  payments imputes credit notes, guards cancellations, checks credit limits and adds payment state to lists.
- **Web slots** (`web/src/modules/slots.tsx`). A screen renders `<Slot name="…" />`, and modules
  contribute components through `WebModule.slots`. Current slots:
  - `sales.document.header` and `purchases.document.header`: stock adds the warehouse picker
  - `products.editor.aside`: stock adds the stock card
  - `stock.levels.selection`: purchases adds "Réapprovisionner"
  - `documents.list.status`, `documents.editor.footer`, `sales.document.customer`: payments adds the
    payment badge, the *Règlements* card and the customer's balance
  - `declaration.payment`: the books add the payment of a filed declaration
- Per-module data on a sales or purchase document goes in its `ext` JSON, keyed by module id.

A module whose id is not listed in `MODULES` is not mounted, and its nav, routes, permissions,
hooks and slots disappear. Its tables remain in the database, and roles keep its rights for the day it comes back.
The change takes effect when the server restarts.

## Keyboard

Press `?` in the app for the full list.

| Keys | |
|---|---|
| `F1` | Help of the current screen |
| `Ctrl/⌘ K` | Command palette and global search |
| `Alt ← →` (`⌘ ← →` on a Mac) | Previous / next page visited, also with the arrows at the top of the menu |
| `g` then `,` | Open the settings |
| `g` then `h p o c u` | Go to dashboard, products, suppliers, clients, users |
| `g` then `d k l f v` | Go to devis, commandes, livraisons, factures, avoirs |
| `g` then `s m i` | Go to stock, movements, stock operations |
| `g` then `a r x y` | Go to purchase orders, receipts, supplier invoices, supplier avoirs |
| `g` then `e t b w` | Go to encaissements, effets (cheques and traites), customer balances, retenues à la source |
| `g` then `n j q z` | Go to tax declarations, journals, TEJ certificates, dossier fiscal |
| `g` then `g` | Go to the dashboard (the former radar) |
| `1`…`4` | On the dashboard: overview, sales, money, stock |
| `c` then `d k l f v`, `a r x y` | Create that document, from any screen (same second letter as `g`) |
| `c` then `c o p e` | Create a client, supplier, product, encaissement |
| `Ctrl Shift Enter` | Validate the document (a new one is saved first; the confirmation stays) |
| `t` | On a validated document: "Transformer en…" |
| `f` / `s` | On a document: client or supplier card / account statement |
| `e` | On a validated invoice or a statement: record a payment. `l` on a payment: change its lettrage, `r`: its withholding certificate number |
| `i` | On a validated invoice: use an available credit note |
| `/` | Search the current list |
| `n` | New item |
| `↑ ↓` or `j k`, `Enter` | Move in lists, open |
| `PgUp PgDn` | Previous / next page |
| `x` or `Space` | Select rows. Several selected quotes/orders can be merged into one document; selected drafts can be deleted |
| `Ctrl S` / `Ctrl Enter` | Save, in a window too |
| `Esc` | Leave the field, then the page (back to where you came from) |
| `Alt 1…5` | Jump to a section of the product form |
| `Ctrl Enter` / `Esc` | Product import: next step / previous step |

In document lines (sales and purchase documents, stock operations):
- Type a reference, a name or scan a barcode, then `Enter`. The results show the available
  stock of the document's warehouse. Scanning the same item again increments its quantity, which
  makes inventory counts a matter of scanning shelf by shelf.
- Scanning works while the cursor is in a quantity: the article is added and the quantity stays. A quantity
  typed just before the scan is kept (`scanned` in `web/src/components/ui/input.tsx`).
- `3*ref` adds the item with quantity 3.
- `Shift Enter` adds a free-text line.
- `Ctrl Backspace` deletes the current line, and `Alt ↑/↓` moves it.
- `Ctrl P` prints.

## Audit of daily use

`make audit` plays real-life mistakes (cancelled order, wrong price, returned goods, payment typed
twice…) on a throwaway database and rewrites `docs/audit/RESULTATS.md`, with what changed since the
last run. The analysis, the checks made on screen and how to add a situation are in
`docs/audit/RAPPORT.md` (in French). A gap does not fail the run; a broken scenario does.

## Tests

```sh
make test   # shared maths (vitest) + API integration tests on a throwaway SQLite DB
APP_PASSWORD=… make screens URL=http://localhost:8080   # before a release: every screen, in a real Chrome
```

`web/scripts/screens.mjs` opens every route of the modules, with the first records found for those of a document or a client
and a few pages of the handbook (about 130 screens, 3 minutes). It fails on an error in the console (content policy included), a 5xx, a missing file, a
blank screen or one that does not load, and names the screen. It changes nothing: a request that would write is stopped
in the browser. `APP_USER` (default `admin`) picks the user, `CHROME` the browser; a second argument of the script keeps the
routes that match it. A route with a new kind of parameter goes in `FILL`; those left out are listed at the end.

`api/src/controls.test.ts` covers the business controls: double billing, sales at a loss or free,
late stock counts, credit notes (limits, dates, rounding, stock, TVA), turnover, closing, concurrent edits, credit notes used on other invoices, credit
limit, duplicate cheques and supplier invoices, CMP after a cancellation, deletion of used products,
default passwords, rights given by managers, login limits, hidden costs and backup copies.

`api/src/integrity.test.ts` covers the serious findings of the audit of 28/12/2026 (`docs/audit/2026-12-28/`).
The audit before production of 02/01/2027, with what is open and the questions, is in `docs/audit/2027-01-02/STATUS.md`.

`api/src/accounting.test.ts` covers the tax declaration: calculation, deadlines and penalties, journals, filing,
closing, reopening, the TEJ file, the Excel file and rights. `api/src/radar.test.ts` covers the dashboard, and that it shows nobody more than their rights.

`api/src/ledger.test.ts` covers the books: automatic entries, corrections after validation, bank, assets, year end, rights.
`api/src/ledger-assets.test.ts` covers the assets picked in supplier invoices. `api/src/vat-rates.test.ts` covers the TVA accounts by rate. `shared/src/ledger/files.test.ts` covers the files read. `api/src/modules.test.ts` switches the books, then the
taxes off on the same data: the rest keeps working, and nothing is lost when they come back. The demo test compares the books with the payments and the declarations.

`api/src/handbook.test.ts` keeps the handbook true to the app (see [Handbook](#handbook-le-manuel-intégré)).

`api/src/demo.test.ts` plays five months of the demo, so that a new rule can't silently break it.

`api/src/api.test.ts` exercises the rest of the app:
- authentication and the CSRF guard
- variant search
- the quote → partial delivery → invoice flow with remaining quantities
- the fiscal stamp
- cost hiding, server-side price resolution (one line, or several in another price list) and
  per-type permissions
- product import: dry run with nothing written, line errors (unknown unit, invalid price,
  duplicate reference, missing name), supplier and price import, partial updates, modes,
  variants grouped by model reference, a large file run as a background job readable only by
  its owner, and access by role
- stock: delivery/invoice/order interplay, reservations, cancellation, credit notes, warehouse
  choice, transfers, full inventory counts, refusing negative stock, ledger consistency
- purchases: the supplier picker, supplier terms in lookups, order → partial receipt → invoice
  (each unit received once), CMP and supplier-price updates, the mandatory supplier invoice
  number, receipt cancellation, credit notes, replenishment and access by role
- payments: partial settlement and over-allocation, advances allocated later, cheque deposit /
  bounce / re-presentation, refusing to cancel a settled invoice, credit-note imputation, the
  statement's running balance, retenue à la source on a supplier payment, and the credit limit
