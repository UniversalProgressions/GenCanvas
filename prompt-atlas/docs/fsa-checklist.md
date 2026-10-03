# The File System Access checklist

What cannot be tested, and how it is checked instead.

`local-files.md` §6 says it plainly: Chromium's pickers and drops are native, so no driver can reach
them, and the FSA layer in `app/src/lib/fsa/` is therefore split — everything *after* the handle is
tested against a fake (`app/tests/fake-fs.ts`), and the handling of the handle itself is checked
here, by hand, in a browser. The prototype in this repository already learned this the hard way: its
one end-to-end run was done by hand and confirmed by the user, with the note that an automated
browser cannot access a directory the user chose (§1).

**One thing here has been run end to end, and the rest have not.** §2's "one prompt" was measured by
the user in their own Chromium on 2026-10-03, and the save around it worked; §3's `move()` probe and
§1's port check carry dates because they are measurements already taken. Everything else is owed, and
each says what it decides, so that a later change to the code can be checked against an answer rather
than a guess.

## 1. The drop door — measured 2026-10-03, and now the only item that decides code

**What the probe showed, in the user's Chrome (154.0.8037.97, Windows):** a folder dragged from the file
manager gives a real handle — `item.kind: file`, `getAsFileSystemHandle: function`,
`handle: directory`, `name: test` — the drop carries activation (`isActive=true hasBeenActive=true`),
and the folder it was given was `query readwrite, before asking: granted`. **So the door is
implementable, and the app's own silence was a bug in the app**: `DropItem` called the member
`handle()`, with a comment claiming `DataTransferItem` "satisfies this as it stands". It does not, and
it could not complain — the member is optional, so an item with `kind` and nothing else satisfied the
type. Every folder drag came back as "cancelled" in silence. Fixed, with a test that fails when the
name is put back.

Two questions are still open here, and both are one drag each with a **folder the browser has not been
given yet** (the run above was confounded — its own warning says so): what a *fresh* drop carries, and
whether the ask still works after an `await` (the second mode). That decides whether the drop door can
be opened without a prompt of its own, or whether it has to ask — and where in the drop handler.

**And a second bug, found the same way and not yet fixed: two handlers want every drop.** The canvas's
drop zone sits inside the shell's, and it does not stop propagation, so a dragged *folder* is read as
pictures first: the user saw "test 不是图片" — a skip row about the folder itself — in both browsers.
Whose drop a mixed drag is, and whether the canvas should ignore a drag that carries a folder, is a
rule the design never wrote down; `local-files.md` §4 describes the two doors without saying what
happens when one drag carries both.

> **2026-10-03: the probe page is not the way to do the rest of this.** The user dragged a project folder
> onto the app and got a complaint that it "is not an image" — the canvas's own drop handler, which sits
> *inside* the shell's and does not stop propagation, tried to ingest the folder as pictures. The shell's
> door then did nothing at all. So the question is no longer "what does the API report" but "which
> handler owns which drop, and why is the failure silent"; answering it needs one drag and a log, not
> this page. The probe stays until that is settled — its own comment says to delete it once the answers
> are in — and §4 of `local-files.md` is where the door itself is described.

The one open question about this door is the one the reference does not answer: **what permission
does a dropped handle arrive with, and is asking for `readwrite` still a gesture after an `await`?**
The picker does not transfer: it is asked for `readwrite` at the moment it is shown, so its answer
says nothing about a folder that arrived by drag.

**How to run it.** The probe is a file rather than a snippet: `prompt-atlas/app/drop-probe.html`. It
sits at the app's root, which is what makes the dev server the app already has serve it — and served
it has to be, because `file://` gives an opaque origin and **IndexedDB refuses those**, which is half
of what the probe measures. Vite's build takes `index.html` only, so the file never ships. It says
all of this at the top of itself, and it is deleted once these answers are written down here.

    cd prompt-atlas/app && bun run dev

then open **the URL it prints**, with `/drop-probe.html` on the end, and drop **a folder** on the
box — **any** folder. The probe reads no project file: every question it asks is about the *handle*
a drop hands over, so an empty folder answers the same as a full one, and a project-shaped one is
only more realistic. Read the port from that output rather than assuming 5173: another project's dev
server is answering on 5173 on this machine, Vite falls back to 5174 for this one, and asking the
*wrong* server for this path gets a `200` — its own `index.html`, through the SPA fallback. Measured
2026-10-03: started from `prompt-atlas/app`, `/drop-probe.html` comes back carrying the probe's own
markup; the same path on the other project's server does not.

Run it **twice**, in the two modes on the page, with **two different folders**. A grant is remembered
for the session, so dropping the same folder twice measures nothing the second time — and the probe
says so itself when `query readwrite` already reads `granted` before it has asked. The second mode is
the one that matters: it awaits a real read of the folder, which is the shape of what the open flow
does between taking the handle and needing to write.

Then **reload**. The second half runs on every load and reports what a handle stored before the
reload says about its permission now.

The **picker** button is there for comparison, and for a smaller claim of §4's: that one prompt
covers read *and* write, because the picker is asked for `readwrite` when it is shown. If that read
comes back `granted` with no second dialog, §4 holds.

What each line decides, so that the code can be written to the answer rather than around it:

| Line | What it decides |
| --- | --- |
| `handle: directory` | That the second door exists at all, in this browser |
| `item.kind: file` beside it | §4's trap, visible: the drag interface says `"file"` for a folder, which is why only the handle can answer the question |
| `query readwrite, before asking` | Whether a drop is enough to save into the folder by itself. **`granted` here means the run is confounded** — the folder was already granted, and the ask below proves nothing |
| `request readwrite: granted`, in the *await first* mode | **Where the ask may live.** If it still says `granted` after a read of the folder, the open flow may await first and ask afterwards; if it throws or says `denied`, the ask has to be the first thing the drop handler does |
| `after a read of N entries, +N ms: isActive=…` | The *reason* for that answer rather than the answer: whether the browser still considers the page activated. Worth having on the day the answer is no |
| `stored — reload this page for the second half` | That a dropped folder can join the recents list — the same structured-clone question the picker's handle already answers |
| `remembered … read: … readwrite: …`, on load | That §4 is right that permission does not survive the session, and therefore that the button offering a recent project has to be a button |

## 2. The picker — one answered end to end, the rest owed to a run

**One prompt, not two — answered 2026-10-03, by the user, in their own Chromium.** They pressed `保存`
with work on the canvas and picked a folder; **the browser asked once, at the picker**, and nothing was
asked again — not on the open that followed it, not on the save. That is §4's claim holding in a real
browser, which nothing in this document had managed before.

The blocker was one missing argument, and it was found by reading rather than by running: `pickFolder`
called `showDirectoryPicker()` with **no options at all**, which grants read only, so the save path's
`writable()` would have asked a second time. What made it invisible is the part worth keeping: `picker()`
was typed `() => Promise<RawFolder>` — a function type with **no parameter list** — so passing
`{ mode: 'readwrite' }` was a *type error* and omitting it was not, while the comment directly above the
call said the opposite of what the line did. The type carries the options now, and
`tests/logic/fsa-browser.test.ts` asserts the argument; putting the defect back makes that test fail,
which is how the fix was checked. The second dialog the old code would have produced was **never
observed**: it was read out of the code, and removing the ask is what closed this item.

The rest, now that the wiring has landed:

- **A cancelled picker is not an error.** Close the dialog with Escape and with Cancel: the app must
  say nothing rather than report a failure.
- **A folder the browser will not write to — answered 2026-10-03, and the two browsers behaved
  differently.** In the user's Chrome, picking `C:\Windows` made **Chrome itself** warn that a system
  path cannot be opened — the user is told, by the browser — and nothing loaded; the refusal reaches
  the app as a *cancelled pick*, which `pickFolder` collapses with a user's `Escape` on purpose
  ("there is no second picker to offer, and the caller's choice is the same either way"). So §5.4's
  important half holds — nothing half-opened, and it does not read as a generic save failure — and its
  other half does not: **in the app's own words, "that folder is not writable" and "you cancelled" are
  the same silence.** Whether to split them is the app's question, not a browser's.
  In the **editor's own browser tab the same click froze the tab** — Electron's picker, not this app's
  code — which is worth knowing for a different reason: **picker and drag experiments belong in a real
  browser**, and the editor's tab is for the tests and the layout. (`chrome://` does not open there
  either, which is why §3's version line came from the user too.)
- **`assets/` is created by the first save — answered 2026-10-03, by the user.** A project folder they
  saved into holds `test.atlas.json` **and** `assets/`, with the images that were uploaded as nodes
  before the save inside it. That is `collect` working: what the import door read is copied in rather
  than linked (§5.2).
- **The download fallback — not a measurement, and not code either.** *Found 2026-10-03, while
  answering "is any of this still worth running".* There is nothing here to measure: `src/` has no
  download path at all, so with a refused write the record stays in the tab and **there is no way to
  get the JSON out**. §5.4 decided this — "the record is already a string, so a refused save can be
  offered as a download of the same JSON rather than thrown away … the plan should take it" — and the
  plan did not. It is the third item of that kind, beside the leftover offer and the non-atomic notice,
  and `TODO.md` holds all three with the symptom that would bring each forward.

## 3. `move()` — measured 2026-10-03, on the user's Chromium

**The version line, captured 2026-10-03: `154.0.8037.97 (Official Build) (64-bit)`** — Chrome on
Windows, read from `chrome://version` in the browser the measurement below was made in. (`chrome://`
URLs cannot be opened in the editor's own browser tab, which is where the earlier probe was run, so this
is the one field that had to come from the user's browser rather than from a page.)

`showDirectoryPicker({ mode: 'readwrite' })` → `perm: granted`; a file written into the folder;
`tmpHandle.move(dirHandle, 'atlas-moved.txt')` → `RENAME OK → atlas-moved.txt`; cleaned up. The
reference says `move()` is "behind a flag for files if the source or destination is outside of the
OPFS"; on this browser it is not. The app therefore **detects** rather than assumes (§5.1).

Re-run it after a browser major version, and note the version line this time — the drop probe prints
it. What to look for: with `move()` gone, a save still lands (the fallback), and the notice
says it was not atomic.

## 4. What a refusal looks like

- **Storage refused** — a private window: the tool opens projects and forgets them. The recents
  list is empty and nothing reports an error.
- **A remembered folder that has moved or gone.** Its handle still exists; the listing throws
  `NotFoundError`. The answer is the second door (§4) — drop the folder again — and not a crash.
- **Two tabs, one folder.** §5.4's honest limit: the second tab is not *detected*. What notices is
  the `lastModified` comparison on save, and the message says the file changed rather than blaming
  the tab.
