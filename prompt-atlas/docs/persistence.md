# Prompt Atlas — persistence

How a project is saved, opened, and kept consistent with the files on disk.
Agreed 2026-10-02. Nothing in the app talks to the backend yet; asset identity is
the one part built so far (`shared/src/atlas/hash.ts`).

The backend is `prompt-atlas-server`. It is needed because a page cannot read or
write arbitrary paths on disk: a dropped file carries no path at all (see
"Dropped files carry no path"), and a project file references images that live
wherever they live.

## 0. Two doors, one format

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
      ]                                           // the batch, frozen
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
| 3 | Browser | On save: `POST /api/assets` with the bytes of every asset that has no home on disk yet |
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
| 4 | Browser | Build nodes from the digests; covers via `<img src="/api/asset/<hash>">`, lazily |
| 5 | Server | On save, write the JSON with **absolute** paths; the files stay put |

This is the shape of "my renders are in the ComfyUI output folder and I do not
want a second copy". The user pays one path, once — not per open.

## 6. Opening a project

Entries: drag the `*.atlas.json` in; pick from the server's recent list; later,
pick from an in-app directory browser.

Server steps:

1. Validate `format` / `version`.
2. Resolve `root`. If it is gone → "this project's folder is missing", offering to
   point at its new location.
3. Resolve each asset: relative → joined onto `root`; absolute → as-is.
4. **Read + hash + parse** every asset. Parameters are not in the JSON, so the
   file has to be read anyway, and hashing is a by-product at 0.72 ms/image.
   Three outcomes:
   - **missing** → placeholder cover + issue badge; the node still appears;
   - **changed** (hash ≠ recorded) → parse the new file, badge it as changed;
   - **unchanged** → normal.
5. Rebuild nodes from the frozen `nodes[].images`; do not regroup.
6. Return the graph + digests; the browser renders and covers stream in lazily.

A missing or changed file **never blocks opening a project**. A byte-level
verification pass is therefore not a separate feature — it falls out of opening.
The manual "verify" action remains for checking without re-parsing (and would
become the cheap path if opening ever goes lazy).

During a session the server keeps a `hash → absolute path` table for the open
project, so asset URLs carry only a hash. Paths never appear in URLs, and
collected and linked assets are addressed identically.

## 7. The two patches

Both are bounded by `root`, and both only ever touch `assets/`.

**Collect — bring outside files in.** For every asset whose path is absolute:
copy to `assets/<name>-<hash8>.<ext>`, rewrite the path to relative, keep the
hash. Reports copied / already inside / missing. If a file with the same hash is
already in `assets/` (the same image referenced twice), it is **not** copied
again — the existing file is reused. "Save and collect everything" is this
operation applied to the whole project, so a linked project can become a
self-contained one.

**Prune — find orphans.** Hash every file in `assets/`; anything whose hash is not
in the project's referenced set is an orphan, offered for deletion. Judging by
hash rather than filename means a renamed asset is not mistaken for an orphan.

## 8. Backend API surface (sketch)

| Endpoint | Purpose |
| --- | --- |
| `POST /api/import/scan` | `{dir}` → digests (door B) |
| `POST /api/assets` | bytes → `{hash, relativePath}` (door A) |
| `GET /api/asset/<hash>` | image bytes, for covers and the inspector |
| `POST /api/project/open` | `{json}` or `{path}` → graph + digests + asset states |
| `POST /api/project/save` | graph → written atomically |
| `POST /api/project/collect` | bring outside assets in |
| `POST /api/project/prune` | list orphans (delete is a second, confirmed call) |
| `GET /api/projects/recent` | recent projects |

## 9. Stored vs derived

| In the JSON | Parsed on open |
| --- | --- |
| Nodes: id, position, note, `pivot`, **image hashes** | Parameters (every field), prompts, software, seeds |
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

## 11. Decisions of record

| Decision | |
| --- | --- |
| Collected assets live in `root/assets/` | Confirmed 2026-10-02 |
| Saving asks for a name; default root `~/atlas-projects/`, "save elsewhere" separate | Confirmed |
| Directory import is recursive, skips hidden, warns past a threshold | Confirmed |
| `size` + `mtime` are stored as change detectors | Confirmed |
| The JSON is two-space indented and human-readable | Confirmed |
| Bytes upload at save time, not at drop | Confirmed |
| Parameters are never stored; they are re-parsed on open | Confirmed |
| Grouping is frozen in the JSON | Confirmed |
| Collecting does not duplicate a hash that is already inside | Confirmed |
| Missing assets become placeholders with an issue badge, never an open failure | Confirmed |
| Identity is SHA-256, computed wherever the bytes are | Confirmed 2026-10-02 |
| Drag ↔ collect, directory import ↔ link | Confirmed |

## 12. Still open

- Issue codes and wording for "missing asset" and "changed asset" (the existing
  `AtlasIssue` union needs new members).
- Whether "recent projects" is a server-side list file or a scan of the default
  root.
- The import threshold (files/size) that triggers a warning.
- Whether the app gets an in-app directory browser, or starts with a path field
  plus recents.
- How the UI expresses a save location for "save elsewhere" (path field first).
