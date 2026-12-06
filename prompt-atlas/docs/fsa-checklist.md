# The File System Access checklist

> **Historical since 2026-12-05.** Storage moved to the SD Toolbox platform (`central-storage.md`,
> `../../docs/platform/structure.md`), so the five owed checks in §0 and the FSA drop/picker checks
> no longer gate the app. FSA remains for importing legacy Atlas projects (read-only) and for
> export; that path will get its own shorter checklist when phase 1b lands. The measurements below are kept because they are still the record of what this
> browser did, and because the import picker inherits the same native-dialog constraints.

What cannot be tested, and how it is checked instead.

`local-files.md` §6 says it plainly: Chromium's pickers and drops are native, so no driver can reach
them, and the FSA layer in `app/src/lib/fsa/` is therefore split — everything *after* the handle is
tested against a fake (`app/tests/fake-fs.ts`), and the handling of the handle itself is checked
here, by hand, in a browser. The prototype in this repository already learned this the hard way: its
one end-to-end run was done by hand and confirmed by the user, with the note that an automated
browser cannot access a directory the user chose (§1).

**Almost all of this has been run now.** §1's drop door and §2's picker items were measured by the user
in their own Chrome on 2026-10-03, and §3 carries a date because it was measured too. What is still owed
is written beside each item, so that a later change to the code can be checked against an answer rather
than a guess.

## 0. The five that need a person — owed, 2026-10-04

*Added at the user's request: the owed items were scattered across §2 and §4, and an owed item in the
middle of an answered document is an item that gets forgotten.* **This is the list to run.** Each of the
five needs a native dialog, a real window, or a real second tab, so no driver can do them — the two that
did look automatable were done that way (§2's no-FSA and half-API browsers, both measured). When one is
run: **write the answer beside it here and date it**, the way every other section of this document works.

| # | What to run | What to look for | Where the detail is |
| --- | --- | --- | --- |
| 1 | **A cancelled picker.** Press 「打开项目…」, then close Chrome's dialog with **Escape**; repeat and press **Cancel** | **Silence**: no failure, no "cancelled" message, the canvas unchanged, the buttons usable again. (`pickFolder` merges "user cancelled" and "the browser refused" into one `cancelled` on purpose, so this run is what checks that the merge is safe) | §2 |
| 2 | **A private window.** Open `http://localhost:5173` in an incognito window (the dev server is enough; no project needed) | The page opens, **the recents list is empty, nothing reports an error**; then open a project, work a little, close the window and open a new one — the list is empty again, because a handle is remembered and a *grant* is not (§4) | §4 |
| 3 | **A folder that has moved.** Open a project (it joins the recents), close the tab, rename or move that folder in the file manager, reload the page and press its entry | One readable refusal (`that folder is gone, or cannot be read`), **not a crash**; then **drag the folder onto the page** and it opens — which is the whole reason the second door exists | §4 |
| 4 | **Two tabs, one folder.** Open the same project in two tabs, save in the first, then press 保存 in the second | The second says the file on disk is not the one it read (`PROJECT_CHANGED_ON_DISK`) and offers **覆盖 / 重新载入**. It does *not* detect the other tab — the design's stated limit, there is no registry to share | §4 |
| 5 | **A save whose grant has gone.** Open a project; close **every** tab of that origin (a grant lasts until the last one closes) — or reset/block Chrome's 「文件编辑」 permission for the page in its site settings — then reopen, open the project from the recents, put a picture on the canvas and press 保存 | **Two states, both worth seeing.** With the grant *reset*: **one prompt, at the click**, then the save finishes and `assets/` has the file. With it *blocked*: **one** notice about the permission, and **nothing attempted** — not one refusal per picture. **The question the run answers: does Chrome still show that prompt when the click is a moment old?** If it does not, then "ask at the click" has the same gesture problem §6 records for the picker, moved to the save | §4 |

Two of these are worth more than the others, and for opposite reasons: **#5** is the only one whose answer
could change a design decision (the ask is placed at the click *because* a prompt needs the gesture, and
nobody has watched it work in a browser), while **#3** is the one most likely to happen by accident to a
real person — a folder that moved is an ordinary Tuesday.

## 1. The drop door — answered 2026-10-03

**The door itself is verified end to end, by hand, 2026-10-03.** With the fix in place the user dragged
`test4` — a project folder the browser had never been given — onto the app: **Chrome asked once** ("Save
changes to test4?", the same write prompt the probe measured) and the project then loaded. That is the
second thing in this document verified in a real browser, after §2's one prompt, and it is the first
time the drag door has ever worked: before the fix it returned "cancelled" for every folder.

Three more checks closed it the same day, after the rule below and its repair:

| Check | Result |
| --- | --- |
| a project folder dropped **on the canvas** | the project opens, and **no** "is not an image" row — the rule below working |
| pictures dropped on the canvas | nodes, as before — this is the one that was **broken** for an afternoon: the same handler awaited the folder question before reading `files`, and a drag stops handing its data out when the event ends |
| a lone `*.atlas.json` dropped on the page | the sentence appears ("a project is a folder, not a single file"), where there used to be silence |

**One rule was decided the same day, and is code now: two handlers wanted every drop.** The canvas's
drop zone sits inside the shell's and does not stop propagation, so a folder dropped **over the canvas**
was read as pictures first — "test 不是图片", a skip row about the folder itself — while the same drop
elsewhere on the page was clean. The rule is in §4 of `local-files.md` now, as **one drag, one door**: a
drag that carries a folder belongs to the folder door and the canvas steps aside for it, and a project
*file* dropped alone gets a sentence rather than silence or "not an image". Both halves are covered in
`tests/browser/project-ui.test.ts`, and both fail when the old behaviour is put back — the first with a
skip row, the second with no sentence at all.

**What the probe answered, in the user's Chrome (154.0.8037.97, Windows), with folders the browser had
never been given:**

| Question | Answer |
| --- | --- |
| Does a dragged folder arrive as a handle? | Yes — `handle: directory`, `name: test2`, beside `item.kind: file`, which is §4's trap as a measurement: `kind` says "file" and the handle is a directory |
| What does a **fresh** drop carry? | **Read only**: `query read: granted`, `query readwrite, before asking: prompt`. The confounded earlier run is what hid this — the `test` folder had been granted before, so it answered `granted` and proved nothing |
| Does the ask still work after an `await`? | Yes: `after a read of 2 entries, +12 ms: isActive=true`, then `request readwrite: granted`. The `+24634 ms` on that line is the user reading the dialog and pressing **Save changes** — Chrome's own prompt, "Will be able to edit Files in test2". So the ask may live after a read, and the activation a drop provides is still live 12 ms later |
| Does the permission survive a reload? | It survived this one (`remembered test \| read: granted \| readwrite: granted`) — and that is the reference's own rule rather than a contradiction of §4: a grant lasts "until all tabs for its origin are closed", so a reload is not a new visit. §4's claim is about the *next visit*, which needs every tab closed before it can be tested at all |

**What this means for the app.** The drop door cannot get its write grant from a dialog the way §4's
picker door does, so **a folder that arrives by drag is asked for write access when it is opened** — from
`writable()` inside `openProject`, after the drop handler and `acceptDrop`'s one `await` (and, when the
canvas has something on it, after the presence query's listing too). The timing above says that is
comfortable. A user who drags a folder for the first time therefore sees **one** Chrome prompt; that is
the design working, not a second dialog of the kind `pickFolder` used to cause.

**None of that could be seen until the door itself was fixed.** `DropItem` asked for a member no drag
item has — `handle()`, where the interface has `getAsFileSystemHandle()` — with a comment claiming
`DataTransferItem` "satisfies this as it stands". It does not, and it could not complain: the member is
optional, so an item carrying `kind` and nothing else satisfied the type, and every folder came back as
"cancelled" in silence. Fixed, with a test that fails when the name is put back.

**The probe page has no questions left, and it was deleted on 2026-10-03** — which is what its own
comment asked for once the answers were in this file and in §4 of `local-files.md`. What follows is how
the answers were taken rather than a page to go and run today, and it is kept because §3's instruction
applies here too: a browser major version is a reason to measure again, and re-measuring means restoring
that page from git history. The two folders it was given (`test`, `test2`) are scratch folders.

**How to run it.** The probe was a file rather than a snippet: `prompt-atlas/app/drop-probe.html`,
restorable from the commit that deleted it. It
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

## 2. The picker — answered, except the dialog only a person can close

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
- **Three more things were clicked for the first time — 2026-10-03, by the user, all working.**
  **The import door** read a real folder, **subdirectories included** — §5.2's walk, over a disk
  rather than an in-memory folder. **The housekeeping panel's deletion** actually deleted: this was
  the first time any of its four questions reached `removeEntry` on a real folder, and the
  unreferenced files went. **The recents list** survived a reload *and* a closed tab, which is
  §1's table reproduced outside the probe page — the handles in IndexedDB (`stored`/`remembered`)
  doing in the app what they did in the probe. What the same session did *not* exercise is §4's
  second and third entries: a moved folder, and the re-ask for permission on a remembered handle.
- **A browser that has no File System Access API — answered 2026-10-03, in Firefox.** Not by hand: this
  one is reproducible, because Playwright can launch a browser that is not Chromium (`bunx playwright
  install firefox`, then a script against the running dev server, watching the page's console as well).
  What it found:
  - `showDirectoryPicker` absent and `DataTransferItem.prototype.getAsFileSystemHandle` absent — and
    **`FileSystemHandle` *present***, because Firefox has the Origin Private File System without either
    the picker or the permission members. So the bar names **both** required members, and that is the
    finding worth keeping: "no picker" and "nothing can be granted" are independent, and a real browser
    is missing exactly one of them;
  - the bar is the **first child of `.app`**, `role="alert"`, 1280×35 in a 1280-wide window: visible,
    above the header, not dismissible;
  - **all four entries disabled**, and **no console error and no uncaught exception** on the way up —
    which is the check that an unguarded `FileSystemHandle` read somewhere would fail, in the one browser
    that has the constructor and none of the doors.
- **A browser that has only part of the API — answered 2026-10-03, by taking the member away.** A Chromium
  cannot be told to lack the picker, but the member §5.1's downgrade is about can be removed **before the
  app boots**: an init script doing `delete FileSystemFileHandle.prototype.move`. Verified gone
  (`typeof …move === 'undefined'`) and then the page loaded. What it found: a bar with `role="status"`,
  **dismissible**, saying that saving overwrites the project file directly; **both folder entries
  enabled** — the app works, and the bar says what is degraded rather than closing the doors. Stronger
  than the browser lane's version, which stubs `support()`: here the real probe, the derived sentences and
  the code that decides whether a save renames all ran.
- **The download fallback — closed 2026-10-03, by replacement rather than by building it.** The plan was a
  download of the same JSON when a write was refused; the user's argument ended it — a record without its
  pictures is not worth handing over — and what the app does instead is **ask for the permission and
  finish the save** (§4 above, and `local-files.md` §6). The two items it had been listed beside are
  closed too: the non-atomic fact is now known at **load** (the two bars above) rather than reported after
  a save, and the leftover *offer* was dropped with the dead keys, its symptom kept in `TODO.md`.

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
it. What to look for: with `move()` gone, a save still lands (the fallback), and — since 2026-10-03 —
the bar at **load** says the save overwrites the project file directly. That sentence exists because of
this measurement, and it is the one §5.1's fallback had been missing: before it, a browser without
`move()` saved the plain way in silence.

## 4. What a refusal looks like

- **Storage refused** — a private window: the tool opens projects and forgets them. The recents
  list is empty and nothing reports an error.
- **A remembered folder that has moved or gone.** Its handle still exists; the listing throws
  `NotFoundError`. The answer is the second door (§4) — drop the folder again — and not a crash.
- **Two tabs, one folder.** §5.4's honest limit: the second tab is not *detected*. What notices is
  the `lastModified` comparison on save, and the message says the file changed rather than blaming
  the tab.
- **A save in a tab whose grant has gone — owed, since 2026-10-03.** A grant does not survive a session
  (§4), so this is the ordinary state of a tab that came back to a remembered folder; it can also be
  revoked from the browser's own panel while the tab is open. What the app must do is **ask once at the
  click and finish the save**, and what it must not do is report one refused picture per picture — the
  old order, where the images are written before the record and each one came back as a picture that
  could not be written. Both halves are asserted in the logic lane (`project-session.test.ts`: the ask
  before the work, and the retry after a refusal), and nobody has watched it in a browser. **The question
  a run would answer: whether Chrome still shows the prompt when the click that started the save is a
  moment behind it** — which is the gesture problem this document keeps meeting in new places.
