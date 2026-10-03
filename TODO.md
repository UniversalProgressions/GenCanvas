# TODO

What is left, written to be picked up cold. As of 2026-10-02.

Three documents carry the reasoning, and should be read before changing what they
cover: `AGENTS.md` (how this repo is worked on), `docs/api-wiring.md` (how an app and its
server are joined, written to be reused by the next tool), and
`prompt-atlas/docs/persistence.md` (the save/open design — of which asset identity, the
first two endpoints and the client are built, and nothing else).

## Where things stand

A working front end and a server that has begun. Drop images and they group into nodes;
draw an edge between two nodes and the parameter changes appear on it; both kinds of
element take a note; a node can be marked as a turning point. A directory on the server's
machine can be imported as well — the other door — and the covers for those images come from
the API rather than from blob URLs. **Nothing is saved** — closing the tab loses the atlas.

The model is ready for saving: `AtlasAsset` (`shared/src/atlas/types.ts`) is exactly what a
project file will store for an image, and everything the browser owns — the object URL, the
dropped `File` — lives in `app/src/lib/canvas/assets.ts`, behind `displayUrl()`. `hashBytes`
is SHA-256, and the browser and Bun produce identical values for the same bytes.

`prompt-atlas-server` is no longer the Elysia starter: it builds its app in `src/app.ts`
and listens in `src/index.ts`, so the app can import its type without side effects.

308 tests in four lanes, all green: `bun test` (shared, 204), `bun test` (server, 12),
`bun run test` (app logic, 72) and `bun run test:browser` (20) in `prompt-atlas/app`; or
`bun run test` and `bun run check` from the root, which run all of them.

## Next: persistence

The order matters; each step is what makes the next one testable. The API is five
endpoints and the reasoning behind each is in `prompt-atlas/docs/persistence.md` (§8).

- [x] **1. The server's bones, and `POST /import/scan`** — done in `002bf0e`. It walks
      a directory recursively, reads, hashes with the shared SHA-256 and parses each file,
      and returns digests. The server has a test lane driven through `app.handle`, and the
      root scripts run it with the rest.
- [x] **2. `GET /asset/<hash>`** plus the session `hash → path` table, so a cover
      whose bytes are not in the browser can be rendered. This is the branch
      `displayUrl()` already returns. The table needs no project scope: two paths under
      one hash hold identical bytes, so it does not matter which one answers. The route
      tells `404 ASSET_UNKNOWN` (never registered — a wiring mistake) apart from
      `410 ASSET_MISSING` (the file has since gone), and serves the bytes `immutable` on
      the grounds that a hash cannot go stale. Checked over real HTTP, and against
      `sha256sum`, that the bytes under a hash are the bytes of that hash.
- [x] **3. Eden, and the Vite proxy** — `@elysiajs/eden` on the app, `elysia` as a dev
      dependency at the same version, `/api` proxied to the API port, and the typed
      client at `app/src/lib/api/client.ts`, based at the tool's segment so the page's own
      origin answers. Eden covers the JSON calls only; the bytes behind `<img>` stay a
      plain URL. The client is checked against the real routes in
      `tests/logic/client.test.ts` — the server's lane goes through `app.handle` and so
      could never notice a path built wrong — and the proxy was checked against a running
      server. It came with two costs that were not obvious: Elysia installs twice, and
      Bun globals enter the app's program. Both are written up in `docs/api-wiring.md`.
- [x] **4. Door B in the UI** — a path field that triggers a scan and builds nodes. Done in
      `ea5ece5` (the data path and the field) and `d9e9be5` (the inspector's half). Both
      easy-to-miss details mattered: the digest also carries `software` and `detail` —
      grouping reads the first, the badges quote the second — and the inspector parses the
      heavy parts itself, fetching `/asset/<hash>` when a section is opened. What an absent
      `raw` means is now decided by one thing: whether `localFile()` has bytes, which is the
      whole difference between the doors. Drawing the boundary that needed — the shell must
      not import the module that imports the server — is written up in `docs/api-wiring.md`.
- [ ] **5. `POST /assets`** — upload, in batches, at save time. This is what fills `path` and
      `mtime`. The server recomputes the hash and refuses a mismatch.
      **The write itself is done**: `writeAsset` in `server/src/asset.ts`, with tests for the
      mismatch, for a name that tries to leave the folder, and for the same asset arriving
      twice. **What is missing is the route, and this list's order is wrong for it.** Writing
      needs to know *which* project, and that is the token `open` hands out — the alternative,
      a `root` in the request body, would be an endpoint that writes to any path a caller
      names, which is exactly what the token exists to prevent. Proposed order instead: the
      record's shape, then the open-project registry and its token, then this route, then
      `save`, then the rest of `open`.
- [ ] **6. `AtlasProjectRecord` and `POST /project/save`** — the file's own shape,
      written atomically (temp file then rename), with `collect` and `removeAssets`, and
      reporting what it copied and removed so the UI can confirm rather than assume.
      Deliberately deferred until now: it belongs where something exercises it.
- [ ] **7. `POST /project/open`** — from a path, by token, returning the record, the
      digests, the `assets/` listing and the missing/changed states, with `alreadyOpen`
      and `savedAt` for the multi-tab story. Never let one bad file fail the open. Needs
      new `AtlasIssue` codes for missing and changed assets, and UI strings for
      `ROOT_MISSING` and `PROJECT_CHANGED_ON_DISK`.
- [ ] **8. The housekeeping panel** — the live four-way diff (to upload / outside the
      folder / orphans / missing) built from the listing, with collect and removal wired
      to `save`.
- [ ] **9. Recents, and "save elsewhere"** — a recent list in `localStorage` (the record
      carries its own `root`, so this works without a server list), and a path field for
      saving somewhere other than the default root.

## Known gaps in how the app talks to the server

Found while writing `docs/api-wiring.md`, which carries the reasoning. None of these blocks
the main line; they are ordered by what they cost if left alone.

- [ ] **The property that keeps a foreign page out of the API is accidental.** Two things
      hold it: nothing answers a CORS preflight, and a non-JSON body is refused before the
      handler runs. Both are easy to remove by reaching for `@elysiajs/cors` or letting a
      write route accept form data — and writes are where it would matter. Worth a test when
      `save` lands, since that is the first endpoint that changes files on disk.
- [x] **Bun globals sat in the app's program, so the compiler enforced nothing.** Closed
      2026-10-02 with a third way, not the A, B or C on the earlier list: rather than a text
      guard (A), keeping `bun-types` out of the whole program (B), or giving up Eden (C), the
      barrier is restored for the part of the app that has to obey it.
      `app/tsconfig.guard.json` is the ordinary config minus `lib/api/client.ts`, so the rest
      of `src/` compiles where `Bun` is undeclared, and `bun run check` runs it as a second
      `svelte-check` pass. Two conditions came with it, both measured: `API_PREFIX` moved to
      `lib/api/prefix.ts` so the canvas stops importing the Eden client, and
      `guard/bun-canary.ts` makes the guard fail instead of disarming in silence.
      `docs/api-wiring.md` trap 3 has the reasoning.
- [ ] **The `elysia` alias points into another package's `node_modules`**
      (`../server/node_modules/elysia`). It works, and it is the only known way to keep one
      Elysia in a program when two TypeScript versions are installed. But it depends on the
      server package being installed, and it would break if the app were ever taken out of
      this workspace. Nothing has been measured about how it fails.
- [ ] **The error surface is not exhaustive.** Eden types the statuses the server *declares*;
      an undeclared 500 falls back to `EdenFetchError<number, unknown>`, so `.value` is
      `unknown` and a caller has to narrow it. There is no shared place to do that narrowing
      yet, and none is needed until there are more callers.
- [ ] **No timeout and no cancellation.** A request that hangs hangs. Worth a decision before
      anything slow arrives: uploads and `save` are both slower than a scan.
- [x] **The route prefix showed up in the client chain** — `client.api.import.scan.post(...)`,
      where the leading `api` was the server's `prefix: "/api"` rather than a namespace in
      the client. Fixed 2026-10-02, before a second tool could make it worse: the tool's
      routes now carry **no prefix**, and `/api/atlas` lives in exactly one place — the base
      of the app's client (`API_PREFIX` in `app/src/lib/api/client.ts`), which `displayUrl()`
      reuses for covers. Calls read `client.import.scan`. Merging the tools' backends later
      adds a segment to a string rather than a level to every call site: the tool keeps a
      prefix-free `routes` and a composed `server`, and `App` is the type of the former —
      which is why the type does not change when the URL does. The client test builds its
      base from the same constant and drives the real routes, so the two sides drifting
      apart fails a test rather than 404ing in the browser.

## Open questions parked in the design

`prompt-atlas/docs/persistence.md` §12 is the live list. As of now it holds: the wording
for the new issue codes and error strings, the size or count that makes a scan warn, and
whether the "outside the folder" list is shown always or only when asked.

## Deliberately not doing

Undo/redo. Reconnecting an edge's endpoints (`EdgeReconnectAnchor` is off, so changing
a connection means deleting the edge and drawing it again). Merging nodes, or adding
more images to an existing node. Search and filtering for large graphs. Each of these
is a decision rather than an oversight — worth revisiting only as a decision.

Nor is `prompt-atlas/app/tsconfig.node.json` being aligned with the strictness the other
configs run: it typechecks `vite.config.ts` and nothing else, and nothing has gone wrong
there. Align it if that ever stops being true.

## Things to remember

- **Two TypeScript compilers, on purpose.** `tsc` 7 is the native compiler and runs the
  CLI checks for `shared`, `server` and the root. The app stays on 6.x because
  `svelte-check` refuses 7 — it prints the arrangement it supports. Trying to "align"
  the app on 7 was already tried once and reverted.
- **Web Crypto needs a secure context.** `crypto.subtle` exists on https and localhost
  and nowhere else, so serving the app over plain http to another machine would break
  ingest outright; the thrown error says as much. The fix, if it ever matters, is a JS
  SHA-256 in the browser — the same values.
- **Never scan for orphans outside `root/assets/`.** That subfolder is the only reason
  offering to delete unreferenced images is safe at all.
- **Parameters are never stored**, so opening a project re-reads and re-parses every
  asset (~1.1 s per 100 images, measured). That is the price of parameters that can
  never drift from the files.
- **Covers use the full-size image.** If a large atlas ever opens slowly, the next move
  is thumbnails, which costs an image-codec dependency — not a different hash.
