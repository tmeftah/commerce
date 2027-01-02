# Release checklist

The version is the first release of `web/src/modules/help/content/changelog.ts`: users read it in the handbook, and the
build writes it in the API. The versions in the `package.json` files mean nothing and stay as they are.

## Before

1. The first release of the change log has its number, its date and only what users notice.
2. `npm run typecheck` and `npm test` pass, and the CI is green on `main`.
3. `docker build -t commerce-try:test . && sh docker/smoke.sh commerce-try:test` passes.
4. `APP_PASSWORD=… make screens URL=…` on an instance with data (the demo, or a copy): every screen opens without an error.
5. A migration was added? Try it on a copy of the customer's data:
   `DATABASE_PATH=/tmp/copy.db BACKUP_DIR=/tmp/copy-backups npm -w api run db:migrate`, then open the main screens.
   A migration already released is never edited: add another one.
6. Tag: `git tag -a v0.9.0 -m "0.9.0"`, then push the tag.

## On the server

1. Tell the users. Saved entries are safe; what is on a screen and not saved yet is not.
2. `make backup`, and check that the second copy is recent (dashboard).
3. `git fetch --tags && git checkout v0.9.0 && make prod`
4. `curl -s http://localhost:8080/api/health`: the version and the commit are the expected ones.
5. `make prod-logs`: one line « Backup before the update » when there was a migration, no error.
6. Sign in, open the dashboard, an invoice, the stock and the accounting.

## Going back

See README, « Going back after a bad update »: previous tag, `make prod`, then `make restore FILE=avant-mise-a-jour-….db`.
