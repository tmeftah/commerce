# Commerce

See `README.md` for the architecture, the business rules and the commands (`make test`, `npm run typecheck`).

## The handbook follows the app

The integrated handbook is the customer's first support. Any change a user can notice (screen, button, message, rule,
right, calculation) comes with, in the same commit:

1. the article, message, tour or example concerned in `web/src/modules/help/`
2. a line in the first release of `web/src/modules/help/content/changelog.ts`, in the user's words (French)

`api/src/handbook.test.ts` catches renamed buttons, unexplained messages and missing screens, not changed rules or
examples that no longer look like their screen. Details: README, "Handbook".
