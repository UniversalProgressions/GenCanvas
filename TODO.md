# TODO

What is left, written to be picked up cold. As of 2026-10-02.

Two documents carry the reasoning, and should be read before changing what they
cover: `AGENTS.md` (how this repo is worked on) and
`prompt-atlas/docs/persistence.md` (the save/open design — of which only asset
identity is built so far).

## Where things stand

Prompt Atlas is a working front end. Drop images and they group into nodes; draw an
edge between two nodes and the parameter changes appear on it; both kinds of element
take a note; a node can be marked as a turning point. **Nothing is saved** — closing
the tab loses the atlas.

The model is ready for saving: `AtlasAsset` (`shared/src/atlas/types.ts`) is exactly
what a project file will store for an image, and everything the browser owns — the
object URL, the dropped `File` — lives in `app/src/lib/canvas/assets.ts`, behind
`displayUrl()`. `hashBytes` is SHA-256, and the browser and Bun produce identical
values for the same bytes.

274 tests in three lanes, all green: `bun test` (shared), `bun run test` and
`bun run test:browser` in `prompt-atlas/app`, or `bun run test` and `bun run check`
from the root.

## Next: persistence

The order matters; each step is what makes the next one testable. The API is five
endpoints and the reasoning behind each is in `prompt-atlas/docs/persistence.md` (§8).

- [ ] **1. The server's bones, and `POST /api/import/scan`.** Fix
      `prompt-atlas-server/package.json` so the app can import its types (`exports` and
      `types` pointing at the entry; the current `module: src/index.js` points at a file
      that does not exist), add `prompt-atlas-shared` as a dependency, give it a test
      lane (`bun test`, driven through `app.handle`), and write the first endpoint: list
      a directory recursively, read each file, hash it with the shared `hashBytes`, parse
      it, return digests. This is also what proves the thing worth proving — that the
      server's SHA-256 equals the browser's for the same file.
- [ ] **2. `GET /api/asset/<hash>`** plus the session `hash → path` table, so a cover
      whose bytes are not in the browser can be rendered. This is the branch
      `displayUrl()` already returns, and nothing serves it yet.
- [ ] **3. Eden, and the Vite proxy** — `@elysiajs/eden` in the app, `elysia` as a dev
      dependency at the same version, and `/api` proxied to the API port. Then the first
      call from the app, which is where the typed client starts paying for itself.
- [ ] **4. Door B in the UI** — a path field that triggers a scan and builds nodes.
      Exercises `AtlasAsset.path`, and covers that come from step 2 rather than from a
      blob URL.
- [ ] **5. `POST /api/assets`** — upload, in batches, at save time. This is what fills
      `path` and `mtime`, and gives `localFile()` its first reader. The server recomputes
      the hash and refuses a mismatch.
- [ ] **6. `AtlasProjectRecord` and `POST /api/project/save`** — the file's own shape,
      written atomically (temp file then rename), with `collect` and `removeAssets`.
      Deliberately deferred until now: it belongs where something exercises it.
- [ ] **7. `POST /api/project/open`** — from a path, by token, returning the record, the
      digests, the `assets/` listing and the missing/changed states, with `alreadyOpen`
      and `savedAt` for the multi-tab story. Never let one bad file fail the open.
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

## Deliberately not doing

Undo/redo. Reconnecting an edge's endpoints (`EdgeReconnectAnchor` is off, so changing
a connection means deleting the edge and drawing it again). Merging nodes, or adding
more images to an existing node. Search and filtering for large graphs. Each of these
is a decision rather than an oversight — worth revisiting only as a decision.

## Things to remember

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
