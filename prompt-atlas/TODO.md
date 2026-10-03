# TODO

What is left, written to be picked up cold. Rewritten 2026-10-03, on the `dev` branch, when the tool
stopped being something a server serves.

**Read `docs/local-files.md` first.** It is the design of the tool with no backend — where the bytes
live and who is allowed to write them — and the decisions in it are the ones the code is being written
to. `docs/fsa-checklist.md` is its companion: the checks only a real browser can run, and the
measurements still owed. `persistence.md` is still the record of what a project file *is*;
`comparison.md` and `covers.md` are about looking at the images, and nothing in them changes.

The previous TODO was a build journal of twelve server steps and three image-viewing steps. All of it
is built, so the journal is gone and this file is what it is for: what is left. The reasoning those
steps accumulated lives in the design documents, and the lessons that were never about the transport
are in "Things to remember" below.

## Where things stand

**The app runs on the File System Access API and needs no server.** `app/src/lib/fsa/` is the whole of
where the tool's bytes live now: `surface.ts` (the contract: handles, not globals), `browser.ts` (the
only module that touches `showDirectoryPicker`), `store.ts` (handles in IndexedDB, so a reload need not
mean picking the folder again), `write.ts` (§5.1: temporary, read back, rename where `move()` exists,
plain write where it does not) and `project.ts` (find the project file in a folder, read every asset it
names, write an image, save the record, delete only what the panel confirmed). `tests/fake-fs.ts` is a
folder over an in-memory tree that can lie — keep less than it was given and report success, fail
part-way, refuse permission, move a file's `lastModified`, and hold a write until the test says so.
`fsa.test.ts` holds twelve assertions about the surface and the writer and `fsa-project.test.ts` twenty
about the project layer, two of them checked by breaking the code rather than by reading it.

**The format has moved.** `parseRecord` is `shared/src/atlas/record.ts`; `ASSETS_DIR` and `storedName`
are `shared/src/atlas/stored-name.ts`; `describeBytes` is `shared/src/atlas/digest.ts`. The first test
left a `bun test` lane and arrived in the app's Vitest lane on the way (`819ffd1`).

**The server is still in the tree and nothing imports it.** `app/src/lib/api/**` is gone,
`@elysiajs/eden` and `prompt-atlas-server` are out of `package.json`, and `paths.elysia` and
`tsconfig.guard.json` went with the reason that asked for them. Stage 4 deletes `server/` itself.

501 tests green in four lanes — `shared` 205, `server` 58, app logic 170, app browser 68 — and
`bun run check` exit 0. Run both from the root; the `run` matters, because bare `bun test` cannot run
the app's lanes.

## What stage 3 found on the way through

Three defects that only a test which presses the buttons could see, all of them older than the cutover
and none of them about the transport. Each is fixed, and each has a test that was checked by putting the
defect back:

- **The inspector's two heavy sections never loaded.** `CollapsibleDump` read the bound `open` state in
  its `ontoggle`, and Svelte writes that state from the *same* `toggle` event *after* the handler runs —
  so the handler always saw `open === false`, returned, and the panel said "nothing to show" for as long
  as the section stayed open. It reads the element's own `open` now. The old assertion was that the note
  was non-empty, which the idle phase satisfies; it names the sentence now.
- **A node with two files gone took the sidebar down.** `NodeDetails` keyed its badge list by
  `issue.code`, so two `asset-missing` issues under one key threw `each_key_duplicate` — and that is the
  whole inspector, not one badge. The card had already been fixed for this (`GenerationNode` keys by
  position); the sidebar had not.
- **The Stop button did nothing.** `deadline.ts` has always handed out a signal, and after the cutover
  nothing read it: the fetch that used to be the only long call was gone, and the loops that replaced
  it never checked — so a stop was ignored while the work carried on, and the budget could not bound
  anything. Both operations check between items now, between assets for an open and between images for a
  save, which is also the only place a stop can land without leaving something half-written. `Budgets`
  lost the `upload` number nothing read, and `deadline.ts`'s rationale is about local work rather than
  about a ceiling below the server's idle timeout.

## The cutover, in six stages

Each stage ends green: `bun run check` exit 0 and every lane passing. A stage is one commit, or a few,
but never a state where a gate fails.

- [x] **1. The format leaves the server** — `819ffd1`. `parseRecord`, the stored-name rule and the
      byte-digest were living inside a package that is about to be deleted. They are neither server
      logic nor app logic; they are the format, and both sides need them.
- [x] **2. The FSA project layer** — `4d814d8`, with the import door and an opened asset's `File`
      following in `4752ed1` and `427cf8c`. `app/src/lib/fsa/project.ts`, on top of `shared`'s domain
      and `FolderHandle`, tested against `tests/fake-fs.ts`:
      - **find the project file in a folder**: the rule the server already had (`fromFolder`) — the one
        named after the folder, or the only candidate, or a refusal when there are several and none is
        named after it. A folder with **none** is a **new** project (§4);
      - **open**: read the record, then read every asset it names, hashing each file as it is now.
        Parameters are never stored, so this is a re-read of every image — the price, and the reason
        the survey reports `unchanged` / `changed` / `missing` rather than trusting the record;
      - **list** a folder's files, for the housekeeping panel's four questions (`assets/` only);
      - **write an asset**: basename only, `isImageFileName`, **re-hash and compare against the claimed
        hash**, and `storedName` for the name on disk;
      - **save the record** through `writeDocument` (§5.1), and nothing else may write it;
      - **collect and remove**: copy a linked file in, and delete only inside `assets/`, only paths the
        record does not still name.
- [x] **3. Rewire the app** — one commit, together with the two browser test files it could not be
      finished without. This is the step that makes the tool usable, and the biggest one:
      `project-source.ts` → `open(folder)` with no `token` and no `alreadyOpen`; `project-session.svelte.ts`
      loses the token it was built around; `recents.svelte.ts` (paths in `localStorage`) → `fsa/store.ts`
      (handles in IndexedDB); `paths.ts` and `ROOT_MISSING`'s "point at the folder" go; `canvas/assets.ts`
      loses `displayUrl`'s second branch and `setCoverHash` with it; `inspector/heavy.ts` stops fetching
      `/asset/<hash>` and parses the bytes it is holding; `App.svelte` gains the picker, the drop target
      and one sentence for a browser without FSA; `main.ts` hands over the FSA sources.
- [ ] **4. Cut.** `server/` goes; `app/src/lib/api/**` goes with it; `prompt-atlas-server` and
      `@elysiajs/eden` leave `package.json`; the `elysia` tsconfig path goes; `tsconfig.guard.json`,
      `app/guard/bun-canary.ts` and the second `svelte-check` pass go — the guard existed because the
      app imported the server's types, and that is the whole of its reason; the server lane leaves the
      root `test` script. `docs/api-wiring.md` gets its dated note (§9), and the three "Known" items
      below marked *dies here* are struck with that reason rather than deleted.
- [ ] **5. Fold `shared` into `app/src/domain/`.** One move, not two (§7): `shared/src/**` moves, the
      barrel becomes `app/src/domain/index.ts`, the ~45 `prompt-atlas-shared` import specifiers become
      relative paths (`../domain`, `../../domain`, `../../src/domain` — three depths, because that is
      where the consumers are), and `shared/tests/**` — 205 tests — arrives in the app's Vitest lane,
      rewritten on the way in. Then the package goes.
- [ ] **6. The checklist.** `docs/fsa-checklist.md`, with the answers written beside the checks. Owed:
      the drop probe (what permission a dropped handle carries, and whether asking for write still
      counts as a gesture after an `await`), one prompt rather than two on open-then-save, a cancelled
      picker, a folder the browser refuses to write to, the download fallback when a save is refused,
      and the `move()` probe's **version line**, which the measurement of 2026-10-03 never captured.

Then §8 of the design, which is not part of this: a service worker and a manifest, so the tool opens
without a network and can be installed.

## Decided 2026-10-03, so stage 2 has something to be written to

Two questions the design had left open, answered here and recorded in `docs/local-files.md`.

**The import door keeps existing, as a second folder picker, and what it finds is copied in.** Today's
Door B types a path on the server's machine and uploads what it finds there. Under FSA the same intent
is "pick the folder your renders are in", and the images are read through that handle and **written
into the project's `assets/`** rather than linked — because a linked asset's `path` is absolute, and an
absolute path is exactly what FSA cannot reach (§5.3). So the import door stops producing links, and
`collect` becomes what importing *is* rather than a separate verb. Only old records still have linked
assets, and those read as `missing` with a note.

**`root` becomes documentation.** It is required by the format and `parseRecord` still insists it is a
string, but the base for every relative path is now the picked folder, always — so the app writes the
folder's **name** there and overwrites whatever a file said, on the same rule the server applied to its
token: *the thing the user pointed at decides where this lives, never the record*. Nothing resolves
against it any more, and `assets[].path` is unaffected: those are relative, and `resolve`/walk against
the picked handle is what reads them.

## Known, and waiting for the problem

The two that are open are **not a backlog**: neither can produce a wrong result today. Each says what
would ask for it. One of them dies in stage 4, which is why it is named here rather than quietly
forgotten.

- [ ] **The error surface is not exhaustive.** Eden types the statuses a route *declares*, and an
      undeclared 500 falls back to `EdenFetchError<number, unknown>`. *Dies in stage 4* with Eden. What
      replaces it is smaller and stricter: refusal codes come from this app's own code, so they can be
      a closed union — the shape `project-source.ts` already had, without a wire in the middle.
- [ ] **Four accessibility warnings, on two surfaces.** `svelte-check` reports the same pair for the
      sidebar's picture (`NodeDetails.svelte`) and for each half of the comparison window
      (`CompareWindow.svelte`): a focusable `div` that owns a gesture. *Survives the cutover
      unchanged* — nothing about it is about a transport. **Brought forward by** a screen-reader user
      meeting a surface with no name for what it is, or by making warnings fail the build — one line in
      `app/package.json`, and it is what would turn this note into a decision.

Closed, and kept because each is a measurement someone would otherwise repeat:

- **The `elysia` alias pointed into another package's `node_modules`.** Closed 2026-10-03 by stage 3
  rather than stage 4: the path existed to keep one Elysia in the app's program, and Eden is what put an
  Elysia there at all. With Eden out of `package.json` it had nothing left to point at, and the app has
  no second TypeScript behind it any more either. The finding stays worth reading
  (`docs/api-wiring.md` trap 3) because it is about composing apps and servers, which the toolbox will
  do again.
- **A property that keeps a foreign page out of the API was accidental.** Nothing answered a CORS
  preflight and a non-JSON body was refused before any handler ran, held in place by two assertions in
  `server/tests/upload.test.ts`. *Also dies in stage 4* — a tool with no server has no API to keep
  anyone out of, which is the biggest single simplification of this whole change.
- **Bun globals sat in the app's program, so the compiler enforced nothing.** Closed 2026-10-02 with
  `app/tsconfig.guard.json` (the app's config minus the one module allowed to import the server) and a
  canary that makes it fail rather than disarm in silence. *Dies in stage 4* with the server it was
  guarding against.
- **The server's idle timeout was the wrong number.** Elysia's Bun adapter defaults to 30 s and the
  design's worst case was ~53 s; measured, a 45 s handler was cut off at 32.7 s and the caller saw a
  **503** — indistinguishable from a refused connection, so the app would have said "the backend is not
  running" about a server that was running fine. *Dies in stage 4.*
- **The client had no deadline and no way to stop.** `app/src/lib/deadline.ts` holds the budgets.
  *Survives*, and it is the only thing keeping a long open or a long save honest now: with no wire there
  is no fetch to abort, and the loop over a project's assets is the work the budget bounds. **Corrected
  2026-10-03**: stage 3 found that nothing read the signal at all, so a stop was ignored and a budget
  bounded nothing — see "What stage 3 found on the way through".
- **The route prefix showed up in the client chain.** Fixed by making the tool's routes prefix-free and
  keeping `/api/atlas` in one constant. *Dies in stage 4* — the constant is the first thing deleted.

## Deliberately not doing

Undo/redo. Reconnecting an edge's endpoints (`EdgeReconnectAnchor` is off, so changing a connection
means deleting the edge and drawing it again). Merging nodes, or adding more images to an existing
node. Search and filtering for large graphs. Each of these is a decision rather than an oversight —
worth revisiting only as a decision.

Nor is `prompt-atlas/app/tsconfig.node.json` being aligned with the strictness the other configs run:
it typechecks `vite.config.ts` and nothing else.

## Things to remember

- **`bind:open` is a write, and it happens after `ontoggle` runs.** A handler on a `<details>` that
  reads the bound state sees what it was *before* the click — which is how the inspector's two heavy
  sections came to never load anything. Read the element's own `open`.
- **A list keyed by an issue code collides.** Two files of one batch can be gone, so two
  `asset-missing` issues under one key throw `each_key_duplicate` and take the whole surface with them
  — the card learned this first and the sidebar had not.
- **A file picker cannot open a project.** FSA hands out no parent for a file handle, so a project
  opened from `foo.atlas.json` would have the record and no way to reach the `assets/` beside it. The
  **folder** is the unit, and one `showDirectoryPicker` is the only picker (`local-files.md` §5.3).
- **`DataTransferItem.kind` says `"file"` for folders too**, so "is this a folder" can only be answered
  by the handle, and a dropped item is readable **only during the drop event**.
- **`move()` is detected, not assumed.** The reference says it is flag-gated outside the OPFS; measured
  on the user's Chromium, it renamed a real file. The app asks
  `typeof handle.move === 'function'` and has a second path for the answer being no.
- **A temporary is `<target>.<token>.tmp`, and recovery is by shape.** A constant name would be two
  writers colliding in one file — the server's own `atomic.ts` used a random suffix for that reason —
  and `temporaryNames` finds a half-finished save in a folder listing, which is what "the next open
  offers it" needs.
- **A fixture must be able to disagree with the code.** Learned four times: a shared `pendingUploads`
  fixture, two tests sharing a registry entry, cover fixtures, and `NodeDetails` mounted on a host with
  no flex row. The browser fake cannot be made to lie without a control that says so, and the same rule
  is why `fake-fs` has `truncateWrites`.
- **Never scan for orphans outside `<project>/assets/`.** That subfolder is the only reason offering to
  delete unreferenced images is safe at all.
- **Parameters are never stored**, so opening a project re-reads and re-parses every asset (~1.1 s per
  100 images, measured). That is the price of parameters that can never drift from the files.
- **Covers use the full-size image.** If a large atlas ever opens slowly, the next move is thumbnails,
  which costs an image-codec dependency — not a different hash.
- **A flex column squeezes its items, and an `aspect-ratio` box has no minimum.** Every other item stops
  shrinking at the height of its own text; a box whose height comes from its width can be squashed to
  nothing. It has happened twice: the comparison window's thumbnail column, and the node panel's
  picture, which came out **2px** high on a node with a real Forge parameter set and full size on a node
  with none — which is why it was reported as a picture that appears only when a file cannot be read.
  The fix in both places is `flex: 0 0 auto`.
- **`params.sampling` can be absent, whatever this project's type says.** `@enslo/sd-metadata` declares
  it optional and its ComfyUI parser returns `undefined` for a workflow it cannot name a sampler in,
  while our `GenerationParams` requires it. `parse.ts` fills it in on the way in from a file and
  `light-metadata.ts` at the digest door, and `flattenParams` dereferences it optionally — because the
  throw lands inside a component's *render*, which takes the whole panel with it.
- **Web Crypto needs a secure context.** `crypto.subtle` exists on https and localhost and nowhere
  else, so serving the app over plain http to another machine would break ingest outright — and it is
  now load-bearing for FSA as well, which has the same requirement for a different reason.
