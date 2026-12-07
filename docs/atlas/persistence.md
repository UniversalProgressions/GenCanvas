# Prompt Atlas — persistence

How a project is saved, opened, and kept consistent with the files on disk.
Agreed 2026-10-02. **Superseded in part — see the note at §0.** Nothing in the app talked to the
backend yet when this was written; asset identity is the one part built so far
(`shared/src/atlas/hash.ts`).

The backend is `prompt-atlas-server`. It is needed because a page cannot read or
write arbitrary paths on disk: a dropped file carries no path at all (see
"Dropped files carry no path"), and a project file references images that live
wherever they live.

## 0. Two doors, one format

> **2026-10-03 — the transport this document describes is gone; the format is not.** It was written
> for a tool with a backend — including the paragraph above, which names the package — and several
> sections are about how bytes *travelled*: §0's two doors, §5's directory import, §6's token, §8's
> routes, §10's sessions. All of that was replaced by `local-files.md`: the tool is a pure front end
> using the File System Access API, `prompt-atlas-server` has been deleted, and **nothing in those
> sections describes the code any more**. They are kept rather than rewritten, because a document
> that quietly edits its own starting point is worse than one that dates it.
>
> What still stands is everything about what a file **is**: §1's folder layout, §2's asset identity,
> §3's JSON shape, §4's grouping and §9's line between stored and derived. Those were never about a
> transport. So where the two documents disagree about the format, this one is right; where they
> disagree about how a byte reaches the disk, `local-files.md` is.
>
> **2026-12-05 — a server is back, the database is SQLite, and the format is now the import/export
> and API shape.** The user reversed the no-backend decision, merged Prompt Atlas and Manga Editor
> into GenCanvas, and chose SQLite with a fully relational Atlas. The Atlas graph lives in
> `atlas_nodes`/`atlas_node_images`/`atlas_edges`; a project row carries the name, viewport,
> revision and timestamps; images live in a content-addressed store (`central-storage.md`,
> `../../docs/platform/structure.md`). The JSON described here is still what an Atlas project *is* —
> `parseRecord` is still the door — but the database no longer stores it: the API assembles it from
> rows on open/export, and parses it on import/save. `root` is documentation (the project name) and
> never a path, `savedAt` is the server's clock, and `assets[].path` is omitted from the API and
> written as `assets/<storedName>` only on export. Node style annotations do not enter this format:
> they travel beside it in `annotations.json`, so the Atlas version stays 1 (`style-annotations.md`
> §8). The transport/API sections below remain historical; the mapping from this format to the
> tables is `central-storage.md` §8.

The way images arrive decides how they can be saved, and that pairing is the
whole design. There is no "crippled" path.

| Door | What it gives us | Pairs with |
| --- | --- | --- |
| **Drag images in** | Bytes, no location | **Collecting save** — bytes must be written somewhere to become durable, and that somewhere is the project's asset folder |
| **Import a directory** | Locations (the server reads them) | **Linked save** — files stay where they are, recorded by absolute path |

Both doors produce the same JSON. "Linked" and "collected" are not two formats:
they are the state of each asset's `path`, decided asset by asset. A project can
hold both at once, and "save and collect everything" is the action that moves the
outside ones in.

### Dropped files carry no path

Measured rather than assumed. In Chromium, `File.prototype` exposes exactly
`name`, `lastModified`, `lastModifiedDate` and `webkitRelativePath` — there is no
`path`. `FileSystemFileHandle` offers `createWritable`, `getFile` and `move`, and
no `resolve`; the *directory* handle has one, but it resolves within the picked
directory, not against the file system. Page content gets no path even inside an
Electron shell.

Browsers removed it deliberately: a real path leaks the user's account name and
directory layout, and the `C:\fakepath\` in an `<input type=file>` value is the
relic of that decision. So the *locations* in a project can only ever come from
the backend — which is why there are two doors at all.

## 1. Project folder layout

```
~/atlas-projects/myproj/           ← root (absolute; written into the JSON)
├── myproj.atlas.json
└── assets/                        ← collected images live only here
    ├── render-0001-71c480df.png
    └── render-0002-93d6ae2f.png
```

`assets/` is not cosmetic. It is the **safety boundary** for pruning: only files
inside it are ever candidates for deletion. Without it, "find unreferenced images
in the project folder" would offer to delete whatever else happens to sit next to
the JSON — a user's own renders, if the project was opened beside an output
folder.

Default projects root is `~/atlas-projects/`, configurable. Saving a new project
asks for a **name**, not a path; "save elsewhere" is a separate action.

**Amended 2026-10-03, by building it.** There is one field, and "elsewhere" is the same action with
an absolute path in it — because the distinction is the *server's*, not the app's: a relative path is
a name under the projects root, and an absolute one is taken as written. A second field, or a second
entry to reach it, would only be a way for the app to say where a name lands, which it deliberately
does not know. What the field *does* say, when it is the one asking for a new project, is that a plain
name goes where the server keeps projects. That sentence is the whole of "save elsewhere" as a
feature.

Something has to turn that name into a path, and it is the **server**: a relative `path` in
`open` is read as a name under the projects root, and that root is what *configurable* means in
practice — `ATLAS_PROJECTS_ROOT` in its environment. The app cannot do it, because it has no idea
what the server's home directory is and an endpoint that existed only to hand out a path would be
one more thing to keep in step. Read per call rather than once at startup, so a server can be
pointed elsewhere without a restart.

## 2. Asset identity

- **SHA-256**, hex (64 characters), computed by **whichever side holds the
  bytes**: the browser for a drop, the server for a file it reads from disk.
- It is the asset's identity, the key in the JSON's `assets` table, and the
  distinguishing part of the filename on disk.
- On-disk name: `<original-name>-<first 8 hex>.<ext>` → `render-0001-71c480df.png`.
  Readable, and unique unless two different files share both a name and a hash
  prefix; the full hash lives in the JSON either way.
- Implemented: `shared/src/atlas/hash.ts`, and `AtlasAsset` in `shared/src/atlas/types.ts`.
  The browser's own handles on an image — its object URL, and the `File` it came from
  while the bytes have no home on disk — live in the app (`canvas/assets.ts`), keyed by
  image id, so the shared model holds nothing that cannot be written to a project file.

**One algorithm, wherever the bytes are.** Ingest used to hash in the browser with a
hand-rolled FNV-1a + djb2 pair while the server was to use something else. That is
not merely inelegant — it quietly breaks deduplication across sessions, because a
file already inside a saved project cannot be recognised when it is dropped again:
the two sides compute different strings for it.

SHA-256 removes the split by being natively available on both sides, so a single
implementation in `shared` runs everywhere and the values agree by construction:

| | 1.4 MB (one render) |
| --- | --- |
| Browser, `crypto.subtle` | 1.05 ms |
| Bun, `crypto.subtle` | 0.855 ms |
| Bun, `Bun.CryptoHasher` | 0.720 ms |
| `sha256sum` (external) | agrees with all three |

Verified on a known vector: all four produce
`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` for `abc`.

Speed never decided this — under 1 ms against 5.5 ms of parsing. Note that
SHA-512 and SHA-384 are *slower* here (3.3 ms and 2.5 ms) despite being designed
around 64-bit words: what decides is hardware acceleration, not word size. This CPU
advertises `sha_ni`, and the Intel SHA extensions cover SHA-1 and SHA-256 only.
BLAKE3 would be faster and is not in Web Crypto at all (`NotSupportedError`), so it
would mean a WASM dependency on the browser side — paying a dependency to save time
nobody can perceive.

Two consequences worth having: SHA-256 is a real content-addressing identity, so
treating two files with the same hash as the same file is sound even for files from
somewhere untrusted; and every value can be checked with a standard tool.

**One cost.** `crypto.subtle` exists only in a secure context (https, or localhost).
The app runs on localhost, so this holds; serving it over plain http to another
machine would make ingest fail outright, and the error message says exactly that.
The fallback, if it is ever needed, is a JS SHA-256 in the browser — the same values
again.

## 3. The JSON file

Readable on purpose: two-space indent, so it can be read, hand-edited, and
diffed. Written atomically (temp file + rename), so a crash mid-save cannot
corrupt a project.

```jsonc
{
  "format": "prompt-atlas",   // so an unrelated JSON is refused, not half-read
  "version": 1,               // format version, for migrations
  "root": "/home/apboi/atlas-projects/myproj",  // absolute: the base for relative paths
  "name": "myproj",
  "savedAt": "2026-10-02T09:00:00.000Z",

  "assets": [                 // every referenced image, once, keyed by hash
    {
      "hash": "71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73",
      "path": "assets/render-0001-71c480df.png",  // relative → inside root; absolute → outside
      "name": "render-0001.png",                  // original filename, for display
      "size": 1431817,
      "mtime": 1759300000000                      // change detector only, never identity
    }
  ],

  "nodes": [
    {
      "id": "n_1",
      "x": 120,
      "y": 40,
      "note": "started here",                    // optional
      "pivot": true,                             // optional
      "images": [
        "71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73"
      ],                                          // the batch, frozen
      "cover": "71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73"
                                                  // optional: which image stands for this node
                                                  // (covers.md). Absent means the first.
    }
  ],

  "edges": [
    { "id": "e_1", "source": "n_1", "target": "n_2", "note": "changed the lora" }
  ],

  "viewport": { "x": 0, "y": 0, "zoom": 1 }
}
```

`root` is stored even for a collected project, where it might look redundant. It
is not: a `*.atlas.json` dragged into the window arrives as bytes with no path of
its own, so the file has to say what its relative paths are relative to. It also
makes "moved folder" detectable instead of silently breaking every reference.

`nodes[].images` freezes the grouping. A batch is derivable from parameters
(images sharing everything but the seed), but re-deriving it on every open would
let a parser improvement silently reshape a journal that was written months ago.
The journal is a record, not a derived view.

**When `version` changes.** Written down here for the first time on 2026-10-03 — while designing the
cover pin (`covers.md`), which is the first change to the format since there was a format, and there was
no rule to follow. The code already behaved this way; it had simply never been said.

| The change | Version | What an older build does with it |
| --- | --- | --- |
| An **optional** field it has never heard of, whose absence leaves the file meaning exactly what it meant | no bump | ignores it and reads everything else — the record loses that one thing, not a node |
| A change to what an **existing** field means, or a field the file cannot be read without | bump | refuses the whole file by name (`VERSION_TOO_NEW`) instead of guessing |

The line is "what the file *means*", not "how large the change is", and the cost of getting it wrong is
what decides it: a needless bump means somebody with two machines cannot open their own journal on the
older one at all, while a dropped optional field degrades to a feature that is not there. Both halves are
what the reader in `server/src/project.ts` already does — a newer `version` is refused *before* the fields
are parsed, and unknown keys are ignored rather than refused, because a journal that half-understands
itself is how a journal loses a node.

**Not stored:** parameters, prompts, software, seeds, prompt tags, issues — all
re-derived by parsing on open. The upside is that parameters can never drift from
the files on disk.

`mtime` is recorded as observed **after** the file was written, not as read from
the source. Collecting copies a file, and a copy has a new mtime; recording the
source's would make every collected asset look changed the moment it was
collected.

## 4. Door A — dropping images in

| # | Who | Step |
| --- | --- | --- |
| 1 | Browser | Drop → `File` bytes |
| 2 | Browser | Hash (SHA-256) + parse → **nodes appear immediately**; no server needed, works offline |
| 3 | Browser | On save: `POST /assets` with the bytes of every asset that has no home on disk yet |
| 4 | Server | Write `assets/<name>-<hash8>.<ext>`, recompute the hash, and refuse a mismatch → `relativePath` |
| 5 | Server | Write the JSON atomically |

The hash the browser computed is the one that reaches the JSON. The server's
recomputation is a check on the bytes that arrived — corruption in transit, or a bug
— not a second identity.

Uploads happen **at save**, not at drop. Adding images therefore does not depend
on the backend being up; the cost is that the first save waits for the bytes.

## 5. Door B — importing a directory

| # | Who | Step |
| --- | --- | --- |
| 1 | User | Give the server a directory path (default directory / recent / typed; an in-app directory browser can come later) |
| 2 | Server | List image files **recursively**, skipping hidden directories; warn before continuing past a size/count threshold |
| 3 | Server | Per file: read → SHA-256 → parse → digest `{absolutePath, size, mtime, hash, params, issues}` |
| 4 | Browser | Build nodes from the digests; covers via `<img src="/asset/<hash>">`, lazily |
| 5 | Server | On save, write the JSON with **absolute** paths; the files stay put |

This is the shape of "my renders are in the ComfyUI output folder and I do not
want a second copy". The user pays one path, once — not per open.

## 6. Opening a project

Entries: drag the `*.atlas.json` in; pick from the server's recent list; later,
pick from an in-app directory browser.

Server steps:

1. Validate `format` / `version`, using the same reader `save` puts the record it is sent
   through (`server/src/project.ts`) — a file and a request body are both untrusted shapes
   of the same kind, and one reader is what keeps them from drifting apart.
2. Resolve `root`. If it is gone → "this project's folder is missing", offering to
   point at its new location. A path that names nothing at all is **not** that case: it is a
   project with no file yet, which is where §1's "save asks for a name" begins. Opening one
   registers a session and touches no disk, so the first `save` is what creates the folder.
3. Resolve each asset: relative → joined onto `root`; absolute → as-is.
4. **Read + hash + parse** every asset. Parameters are not in the JSON, so the
   file has to be read anyway, and hashing is a by-product at 0.72 ms/image.
   Three outcomes:
   - **missing** → placeholder cover + issue badge; the node still appears;
   - **changed** (hash ≠ recorded) → parse the new file, badge it as changed;
   - **unchanged** → normal.

   An asset the record gives **no `path`** is `missing` too. It is an image that was dropped and
   never uploaded, and to the app it is the same situation as a file that has gone: no bytes to
   show, and something to offer the user. A **changed** asset's bytes are served under *its own*
   hash rather than the one the record carries — nothing lives under the recorded hash any more —
   which is why the app takes a cover URL from the digest it was sent and not from the record.
5. Rebuild nodes from the frozen `nodes[].images`; do not regroup.
6. Return the graph + digests; the browser renders and covers stream in lazily.

A missing or changed file **never blocks opening a project**. A byte-level
verification pass is therefore not a separate feature — it falls out of opening.
The manual "verify" action remains for checking without re-parsing (and would
become the cheap path if opening ever goes lazy).

During a session the server keeps a `hash → absolute path` table, so asset URLs
carry only a hash. Paths never appear in URLs, and collected and linked assets are
addressed identically.

The table is **not** scoped to a project, and does not need to be: two paths under
the same hash hold identical bytes by definition, so it makes no difference which one
serves a request. That is why `GET /asset/<hash>` needs no project token — which is
what lets a plain `<img src>` use it.

### One project, several tabs

The server holds the open projects, keyed by a **token** it returns from `open`; each
tab keeps its token in memory. So two tabs can work on two different projects without
addressing each other's files. Without that, a second tab's `open` would silently
repoint the first tab at another project, and every later call in that tab — covers,
saves, removals — would act on the wrong one.

The same project in two tabs is not prevented, it is *surfaced*, in two layers:

- **At open**: if the root is already open, `open` still succeeds and reports
  `alreadyOpen`, so the tab can say so. A hard lock would be worse than the problem it
  solves: a crash leaves a stale session behind, and locking a user out of their own
  file is not acceptable.

  One consequence of how a reload works: reloading is `open` again while this tab's own
  session is still registered, so `alreadyOpen` comes back true for a tab that has just
  replaced itself. The other order — give the old token back before opening — would trade
  that false warning for a real loss: a reload that failed would have closed the token the
  tab still needs in order to save. So the new token is taken first, and the old one is
  given back only after the call succeeds.
- **At save**: `open` also returns the file's `savedAt`, and `save` sends it back. If
  the file on disk is newer, the save is refused with `PROJECT_CHANGED_ON_DISK` and the
  UI offers overwrite or reload. This is the layer that prevents lost work, and it also
  catches edits made outside the app — a text editor, or a sync client.

  The tab cannot tell which of three things happened — another tab saved, someone edited the
  file by hand, or this tab's own save timed out and landed after all — so it does not guess.
  The refusal arrives as a row carrying both answers: **overwrite**, which is `force: true` on
  the next save, and **reload**, which is `open` on the same path again. `force` rather than
  re-sending whatever `savedAt` the file has now: this tab has never read that version, and
  claiming it had would be a lie about the one thing the comparison is for. Reload is listed
  first because it is the one that cannot lose anything by accident — it goes through the same
  confirmation an ordinary open does, while an overwrite writes immediately.

  The comparison is *equality*, not order: any file whose `savedAt` differs from the one the tab
  sent is a file that tab did not open. A file that cannot be read at all counts as changed for
  the same reason — it is not what the tab expects, and "overwrite or reload" is still the right
  pair of choices. A project with no file yet is not a conflict, because there is nothing to lose
  by writing it, so a first save needs no baseline.

  The new `savedAt` is stamped by the server, not sent by the tab: the tab sends the value it
  last saw, and the server is the side that compares it next time. The reply carries the record as
  written, so a tab always ends a save holding the truth.
request fired while a page is going away is one the browser may drop. What a lost release costs
is the warning above, which is why the warning is only a warning — and why sending it is worth
doing at all: a token lives only in the tab that asked for it, so without this **every reload
would orphan a session**, and an `alreadyOpen` warning that is usually about a tab that no longer
exists is one users learn to ignore.

## 7. Asset housekeeping, in the app

Four questions about a project's images, all answerable from data the app already has,
and all of them live rather than refreshed when a project is opened:

| Question | Answer |
| --- | --- |
| Which assets still need writing to disk? | Those with **no `path`**. `path` is assigned by the server when it writes a file, so its presence *is* proof of a home on disk |
| Which assets sit outside the project folder? | Those whose `path` is absolute — the collect candidates |
| Which files in `assets/` does nothing reference? | `open` returns a **listing** of `assets/` (path, size, mtime — stat only, no reads); the app subtracts the record's relative paths and its own in-memory ones |
| Which assets' files have gone? | Recorded paths that are missing from that same listing |

Having the listing in the app, rather than only a report computed at open, is what makes
this a diff the user can watch: deleting a node puts its images into the orphan list
immediately, and a fresh drop appears in the to-upload list immediately.

**Orphans are judged by path, not by hash.** By hash, a file renamed by hand would
neither appear as an orphan nor repair the record: the record's reference would report
the asset *missing* while the file sat right there, and the user would be shown half of
the problem. By path both halves appear, and can be matched up. It is also cheaper — a
listing needs no reads at all.

**Removal is a list, not a flag.** `save` takes `removeAssets: string[]`: the exact
paths the UI showed and the user confirmed, with the server refusing anything outside
`root/assets/`. A `prune: true` flag would leave the server to infer what was meant;
a list can be checked, logged, and explained.

A second thing bounds a removal, and it is not the list's doing: a path the record being written
still **references** is not deleted either. The list comes from the app's diff of *unreferenced*
files, so a path in both means the app and the record disagree — and deleting a live asset is the
one mistake a save can make that cannot be undone. Nothing is reported for it, because nothing
happened.

**Collecting is a flag.** `save { collect: true }` copies every absolute-path asset to
`assets/<name>-<hash8>.<ext>` and rewrites the path to relative. Not one byte crosses
the wire: the files are already on disk, so the server copies them itself. A hash
already present in `assets/` is reused rather than copied again.

**Built** 2026-10-03. `app/src/lib/housekeeping.ts` is the whole of it — a pure diff of a record
against a listing — and the panel is a rendering of its four answers, opened by `Tidy…` in the header.
The two decisions the panel carries reach the route as `collect` and `removeAssets`, and neither
touches the disk at the moment it is made, which is what the line above its lists says.

The diff is *derived* rather than refreshed, and that is the point of having the listing in the app:
clearing the canvas puts the files it referred to into the orphan list immediately, with no call and
no save. The session keeps the listing live by bringing it forward after each save — the paths it
deleted leave, the ones it wrote join — because otherwise a save would make its own new paths look
absent from the folder, and the panel would offer to delete a file it had just written.

One clause in the table above needed a decision. "The app subtracts the record's relative paths and
its own in-memory ones": the subtraction is the record's paths alone. A file in `assets/` whose name
matches an image the browser is holding *is* the file the next upload will land on, but recognising
it would mean the app knowing the server's naming rule, so such a file can appear as an orphan until
the save. It cannot be deleted by mistake, and the rule that stops it is not the app's: a removal
never deletes a path the record being written still refers to, and by then the record refers to that
one.

## 8. The API

Six endpoints, each of which does one of the four things only the backend can do: read
bytes from disk, write bytes or JSON, list a directory, delete a file. Anything that
does not reduce to one of those is not an endpoint — it is either folded into one that
does, or moved into the browser. `close` is the one exception, and earns its place the other
way round: it is the counterpart of `open`, which is itself half bookkeeping, and a token that
could be taken but never given back would be a leak inside a route that already exists.

| Endpoint | What it is |
| --- | --- |
| `POST /project/open` | `{path}` — a project file, the folder holding one, or a folder that does not exist yet — → `{token, record, assets, files, alreadyOpen}`. It reads, hashes and parses every referenced asset, so **verification comes free**, and reports each one as `unchanged`, `changed` or `missing`. A folder with no file in it is a **new** project: opening it registers a session, and creates nothing on disk. A **relative** `path` is a name, resolved under the projects root — see the note in §1 for why that decision lives on this side |
| `POST /assets` | `{token, files: [{name, hash, bytes}]}`, `bytes` base64 → each written to `assets/<name>-<hash8>.<ext>`, the hash recomputed and checked against the one it was given. Called in batches, so a first save of a hundred images has progress and no 128 MB request body. Every asset gets its own answer, matched back by hash |
| `POST /project/save` | `{token, record, savedAt, force?, collect?, removeAssets?}` → written atomically; returns `{record, collected, removed}` — the record **as written**, plus the two things the caller could not otherwise see: what was copied in, and which of the files it asked to remove were really there. `force` skips the disk check, and is only ever set from the row the refusal produced |
| `POST /project/close` | `{token}` → the token stops working, so the tab that held it can no longer write anywhere. Idempotent, and **never an error**: a page on its way out may send it twice, and a token already given back is the state the caller wanted |
| `POST /import/scan` | `{dir, recursive}` → `Digest[]`. Read-only: it creates nothing |
| `GET /asset/<hash>` | the bytes, for `<img src>` and the inspector. No token, for the reason in §6 |

**The body of a write is JSON or nothing**, and that is a security decision rather than a
stylistic one. A form-data upload is a CORS "simple request": a browser will send one to another
origin without asking first, so refusing it is the only chance to say no. A JSON body is not
simple, so the browser has to ask first — and nothing here answers a preflight. Both halves are
what keep a foreign page out, and both are asserted in `server/tests/upload.test.ts`. Base64
costs a third more bytes on the wire, which on one machine is nothing.

**A written asset is registered as servable** as well as written, so saving does not make the
inspector stop working until the project is reopened: its heavy sections fetch `/asset/<hash>`
like any other cover.

Implemented so far: all six. `POST /project/open`, `POST /assets`, `POST /project/save`,
`POST /project/close`, `POST /import/scan` and `GET /asset/<hash>` — with the record's own shape
written down and readable (`AtlasProjectRecord`, and `parseRecord` with its three refusals) and
the registry of open projects that gives a write somewhere to land.

**And the app calls them.** The header has `New`, `Open…` and `Save`, one field between them and a
row above the canvas that says which call is running while it runs. The layers, in the order a call
passes through them:

| | |
| --- | --- |
| `lib/api/project.ts` | the only file that names the server's types. Everything it hands back is in `project-source.ts` terms instead |
| `lib/project-source.ts`, `lib/directory-source.ts` | the interfaces the rest of the app is written against, and what both test lanes inject |
| `lib/project-session.svelte.ts` | which project this tab has, what is running, what to say — one operation at a time, each under its own deadline |
| `lib/project.ts` | the two conversions: a record from the canvas, a graph from a record |
| `App.svelte` | the entries, the field, the confirmation, the rows — and nothing else about projects |

Every path here is a **route path**. The tool serves them under its own segment —
`/api/atlas` — and the segment lives in the app's client as its base, not on the routes;
`docs/platform/api-wiring.md` says why. A tool owns its segment so that standing alone and being
composed with the other tools later put it in the same place.

**What is not an endpoint, and where it went:**

| Was | Now |
| --- | --- |
| `verify` | The server reads and hashes every asset at `open` anyway — parameters are not stored. Verification is a comparison, not a job |
| `orphans` | `open` returns the `assets/` listing; the app computes the diff (§7) |
| `prune` | `save { removeAssets }` (§7) |
| `collect` | `save { collect: true }` (§7) |
| `projects/recent` | **`localStorage`**, in the app. The record carries an absolute `root`, so the browser has something durable to remember — which it otherwise never does, since a dropped file has no path |
| `asset/<hash>/detail` | The inspector downloads those bytes anyway to show the image, and parses them itself with the shared parser, lazily, when a section is expanded |
| `project` (fetch the current one) | A reload loses the canvas regardless; the app reopens from its recent list |
| `fs/list` | A path field, for now |
| `health` | Any failed call already says the backend is not there |

**Where parsing happens.** Both sides have the same parser, so the question is not who
*should* parse but who has to read the bytes: the server must, in order to hash — so it
parses too, and sends the parameters. The heavy parts (`raw`, `comfyNodes`) are not sent
at all: only the inspector needs them, and it can parse them from bytes it already has.
Measured, that is 29 KB per image against 1.2 KB (§10).

**Errors are part of the contract**, because each one means a different thing in the UI:

| Code | The app should |
| --- | --- |
| `PROJECT_NOT_OPEN` | ask for a project first |
| `ROOT_MISSING` | offer to point at the project's new location — which is the folder the file is in, and the offer is that folder, because a folder someone **points at** decides where a project lives rather than the record saying where it used to (`fromFolder`). Not offered for a bare name: the folder a name is in is the projects root, which the app does not know |
| `ALREADY_OPEN` (a flag, not an error) | warn that another tab has the same project |
| `PROJECT_CHANGED_ON_DISK` | offer overwrite or reload |
| `NOT_A_PROJECT` | refuse it: not one of our files. The message says what `format` held, so a different tool's JSON is obvious rather than mysterious |
| `VERSION_TOO_NEW` | written by a later version of this app. Checked **before** the fields, so a file from the future is not reported as damaged |
| `MALFORMED` | ours and a version we know, but a field is the wrong shape; the message names it (`nodes[0].images[1]`) |
| `ASSET_UNKNOWN` / `ASSET_MISSING` | a cover that cannot be fetched: show the placeholder. Unknown means the session was never told this hash — a wiring mistake — while missing means the file has gone since |
| `HASH_MISMATCH` | refuse the write and say so — corruption, or a bug |
| `PATH_OUTSIDE_ROOT` | refuse: the removal list crossed the boundary |
| `NOT_AN_IMAGE`, `DIR_UNREADABLE`, `DIR_TOO_LARGE` | report item by item in a scan |
| `BODY_TOO_LARGE` | say which upload was too big |

**Serving the app, and the typed client.** The app asks its own origin for everything:
covers as `<img src>` built from the asset hash, and JSON calls through Eden Treaty, whose
client is addressed with an empty base so the proxy decides where `/api` lives in
development and the server decides in a served build. That is what lets `displayUrl()`
return a relative URL and still work. How the two sides are joined, and the two traps that
come with it — a second Elysia install, and Bun globals arriving in the app's program — are
in `docs/platform/api-wiring.md`, which is written to be reused by the next tool.

## 9. Stored vs derived

| In the JSON | Parsed on open |
| --- | --- |
| Nodes: id, position, note, `pivot`, **image hashes**, the cover hash | Parameters (every field), prompts, software, seeds |
| Edges: id, endpoints, note | Issues (no parameters / unsupported format / unverified batch / parameters differ …) |
| Assets: hash, path, original name, size, mtime | Prompt tags, and every edge's parameter diff |
| `root`, `version`, `savedAt`, viewport | |

## 10. Measured costs

Per image (a real 1.4 MB ComfyUI render):

| | |
| --- | --- |
| Read | 4.4 ms |
| Hash (SHA-256, server) | 0.72 ms |
| Parse (shared parser) | 5.5 ms |
| **Total** | **~10.6 ms** |

→ ~1 s for a 100-image project, ~5 s for 500, sequentially; less with concurrent
reads. Parsing, not disk or hashing, is the cost — and it is the price of never
having parameters drift from the files.

A dropped image skips the read: the bytes are already in the browser, and hashing
there costs 1.05 ms.

Scanning and opening send what the canvas needs and no more. On the same render, a full
`ParsedMetadata` is 29 KB — 25.4 KB of it `raw`, 2.3 KB `comfyNodes` — against 1.2 KB
without them. For a hundred images that is 2.8 MB in place of 0.12 MB, and the heavy
parts are parsed in the browser instead, from bytes it already has.

## 11. Decisions of record

| Decision | |
| --- | --- |
| Collected assets live in `root/assets/` | Confirmed 2026-10-02 |
| Directory import is recursive, skips hidden, warns past a threshold | Confirmed |
| `size` + `mtime` are stored as change detectors | Confirmed |
| The JSON is two-space indented and human-readable | Confirmed |
| Bytes upload at save time, not at drop | Confirmed |
| Parameters are never stored; they are re-parsed on open | Confirmed |
| A JSON that is not ours is refused rather than half-read: `NOT_A_PROJECT`, `VERSION_TOO_NEW` for a later version checked before the fields, `MALFORMED` with the field named | Confirmed 2026-10-03 |
| A write takes JSON only — base64 bytes, never form data | Confirmed 2026-10-03 |
| Written bytes are registered as servable, so a save is readable without reopening | Confirmed 2026-10-03 |
| Grouping is frozen in the JSON | Confirmed |
| Collecting does not duplicate a hash that is already inside | Confirmed |
| Missing assets become placeholders with an issue badge, never an open failure | Confirmed — the placeholder is real since 2026-10-03: `canvas/AssetView.svelte`, not the browser's broken-image glyph (`comparison.md` §7) |
| Identity is SHA-256, computed wherever the bytes are | Confirmed 2026-10-02 |
| Drag ↔ collect, directory import ↔ link | Confirmed |
| An asset with no `path` is one to upload; `path` itself is proof of a home on disk | Confirmed 2026-10-02 |
| Orphans are judged by path, not by hash | Confirmed |
| Removal is an explicit list of paths, bounded by `root/assets/` | Confirmed |
| Collect and prune are arguments to `save`, not endpoints | Confirmed |
| Recent projects live in the browser, not on the server | Confirmed |
| A recent is the `path` that worked, not the record's `root` | Confirmed 2026-10-03 — `open` takes a path, and a folder is not always one: a project file may be named anything, and a folder with no project in it is how a *new* project starts. Capped at eight, keyed by path, read back as untrusted input |
| Saving asks for a name; default root `~/atlas-projects/`, "save elsewhere" separate | Confirmed, amended 2026-10-03 — the app has one field and it takes either, since the server is what tells them apart |
| The server keys open projects by token; `GET /asset` needs none | Confirmed |
| A tool's routes carry no prefix; the composer names its segment | Confirmed 2026-10-02 |
| A second tab is warned at open and refused at save — never locked out | Confirmed |
| `savedAt` guards a save against overwriting a newer file | Confirmed |
| Eden Treaty is adopted alongside the first endpoint | Confirmed 2026-10-02 |
| The app maps `elysia` to the server's copy | Confirmed 2026-10-02 — two installs otherwise, Elysia's optional `typescript` peer following the app's TypeScript 6 |
| The app accepts Bun globals leaking into its program | Accepted 2026-10-02 — the price of Eden; `Bun` typechecks in app code and would fail in the browser |
| The API is six endpoints (§8) | Confirmed 2026-10-03 — five, plus `POST /project/close`, so a tab can give its token back |
| Giving a token back is idempotent and never an error | Confirmed 2026-10-03 — the caller is a page on its way out, which may have already sent it |
| The server stamps `savedAt`; the tab sends the value it last saw as the baseline | Confirmed 2026-10-03 |
| `save` reports what it collected and removed, so the UI confirms rather than assumes | Confirmed 2026-10-03 — the response is `{record, collected, removed}` |
| A removal never deletes a path the record being written still references | Confirmed 2026-10-03 |
| A path that names nothing starts a new project; `open` creates nothing, the first `save` does | Confirmed 2026-10-03 |
| An asset with no `path` is reported `missing`, like one whose file has gone | Confirmed 2026-10-03 |
| A changed asset is served under its own hash; the recorded hash stays the identity | Confirmed 2026-10-03 |
| A relative `path` in `open` is a name under the projects root (`ATLAS_PROJECTS_ROOT`) | Confirmed 2026-10-03 |
| The listing is kept in the app and brought forward by each save, so housekeeping is a diff rather than a report | Confirmed 2026-10-03 — a save's `collected` and `removed` are what that needs, and they were already in the reply |
| A save that failed after uploading leaves files this session cannot see | Accepted 2026-10-03 — they are in the listing at the next open; re-reading the folder after every call is not worth it |
| Overwriting a file that changed on disk is `force` on the save, not a re-sent baseline | Confirmed 2026-10-03 — the tab never read the version that is there, and saying otherwise would be a lie the check is built on |
| A reload is `open` on the path this tab asked for, and the token it replaces is given back only once the new one succeeds | Confirmed 2026-10-03 — the reverse order would lose the token when a reload fails, and the tab can afford the false `alreadyOpen` that comes with it |
| The housekeeping panel is opened by a button rather than always on screen | Confirmed 2026-10-03 — it is a chore list, and its four counts are what say whether there is anything to do; its two decisions are arguments to the next save rather than acts of their own |
| `ROOT_MISSING` offers the folder the file is in, and offers nothing for a bare name | Confirmed 2026-10-03 — a folder someone points at decides where the project lives, which is the server's own rule; the folder a *name* is in is the projects root, which the app does not know |

## 12. Still open

**Nothing, as of 2026-10-04.** This section held one item for a day — the import threshold (files or
bytes) that would trigger a warning during a scan, marked "not due" because nobody had met a scan slow
enough to want to interrupt. It was deleted at the user's instruction: an item nobody has met is not a
plan, it is a list, and the day a scan is slow enough to interrupt is the day the number can be measured
rather than guessed. Everything else in this document is built; the two questions about the housekeeping
panel were answered by building it, and §11 has both.
