# Local files: the tool without a backend

> **Historical since 2026-12-05.** The user reversed this design: Prompt Atlas is merging into
> **GenCanvas**, two Svelte frontends with one Bun/Elysia + SQLite backend, so that node-level
> style annotations can be searched across projects and the Manga editor shares the platform. See `central-storage.md` and `../../docs/platform/structure.md` for the replacement,
> `style-annotations.md` for the feature, and `vocabulary.md` for the tag list. This document remains
> the record of the FSA-only regime and the reasoning that still applies to the import/export path
> (atomic writes, content-addressed names, a folder as the unit for a portable export). It does not
> describe the storage layer being built now.

The decision to run Prompt Atlas as a pure front end, with the File System Access API (FSA) in place of
the six persistence routes. Written 2026-10-03 on the `dev` branch, where this work happens; `main` keeps
the server-backed tool as it is until this document's plan is walked through.

`persistence.md` is still the record of *what a project file is* — the format, the refusals, the version
rule. This document is about **where the bytes live and who is allowed to write them**, which is the only
part that changes.

## 1. Read the prototype first — read 2026-10-03

`sd-manga-editor/app` is described in `AGENTS.md` as "currently an FSA prototype". It is in this
repository, written by the same hand, and it has already met the platform. It was read before this plan
was walked through, and what it establishes is mostly **what not to lean on**:

| Its fact | What it means here |
| --- | --- |
| Saving is a bare `createWritable()` on the target, with no temp file and no read-back of anything but the file it just truncated (`App.svelte`) | §5.1's temp-file plan is **strictly stronger**, not borrowed. There is no better answer to take. |
| "Saved" means "the JSON parses" — no size or `lastModified` comparison anywhere | The read-back in §5.1 has to be better than this, and cannot copy it |
| `grep` for `atomic`, `rename`, `truncat`, `keepExistingData` across the package: **no hits**, and neither the README nor the UI mentions the risk | The risk was not unknown; it was out of scope. It is in scope here, because a project file is a journal |
| It never overwrites an existing *demo* folder, and gets that with random suffixes — but `project.json` is a **fixed name**, truncated in place on every save | Naming tricks protect the thing nobody minds losing. The file at risk is the one with the stable name, which is exactly what a project file has |
| Every FSA call is inline in `App.svelte`; there is no injectable interface and no fake, and the only test asserts that `showDirectoryPicker` exists | §6's seam has **no precedent to copy** — it is new work, and this is why the prototype could not test its own disk code |
| Handles live in memory only; a reload means picking the directory again (README) | §4's IndexedDB handles are also new. `research/manga-editor-rebuild-discussion.md` warns that *installing* the app does not guarantee a handle survives a reload or a permission change — so that lifetime is designed for, not assumed |
| The one end-to-end run was done **by hand**, confirmed by the user, because "自动化浏览器无法独立访问用户选择的目录" (`research/…`) | §6's "cannot be tested end to end" is not a guess. It is what has already happened once in this repository |
| It uses a plain `<input type="file">` for images, not a picker | Adding an image needs no permission and no handle. Worth keeping: the FSA surface should be as small as it can be |

## 2. The decision

| | |
| --- | --- |
| The backend goes | No server, no routes, no port, no process to start. |
| FSA replaces it | `showOpenFilePicker` / `showSaveFilePicker` / `showDirectoryPicker`, chosen **by the user**, never by a path. |
| Opening is a picker | The typed path — the field, the recents list keyed by path, `ROOT_MISSING`'s offer — is replaced by "choose the project's folder", with the handle remembered (see §5). A **folder**, not a file: §5.3 |
| `shared` folds in | With one consumer left, a package boundary buys nothing. Its modules move into the app. |
| Tests are Vitest, all of them | The two `bun test` lanes go with the package and the server — but **not before they have to**; see §7 |

## 3. What is kept, and why it survives

None of these ever knew about HTTP, so none of them notice it leaving:

| Kept | Where it lives now |
| --- | --- |
| `AtlasProjectRecord` and the JSON it becomes | `shared/src/atlas/project.ts` → `app/src/domain/atlas/project.ts` |
| `parseRecord`'s three refusals, with the offending field named | `server/src/project.ts` → `app/src/domain/atlas/record.ts`, where they are `NOT_A_PROJECT`, `VERSION_TOO_NEW` and `MALFORMED`. A file a user picked is no more trustworthy than a request body |
| The version rule (`persistence.md` §3) | unchanged — it is about what a file means, not who wrote it |
| Parameters are never stored; opening re-parses every asset | unchanged, and measured at ~1.1 s per 100 images. This is the cost of parameters that cannot drift from the files |
| Grouping, the parser glue, SHA-256, the issue vocabulary | unchanged |
| Every layout lesson and every fixture lesson in `TODO.md` | unchanged — they were never about the transport |

## 4. What changes shape

**An image's bytes.** Today: hashed, registered server-side, fetched from `GET /asset/<hash>`. With FSA:
the bytes are a local `File`, which is a `Blob`, so `URL.createObjectURL` serves them — the same mechanism
the drop door already uses (`canvas/assets.ts`, `ownLocal`). `displayUrl()` keeps its shape and loses its
second branch.

**And that URL is a claim on the bytes, not a decode of them.** `getFile()` hands back a `File` without
reading anything: the disk is touched when something actually navigates the object URL an `<img>` was
pointed at. So the atlas can point every cover at a live URL in one pass over the folder's *listing*, and
only the pictures a person scrolls to are read — which is exactly what `GET /asset/<hash>` used to buy (a
cover that streams in lazily, the app never holding the bytes) without a server. That is why the surface's
`FileHandle.blob()` is a member of its own, with `read()` and `info()` built over it rather than beside
it: the three are one primitive and two ways of asking for more of it.

**"Which project is this write for".** Today: a session token, and the reason `persistence.md` is
emphatic that a path from a caller is never trusted. With FSA the *user* names every target through a
picker, so the threat model does not need defending — the token, the registry, `alreadyOpen`, and
`POST /project/close`'s idempotence all go. This is the single biggest deletion in the change, and the
biggest simplification.

**Recents.** Today a `localStorage` list of paths. Now a list of handles in **IndexedDB** —
`FileSystemHandle` is structured-cloneable, which is what makes "open the last project" possible at all
without a picker click. Three consequences to design rather than discover:

- a handle's permission does **not** survive the session: per the reference, a site "can continue to save
  changes to the file without prompting until all tabs for its origin are closed", and the next visit is
  prompted again. So a stored handle is worth remembering, but the button that uses it must be ready to
  ask, with `queryPermission` first and `requestPermission` **from a user gesture**;
- **ask for write access when reading.** `showDirectoryPicker({ mode: 'readwrite' })` means one prompt
  instead of one to read and another to save — the reference's own reason for doing it: "the user sees one
  prompt when opening the file, and grants permission to both read and write to it". The project is going
  to be written back into that folder anyway, so the second prompt is asking about something already
  decided;
- a handle has a **name, not an absolute path**. Nothing can say "the folder this file is in" — which is
  what `ROOT_MISSING`'s offer and the path-keyed recents were built on;
- but `FileSystemDirectoryHandle.resolve(handle)` returns the path *relative to a picked folder* —
  `['assets', 'render-0001.png']` — and that is exactly the shape the record already stores: `assets[].path`
  is **relative to the project root**, absolute only for a file outside it. So §5.2's loss is narrower
  than it first looks, and the housekeeping diff keeps working: it compares the record's relative paths
  against a listing that comes from walking the picked handle.

**A second door: drop the folder onto the page.** The recents list makes this necessary rather than
pleasant. A stored handle is worth remembering and is not worth trusting — permission does not survive the
session, and a folder can be moved, renamed or deleted between visits — which leaves "the remembered
project will not open, and it is right there on the disk". A picker is a poor answer to that: it means
finding the folder again in a native dialog. The reference has the better one, and it is one paragraph in
it: during a drag, `DataTransferItem.getAsFileSystemHandle()` "returns a promise with a
`FileSystemDirectoryHandle` object if the dragged item is a directory". A dropped folder therefore
arrives as **exactly the handle a picker would have returned**, and nothing downstream of either door can
tell the two apart — same handles, same permission model, same listing.

Three things about it, and the first is the trap the reference itself flags:

- the drag interface's `DataTransferItem.kind` is `"file"` for files **and** for directories, so "is this
  a folder" cannot be answered by it. Only the handle can, and the app answers it by asking for the
  members only a folder has (`getDirectoryHandle`, `keys`, `removeEntry`) rather than by trusting a word
  that means two things;
- the item is readable **only during the drop event**. The handle has to be taken in the handler, before
  anything slow — the same shape of mistake as §6's picker trap, in a second place;
- **and that goes for `files` too, not just the handle** *(added 2026-10-03, after making exactly this
  mistake)*. A drag's data stops being handed out when the event is over, so a handler that awaits —
  the folder question below, for instance — and only then reads `dataTransfer.files` finds an empty
  list, silently. It cost two behaviours in one afternoon: a project *file* dropped alone got no
  sentence, and **dropping pictures onto the canvas did nothing at all**. Both handlers now take
  everything they need in one synchronous breath at the top, and the browser lane models the trap —
  `dropImages` clears the transfer the moment the drop has been dispatched, so a handler that reads
  after an `await` fails here instead of in a browser;
- a dropped file is **skipped rather than refused**: a file cannot open a project (§5.3), and a drag
  carrying one file and one folder is not ambiguous about which one is meant. Two folders at once is
  answered by taking the first, in the order the platform listed them, so that it is a rule rather than
  an accident.

**Whether a dropped handle carries write permission or only read is the one thing here that is not
assumed.** The reference does not say, the picker's own answer does not transfer to it (the picker is
asked for `readwrite` at the moment it is shown, §4), and a measured answer is what this repository
records. The probe was `app/drop-probe.html` — served by the dev server, because `file://` is an opaque
origin and IndexedDB refuses those — and **it was deleted on 2026-10-03**, once its answers were in
`docs/archive/fsa-checklist.md` §1: a dragged folder arrives as a handle, it carries **read** only, and asking
for `readwrite` still works after an `await`. So the sequence question is answered in the direction the
open flow already takes — it reads the project and asks to write when it needs to, which is also the
only place a dropped folder can be asked, since no dialog came with it.

**And the folder is now the only thing a user can be asked for, which raises a question the server used
to answer.** §1 of `persistence.md` has "saving a new project asks for a *name*, resolved under the
server's projects root"; with no server there is no root to resolve a name under, and no folder the app
may create one in. What replaces it is the rule `fromFolder` already had: **a folder with no project file
in it *is* a new project** — the record is fresh, and named after the folder — so a user whose folder is
empty or brand-new is a user who can start. The empty folder comes from the picker's own "New folder"
button, or from the file manager; the app never creates a directory a person did not name, which is the
same instinct as the token model it replaces — never write anywhere nobody pointed at. That is a change
to a **flow** rather than to the format, and it is the one thing this document owes to §1 of
`persistence.md`.

**A folder with no project file adopts what is on the canvas, and 「保存」 is how a canvas without one
asks for a folder.** *Added 2026-10-03, after using the tool: two nodes dropped on the canvas, and a
Save button that was grey with nothing said about it.* The rule above was written for the order "choose
a folder, then work in it", and the app's own front door is the other order — the canvas invites a drop
before there is anywhere to put it. Nothing was written down for that state, and what the app did with
it was worse than the grey button: 「打开项目…」 asked "this replaces what is on the canvas" about an
**empty** folder too, and then emptied it. So:

- **a folder with no project file of its own is a new project, and a new project adopts the canvas.**
  The question is asked only when the folder actually holds a project, because only then is anything
  being replaced. An existing project is still a replacement, and still asks first;
- **with no folder open, 「保存」 asks for one first** — the same picker, the same `readwrite` — and the
  canvas becomes that folder's new project. A folder that already holds a project is refused, with a
  sentence naming the file it found, rather than adopted: `保存` writing over a journal this tab has
  never read is the one thing it must not do, and 「打开项目…」 is the button for that;
- so Save is disabled only when there is **nothing to write** — no folder *and* an empty canvas — or
  while an operation is running.

This keeps the earlier decision whole — the folder is still the unit, and still the thing the user
points at — and answers the case it left out: work that exists before its folder does.

**One drag, one door.** *Added 2026-10-03, after a folder dropped **over the canvas** produced a skip row
saying the folder "is not an image" while the same folder dropped on the header opened the project — the
same gesture behaving two ways, decided by where the cursor happened to be.* The canvas's drop zone sits
inside the shell's, and the shell's door was written for the whole page, so both handlers saw every drop.
The rule:

- **a drag that carries a folder belongs to the folder door, and the canvas ignores that drag entirely.**
  A folder is a project, not a picture; the canvas asks the item for its handle first (the question `kind`
  cannot answer — it says `"file"` for both) and steps aside when one is there. The canvas's own drop is
  for files, which is what it was written for;
- **a project *file* dropped alone gets a sentence, not silence.** A `*.atlas.json` dragged into the page
  is the one file a person will reasonably expect to open something — and it cannot: the pictures are in
  the `assets/` beside it, and a *file* handle has no parent (§5.3). So the app says that, rather than
  reporting "not an image" (which is what the canvas said) or nothing at all (which is what the shell
  said). Every other file a drag can carry belongs to the canvas, which has already dealt with it.

**`root` becomes documentation.** The field is required by the format and `parseRecord` still insists it
is a string, but the base for every relative path is now the folder that was picked, always. So the app
writes the folder's **name** there and overwrites whatever a file said — the same rule the server applied
to its token, which is the invariant worth keeping: *the thing the user pointed at decides where this
lives, never the record*. Nothing resolves against `root` any more. `assets[].path` is unaffected: those
are relative, and reading one means walking the picked handle.

## 5. What is lost

Three things, and each needs a replacement that is written down rather than assumed.

### 5.1 Atomic saves — kept, with a fallback

`persistence.md` §3 promises: "Written atomically (temp file + rename), so a crash mid-save cannot corrupt
a project". **Measured 2026-10-03, and the promise can be kept.**

The reference in `docs/` says `FileSystemHandle.move()` is "behind a flag for files if the source or
destination is outside of the OPFS". On the user's own Chromium it is not: a probe that first took a
project-shaped folder with `showDirectoryPicker({ mode: 'readwrite' })`, wrote a file into it, and called
`tmpHandle.move(dirHandle, 'atlas-moved.txt')` printed `perm: granted`, `wrote: atlas-tmp-test.txt`,
`RENAME OK → atlas-moved.txt`. A rename of a real file, in a real folder, with no flag. The version line
of that probe was not captured; the probe prints it if it is ever run again, and the folder it was run
against was a scratch one called `test`.

Where the reference and the browser disagree, the browser wins — **for the browser it was measured in.**
That is why the implementation detects rather than assumes: `typeof handle.move === 'function'` decides
between two paths, and the second one is the plan as it stood before.

1. write the whole record to `name.atlas.json.<token>.tmp` and close it;
2. **read it back and run it through `parseRecord`** — a file we cannot read is not written to the target;
3. **`await tmpHandle.move(dirHandle, 'name.atlas.json')`** — the atomic step, and the destination is the
directory handle we already hold with write permission, which is the only shape in which a rename means
anything (`move()` needs write access to the folder, not just the file);
4. delete nothing until the target's own read-back parses.

The `<token>` is in the name on purpose, and it is the server's own reasoning kept rather than simplified
away: `atomic.ts` used a random suffix "so two writers of one target cannot collide in the temp file and
end up with the halves of different writes renamed over each other", and two tabs of this app holding
handles to one folder are still two writers — there is no registry to tell them about each other any more
(§5.4). A constant `name.atlas.json.tmp` would be easier to find and would also be the file two
concurrent saves write into. So the unique part stays, and discoverability is bought back a different way:
**the temporary is found by its shape**, `<target>.<anything>.tmp` in the folder's own listing — a listing
is a thing FSA can do, and a fixed filename is not required for one.

> **Corrected 2026-10-03, while auditing the copy: this paragraph used to end "which is what the next
> open offers the user", and nothing offers anything.** `openProject` does find them —
> `OpenedProject.leftovers` is that listing by shape, as promised — and the session carries the list
> through an open and through a save, and **no interface reads it**. The two strings that would say so,
> `project.leftover` and `project.action.useLeftover`, are among twenty `i18n` keys nothing refers to.
> So the recoverable save is recoverable **by hand**, which the end of this section allows for —
> but it is not offered, and a leftover is invisible in the housekeeping panel too, because that panel
> lists `assets/` and a leftover sits beside the project file.
>
> **2026-10-03, later the same day: the offer is dropped rather than left unwired.** *Date and reason,
> because this changes a decision rather than correcting a sentence.* The user's instruction was to
> delete the dead `i18n` keys, and these two were among them — so what stood here as \"not offered
> **yet**\" is \"not offered\". What stays is the **listing**: `openProject` still finds a leftover by shape and the
> open still reports it, which is a fact about the folder rather than an interface, and the manual
> recovery this section describes is unchanged. `TODO.md` keeps the symptom that would bring the offer
> back, which is what a `.tmp` in a folder with the app saying nothing looks like.

**When `move()` is absent** — a browser where the reference is right — step 3 becomes a plain write to the
target, and the plan degrades to what it was before this was measured: the `.tmp` from step 1 is still
there, and **the next open offers it**. The worst case is "the last save is recoverable by hand" rather
than "the journal is gone". `assets/` copies are never the thing being rewritten, so images cannot be lost
this way.

What the first version of this section got wrong is worth keeping, because it was a **probe** mistake and
not a reading one: the first attempt called `move()` on a *file* handle from `showOpenFilePicker`, and a
rename needs write access to the *parent directory*. Had it failed there, it would have failed on
permission while looking exactly like a platform limit. Raised by the user, before it produced a wrong
conclusion.

**Checked against the prototype, and it is stronger than it** (§1). The prototype writes straight into
the target and calls the save good when the JSON parses; there is no temp file, no comparison against what
was there before, and no comment acknowledging the window. So there is nothing better to adopt — but one
of its choices is worth reading twice: it avoids overwriting by giving every demo folder a random suffix,
while `project.json`, the one file with a **stable name**, is truncated in place on every save. Naming
does not protect the file that matters. A project file is exactly that file, which is why the `.tmp` here
is not optional.

### 5.2 Opening by path

Gone, and not recoverable: **an absolute path** is not something FSA ever hands out. What survives is the
*relative* one (§4), because the record stores relative paths anyway. Door B's current shape — type
`/home/you/renders` and the server reads it — becomes "pick the folder", which is what a user has to do
on a machine without a server. Accepted 2026-10-03.

**And what it finds is copied in, not linked.** The import door used to leave an image where it was and
record an absolute `path` for it, which is a link; under FSA that link is unreadable (§5.3), so the door
reads the bytes through the second folder's handle and **writes them into the project's `assets/`**.
`collect` therefore stops being a second verb that a save may be asked for and becomes what importing
*is*. Only records written before this still hold a linked asset, and those read as `missing` with a
note — which is the same answer an image that had gone already got, so nothing new has to be taught to
say it. Accepted 2026-10-03.

**And it is the same pipeline a drop uses.** A picked folder differs from a dropped list of files in
exactly one way: it has a listing. So the door's own work is the **walk** — recursive, dot-entries
skipped, and only names that look like images, so pointing at a folder of notes costs a listing rather
than a decode per file — and everything after it is `ingestFiles`. The server-era door had its own scan,
its own digest and its own way of building an image, and that is where most of the differences between
the two doors came from; a door that ends in the same function cannot drift from the one beside it.

### 5.3 Choosing a *file* — also gone, and for a platform reason

§2 said "choose a file or folder" and §6 listed `showOpenFilePicker` first among the calls. Writing the
layer showed that the first half of that is not available: **FSA gives out no parent for a file handle.**
`FileSystemDirectoryHandle.resolve()` answers "where is this, relative to a folder I hold" — the other
direction — and nothing goes from `foo.atlas.json` to the folder around it. A project opened from a picked
file would therefore come back with its record and **no way to reach `assets/`**, which for any project
with images in it is not an open project at all.

**The folder is the unit**, and picking one gives the project file and the images in a single gesture.
Three consequences, each smaller than it sounds:

- the project file inside a picked folder is found by the rule the server already had — the one named
  after the folder, or the only candidate, or a refusal when there are several and none is named after it.
  `open.ts`'s `fromFolder` moves into the app unchanged;
- `ROOT_MISSING` **changes meaning rather than disappearing.** There is no path in the record that can be
  gone any more; what can be gone is the folder a remembered handle pointed at, or a grant that is no
  longer held — and both are settled *before* anything is read, by handing the folder over again, with a
  picker or with a drop (§4);
- an asset whose `path` is **absolute** becomes unreachable, and that is a real loss rather than a
  footnote. The format allowed one: a directory import that was never collected recorded where the file
  sat on the machine that read it, and `collect` is what turned it into a copy. Such a project still
  opens — the asset reads as `missing`, with a note, exactly as it already did when the file had gone —
  and the way out is to add the image again, or to collect it. Nothing in the format changes; what changes
  is that this app can no longer read a path nobody gave it permission for, which is the point.

None of which is a reason to want a file picker back. The way in from outside the recents list is a
**drop**, which needs no dialog at all and hands over the same folder handle (§4).

### 5.4 One browser

`showDirectoryPicker` is Chromium-only; Safari does not have it and Firefox has none of FSA — both
confirmed by the compatibility tables in the reference. So the tool becomes Chromium-only, and the PWA
step inherits that. Acceptable for a personal tool, and written down so that nobody later mistakes it for
a bug. Two footnotes worth keeping: **Brave has it only behind a flag**, and the reference's polyfill
section points out that `<input type="file" webkitdirectory>` can *read* a directory in the browsers that
lack FSA — so a read-only mode is possible later, at the cost of ever writing anything.

**A refusal nobody thinks of: some folders are off limits.** The reference: "the browser may limit the
user's ability to save to certain folders, for example, core operating system folders", and then it asks
the user to choose another. That is a `NotAllowedError` on a path the picker itself offered, so it has to
be handled as its own case rather than as "the save failed" — the folder is wrong, not the write.

Narrower, and worth saying because it is easy to overstate: **the same file open in two tabs is no longer
*detected*.** There is no registry to share. What can still be done is asking the target for a **fresh**
`getFile()` and comparing `lastModified` against what was read. The reference is more specific than that,
and its wording changes the implementation: a `File` "is only readable as long as the underlying file on
disk hasn't changed. If the file on disk is modified, the `File` object becomes unreadable". So reading a
stale `File` fails by itself — but a failure cannot say *why* in a sentence, and `lastModified` can. Both
are cheap; the comparison is what the user gets told.

**And a browser without the API is told so at load.** *Added 2026-10-03, at the user's insistence: "if
the browser does not support FSA, say so as soon as the page opens".* The decision below has been the same
since the cutover; what changed is where it is said. It used to be a small amber sentence in the header's
count row — found by whoever happened to read that row — and it is now **the first thing on the page**: a
bar above the header that names the browser to open instead (desktop Chrome) and the API members this one
does not have, and it is **not dismissible**, because it is a fact about where the page is running rather
than a message about something that happened. **Both folder entries are closed with it**, which is one
more than before: the import door stayed enabled and, pressed, did nothing at all (`pickFolder` answers
`cancelled` when there is no picker to show), which is the worst of the three available answers to "you
cannot do this here".

**One boolean was not enough, and the second sentence is the one that matters.** *Added 2026-10-03, the
same day, from the same instruction carried one step further: "if a browser does not support some of the
functions, warn that its support is incomplete and suggest Chrome".* `supported()` answered "is
`showDirectoryPicker` here", which is not the question a user has. The question is **which of the members
this app calls is missing, and what that costs** — and the code already knew the difference, because two
of the four have documented fallbacks:

| Member | Without it | |
| --- | --- | --- |
| `showDirectoryPicker` | No door at all | **required** |
| `queryPermission` / `requestPermission` | Nothing can be granted or renewed — and the surface reads absence as `denied`, so every open and every save would report "the browser will not give this page write access", which is a false statement about a browser that simply was never asked | **required** |
| `move()` on a file handle | The save is a plain write instead of a rename (§5.1's stated downgrade) | warned |
| `getAsFileSystemHandle()` on a drag item | A folder can be picked but not dropped (§4's second door) | warned |

The shell renders two bars from that report — a refusal for the first pair with the missing member named
underneath, and a **dismissible** sentence per member in the second pair, since the app works and there is
nothing to decide. The sentences talk about the *feature* rather than the member, because "no `move()`" is
not something a person can act on while "saving overwrites the project file directly" is. This is also
where the dropped `project.notice.notAtomic` promise comes back, in a better place than it left: the fact
is now knowable at **load**, instead of after a save that nobody could see was not atomic.

**The probe is a measurement, not a guess.** `browser.ts` records where each member actually lives, in the
lane that has a real Chromium: `queryPermission`/`requestPermission` are on `FileSystemHandle.prototype`
and **`move` is not** — it is on `FileSystemFileHandle.prototype`, and a directory handle has none at all
(`HeadlessChrome/153.0.8010.12`, 2026-10-03). Both prototypes are still checked for `move`, because a
browser that moves the member up the chain is a browser whose rename works.

## 6. The browser-only surface, behind an interface

**FSA cannot be driven end to end in a test.** Chromium's pickers are native: Playwright cannot click
`showOpenFilePicker`, and there is no CDP call that answers it. So the choice is between a layer nothing
tests and a layer behind an interface — and the repository already has the second shape: `App` takes an
injected `importDirectory` and "renders the outcome and is not allowed to know there is a server"
(`directory-source.ts`).

So: one module owns every FSA call and exports the narrow surface the app needs — ask for a **folder**
(`showDirectoryPicker({ mode: 'readwrite' })`, §4), list one, read and write a file inside it
(`getFileHandle`, `createWritable`/`write`/`close`), create a subfolder (which is how the first save makes
`assets/`), remove a file or a folder (`removeEntry` on the folder that already knows the name — so
Chromium's own `FileSystemHandle.remove()` is not needed and is not in the surface), rename one (`move()`,
where the browser has it), and ask for permission again (`queryPermission` / `requestPermission`). Tests
use a **fake** that implements the same surface over an in-memory tree, and the real one is checked by
hand, in a browser, with a checklist written beside it.

**Corrected 2026-10-03, while writing it: two of the pickers listed here were not needed, and a third
could not do the job.** §2 said "choose a file or folder", and `showOpenFilePicker` plus
`showSaveFilePicker` were listed beside the folder picker. The folder picker is the whole of it. A file
picker cannot open a project (§5.3); a save picker cannot save one either, because the file goes into the
folder this session picked and already holds write permission for, and asking again is asking about
something already decided. What is left is one prompt, one handle, and a surface small enough to run a
checklist against — which is what §1's prototype lesson was asking for all along, since it used a plain
`<input type="file">` for images precisely to keep its FSA surface as small as it could be, and it is the
same reasoning that declined `browser-fs-access` below.

**One implementation trap, from the reference and worth repeating in the design:** the picker must be
called *before* any slow work. Building a project's record, or hashing a batch, takes long enough that the
user gesture is spent, and `showSaveFilePicker` then throws `SecurityError: Must be handling a user
gesture`. So a save asks for the handle first and serialises afterwards — which is also the order that
lets a cancelled picker cost nothing.

**And what to do when writing is refused.** `createWritable()` prompts for permission itself and throws a
`DOMException` if it is not granted, and the reference is explicit that the app "should provide an
alternative method for the user to save their data, for example by providing a way to 'download' the
file". That alternative is two lines here: the record is already a string, so a refused save can be
offered as a download of the same JSON rather than thrown away. This is the one place the old design was
*stronger* — a server write could only fail loudly, whereas a browser can fail and still hand the user
their work — and the plan should take it.

> **2026-10-03: the plan was not taken.** `src/` has no download path at all, so a refused save reports
> the failure and the record stays in the tab. `docs/archive/fsa-checklist.md` §2 and `TODO.md` carry it now, and
> `TODO.md` is where the symptom that would bring it forward is written — this note is so that a reader
> of this paragraph does not take "should" for "does".

**A refused write asks for the permission and finishes the save — the fallback above is dropped.**
*Added 2026-10-03, at the user's insistence, and it is a better answer than the one it replaces rather
than a postponement of it.* The argument, in the user's own terms: **a download of the record is not much
use, because the pictures are half of what a project is and they are not in the JSON** — and a person
whose save was refused is exactly the person who may no longer be able to say where those pictures came
from. So the answer to "the browser will not let this page write" is **to ask again and finish the
work**, not to hand over a file the user then has to look after. Three parts, and each is a place the
earlier plan had nothing to say:

- **the ask happens at the click, before any of the work.** The grant does not survive a session (§4), so
  a save into a remembered folder begins without one — and `requestPermission` needs the user gesture the
  click just made, which hashing a hundred images spends. This is the same trap §6 records for the picker,
  in a third place, and asking first is what turns "ninety-nine pictures were refused" into one prompt and
  a save that finishes. When the grant is already there the API answers without a dialog, so an ordinary
  save pays nothing for it;
- **a refusal that arrives *after* that check is asked about once and retried once** — on both paths to the
  disk, the record (`writeDocument`, driven by `saveProject`) and a picture (`writeAsset`). The browser's
  `NotAllowedError` is now the write's own `NOT_ALLOWED` rather than a flavour of `WRITE_FAILED`, because a
  caller that can act on a refusal has to be able to tell it from a disk that said no for its own reasons.
  A retry reuses the **same temporary token**, so a refused save does not leave one leftover per attempt
  (§5.1);
- **a grant the user will not give is one sentence, not one per picture.** The check fails before the loop,
  so the answer to "this tab may not write" is a single notice about the folder, with nothing attempted
  and nothing left behind — where the old order would have reported every picture in the save as one that
  could not be written.

What it does **not** do, said out loud because the paragraph above promised it: if the user declines, the
work still lives only in the tab. There is no second rescue, and the design's position is now that this is
correct rather than missing: a project whose pictures cannot be written is a project whose JSON is not the
thing worth saving.

**Library, considered and declined:** the reference points at `browser-fs-access`, which falls back to
input elements and downloads elsewhere. Declined for §6's reason — the seam here has to own the handle
lifecycle (§4's IndexedDB store, §5.4's freshness check, §5.1's temp file), and a library that abstracts
the picker would own all three.

Two facts from the prototype make this more than a preference. Its FSA calls are **inline in
`App.svelte`** — no seam, no fake, one test that only asserts `showDirectoryPicker` exists — and its one
end-to-end run was done by hand and confirmed by the user, with the note that an automated browser cannot
reach a directory the user chose. So the seam is new work, and the manual checklist is not a fallback for
something that could have been automated: it is the only way this has ever been verified here.

What the fake has to be able to do, decided here because it is what makes the tests worth having:
truncate mid-write (to prove the §5.1 recovery path), refuse permission (to prove the re-prompt), and
return a file whose `lastModified` moved (to prove §5.4's check).

## 7. The test migration

**Nothing is converted in place.** The first version of this plan migrated `shared`'s 205 tests to Vitest
before touching the server, on the grounds that it would be a behaviour-preserving step. It would have
been — and it would also have been the same package opened twice, because `shared` folds into the app as
soon as the server stops importing it (§2). So the work is one move instead of two: a test travels with
the code it belongs to, and arrives already written against Vitest.

| Today | After | Notes |
| --- | --- | --- |
| `shared`, 205 tests, `bun test` | moved into the app's logic lane **as the code moves**, Vitest from the first commit — **done 2026-10-03, stage 5** | `bun:test` imports become `vitest` on the way in. Check for Bun-only APIs first — `Bun.file`, fixtures, `toMatchSnapshot` differences. Three of those were real here: `import.meta.dir` and `Bun.file` in the fixture loaders, and Vitest keying its snapshots by file path |
| `server`, 69 tests, `bun test` | **split at the door** | Domain half travels (the refusals, hashing, the round trip, the version rule) and becomes app logic tests; protocol half stays behind (CORS, preflight, the route table, everything driven through `app.handle`) and dies with the routes |
| app logic, 156 tests, Vitest | unchanged | |
| app browser, 65 tests, Vitest + Playwright | unchanged | still the only lane that can see layout — it is what caught both flex-squashing bugs |

**Careful with `writeAsset`.** Its tests mix the two halves: the `POST /assets` shape dies with the
routes, but the re-hash, the basename rule and the refusals are exactly what the FSA save code inherits.
They must move, not vanish with their file.

The point of the migration, in the user's words: after it, the tool's tests do not depend on a particular
runtime. Honest note: this machine has no `node` on `PATH`, so today that is an *option* rather than a
fact — Vitest runs under Bun here. The migration is what makes the option real.

## 8. The PWA step, later

A service worker and a manifest, so the tool opens without a network and can be installed. Two open
questions, and neither is answered by this document: what "offline" means for a tool whose data is already
local (very little, beyond the app shell), and how the FSA handles behave when the "site" is installed
rather than opened — the permission model is the same API, but the UI around it is not.

## 9. What happens to the server-era documents

Neither is deleted, and neither is silently rewritten:

- `persistence.md` gets a dated note in §0 saying that the *transport* it describes was replaced in
  `local-files.md`, and that the parts about what a file **is** still stand. A design document that
  quietly edits its own starting point is worse than one that dates it — the rule this repository already
  applied to its own preamble.
- `docs/platform/api-wiring.md`'s "Running the toolbox" decides a *composer* for tools that have backends. With
  this tool having none, that section's premise loses a tool. It needs a note saying so, and the question
  it leaves — what `/` serves when there is nothing to serve — is now about static hosting rather than
  about Elysia.
- `TODO.md`'s "Known, and waiting for the problem" loses most of its items by deletion rather than by
  decision: the `elysia` alias, the guard, the error surface and the idle timeout all exist because there
  is no server now. Each one should be **struck with a reason**, not removed quietly.

## 10. Open questions

- Where the folded-in `shared` code lives — **answered 2026-10-03, in stage 5**: `app/src/domain/`, the
  second option, because saying out loud that the modules are transport-free is worth more than finding
  them near the canvas. The atlas's own code stays in `app/src/lib/`; `domain/` holds only what arrived
  from `shared`, behind a barrel.
- Whether the app should still offer to work from a *folder copy* (`assets/` beside the file, which is
  what makes a project portable between machines). FSA makes both easy; the format already supports both.
- What a second pick of the *same* folder does — **answered 2026-10-03, while writing the store**: the
  recents are keyed by the folder's **name**, so a folder opened twice is one row moved to the front.
  `isSameEntry` would be the identity-correct comparison and is not worth a second listing for a personal
  tool's short list; the cost is that two genuinely different folders with one name are one row. It does
  *not* decide §5.4's loss, which is about two tabs at the same moment — a picker answered twice in one
  session is a different question from a save that happened while this tab was not looking. **That cost
  is why the row for the project this tab has open is marked — 2026-10-03, at the user's suggestion
  after using the tool**: two rows reading alike left "which project am I in" to be answered by looking
  at the canvas. The mark is the button's `aria-current` and the row's class, and it follows the tab to
  whichever row is opened next.

## 11. Decisions of record

| Decision | |
| --- | --- |
| The tool becomes a pure front end using FSA | Confirmed 2026-10-03 |
| Opening is a picker plus a remembered handle; the typed path is given up | Confirmed 2026-10-03 |
| `shared` folds into the app | Confirmed 2026-10-03 — **done 2026-10-03, stage 5**: the modules are at `app/src/domain/`, their 205 tests in the app's logic lane, and nothing outside `repos/` names the package |
| A folder with no project file adopts the canvas; with no folder open, 「保存」 asks for one | Confirmed 2026-10-03 — from the state the app's own front door produces: work on the canvas and nowhere to write it. §4 |
| The two folder entries are named for their **outcome** rather than for the gesture: 「打开项目…」 and 「导入图片…」 | Confirmed 2026-10-03 — both picked a folder, so both labels ended in 文件夹 and read as one action; the doors themselves stay two (§5.2). Merging them was the alternative, and it would have had to ask a question about **every folder with no project file in it**, which is every import |
| All tests move to Vitest | Confirmed 2026-10-03 — **and they move with the code, not before it**: a package that is going to fold into the app is not worth converting where it stands (§7) |
| Atomicity is kept **where `move()` exists**, with verify-then-write as the fallback | Confirmed 2026-10-03 — measured: `move(dirHandle, name)` renamed a real file in the user's Chromium, while the reference says it is flag-gated outside OPFS. So the app detects rather than assumes |
| **A refused write asks for the permission and finishes the save** | Confirmed 2026-10-03 — it replaces the JSON download §6 had planned, on the user's argument that a record without its pictures is not worth handing over (§6). The ask is placed at the click, because a prompt needs the gesture the click makes |
| **A browser with no File System Access API is told so above the header, and neither folder entry is offered** | Confirmed 2026-10-03 — the sentence existed since the cutover and lived in the header's count row; it is now the first thing on the page, and the import door is closed with the open door (§5.4) |
| **The support question is a report of four members, not one flag**, and half of it is a warning rather than a refusal | Confirmed 2026-10-03 — `showDirectoryPicker` and the permission members are required (without either, nothing can be opened or written); `move()` and `getAsFileSystemHandle()` are members the app has a fallback for, and their absence is a sentence the user can read and dismiss (§5.4). This is `project.notice.notAtomic`'s promise, kept at load instead of after a save |
| The FSA layer sits behind one interface, with a fake for tests and a manual checklist for the real thing | Proposed 2026-10-03 |
| **The folder is the unit**, and one `showDirectoryPicker` is the only picker | Confirmed 2026-10-03 — a file picker cannot reach the `assets/` beside the file, so opening by file is not a narrower version of opening by folder; it is not an open project. §5.3 |
| Remembered folders are keyed by name | Confirmed 2026-10-03, in `store.ts` — see §10 |
| The import door survives as a **second folder picker**, and what it finds is **copied in** | Confirmed 2026-10-03 — a link is an absolute path, and an absolute path is the one thing FSA cannot reach, so `collect` becomes what importing *is* (§5.2) |
| `root` holds the picked folder's **name**, and is documentation rather than a base | Confirmed 2026-10-03 — the same invariant the token had: what the user pointed at decides where this lives, never the record (§4) |
| **Dropping a folder on the page is the second way in**, beside the picker | Confirmed 2026-10-03 — the reference's own words: `DataTransferItem.getAsFileSystemHandle()` returns a `FileSystemDirectoryHandle` for a dragged directory, so a drop and a picker produce the same handle and nothing downstream can tell them apart. `kind` cannot answer "is it a folder" (it says `"file"` for both), and the item is readable only during the drop. **Whether a dropped handle carries write permission is to be measured** — `docs/archive/fsa-checklist.md` |
| `persistence.md` and `api-wiring.md` get dated notes rather than edits | Done 2026-10-03, in stage 4 — the notes are at `persistence.md` §0 and `api-wiring.md` "Running the tools together" |
