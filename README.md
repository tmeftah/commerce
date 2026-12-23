# Gestion commerciale

Modular commercial management app for a Tunisian business: product catalogue (suppliers,
price lists, variants), sales documents (devis → bon de commande → bon de livraison →
facture → avoir) and stock (warehouses, movements, transfers, inventories). French UI,
keyboard-first, REST API, SQLite, Docker.

## Quick start

```sh
make dev          # dev stack in Docker: web http://localhost:5173, API on :3000
make seed-demo    # optional: sample catalogue, customers and documents
```

First login: `admin` / `admin1234` in dev. In production the account comes from
`ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env`.

Without Docker: `make install`, then `npm -w api run dev` and `npm -w web run dev`
(the web dev server proxies `/api` to `API_URL`, default `http://localhost:3000`).

## Production

```sh
make prod         # creates .env from .env.example if missing, builds, starts on :8080
```

**Before the first start, edit `.env`:** set `ADMIN_PASSWORD`, and set `COOKIE_SECURE=true`
when the app is served over HTTPS.

One container serves the API and the built web app. A second container runs a backup
every `BACKUP_INTERVAL_HOURS` and keeps the newest `BACKUP_KEEP` files. Data lives on
the host in `./data` (the SQLite DB) and `./backups`. Migrations run automatically on start.

| `.env` | Default | |
|---|---|---|
| `APP_PORT` | 8080 | Host port |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | admin / change-me-now | Superadmin, created on first start only |
| `MODULES` | all | Comma-separated module ids to enable, e.g. `core,products` |
| `COOKIE_SECURE` | false | `true` behind HTTPS |
| `SESSION_DAYS` | 14 | Session lifetime |
| `BACKUP_INTERVAL_HOURS` / `BACKUP_KEEP` | 24 / 30 | Automatic backups |
| `TZ` | Africa/Tunis | Document dates and numbering use local time |

## Make targets

| Target | |
|---|---|
| `dev`, `dev-up`, `dev-down`, `dev-logs`, `dev-shell` | Dev stack (foreground / background / stop / logs / shell) |
| `seed-demo` | Load demo data into the dev DB |
| `db-generate NAME=…` | Generate a migration after changing a schema |
| `dev-backup`, `dev-reset` | Back up / delete the dev DB |
| `prod`, `prod-down`, `prod-logs`, `prod-restart`, `prod-shell` | Production stack |
| `backup`, `backups` | Back up production now / list backups |
| `restore FILE=…` | Restore a backup (integrity-checked; the current DB is kept as `data/commerce.db.before-restore-*`) |
| `reset-password LOGIN=… PASS=…` | Reset a user's password |
| `install`, `test`, `typecheck`, `build`, `clean` | Local tooling |

Admins can also download a backup from *Paramètres → Société*.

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
- Purchase costs and suppliers are only returned to users with `products.costs.view`.

### Sales documents

- All five types share one `sales_documents` table. `DOCUMENT_FLOW` in
  `shared/src/sales.ts` defines which type converts into which.
- A **conversion** creates a draft from one or more validated documents of the same
  customer, which is how merging works.
- Each line keeps `sourceLineId`. A source can be transformed partially, and later
  conversions only carry what is left for that target type. A carried line can never
  exceed the remaining quantity: the API checks this when saving and again when validating.
- Validated documents are immutable. Cancelling requires that no active document was
  derived from it.
- Without `sales.prices.override`, the server recomputes price, tax and discount from
  the catalogue and the customer's terms, ignoring whatever the client sent.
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
    and only if *Paramètres → Stock* allows it
  - a credit note (avoir) brings them back, unless "Retour en stock" is unticked
  - cancelling a document reverses its movements
  - each unit of a line leaves the stock once, whichever of BL or invoice comes first, across the
    whole devis → BC → BL/facture chain
- **Reserved** = validated orders not yet delivered or invoiced. **Available** = on hand − reserved.
- **Operations**, all drafts until validated (then numbered `AJ26-…`, `TR26-…`, `INV26-…` and immutable):
  - adjustment: signed changes with a reason (casse, perte, stock initial…)
  - transfer between two warehouses
  - inventory count: counted quantities replace the expected ones. A *full* count also sets
    every uncounted article of the warehouse to zero.
- Negative stock is allowed by default. When it is disabled, validations that would go below
  zero are refused.
- Reorder thresholds per article and warehouse, with a "Sous le seuil" view.
- Valuation uses the current reference purchase cost and needs `products.costs.view`.
  A weighted average cost (CMP) will come with the Purchases module.
- Only products of type "Article stocké" are tracked; services and consumables are not.

## Adding a module

1. **API.** Create `api/src/modules/<id>/` with `schema.ts` (Drizzle tables) and
   `module.ts` exporting an `ApiModule` (see `api/src/modules/types.ts`). It declares:
   - `permissions`
   - `routes()`, mounted under `/api/<id>` behind auth
   - optionally `search` (global ⌘K), `seed` and `seedDemo`, and `dependsOn`.
2. Register it in `api/src/modules/registry.ts` and export its schema from
   `api/src/db/schema.ts`. Then run `make db-generate NAME=<id>_init`.
3. **Web.** Create `web/src/modules/<id>/index.tsx` exporting a `WebModule` with the
   same id: nav items (with `g x` shortcuts), routes, ⌘K commands and settings entries.
   Register it in `web/src/modules/registry.ts`.

Modules never import each other's internals. They meet through two extension points:

- **API hooks** (`api/src/modules/hooks.ts`). A module emits a hook with `runHook(name, …)`, and
  any enabled module handles it through `ApiModule.hooks`. Current hooks:
  - `sales.document.validated` and `sales.document.cancelled`: run inside the transaction, so
    throwing refuses the action
  - `products.lookup`: adds fields to line-entry search results
  Stock uses all three.
- **Web slots** (`web/src/modules/slots.tsx`). A screen renders `<Slot name="…" />`, and modules
  contribute components through `WebModule.slots`. Current slots:
  - `sales.document.header`: stock adds the warehouse picker
  - `products.editor.aside`: stock adds the stock card
- Per-module data on a sales document goes in its `ext` JSON, keyed by module id.

A module whose id is not listed in `MODULES` is not mounted, and its nav, routes, permissions,
hooks and slots disappear. Its tables remain in the database.

## Keyboard

Press `?` in the app for the full list.

| Keys | |
|---|---|
| `Ctrl/⌘ K` | Command palette and global search |
| `g` then `h p o d l f c u` | Go to dashboard, products, suppliers, devis, livraisons, factures, clients, users |
| `g` then `s m i` | Go to stock, movements, stock operations |
| `/` | Search the current list |
| `n` | New item |
| `↑ ↓` or `j k`, `Enter` | Move in lists, open |
| `PgUp PgDn` | Previous / next page |
| `x` or `Space` | Select rows. Several selected quotes/orders can be merged into one document |
| `Ctrl S` / `Ctrl Enter` | Save |
| `Esc` | Close / leave |
| `Alt 1…5` | Jump to a section of the product form |

In document lines (sales documents and stock operations):
- Type a reference, a name or scan a barcode, then `Enter`. The results show the available
  stock of the document's warehouse. Scanning the same item again increments its quantity, which
  makes inventory counts a matter of scanning shelf by shelf.
- `3*ref` adds the item with quantity 3.
- `Shift Enter` adds a free-text line.
- `Ctrl Backspace` deletes the current line, and `Alt ↑/↓` moves it.
- `Ctrl P` prints.

## Tests

```sh
make test   # shared maths (vitest) + API integration tests on a throwaway SQLite DB
```

The API tests (`api/src/api.test.ts`) exercise the real app:
- authentication and the CSRF guard
- variant search
- the quote → partial delivery → invoice flow with remaining quantities
- the fiscal stamp
- cost hiding, server-side price resolution and per-type permissions
- stock: delivery/invoice/order interplay, reservations, cancellation, credit notes, warehouse
  choice, transfers, full inventory counts, refusing negative stock, ledger consistency
