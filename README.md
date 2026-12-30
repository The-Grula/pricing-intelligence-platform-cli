# Grula command line

`grula` works with the [Grula Pricing Intelligence Platform](https://grula.net/en) from a terminal, a script or an AI agent: look up prices, maintain Price Lists, prepare Price Releases, test them against agreed prices, check the impact of a change, find wrong prices in orders and invoices, and settle customer rebates.

It needs Node.js 22 or newer.

```sh
npm install --global @grula/cli
grula --help
```

Or without installing: `npx @grula/cli --help`.

## Sign in

Create a Personal Access Token in Grula under Settings. Then set it as an environment variable:

```sh
export GRULA_TOKEN=...
grula auth status
```

Or save it. `grula auth login` reads it from stdin, so it doesn't end up in your shell history:

```sh
grula auth login < token-file          # Bash
Get-Clipboard | grula auth login       # PowerShell
```

It is saved as plain text in your user profile: `%APPDATA%\grula\config.json` on Windows, `~/.config/grula/config.json` elsewhere. `grula auth logout` deletes it there, but doesn't revoke it.

A token can do everything your Role allows. For an agent that should only read, use a token of a Viewer. For one that should prepare price changes for review, use a token of an Editor.

## Choose an Environment

```sh
grula environments list
grula config set environment <id>
```

`--environment` wins over `GRULA_ENVIRONMENT_ID`, which wins over the saved default. If you can reach only one Environment, reads use it without asking. Changes always need a chosen one. The Organization works the same way, with `--organization` and `GRULA_ORGANIZATION_ID`.

## Use it

```sh
grula prices get --driver Product=ABC --driver "Client=ACME GmbH" --currency EUR
grula price-lists list --search ABC --output table
grula price-files export --valid-on 2026-12-31 --save-to prices.csv

grula price-releases create --name "January prices" --effective-date 2027-01-01
grula price-releases submit <id>
```

A Price Test records a lookup and the net unit price it must return. Price Releases that change such a price can't be approved until the difference is fixed or accepted:

```sh
echo '{"expectedPrices":[{"validFrom":"2027-01-01","netPrice":95.50}]}' > expected-prices.json
grula price-tests create --driver Product=ABC --driver "Client=ACME GmbH" --currency EUR --reason "Contract 2027" --file expected-prices.json

grula price-tests list                       # against live prices
grula price-releases get-price-tests <id>    # against a Price Release
```

Sales checks compare the prices in orders and invoices with the agreed ones. Differences become Discrepancy Cases:

```sh
grula sales-lines upload --step Invoice --csv-file invoices.csv
grula sales-lines list-unchecked                       # what Grula couldn't check, and why
grula discrepancy-cases list --status Undecided
grula discrepancy-cases decide <id> --version <version> --decision WrongPrice --note "Old price in the ERP"
```

`grula sales-lines send` takes the lines as JSON. A driver without a value needs an empty `value`; a driver that is missing counts as unknown.

A Rebate Agreement gives a customer money back at the end of a period, such as an annual rebate. Grula works it out from the invoice lines that sales checks receive:

```sh
echo '{"tiers":[{"from":50000,"value":2},{"from":100000,"value":3}]}' > tiers.json
grula rebate-agreements create --name "Annual rebate 2027" --customer-name "ACME GmbH" --customer-number C-4711 --currency EUR --start-date 2027-01-01 --kind Percentage --period-length Year --file tiers.json

grula rebate-agreements list --ready-to-settle
grula rebate-agreements export-purchases <id> 2027-01-01 --save-to purchases.csv
grula rebate-settlements approve <id> --version <version> --period-from 2027-01-01 --calculated-amount 3600
grula rebate-settlements record-credit-note <id> <settlement-id> --version <version> --credit-note CN-1001
```

Grula pays nothing out. Your accounting issues the credit note in the ERP.

- `grula commands` lists every command as JSON.
- `grula schema <command>` prints the JSON Schema of its `--file`.
- `grula api GET /api/v1/drivers --query environmentId=<id> ...` reaches paths that have no command yet.

An end date without a time, such as `--to 2026-12-31` or `"validTo": "2026-12-31"` in a file, includes that whole day in UTC. Any other date without a time means the start of the day.

Every price lookup is recorded in your Organization's lookup analytics.

## Changing live prices

Commands that change live prices send nothing without `--yes`. They show the request and exit with code 8. `GRULA_READ_ONLY=1` refuses every change.

Both prevent accidents. Neither replaces a token with the right Role, because an agent that runs commands can also add `--yes` or unset a variable.

## Output and exit codes

The API's JSON goes to stdout unchanged, with one exception: the API counts the pages of lookup analytics lists from 0, and the commands count them from 1 like all others. An error is one JSON object on stderr:

```json
{"error":{"code":"conflict","message":"...","retryable":false,"status":409,"hint":"..."}}
```

| Code | Meaning |
|---|---|
| 0 | Success, also when no price was found (`"amount": null`) |
| 1 | Unexpected failure |
| 2 | Invalid input |
| 3 | Token missing or not accepted |
| 4 | Not permitted |
| 5 | Not found, or the feature is switched off |
| 6 | Conflict: the item changed in the meantime |
| 7 | Rate limited or unreachable |
| 8 | A change to live prices needs `--yes` |

Temporary failures are retried up to three times. A change is only repeated when Grula can recognise the repetition by its idempotency key. If a change without one fails halfway, the error says `outcomeUnknown`.

## AI agents

`grula skill` prints a guide for agents. To install it for Claude Code:

```sh
mkdir -p .claude/skills/grula && grula skill > .claude/skills/grula/SKILL.md
```

## Development

```sh
npm ci
npm test                  # against a fake API
npm run typecheck
node src/main.ts --help   # run without building
```

`npm run e2e` runs the built CLI against a local API, and creates and deletes data there:

```sh
npm run build
GRULA_API_URL=http://localhost:60052 GRULA_E2E_TOKEN_FILE=/path/to/token npm run e2e
```

`openapi/v1.json` is a copy of the live API document. A weekly workflow fails when the two differ. Then run `npm run spec:update` and adjust `src/commands.ts`; a test fails until every operation has a command or a reason not to.

### Releasing

The first version is published by hand with `npm publish`. After that, set up [trusted publishing](https://docs.npmjs.com/trusted-publishers) on npm for the workflow `release.yml` in this repository. From then on, raise the version with `npm version`, and push the commit and its tag.

## License

[MIT](LICENSE)
