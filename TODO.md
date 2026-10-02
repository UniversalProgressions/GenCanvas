# TODO

What is left, written to be picked up cold. As of 2026-10-02.

Two documents carry the reasoning, and should be read before changing what they
cover: `AGENTS.md` (how this repo is worked on) and
`prompt-atlas/docs/persistence.md` (the save/open design — of which asset identity and
the first endpoint are built, and nothing else).

## Where things stand

A working front end and a server that has begun. Drop images and they group into nodes;
draw an edge between two nodes and the parameter changes appear on it; both kinds of
element take a note; a node can be marked as a turning point. **Nothing is saved** —
closing the tab loses the atlas.

The model is ready for saving: `AtlasAsset` (`shared/src/atlas/types.ts`) is exactly what a
project file will store for an image, and everything the browser owns — the object URL, the
dropped `File` — lives in `app/src/lib/canvas/assets.ts`, behind `displayUrl()`. `hashBytes`
is SHA-256, and the browser and Bun produce identical values for the same bytes.

`prompt-atlas-server` is no longer the Elysia starter: it builds its app in `src/app.ts`
and listens in `src/index.ts`, so the app can import its type without side effects.

281 tests in four lanes, all green: `bun test` (shared), `bun test` (server), `bun run
test` and `bun run test:browser` in `prompt-atlas/app`; or `bun run test` and
`bun run check` from the root, which run all of them.

## Next: persistence

The order matters; each step is what makes the next one testable. The API is five
endpoints and the reasoning behind each is in `prompt-atlas/docs/persistence.md` (§8).

- [x] **1. The server's bones, and `POST /api/import/scan`** — done in `002bf0e`. It walks
      a directory recursively, reads, hashes with the shared SHA-256 and parses each file,
      and returns digests. The server has a test lane driven through `app.handle`, and the
      root scripts run it with the rest.
- [x] **2. `GET /api/asset/<hash>`** plus the session `hash → path` table, so a cover
      whose bytes are not in the browser can be rendered. This is the branch
      `displayUrl()` already returns. The table needs no project scope: two paths under
      one hash hold identical bytes, so it does not matter which one answers. The route
      tells `404 ASSET_UNKNOWN` (never registered — a wiring mistake) apart from
      `410 ASSET_MISSING` (the file has since gone), and serves the bytes `immutable` on
      the grounds that a hash cannot go stale. Checked over real HTTP, and against
      `sha256sum`, that the bytes under a hash are the bytes of that hash.
- [x] **3. Eden, and the Vite proxy** — `@elysiajs/eden` on the app, `elysia` as a dev
      dependency at the same version, `/api` proxied to the API port, and the typed
      client at `app/src/lib/api/client.ts`, addressed without a host so the page's own
      origin answers. Eden covers the JSON calls only; the bytes behind `<img>` stay a
      plain URL. The client is checked against the real routes in
      `tests/logic/client.test.ts` — the server's lane goes through `app.handle` and so
      could never notice a path built wrong — and the proxy was checked against a running
      server. It came with two costs that were not obvious: Elysia installs twice, and
      Bun globals enter the app's program. Both are written up in
      `docs/persistence.md` §8.
- [ ] **4. Door B in the UI** — a path field that triggers a scan and builds nodes.
      Exercises `AtlasAsset.path`, and covers that come from step 2 rather than from a
      blob URL. Two details that are easy to miss: the digest carries `status`,
      `container` and `params` but not the heavy `raw`/`comfyNodes`, so the images have
      to be turned into `AtlasImage`s with a light metadata object (enough for grouping
      and for the issue badges `buildBatches` attaches), and **the inspector has to parse
      the heavy parts itself** for any image whose bytes are not in the browser — fetch
      `/api/asset/<hash>` and run the shared parser, lazily, when a section is expanded.
- [ ] **5. `POST /api/assets`** — upload, in batches, at save time. This is what fills
      `path` and `mtime`, and gives `localFile()` its first reader. The server recomputes
      the hash and refuses a mismatch.
- [ ] **6. `AtlasProjectRecord` and `POST /api/project/save`** — the file's own shape,
      written atomically (temp file then rename), with `collect` and `removeAssets`, and
      reporting what it copied and removed so the UI can confirm rather than assume.
      Deliberately deferred until now: it belongs where something exercises it.
- [ ] **7. `POST /api/project/open`** — from a path, by token, returning the record, the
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

## Smaller things, not blocking

- [ ] Delete `index.ts` at the repo root. It is `bun init` boilerplate and nothing
      references it now that the README has stopped pointing at it.
- [ ] A test that every locale uses the same placeholders. TypeScript guarantees the
      *keys* match across locales, not that a translation kept its `{count}`.
- [ ] `prompt-atlas/shared/test-fixtures/unsorted/` is an empty, untracked directory:
      fill it or drop it.
- [ ] `prompt-atlas/app/tsconfig.node.json` (which typechecks `vite.config.ts` only) does
      not carry the strictness flags the other configs now do. Worth aligning for
      consistency, or worth leaving alone because it checks one build script.
- [ ] Nothing enforces the app's "no Bun globals" property any more. Importing the
      server's `App` type pulls `bun-types` into the app's program, so `Bun.file()` in a
      component would typecheck and then fail in the browser. A test that greps
      `app/src/` for `Bun.` would make it visible again — the same trick the tsconfig
      used to do for free.

## Open questions parked in the design

`prompt-atlas/docs/persistence.md` §12 is the live list. As of now it holds: the wording
for the new issue codes and error strings, the size or count that makes a scan warn, and
whether the "outside the folder" list is shown always or only when asked.

## Deliberately not doing

Undo/redo. Reconnecting an edge's endpoints (`EdgeReconnectAnchor` is off, so changing
a connection means deleting the edge and drawing it again). Merging nodes, or adding
more images to an existing node. Search and filtering for large graphs. Each of these
is a decision rather than an oversight — worth revisiting only as a decision.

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
