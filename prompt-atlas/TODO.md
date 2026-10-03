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

**The format is the app's own now.** `parseRecord` is `app/src/domain/atlas/record.ts`; `ASSETS_DIR`
and `storedName` are `app/src/domain/atlas/stored-name.ts`; `describeBytes` is
`app/src/domain/atlas/digest.ts`. It went from the server's package into `shared` in `819ffd1`, and
`shared` folded into the app in stage 5: `src/domain/` is the whole of what arrived, behind its own
barrel, with the atlas's own code left in `src/lib/`.

**The server is gone and nothing imports it.** `prompt-atlas/server` is deleted, `app/src/lib/api/**`
with it, and the root scripts no longer run its lane. What is left of the backend in the tree is
`docs/api-wiring.md`, which now carries a dated note saying it is about the next tool that has one.

**481 tests green in three lanes**, both gates run from the root and both exit 0 — app logic 404 in 31
files, app browser 76 in 5 files, and the manga editor's single test, which the root script also runs.
The `run` matters, because bare `bun test` is Bun's runner and cannot run the app's lanes; the two
`bunfig.toml` files are what say so.

The arithmetic moved by one at the fold, and the reason is written where it happened rather than
smoothed over: the pre-fold lanes held 452 (`shared` 205, app logic 178, app browser 68, manga editor 1)
and the fold left 451. `hash.test.ts` had a test comparing `hashBytes` against
`new Bun.CryptoHasher('sha256')` — a second implementation in the same process, and a `Bun.*` type
inside the app's program, which is the trap the guard config existed for and which the guard config went
with. The three published vectors in that file already make the same claim, against `sha256sum` instead
of ourselves, so the test was dropped rather than ported. Stage 6 has added **thirty** since the fold:
the ten named in the sentence above, and twenty more since this paragraph was written — the recents
mark, the permission ask, the capability report, the dead-key guard and the import door's failure
coverage, each counted in the lane it landed in. (This is a snapshot rather than a ledger: the numbers
above are the gate's own output, and nothing keeps them in step automatically.)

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

## What using the tool found, after stage 5

Stage 6 is the manual checklist, and its first two answers came out of *using* the thing rather than
measuring it — both are cases the checklist would have gone looking for with a browser, and neither
needed one:

- **the picker never asked for write access.** `pickFolder` called `showDirectoryPicker()` with no
  options at all, so the user answered one prompt to read and a second to save, where §4 decided on one.
  What hid it is worth keeping: `picker()`'s type was `() => Promise<RawFolder>`, a function type with
  **no parameter list**, so passing `{ mode: 'readwrite' }` was a *type error* while omitting it
  typechecked — and the comment above the call already claimed the decision had been implemented, by
  which call. Fixed, and the argument is now pinned by a test that fails when it is taken back out;
- **the app could make work it had nowhere to keep, and offering it a folder destroyed it.** Two nodes
  dropped on the canvas left Save grey (`projects.project === undefined`), and the only way to hand it a
  folder — 「打开项目…」, which was called 「打开文件夹…」 until the two entries were renamed the same day —
  asked "this replaces what is on the canvas" about an *empty* folder too, and then emptied it. A folder
  with no project file of its own now adopts the canvas, and Save with no folder asks for one; the whole
  decision is the dated paragraph in §4 of `local-files.md`.

Both were found by pressing buttons rather than by driving the checklist, which is the argument for
doing the checklist *after* using the tool and not instead of it.

A third came out of the same session, and it is the one that says the most about the lanes:

- **a save into a real folder was impossible, and only a real folder could show it.** The folder the
  session holds lives in `$state`, which deep-proxies it; `fsa/browser.ts` recognises a handle by
  *identity*, so `move()` — the rename in §5.1, taken by every browser this app runs in — threw
  `test is not a handle from this module`, and the save surfaced as `WRITE_FAILED` with that sentence in
  the notice. Every save in the browser lane had passed, because that lane's folder had no `move()` at
  all: the rename never happened, so nothing ever had to recognise the folder again. Fixed by putting
  the three handles back into `$state.raw` (a handle is an identity, not data), and the lane's folder
  now *has* `move()`, because that is what a browser has. The trap is written up in
  `agent-patterns/svelte.md`.

## Found by auditing the copy, not by using it

Looking for what else named those two project entries turned up a set of `i18n` keys nothing referred
to. **They were deleted on 2026-10-03, at the user's instruction**, and the count is worth recording
because the audit's own arithmetic was wrong: it said nineteen and listed sixteen of the seventeen
server-era keys, so the one its list dropped — `project.action.open` — was itself dead. A machine
count says **twenty**, and a machine count is what the new guard runs: `tests/logic/i18n.test.ts` now
asserts that every key is named by some module under `src/` or `tests/`, and it was checked by putting
`project.leftover` back (red) and taking it away again (green).

Seventeen were the server era refusing to leave: `import.label`, `import.placeholder`, `import.button`,
`project.field.name`, `project.field.path`, `project.field.go`, `project.field.newHint`,
`project.action.new`, `project.action.open`, `project.action.folder`,
`project.error.rootMissing`, `project.error.requestFailed`, `project.error.unreachable`,
`project.error.bodyTooLarge`, `project.error.notOpen`, `project.alreadyOpen`, `project.drop`.

The other three were **promises with no UI**, and deleting their strings is the decision to drop them
rather than to wire them:

- `project.leftover` + `project.action.useLeftover` — the half-written save is still *found*
  (`openProject` lists `<target>.<token>.tmp` by shape) and still carried on the open, and nothing
  shows it. It was already corrected in `local-files.md` §5.1 rather than quietly edited: the design's
  "the next open offers it" was a sentence about an intention. **The symptom that would bring it back:
  a `.tmp` left in the folder by a failed save, with the app saying nothing about it** — which is what
  the first real failed save left behind (2026-10-03), and the housekeeping panel cannot see it either,
  because that panel lists `assets/` and a leftover sits beside the project file;
- `project.notice.notAtomic` — deleted with the rest, and **brought back in a better place the same day**:
  §5.4's capability report now knows at *load* whether this browser has `move()`, and says so as one of the
  two sentences a partly-supported browser gets. The promise's own shape — a notice *after* a save — is gone
  for good, because a fact that can be known at load should not arrive after the work it concerns.
  `writeDocument` still reports `atomic` on every save, and a test is what reads it;
- the download fallback, which was never a key — **and which the user replaced with a better answer on
  2026-10-03**: a save the browser refuses for permission now asks for the permission and finishes the
  work, instead of offering the JSON. `local-files.md` §5.4 carries the reasoning and the limit it does
  not remove (a download of the record is not the pictures).

The `atomic` flag stays and so does the leftover listing: both are facts the layers report, both are
read by tests, and what was deleted is the interface that was never built.

**The codes half was closed on 2026-10-04, at the user's instruction.** It was found by the same scan
and left standing for a day: **four of the import door's five failure codes were unreachable** —
`DIR_TOO_LARGE` capped a walk that has no cap now, `REQUEST_FAILED` and `UNREACHABLE` were wire errors,
`ABORTED` was a fetch the user stopped and there is no wire and no signal — so four union members and
the four sentences under them were dead vocabulary of exactly the kind this section deleted, kept alive
by being *named* rather than used. They are gone, `DirectoryImportCode` is the one thing a walk over a
picked folder can still hit, and `IMPORT_ERROR_KEYS` stays a `Record` over it so that a second code
would still have to bring a sentence with it.

**And the one reachable code had no test.** Not one lane covered "a folder that cannot be listed" —
which is the worst shape an audit can come back in: the code that could really happen was the untested
one, and the four that could not were the ones with sentences. Two tests now:
`tests/logic/ingest-folder.test.ts` for the walk's own rule (the chosen folder's failure propagates, a
subfolder's is swallowed so one unreadable sync folder does not cost the pictures beside it) and
`tests/browser/canvas.test.ts` for the sentence the shell shows, which until then asserted only the
detail beside it — a passing assertion for whatever `code` the shell happened to pick.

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
- [x] **4. Cut.** `server/` is deleted, and the root scripts no longer run its lane; the rest of this
      bullet had already happened in stage 3 (`app/src/lib/api/**`, `prompt-atlas-server` and
      `@elysiajs/eden`, the `elysia` path, `tsconfig.guard.json` and the second `svelte-check` pass).
      `docs/api-wiring.md` and `persistence.md` §0 both got their dated notes, and every "dies in stage
      4" item below is struck with its reason. Two things came out of it:
      - **the refusals the design said had to move, moved *before* the file was deleted.** §7 of
        `local-files.md` names them: `writeAsset`'s re-hash, the basename rule that keeps a name from
        walking out of the folder, and the rule that an asset already written is not written again —
        plus the two ways an asset can be missing (no path recorded, and a file the folder does not
        have). None had a home in the app lanes, so they arrived in `fsa-project.test.ts` first, and
        the re-hash and the basename rule were each checked by putting the defect back. The
        route-shaped half (`GET /asset/<hash>`, its 404 and its 410) went with the server, as it should;
      - **the lockfile was stale and needed a hand edit rather than a regeneration.** Stage 3 took
        `@elysiajs/eden` and `prompt-atlas-server` out of `package.json` and did not run `bun install`,
        so `bun.lock` still declared the server workspace — which Bun refuses to parse once the folder
        is gone. A full `bun install` fixes that and also rewrites every entry's resolved URL to this
        machine's npm mirror (`~/.npmrc`), which is 150 lines of noise about nothing. The 15 lines the
        deletion actually owes were removed by hand, and `bun install --frozen-lockfile` passes.
- [x] **5. Fold `shared` into the app.** One move, not two (§7), and it stayed one: `git mv` of
      `shared/src/**` → `app/src/domain/**` with the barrel at `app/src/domain/index.ts`, of
      `shared/tests/*.ts` → `app/tests/logic/` (11 files), and of the two snapshot files and
      `test-fixtures/` → `app/test-fixtures/`. §10 of `local-files.md` asked where the code should go
      and got its answer the honest way round: `domain/` says out loud that the modules are
      transport-free, and the atlas's own code stays in `lib/`.
      - **43 import specifiers** became relative — `../../domain` or `../../src/domain`, two depths,
        because that is where the consumers turned out to be. Nothing outside `repos/` names the
        package now, and its `package.json` entry, the root scripts' mentions of it, and 20 dead
        lockfile entries went with it; `bun install --frozen-lockfile` passes.
      - **`import.meta.dir` is Bun-only**, which the move found rather than the reading did:
        `fixtures.test.ts` and `samples.test.ts` failed with `The "paths[0]" property must be of type
        string, got undefined`. `fileURLToPath(new URL('…', import.meta.url))` replaced both, and one
        `SAMPLES_DIR` lost a `..` because its file had moved a level deeper into the app.
      - **Vitest keys a snapshot by file path, so the migration is not transparent.** After the move
        Vitest appended its own keys beside Bun's and called 110 of the committed ones obsolete. That
        was accepted only after measuring what the 110 became, with the ` > ` separator taken back out
        of the key so the names line up:
        - **101 of the 110 are byte-identical**, and
        - **the other 9 differ only in where a newline sits.** Bun's serializer puts one before and
          after a string value that contains a newline; Vitest's does not. Delete every newline from
          both sides and all nine match exactly — the count is 9, and "0 entries unexplained" is
          measured rather than read off. Six are in `fixtures.test.ts` and three in `samples.test.ts`,
          every one of them a parse or a tag split whose text has a newline in it.
      - **One test was dropped rather than ported**, and the arithmetic in "Where things stand" says
        which and why.
- [ ] **6. The checklist.** `docs/fsa-checklist.md` is answered, and what it listed as measurable was
      measured — most of it in the user's own Chrome, and two of the entries in browsers that are **not**
      Chromium: the picker's `readwrite` and its **one prompt**, a system folder (Chrome warns itself; the
      app stays quiet on purpose), `assets/` appearing on the first save, §3's `move()` with the **version
      line** it was owed, the whole **drop door** — a folder on the canvas opens it with no bogus skip row,
      pictures still land on the canvas, and a lone `*.atlas.json` gets its sentence — and, since
      2026-10-03, **a browser with none of the API** (Firefox 155 through Playwright: the bar is the first
      thing on the page, all four entries closed, no console error on the way up) and **a browser with only
      part of it** (Chromium with `FileSystemFileHandle.prototype.move` deleted before the app booted: a
      dismissible bar, both folder entries still open).
      What is left needs a person rather than a machine, and none of it decides anything today: **five
      checks, in one list** — `docs/fsa-checklist.md` **§0**, added there on 2026-10-04 at the user's
      request, because owed items scattered through an answered document are owed items that get
      forgotten. The five are a cancelled picker, a private window, a folder that has moved, two tabs on
      one folder, and a save whose grant has gone; four of them are ordinary situations, and **the last
      one is the only item in this file whose answer could change a design decision** (whether asking for
      the permission at the click still gets a prompt once the click is a moment old).
      **The download fallback is no longer owed**: the user replaced it with the permission ask on
      2026-10-03 — `local-files.md` §6 says why, and the reason is the one that made the old plan weak,
      that a record without its pictures is not worth handing over.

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

## Closed, and kept because each is a measurement someone would otherwise repeat

**Nothing here is open.** The section that sat above this list held one item — the four `svelte-check`
accessibility warnings on `NodeDetails` and `CompareWindow` — and it was **deleted 2026-10-04, at the
user's instruction**: nobody has ever met it, and an item nobody has met is not a plan, it is a list.
Two things make that safe rather than forgetful: the warnings are not silent — they print on every
`bun run check` — and turning them into a failure is still one line in `app/package.json` on the day
they annoy somebody. `persistence.md` §12's import threshold went the same way, for the same reason.

- **The `elysia` alias pointed into another package's `node_modules`.** Closed 2026-10-03 by stage 3
  rather than stage 4: the path existed to keep one Elysia in the app's program, and Eden is what put an
  Elysia there at all. With Eden out of `package.json` it had nothing left to point at, and the app has
  no second TypeScript behind it any more either. The finding stays worth reading
  (`docs/api-wiring.md` trap 3) because it is about composing apps and servers, which the toolbox will
  do again.
- **The error surface was not exhaustive.** Closed 2026-10-03, stage 4 — not fixed but *gone*: Eden
  typed the statuses a route declared, and an undeclared 500 fell back to
  `EdenFetchError<number, unknown>`. What replaced it is the shape the item predicted and smaller: the
  refusal codes come from this app's own code, so `FailureCode` is a closed union and a code without a
  sentence does not compile.
- **A property that keeps a foreign page out of the API was accidental.** Nothing answered a CORS
  preflight and a non-JSON body was refused before any handler ran, held in place by two assertions in
  `server/tests/upload.test.ts`. *Closed 2026-10-03, stage 4*: both files went with the server, and a
  tool with no server has no API to keep anyone out of — the biggest single simplification of this
  whole change.
- **Bun globals sat in the app's program, so the compiler enforced nothing.** Closed 2026-10-02 with
  `app/tsconfig.guard.json` (the app's config minus the one module allowed to import the server) and a
  canary that makes it fail rather than disarm in silence. *Closed 2026-10-03*: the config and the
  canary went in stage 3, when the app stopped importing the server, and the server itself is deleted
  as of stage 4.
- **The server's idle timeout was the wrong number.** Elysia's Bun adapter defaults to 30 s and the
  design's worst case was ~53 s; measured, a 45 s handler was cut off at 32.7 s and the caller saw a
  **503** — indistinguishable from a refused connection, so the app would have said "the backend is not
  running" about a server that was running fine. *Closed 2026-10-03, stage 4*: there is no runtime to
  have a default and no composer to take a maximum. The measurement stays because the next tool with a
  backend inherits the question.
- **The client had no deadline and no way to stop.** `app/src/lib/deadline.ts` holds the budgets.
  *Survives*, and it is the only thing keeping a long open or a long save honest now: with no wire there
  is no fetch to abort, and the loop over a project's assets is the work the budget bounds. **Corrected
  2026-10-03**: stage 3 found that nothing read the signal at all, so a stop was ignored and a budget
  bounded nothing — see "What stage 3 found on the way through".
- **The route prefix showed up in the client chain.** Fixed by making the tool's routes prefix-free and
  keeping `/api/atlas` in one constant. *Closed 2026-10-03, stage 4*: the constant went with
  `lib/api/**` and the routes it prefixed are deleted. The reasoning stays, because it is a property of
  composing two Elysias rather than of this tool.

## Wanted later — nothing here is scheduled

**Not a backlog, and not a defect list.** These are the things the tool deliberately does not do yet.
They were listed as "deliberately not doing" until 2026-10-04, when the user said that several of them
are in fact wanted — so they are kept here as wants rather than as refusals, which is also how they were
meant: nothing in this section is worth starting unless it is wanted *and* somebody has time.

- **Undo/redo.** The canvas is a graph edited in place — a delete, a drag, a note — and nothing keeps a
  history. The hard part is not the stack but what an undo of "delete this node" means when its object
  URLs have been released.
- **Reconnecting an edge's endpoints.** `EdgeReconnectAnchor` is off, so changing a connection means
  deleting the edge and drawing it again. Turning it on is a prop plus the same guard the delete path has.
- **Merging nodes, or adding more images to an existing node.** A node is a batch, and both of these
  change what one *is* — which is a question about the journal's meaning before it is a question about
  code.
- **Search and filtering for large graphs.** Nothing today needs it; the skipped-files panel and the
  inspector are how a single file is found.
- **A sentence for a half-written save (the leftover).** `openProject` finds one by shape and the open
  carries it; nothing shows it. One line in a notice would be enough — the listing exists, and the
  question of "use it" is the larger half and can stay unanswered.
- **The PWA step.** `local-files.md` §8, where it is already the design's own "later": offline is very
  little for a tool whose data is local, and the open question is how FSA handles behave once installed.
- **Two small items in the comparison window.** A focus trap, and true optical equality
  (`comparison.md` §10); each is written up there with why it is not needed yet.
- **Pinning from the cover's thumbnail.** A click on the thumbnail that pins without opening the panel
  (`covers.md` §10).

One decision that is not a feature stays where it was: `prompt-atlas/app/tsconfig.node.json` is not
being aligned with the strictness the other configs run. It typechecks `vite.config.ts` and nothing else.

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
