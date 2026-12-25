---
status: accepted
---

# Commands are written by hand, in the words of the glossary

The API and the glossary use different words. The API says `pricing-policies` and, in Price Releases, `discounts`. The glossary says Price List and Price Adjustment, and lists the API's words as ones to avoid. The CLI is mostly used by AI agents, which choose commands by their names and summaries.

Each command is one entry in `src/commands.ts`, with a name and summary in the glossary's words and an effect that says whether it can change live prices. Options, validation and help come from the API document. A test fails when an API operation has neither a command nor a reason not to have one.

## Considered Options

- **Generating the commands from the API document**: rejected. It would publish the API's names, and the document doesn't say which operations change live prices.
- **Only a generic `api` command**: rejected. An agent would have to know the API first. It exists for paths that have no command yet.

## Consequences

- Command names are part of the public contract. Renaming one breaks scripts, even if the API stays the same.
- Someone who knows the API has to look up the command. The help of each one names its API operation.
- A new API operation is reachable through `grula api` at once, but gets a command only when someone adds it.
