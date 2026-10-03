# TODO

What is left, written to be picked up cold. As of 2026-10-03.

Three documents carry the reasoning, and should be read before changing what they
cover: `AGENTS.md` (how this repo is worked on), `docs/api-wiring.md` (how an app and its
server are joined, written to be reused by the next tool), and
`prompt-atlas/docs/persistence.md` (the save/open design — now built end to end, from the
record's shape to the buttons that write it).

## Where things stand

A working front end and a server with all six of its routes built. Drop images and they group into nodes;
draw an edge between two nodes and the parameter changes appear on it; both kinds of
element take a note; a node can be marked as a turning point. A directory on the server's
machine can be imported as well — the other door — and the covers for those images come from
the API rather than from blob URLs. **A project can be saved and opened from the page**:
New, Open… and Save in the header, one field between them, and a row above the canvas that
says what is running while it runs. **And its files can be tidied**: the four questions about
what is on disk, answered as a diff, with the copying and the deleting wired into the save.
**And a reload has somewhere to start from**: what this browser has opened, in `localStorage`.

The model is ready for saving: `AtlasAsset` (`shared/src/atlas/types.ts`) is exactly what a
project file will store for an image, and everything the browser owns — the object URL, the
dropped `File` — lives in `app/src/lib/canvas/assets.ts`, behind `displayUrl()`. `hashBytes`
is SHA-256, and the browser and Bun produce identical values for the same bytes.

`prompt-atlas-server` is no longer the Elysia starter: it builds its app in `src/app.ts`
and listens in `src/index.ts`, so the app can import its type without side effects. **All six
persistence routes exist** — scan, open, assets, save, close, and the bytes behind a hash — and
the page now calls all of them. The half that speaks to them is `app/src/lib/api/project.ts`;
everything above it is written against `app/src/lib/project-source.ts` instead, which is what
keeps the server's types — and Bun's — out of the rest of the app.

495 tests in four lanes, all green: `bun test` (shared, 205), `bun test` (server, 69),
`bun run test` (app logic, 156) and `bun run test:browser` (65) in `prompt-atlas/app`; or
`bun run test` and `bun run check` from the root, which run all of them.

## Next: persistence

The order matters; each step is what makes the next one testable. The API is six
endpoints and the reasoning behind each is in `prompt-atlas/docs/persistence.md` (§8).

**Corrected 2026-10-03.** The list used to put `POST /assets` at 5 and `open` at 7, which
cannot work: a write has to know *which* project, and that is the token `open` hands out.
The alternative — a `root` in the request body — is an endpoint that writes to any path a
caller names, which is exactly what the token exists to prevent. So the registry and its token
now come before the route that needs them: what was step 5 became two steps, and everything
after it moved down by one.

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
- [x] **5. The record's shape, and the write** — done in `8d19b10`. `AtlasProjectRecord` with
      its nodes, edges and viewport in `shared/src/atlas/project.ts`, and `parseRecord` in
      `server/src/project.ts`, which reads one back and refuses three ways:
      `NOT_A_PROJECT`, `VERSION_TOO_NEW` — checked *before* the fields, so a file from a later
      version is not reported as damaged — and `MALFORMED` with the offending field named,
      since the file being read may be one someone edited by hand. `assets` is
      `AtlasAsset[]`: that type was already written to be the only per-image shape a project
      file stores. And `writeAsset` in `server/src/asset.ts`: the re-hash and its refusal,
      the basename, the temp file and the rename, with size and mtime read back afterwards.
      Each check is mapped to one test by mutation.
      **No route** — that is step 7, and it needs step 6. The three refusal codes were in the
      design's behaviour but not in its error table; the table now has them.
- [x] **6. The open-project registry, and its token** — done in `8ebe5cd`. `token → {root,
      file}` in `server/src/sessions.ts`: the answer to "which project" that a write can act on
      without ever taking a path from a caller. Resolved, so one folder cannot be spelled two
      ways and hide an `alreadyOpen`. Holds nothing else on purpose — not the record, not its
      `savedAt`: the tab sends the record to `save`, and the disk check re-reads the file, so a
      remembered copy would be a second source of truth. Two tabs on one project get two tokens.
      Testable on its own, before `open` exists to fill it. The route that gives a token back is
      `POST /project/close` — idempotent, and never an error, because the caller is a page on its
      way out which may already have sent it. That makes six endpoints, and the design now says
      six.
- [x] **7. `POST /assets`** — `{token, files: [{name, hash, bytes}]}` with the bytes base64, and
      one answer per asset matched back by hash, so one bad image cannot discard the rest of a
      batch. Taking JSON and nothing else is the decision here rather than a detail: a form-data
      upload is a CORS "simple request", so refusing it is the only chance to say no, and a JSON
      body makes the browser ask a preflight that nothing answers. Both halves are now asserted,
      which closes the oldest known gap below. The size cap is per image and refuses before the
      write, and writing registers the bytes as servable — without which a save would break the
      inspector until the project was reopened.
- [x] **8. `POST /project/save`** — `{token, record, savedAt, collect?, removeAssets?}` →
      `{record, collected, removed}`, written atomically through the same temp-file-and-rename a
      written image gets. The record goes through `parseRecord` here too — a request body is no
      more trustworthy than a file — and **the token, not the record, decides where it lands**:
      the root the tab sent is overwritten, so the reply carries the truth. `savedAt` is stamped
      by the server and compared for *equality* against the file on disk; any difference is a file
      this tab did not open, and a file that will not parse counts as one, because it is not what
      the tab expects either. A project with no file yet is not a conflict — a first save needs no
      baseline — which is also the half of "how a new project is created" that already works.

      The order inside a save is deliberate: everything refusable is refused before anything is
      written, the JSON is written **before** the deletions (a file the record no longer names is
      only untidy, while a file still named by the record cannot be recovered), and collect runs
      before the JSON because the JSON is what records where the copies went. A removal list is
      bounded to `assets/` — the trailing separator matters, or `assets-old` would pass — and a
      path the record still references is never deleted: the app's list comes from its diff of
      *unreferenced* files, so a path in both means the two disagree, and deleting a live asset is
      the one mistake here that cannot be undone. Collecting copies through `writeAsset`, so a
      linked file that changed since it was read stays linked rather than being collected under a
      hash it no longer has.
- [x] **9. `POST /project/open`** — `{path}` → `{token, record, assets, files, alreadyOpen}`, with
      every asset read, hashed and parsed, so verification falls out of work that had to happen
      anyway. Each asset comes back `unchanged`, `changed` or `missing`, and none of the three
      fails the open: the node still belongs on the canvas with a placeholder cover. Three shapes
      of path — a project file, the folder holding one, or a folder that does not exist yet, the
      last being a new project, which registers a session and touches no disk. `ROOT_MISSING` is
      kept for the case it was written for: a file whose recorded folder has gone. A changed
      asset is registered under **its own** hash, because nothing lives under the recorded one any
      more, which is why the app must take a cover URL from the digest it was sent.

      Verified by mutation, each check mapped to one test. One of them needed the *test* fixing
      first: two tests sharing a fixture would have let the registry entry from the first satisfy
      the second, so the servability check would pass for the wrong reason. The fixture is chosen
      per test now — a reminder that a module-level table outlives a test and can make a passing
      assertion mean nothing.
- [x] **10. The app saves and opens, by path** — the first caller of any of these routes, and now
      the one there is. Save builds the record from the canvas — the nodes, the edges, and where the
      viewport is looking, which is why the session takes a record rather than making one — uploads
      every asset that has no `path` yet, one request each, then writes with the `savedAt` it last
      saw. Open takes a path and rebuilds the canvas from the record rather than regrouping the
      images, and the record's viewport comes back with it, because where to look was written down.

      Three entries in the header and **one field** between them, because a relative path is a name
      under the projects root and an absolute one is a path: New and Open are the same call, and
      they differ only in what the field means to the person typing into it. Opening over a canvas
      that has something on it asks first — and opens *before* it clears, so a path typed wrong
      costs nothing.

      Three things the design had not decided, and this step did. A project with no file yet is
      created by `open`: the folder is registered and nothing is written, so the first save is what
      makes it. A save refused because the file changed is answered by **overwrite** (`force` on the
      next request, set only from the row the refusal produced) or by **reload** (`open` on the same
      path, which is why the session keeps it) — both buttons on the refusal's own row, because the
      tab cannot tell another tab's save from a text editor from its own timed-out save that landed.
      And a budget per call, below the server's idle timeout, with a **Stop** button that spends it
      early.

      Verified in two lanes. The logic lane covers the session against a scripted source, including
      the one abort that has to cross a real socket; the browser lane presses the buttons, because a
      button wired to the wrong branch passes every typecheck. `AtlasIssue` grew `asset-missing` and
      `asset-changed` on the way, both carrying a path rather than a sentence.
- [x] **11. The housekeeping panel** — done in `fc69bd9` (the diff), `d7bd7a2` (the two arguments
      reaching the route) and `85c47e2` (the panel). The live four-way diff, built from the listing
      `open` returns plus the record the canvas currently describes: nothing is fetched, and nothing
      is refreshed, so clearing the canvas puts the files it referred to into the orphan list at
      once. `collect` and the ticked paths are arguments to the next save rather than actions of
      their own, which is what the line above its lists says.

      Two things it needed that were not there: the save's reply was carrying `collected` and
      `removed` and the app was discarding them (they are what keeps the listing straight after a
      save), and the four questions had to be a pure function before they could be tested — the
      panel is a rendering of `lib/housekeeping.ts` and holds no rules of its own.

      One defect came out of the fixture this needed: the card's badge list was keyed by the issue
      code, and a batch with two files missing has two of the same code, so Svelte threw
      `each_key_duplicate` and took the canvas with it — fixed in `164698a`. A project with two of
      its images deleted was unopenable, and nothing had a fixture that said so.
- [x] **12. Recents, and "save elsewhere"** — done in `bd3cea5` (the list) and `3df5762` (the way out
      of `ROOT_MISSING`). The recents are a `localStorage` key in the app, as the design says, and
      what is stored is the **path that worked** rather than the record's `root`: `open` takes a path,
      and a folder is not always enough of one — a project file may be named anything, and a folder
      with no project in it is how a *new* project starts. Capped at eight, keyed by path, read back
      as input rather than trusted.

      "Save elsewhere" turned out to be a thing to *say* rather than to build. The server is what tells
      a name from a path, so the app has one field and it takes either; a second action would only be a
      way for the app to say where a name lands, which it deliberately does not know. What the field
      does now say, when it is asking for a new project, is which one it is.

      `ROOT_MISSING` got its way out from the server's own rule rather than a new one: a folder someone
      *points at* decides where a project lives, so the offer is the folder the file is in — and it is
      **absent** for a bare name, because the folder a name is in is the projects root, which the app
      cannot spell. A guessed offer would open, or start, a project the user never mentioned.

## Next: looking at the images

Designed in `prompt-atlas/docs/comparison.md`, in three steps, smallest first. This is what comes after
the persistence mainline: the atlas can be saved and reopened, and the next thing it could not do was
let you *look* at what it saved.

- [x] **1. A real placeholder** — done in `c9fda73` (the state) and `e8bc339` (the rendering). An image
      nobody can fetch shows a surface and a glyph, filling the same box a picture would, in the card
      and the sidebar's filmstrip both. It was a prerequisite because the window below it is big enough
      that the browser's broken-image icon stops being survivable.
- [x] **2. The sidebar's own image, bigger** — done in `971c7bb` (the image and the two keys),
      `a8d007e` (the index, remembered per node) and `c3309d3` (the box the panel had nothing to stop
      shrinking — found on a real project, and the reason this step's picture was invisible on any node
      with parameters beside it). The active image sits above the filmstrip at the
      panel's content width — 316 px measured, in a square box that is the same box for every image in
      the batch — `contain` rather than `cover`, with `←`/`→` on the focused picture. The two keyboard
      findings from this step are in §5 of the design, because the window needs both.
- [x] **3. The comparison window** — done in `6e006a4` (the arithmetic), `a25b168` (the window and
      the way in) and `94e576f` (the assertions). Two equal halves, an image column on each outer edge,
      the diff and the edge's note between them, independent zoom with its three honesty patches, and
      every gesture owned. The six assertions it needed are in the browser lane, and they found two
      things reading the CSS had not: a long batch was being **squashed** rather than scrolled, and the
      window — `fixed; inset: 0` — was following the lane's 414px viewport down to a 7px picture.

All three are done. What this document leaves behind is the decision it deliberately did not take:
**pinning a cover** — which image represents a node on the canvas. It changes the project file, so it
gets its own step and its own reasoning (§9), and it is the only thing left here that is *missing*
rather than *waiting for a symptom*. **Designed 2026-10-03 in `prompt-atlas/docs/covers.md`** — one optional field holding an asset hash, no
version bump, four identity sites that have to agree, and the fifth door (the server's record reader)
that drops a field it has never heard of — and **built 2026-10-03** in `15bca6c` (the record can hold a
pin) and `2db5261` (the four sites and the control). Nothing that was *missing* is left; what remains in
this file is waiting for a symptom or waiting for a decision.

## Running the toolbox

Decided 2026-10-03, and not part of the mainline below because it is not persistence: in
production **every tool runs from the workspace root, in one process**. That is cheap because every
backend is Elysia — a root server imports each tool's prefix-free `routes`, mounts them all, and
serves one segment per tool from one port. Nothing in a tool changes to be composed, because a
tool's segment comes from its own `NAMESPACE` and its app's client already points at it.

What is **not** decided is what is served at `/`: where each tool's built front end is found from
(today nothing is served at all — development goes through Vite's dev server and the `/api` proxy),
how a tool's asset paths line up with the segment it is served under, and what the root URL is once
several tools share a port. And **testing never composes**: each tool keeps its own way to start, and
no lane boots a neighbour, because a test that needed the others running would be a test of the
toolbox rather than of the tool. The reasoning is in `docs/api-wiring.md`, which is where the next
tool's author will look.

**The root is production only** (decided 2026-10-03): no `dev` script at the workspace root, and
development stays two terminals — `bun run dev` in a tool's `app/` and in its `server/`. A convenience
that becomes the thing people actually run is how a dev server ends up in front of a real project.

Merging the backends, meanwhile, is already paid for: prefix-free `routes` plus a per-tool `server`
means the composer is `new Elysia().use(atlas.server).use(comic.server)`, and neither the tools nor
their clients change. The one thing the composer owns is the idle timeout, which is per process.

**Not due yet.** With one tool there is nothing to compose, so this is waiting for the second one —
the comic editor, whose projects save much as these do. That is also what makes it impossible to put
off at that point: a second tool needs somewhere to be mounted and a URL to be reached at. Until then
the cost of not having a composer is zero, and the cost of guessing at one is a design written against
a single example. One question comes with it, and only the second implementation answers it: whether
its save/open is shared with this one or written again.

## Known, and waiting for the problem

Found while writing `docs/api-wiring.md`, which carries the reasoning. The two left open are **not a
backlog**: neither can produce a wrong result today, so neither is worth doing before something asks
for it. Each says what would ask. The rest of this section is the record of the ones that did.

What makes waiting safe is worth stating, because it is not a feeling about the code: **no open item can
corrupt anything**. The ones that can fail, fail loudly — a type error at a call site, a build that
will not resolve — and the ones that cannot fail are conveniences that are simply missing: a scan
warning nobody has wanted (§12 of the design), and a composer for a tool that does not exist (the
section above). Everything that was ever a data-loss risk is built and tested, which is where the
design's attention went.

- [x] **The property that keeps a foreign page out of the API is accidental — and now tested.**
      Two things hold it: nothing answers a CORS preflight, and a non-JSON body is refused before
      a handler runs. Closed 2026-10-03, when `POST /assets` landed and became the first endpoint
      that changes files on disk: `server/tests/upload.test.ts` asserts both halves, and the
      preflight one fails the moment an `OPTIONS` route answers permissively. Both are still one
      line away from being removed — `@elysiajs/cors`, or a route that takes form data — so what
      stands in the way is the tests, not the design.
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

      **Brought forward by** taking the app out of this workspace, or moving it to a TypeScript that
      `svelte-check` accepts. It should arrive as a build that will not resolve a type rather than as
      anything quiet — but that is a prediction, and the measurement this entry has always asked for is
      what the failure actually looks like from the outside.
- [ ] **The error surface is not exhaustive.** Eden types the statuses the server *declares*;
      an undeclared 500 falls back to `EdenFetchError<number, unknown>`, so `.value` is
      `unknown` and a caller has to narrow it. There is no shared place to do that narrowing
      yet, and none is needed until there are more callers.

      **Brought forward by** a second caller that has to narrow an undeclared status — the first one
      being `api/project.ts`, which already does it in one place for everything it calls. The work
      is only worth doing when there are enough callers for a shared narrowing to have a shape.
- [ ] **Four accessibility warnings, on two surfaces.** `svelte-check` reports the same pair for the
      sidebar's picture (`NodeDetails.svelte`) and for each half of the comparison window
      (`CompareWindow.svelte`): `noninteractive element cannot have nonnegative tabIndex value`, and
      "a `<div>` with a pointer or keydown handler must have an ARIA role". Both are focusable `div`s
      that own a gesture, which is exactly what a role is for — and *which* role is the real question,
      because none of the candidates fits: `application` is heavy, `img` is wrong for something you
      pan and zoom. So the warnings are the symptom of an unanswerable question, not of an oversight,
      and they do not fail anything today.

      **Brought forward by** a screen-reader user meeting a surface with no name for what it is, or by
      making warnings fail the build — one line in `app/package.json`, and it is what would turn this
      note into a decision.
- [x] **The server's idle timeout was the wrong number — raised, and measured.** Elysia's Bun
      adapter defaults to 30 s, and the design's own worst case (a 5000-file scan at 10.6 ms/image)
      is about 53 s. Measured with a throwaway probe: a handler that slept 45 s was cut off at
      **32.7 s**, and the caller saw a **503** — indistinguishable from a refused connection, so the
      app would have said "the backend is not running" about a server that was running fine.
      `IDLE_TIMEOUT` is exported from `app.ts` (120 s) and passed to the tool's own `listen`, so a
      composer of several tools can read each one's; measured after the fix, the same handler answers
      in 46.2 s. The reasoning is in `docs/api-wiring.md`.
- [x] **The client had no deadline and no way to stop.** Built 2026-10-03, once the server was
      willing to wait. `app/src/lib/deadline.ts` holds the budgets, all below the server's ceiling:
      110 s for `open` and `save`, 60 s for one upload. One `Deadline` per operation combines the
      user's stop with the timer, so both end the call the same way and `ended()` is what tells the
      two apart — the row afterwards says 已停止 or 等得太久, never "the backend is not running".
      Retry safety is per route as decided: `scan` and `open` change nothing, `upload` is idempotent,
      and a `save` that timed out may have landed.

      One part of the decision changed while building it. The plan said a conflict that arrives
      after a timeout "must be answered by re-opening to re-read, never by overwriting" — but a save
      that timed out and landed leaves a stale baseline, and the file that comes back is the tab's
      *own* work. Reload would throw away everything done since the timeout; overwrite is what keeps
      it. The tab cannot tell the two cases apart, so the row offers both, and reload is listed
      first because it asks a question before it replaces anything.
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

Two documents hold them, and both are short.

`prompt-atlas/docs/persistence.md` §12 is down to one item: the size or count that makes a scan warn.
Everything else that design promised is built — including "save elsewhere", which turned out to be a
sentence in the field rather than a second action, and `ROOT_MISSING`'s way out, which is the folder
the file is in.

`prompt-atlas/docs/comparison.md` §10 has three, all about the window and none of them urgent: which
edge's note to show when several edges join the same pair of nodes, the absence of a focus trap (what
makes that safe is written beside it, and it is `Esc` plus the canvas's disabled delete keys), and true
optical equality — one screen pixel per source pixel — which is not a problem this feature has and is a
larger decision about what "the same size" even means.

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
- **A flex column squeezes its items, and an `aspect-ratio` box has no minimum.** Every other item
  stops shrinking at the height of its own text; a box whose height comes from its width can be
  squashed to nothing. It has happened twice: the comparison window's thumbnail column, and the node
  panel's picture, which came out **2px** high on a node with a real Forge parameter set and full size
  on a node with none — which is why it was reported as a picture that appears only when a file cannot
  be read. The fix in both places is `flex: 0 0 auto`.
- **`params.sampling` can be absent, whatever this project's type says.** `@enslo/sd-metadata`
  declares it optional and its ComfyUI parser returns `undefined` for a workflow it cannot name a
  sampler in, while our `GenerationParams` requires it. `parse.ts` fills it in on the way in from a
  file and `light-metadata.ts` at the digest door, and `flattenParams` dereferences it optionally —
  because the throw lands inside a component's *render*, which takes the whole panel with it.
