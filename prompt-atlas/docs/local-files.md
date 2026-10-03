# Local files: the tool without a backend

The decision to run Prompt Atlas as a pure front end, with the File System Access API (FSA) in place of
the six persistence routes. Written 2026-10-03 on the `dev` branch, where this work happens; `main` keeps
the server-backed tool as it is until this document's plan is walked through.

`persistence.md` is still the record of *what a project file is* — the format, the refusals, the version
rule. This document is about **where the bytes live and who is allowed to write them**, which is the only
part that changes.

## 1. Read the prototype first

`sd-manga-editor/app` is described in `AGENTS.md` as "currently an FSA prototype". It is in this
repository, it was written by the same hand, and it has already met whatever the platform does when you
pick a directory in anger. **Before writing a line of this, read it.** The value here is not code to copy —
it is the list of things that surprised somebody, which is exactly the list this document would otherwise
have to guess at.

## 2. The decision

| | |
| --- | --- |
| The backend goes | No server, no routes, no port, no process to start. |
| FSA replaces it | `showOpenFilePicker` / `showSaveFilePicker` / `showDirectoryPicker`, chosen **by the user**, never by a path. |
| Opening is a picker | The typed path — the field, the recents list keyed by path, `ROOT_MISSING`'s offer — is replaced by "choose a file or folder", with the handle remembered (see §5). |
| `shared` folds in | With one consumer left, a package boundary buys nothing. Its modules move into the app. |
| Tests are Vitest, all of them | The two `bun test` lanes go with the package and the server (§7). |

## 3. What is kept, and why it survives

None of these ever knew about HTTP, so none of them notice it leaving:

| Kept | Where it lives now |
| --- | --- |
| `AtlasProjectRecord` and the JSON it becomes | `shared/src/atlas/project.ts` → the app |
| `parseRecord`'s three refusals, with the offending field named | `server/src/project.ts` → the app. A file a user picked is no more trustworthy than a request body |
| The version rule (`persistence.md` §3) | unchanged — it is about what a file means, not who wrote it |
| Parameters are never stored; opening re-parses every asset | unchanged, and measured at ~1.1 s per 100 images. This is the cost of parameters that cannot drift from the files |
| Grouping, the parser glue, SHA-256, the issue vocabulary | unchanged |
| Every layout lesson and every fixture lesson in `TODO.md` | unchanged — they were never about the transport |

## 4. What changes shape

**An image's bytes.** Today: hashed, registered server-side, fetched from `GET /asset/<hash>`. With FSA:
the bytes are a local `File`, which is a `Blob`, so `URL.createObjectURL` serves them — the same mechanism
the drop door already uses (`canvas/assets.ts`, `ownLocal`). `displayUrl()` keeps its shape and loses its
second branch.

**"Which project is this write for".** Today: a session token, and the reason `persistence.md` is
emphatic that a path from a caller is never trusted. With FSA the *user* names every target through a
picker, so the threat model does not need defending — the token, the registry, `alreadyOpen`, and
`POST /project/close`'s idempotence all go. This is the single biggest deletion in the change, and the
biggest simplification.

**Recents.** Today a `localStorage` list of paths. Now a list of handles in **IndexedDB** —
`FileSystemHandle` is structured-cloneable, which is what makes "open the last project" possible at all
without a picker click. Two consequences to design rather than discover:

- a handle's permission does not survive a reload on its own; it needs `queryPermission` and, when it
  comes back `prompt`, a `requestPermission` **from a user gesture** — so "reopen my last project" is
  still one click, just a different one, and the button must not look like it will work before it does;
- a handle has a **name, not a path**. The UI must stop implying it knows where a file is: recents show
  names, and nothing can say "the folder this file is in".

## 5. What is lost

Three things, and each needs a replacement that is written down rather than assumed.

### 5.1 Atomic saves — the one real downgrade

`persistence.md` §3 promises: "Written atomically (temp file + rename), so a crash mid-save cannot corrupt
a project". **FSA has no rename.** `createWritable()` truncates and writes in place, so a crash during a
write leaves a half file, and the promise cannot be kept as written.

What FSA does allow, and what this design proposes:

1. write the whole record to `name.atlas.json.tmp` and close it;
2. **read it back and run it through `parseRecord`** — a file we cannot read is not written to the target;
3. write the target from the verified bytes;
4. delete the `.tmp` only after the target's own read-back parses.

This is a *downgrade*, and it is stated as one: step 3 is not atomic, and a crash inside it can still
leave a half-written project file. What makes it survivable is that the `.tmp` from step 1 is still there
and **the next open offers it** — so the worst case is "the last save is recoverable by hand" rather than
"the journal is gone". `assets/` copies are never the thing being rewritten, so images cannot be lost this
way at all.

If the prototype in §1 has a better answer, take it; this is the part of the plan most worth replacing.

### 5.2 Opening by path

Gone, and not recoverable: FSA gives handles, not paths, and no API turns one into the other. Door B's
current shape — type `/home/you/renders` and the server reads it — becomes "pick the folder", which is
what a user has to do anyway on a machine without a server. Accepted 2026-10-03.

### 5.3 One browser

`showDirectoryPicker` is Chromium-only; Safari does not have it and Firefox has none of FSA. So the tool
becomes Chromium-only, and the PWA step in §8 inherits that. Acceptable for a personal tool, and written
down so that nobody later mistakes it for a bug.

Narrower, and worth saying because it is easy to overstate: **the same file open in two tabs is no longer
*detected*.** There is no registry to share. What can still be done is comparing the target's
`lastModified` (from a fresh `getFile()`) against what was read — which catches a change, but cannot say
whose. That check is cheap and should stay; the *warning* is what goes.

## 6. The browser-only surface, behind an interface

**FSA cannot be driven end to end in a test.** Chromium's pickers are native: Playwright cannot click
`showOpenFilePicker`, and there is no CDP call that answers it. So the choice is between a layer nothing
tests and a layer behind an interface — and the repository already has the second shape: `App` takes an
injected `importDirectory` and "renders the outcome and is not allowed to know there is a server"
(`directory-source.ts`).

So: one module owns every FSA call and exports the narrow surface the app needs — open a project, open a
folder for scanning, save a record, write an asset, delete a path, ask for permission again. Tests use a
**fake** that implements the same surface over an in-memory tree, and the real one is checked by hand, in
a browser, with a checklist written beside it.

What the fake has to be able to do, decided here because it is what makes the tests worth having:
truncate mid-write (to prove the §5.1 recovery path), refuse permission (to prove the re-prompt), and
return a file whose `lastModified` moved (to prove §5.3's check).

## 7. The test migration

| Today | After | Notes |
| --- | --- | --- |
| `shared`, 205 tests, `bun test` | Vitest, same tests, moved with the code | `bun:test` imports become `vitest`. Check for Bun-only APIs first — `Bun.file`, fixtures, `toMatchSnapshot` differences |
| `server`, 69 tests, `bun test` | **split** | Domain half moves (the refusals, hashing, the round trip, the version rule); protocol half goes with the routes (CORS, preflight, the route table, everything driven through `app.handle`) |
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
- `docs/api-wiring.md`'s "Running the toolbox" decides a *composer* for tools that have backends. With
  this tool having none, that section's premise loses a tool. It needs a note saying so, and the question
  it leaves — what `/` serves when there is nothing to serve — is now about static hosting rather than
  about Elysia.
- `TODO.md`'s "Known, and waiting for the problem" loses most of its items by deletion rather than by
  decision: the `elysia` alias, the guard, the error surface and the idle timeout all exist because there
  is no server now. Each one should be **struck with a reason**, not removed quietly.

## 10. Open questions

- Where the folded-in `shared` code lives: `app/src/lib/` keeps it flat and finds it near the canvas it
  serves; a `app/src/domain/` says out loud that it is transport-free. The second is more honest and is
  the one I would try first.
- Whether the app should still offer to work from a *folder copy* (`assets/` beside the file, which is
  what makes a project portable between machines). FSA makes both easy; the format already supports both.
- What a second pick of the *same* folder does — a duplicate handle, or a "you already have this open"
  check by comparing names. Cheap either way, and the answer decides whether §5.3's loss matters at all.

## 11. Decisions of record

| Decision | |
| --- | --- |
| The tool becomes a pure front end using FSA | Confirmed 2026-10-03 |
| Opening is a picker plus a remembered handle; the typed path is given up | Confirmed 2026-10-03 |
| `shared` folds into the app | Confirmed 2026-10-03 |
| All tests move to Vitest | Confirmed 2026-10-03 |
| Atomicity is downgraded to temp-file-plus-verify, and said out loud | Proposed 2026-10-03 — §5.1 is the part most worth replacing with what the prototype knows |
| The FSA layer sits behind one interface, with a fake for tests and a manual checklist for the real thing | Proposed 2026-10-03 |
| `persistence.md` and `api-wiring.md` get dated notes rather than edits | Proposed 2026-10-03 |
