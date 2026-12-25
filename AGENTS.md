# Working on this repository

- Commands use the words in the platform's `GLOSSARY.md`, not the API's names. See `docs/adr/0001`.
- `src/commands.ts` lists the commands. Options, help and validation come from `openapi/v1.json`, so a new endpoint usually needs one line there.
- Every command has an effect: `read`, `change` or `live-change`. Anything that can change a price a customer gets is a `live-change`.
- Nothing may prompt, print a token or print a webhook secret.
- No runtime dependencies, no `any`, no dead code, no comments.
- Before you finish, run `npm run typecheck` and `npm test`.
- `npm run e2e` changes data. It refuses anything but a local API.
