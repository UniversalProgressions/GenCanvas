# prompt-atlas-server — the backend

Reads and writes projects on the machine the server runs on. Elysia on [Bun](https://bun.com).

Six routes, all under the tool's `/api/atlas` segment, which the workspace root server places:

| | |
| --- | --- |
| `POST /import/scan` | `{dir, recursive}` → a digest per image. Read-only |
| `POST /project/open` | `{path}` → `{token, record, assets, files, alreadyOpen}`. Reads, hashes and parses every asset the record names, so verification comes free |
| `POST /assets` | `{token, files: [{name, hash, bytes}]}` → one answer per image, matched back by hash |
| `POST /project/save` | `{token, record, savedAt, force?, collect?, removeAssets?}` → `{record, collected, removed}` |
| `POST /project/close` | `{token}` → the token stops working. Idempotent, and never an error |
| `GET /asset/<hash>` | the bytes, for `<img src>` and the inspector. Needs no token |

`bun run dev` starts it. The design behind the routes — why a write takes JSON and nothing else, why a
token rather than a path decides where a save lands, why `savedAt` is compared for equality — is in
`../docs/persistence.md`. How an app is joined to a server like this one, and the traps that cost time
the first time, are in `../../docs/api-wiring.md`.
