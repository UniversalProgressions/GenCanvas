# The File System Access checklist

What cannot be tested, and how it is checked instead.

`local-files.md` §6 says it plainly: Chromium's pickers and drops are native, so no driver can reach
them, and the FSA layer in `app/src/lib/fsa/` is therefore split — everything *after* the handle is
tested against a fake (`app/tests/fake-fs.ts`), and the handling of the handle itself is checked
here, by hand, in a browser. The prototype in this repository already learned this the hard way: its
one end-to-end run was done by hand and confirmed by the user, with the note that an automated
browser cannot access a directory the user chose (§1).

**Nothing here has been run end to end yet.** Two entries carry a date because they are measurements
already taken; the rest are owed, and each says what it decides, so that a later change to the code
can be checked against an answer rather than a guess.

## 1. The drop door — to be measured

The one open question about this door is the one the reference does not answer: **what permission
does a dropped handle arrive with, and is asking for `readwrite` still a gesture after an `await`?**
The picker does not transfer: it is asked for `readwrite` at the moment it is shown, so its answer
says nothing about a folder that arrived by drag.

Save this as `probe.html`, open it, and drop a **project folder** on it:

```html
<!doctype html>
<meta charset="utf-8" />
<title>drop probe</title>
<style>
  #z { height: 70vh; border: 2px dashed #888; display: grid; place-items: center }
</style>
<div id="z">drop a project folder here</div>
<pre id="out"></pre>
<script>
const say = (line) => { out.textContent += line + '\n'; console.log(line); };

z.addEventListener('dragover', (e) => e.preventDefault());

z.addEventListener('drop', async (e) => {
  e.preventDefault();
  // The version line, which is also what the `move()` measurement below never captured.
  say(`browser: ${navigator.userAgent}`);
  say(`secure context: ${window.isSecureContext}`);

  const item = [...e.dataTransfer.items].find((i) => i.kind === 'file');
  if (item === undefined) return say('nothing dropped that this page can see');
  say(
    `item.kind: ${item.kind} | getAsFileSystemHandle: ` +
      `${typeof item.getAsFileSystemHandle}`,
  );

  const handle = await item.getAsFileSystemHandle();
  say(`handle: ${handle === null ? 'null' : handle.kind}`);
  if (handle === null || handle.kind !== 'directory') return;

  say(`name: ${handle.name}`);
  say(`query read: ${await handle.queryPermission({ mode: 'read' })}`);
  say(`query readwrite: ${await handle.queryPermission({ mode: 'readwrite' })}`);

  let count = 0;
  for await (const _ of handle.keys()) count += 1;
  say(`files in it: ${count}`);

  // The sequence question: the awaits above have spent the gesture. Does asking still work?
  try {
    say(
      `request readwrite after awaits: ` +
        `${await handle.requestPermission({ mode: 'readwrite' })}`,
    );
  } catch (error) {
    say(`request readwrite after awaits threw: ${error.name}: ${error.message}`);
  }

  // And whether a dropped handle can be remembered at all.
  const db = await new Promise((done) => {
    const open = indexedDB.open('probe', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('h', { keyPath: 'name' });
    open.onsuccess = () => done(open.result);
    open.onerror = () => done(undefined);
  });
  if (db === undefined) return say('IndexedDB: refused');

  await new Promise((done) => {
    const transaction = db.transaction('h', 'readwrite');
    transaction.objectStore('h').put({ name: handle.name, handle });
    // Resolved on the transaction, not on the request: a write is done when it commits, and a
    // quota failure reports itself here rather than on the `put`.
    transaction.oncomplete = done;
    transaction.onerror = done;
    transaction.onabort = done;
  });
  db.close();
  say('stored in IndexedDB — now reload this page for the second half');
});

// The second half: what a remembered handle says about permission after a reload. Run on every
// load, and quietly does nothing until the first half has been run once.
(async () => {
  let db;
  try {
    db = await new Promise((done) => {
      const open = indexedDB.open('probe', 1);
      open.onsuccess = () => done(open.result);
      open.onerror = () => done(undefined);
    });
    if (db === undefined) return;
    const rows = await new Promise((done) => {
      const request = db.transaction('h', 'readonly').objectStore('h').getAll();
      request.onsuccess = () => done(request.result);
      request.onerror = () => done([]);
    });
    for (const row of rows) {
      say(
        `after a reload — ${row.name} | read: ` +
          `${await row.handle.queryPermission({ mode: 'read' })} | readwrite: ` +
          `${await row.handle.queryPermission({ mode: 'readwrite' })}`,
      );
    }
  } catch {
    // No store yet, which means the first half has not been run. Nothing to say.
  } finally {
    db?.close();
  }
})();
</script>
```

What each line decides, so that the code can be written to the answer rather than around it:

| Line | What it decides |
| --- | --- |
| `handle: directory` | That the second door exists at all, in this browser |
| `query readwrite` | Whether a drop is enough to save into the folder, or whether the app has to ask — and a save that cannot write is a project that cannot be saved back |
| `request readwrite after awaits` | **Where the ask may live.** If it still says `granted`, the open flow can await the picker-less work first and ask afterwards; if it throws or says `denied`, the ask has to be the first thing the drop handler does, before any read |
| `stored in IndexedDB` | That a dropped folder can join the recents list — the same structured-clone question the picker's handle already answers |
| `after a reload` | That §4 is right about permission not surviving the session, and that the button offering a recent project has to be a button |

## 2. The picker — to be run when the wiring lands

- **One prompt, not two.** Opening then saving must ask once. §4's reason for
  `showDirectoryPicker({ mode: 'readwrite' })`, and the thing a reader of the code cannot see.
- **A cancelled picker is not an error.** Close the dialog with Escape and with Cancel: the app must
  say nothing rather than report a failure.
- **A folder the browser will not write to.** The reference warns that "the browser may limit the
  user's ability to save to certain folders, for example, core operating system folders" and then
  asks for another. Pick one, and check that it reads as "that folder, not that write" — §5.4.
- **The download fallback.** With write permission refused, the record has to come out as a file
  rather than a notice. §6 calls this the one place the server-era design was *stronger*, so it is
  the one place a regression would be invisible.
- **`assets/` is created by the first save** into a folder that has none, and `collect` copies a
  linked image in rather than losing it.

## 3. `move()` — measured 2026-10-03, on the user's Chromium

`showDirectoryPicker({ mode: 'readwrite' })` → `perm: granted`; a file written into the folder;
`tmpHandle.move(dirHandle, 'atlas-moved.txt')` → `RENAME OK → atlas-moved.txt`; cleaned up. The
reference says `move()` is "behind a flag for files if the source or destination is outside of the
OPFS"; on this browser it is not. The app therefore **detects** rather than assumes (§5.1).

Re-run it after a browser major version, and note the version line this time — the probe above
prints it. What to look for: with `move()` gone, a save still lands (the fallback), and the notice
says it was not atomic.

## 4. What a refusal looks like

- **Storage refused** — a private window: the tool opens projects and forgets them. The recents
  list is empty and nothing reports an error.
- **A remembered folder that has moved or gone.** Its handle still exists; the listing throws
  `NotFoundError`. The answer is the second door (§4) — drop the folder again — and not a crash.
- **Two tabs, one folder.** §5.4's honest limit: the second tab is not *detected*. What notices is
  the `lastModified` comparison on save, and the message says the file changed rather than blaming
  the tab.
