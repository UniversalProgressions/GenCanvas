# Project JSON snapshots: the recovery model

**Status: Phase 1b + Manga M1 implemented 2026-12-06; Manga page/panel images and project asset links are
included. Snapshot restore was drilled against the imported Atlas projects.** This is the recovery design for the project data in GenCanvas. It replaces the heavier PostgreSQL "daily dump + PITR" sketch that
earlier versions of `central-storage.md` carried. The user's instruction was explicit: keep it simple; the
project metadata as JSON is enough to recover from a development mistake.

Scope: **project data** — the Atlas or Manga document (including Manga panel images and geometry), the node
annotations (Atlas), the collection path and the project links. Out of scope for now: image blobs, database schema/migrations, the vocabulary
(re-importable), and the backup directory's own survival.

## 1. The decision

- Every project is snapshotted to **one JSON envelope** before each mutation, with one deliberate
  exception: Manga autosave PUTs (`autosave: true`) skip the pre-save snapshot so a 10-second autosave
  cannot cycle the 20-snapshot history. Manual saves, Manga page auto/manual save, project creation and the
  conflict-overwrite path still snapshot.
- The envelope is written by the server, automatically, not exported by hand.
- Snapshots live on the **host** in `backups/projects/<project-id>/`, outside `data/` and outside
  the repository (gitignored).
- The last **20** snapshots per project are kept.
- Restore is a **CLI** path first: `project:restore` (single file or `--dir`), with a dry run.
- There is **no** PITR, no daily full-database dump and no database snapshot table in this design.

Why: the project's export shape is JSON; the envelope is assembled from the relational tables and
is inspectable, portable, and restored without stopping the database. It covers the scenario the
user named — a development misoperation that damages the project data — without turning a personal
tool into an operations project.

A SQLite file snapshot (`VACUUM INTO`) is still possible later as a whole-database safety net; it is
not required for this recovery model and is not part of phase 1.

## 2. The envelope

One file per snapshot, containing the complete project state:

```jsonc
{
  "format": "sdtoolbox-project-backup",
  "version": 1,
  "exportedAt": "2026-12-05T11:40:00.000Z",
  "project": {
    "id": "4f1c…",
    "kind": "atlas",                     // or "manga"
    "name": "2026-09-oil-study",
    "collectionPath": ["Manga", "Series A"],
    "savedAt": "2026-09-12T…",
    "revision": 12,
    "document": { /* Atlas record (version 1) or MangaDocument (version 1) */ }
  },
  "annotations": [
    {
      "nodeId": "batch-…",
      "note": "欧美画师，人体写实，油画质感，人物偏丰满。",
      "promptExcerpt": "by artist_name, oil painting, realistic, plump, …",
      "tags": ["oil_painting", "realistic", "plump"],
      "subjects": [
        { "kind": "artist", "name": "…", "artistTag": "artist_name", "note": "" }
      ],
      "detachedAt": null,
      "updatedAt": "2026-12-05T…"
    }
  ],
  "links": [
    { "targetProjectId": "9ab2…", "label": "style exploration" }
  ]
}
```

Rules:

- `annotations` includes **detached** rows. Explicit annotation deletion is hard (the design keeps
  it simple), but the snapshot written before that delete preserves the previous state, so a restore
  can bring the annotation back. A backup that omits detached rows is not a complete project state.
- `assets` stores the `project_assets` links (hash, display name, size, mtime) plus the asset MIME.
  Restore recreates the `assets` rows and project links, but not the bytes; keep `data/assets/`
  alongside the snapshots.
- `links` stores target project ids, not names; a target missing at restore time is reported and
  skipped, not invented.
- `collectionPath` is the collection names from the root, so restore can find or create the tree.
- The document is the export shape assembled from the relational rows. On restore it is parsed by
  `parseAtlasDocument` / `parseMangaDocument` and written back to the graph tables; the parser
  versions are the same as the app's. A snapshot from a newer format is refused, not guessed.
- Image bytes are not included. The document's asset hashes and the `assets` links are; a missing
  blob reads as `missing`.

## 3. When it is written

**Before** a project save, an annotation save, an annotation delete, or a project delete:

1. read the current project row, annotations and links;
2. build the envelope;
3. validate it with the same parser the API uses;
4. write to a temporary file in the target directory, `fsync`, then rename to the final name;
5. prune older snapshots for this project (keep 20);
6. only then apply the mutation.

If reading, validation or the snapshot write fails, **the mutation is refused** with a clear
notice. Pruning is best-effort: a failure to delete an old snapshot logs a warning but does not
block the save. A save that cannot produce a
recoverable prior state is not allowed to run. The alternative — "save anyway and warn" — is the
one that loses the good state when the write path is broken.

Snapshot names:

```text
backups/projects/<project-id>/<timestamp>-r<revision>.json
```

`<project-id>` is the UUID; the timestamp is ISO-ish and sortable; the revision is the project's
revision before the mutation. A project with no prior graph state (the first save) can be skipped
because there is nothing to lose, or gets a snapshot after creation. The project row starts at
revision 1; the first mutating save writes 2.

**Concurrency.** Project saves and annotation edits are separate routes; two of them can overlap.
The server serialises snapshot+mutate per project (a per-project advisory lock or an application
lock). The snapshot and the mutation are not one database transaction — the file system is outside
it — so the order is "snapshot, then mutate"; a failed mutation leaves a valid extra snapshot, which
is harmless.

**Retention.** Keep the newest 20 per project. Prune only after a successful write; never delete a
snapshot that is the only one. The cleanup is a small function, not a cron job.

**Location.** `BACKUP_DIR` (default `./backups/projects` on the host) is a host-mounted directory.
If the server runs in a container, `backups/` is a host bind mount, not a container-internal path.
The directory is gitignored and sits outside `data/`. If the host uses a single disk, a disk failure still takes the
database and the snapshots together; an optional external copy is §6.

## 3.1 External backup runbook

Project snapshots protect against a bad save; they are not an external copy. Run the external
backup script periodically, ideally after a meaningful editing session:

```bash
bun run backup:external --to /mnt/d/sdtoolbox-backups
```

It creates:

```text
/mnt/d/sdtoolbox-backups/sdtoolbox-<timestamp>/
├── sdtoolbox.sqlite     # VACUUM INTO copy; WAL included
├── assets/              # content-addressed image bytes
├── projects/            # project JSON snapshots
└── manifest.json        # sizes and DB SHA-256
```

The script verifies the copy by default (`project:verify --hash`, using the copied DB/assets/projects).
Use `--no-verify` only when debugging.

Full restore from an external copy:

1. stop the server;
2. copy `sdtoolbox.sqlite` to `data/sdtoolbox.sqlite`;
3. copy `assets/` to `data/assets`;
4. copy `projects/` to `backups/projects`;
5. run `bun run project:verify --dir <copy>/projects --assets <copy>/assets --hash`;
6. restart the server and open a project.

Partial restore from the external snapshots:

```bash
DATABASE_PATH="$PWD/data/restore.sqlite" bun run db:migrate
DATABASE_PATH="$PWD/data/restore.sqlite" ASSET_DIR="$PWD/external/assets"   bun run project:restore --dir "$PWD/external/projects" --force
```

The recovery drill is not a Windows scheduled task: run it manually, or copy it to the external
disk with the user's normal backup tool. Do not point `--to` inside `data/` or `backups/`; the script
refuses that to avoid recursive copies.

## 4. Restore

The first restore path is a CLI, because it must work when the app or a project page cannot.

```bash
# inspect and validate without writing
bun run project:restore --file "$PWD/backups/projects/<id>/<file>.json" --dry-run

# restore, keeping the project id
bun run project:restore --file ...

# restore as a new project (when the id is already used by a different project)
bun run project:restore --file ... --new-id

# restore every project from a backup directory
bun run project:restore --dir "$PWD/backups/projects" --dry-run
```

Steps (the project row, Atlas document, annotations and links are restored):

1. parse and validate the envelope; a malformed file or a newer `version` is refused with the field
   name;
2. look up the project by id; if a project exists and its `savedAt`/`revision` is newer than the
   snapshot's, require `--force` (the CLI prints both);
3. snapshot the **current** state before restoring, so the restore itself is reversible;
4. in one transaction: upsert the project row (`name`, `kind`, `collection_id`), set its viewport
   from `document.viewport`, replace the Atlas graph rows (`atlas_nodes`, `atlas_node_images`,
   `atlas_edges`) or the Manga pages/panels from the envelope's `document`, replace `project_assets`
   rows (hash/name/size/mtime) from its `assets` array when present, replace the project's Atlas
   annotations (by `node_id`), and replace its links; set `projects.revision`
   to a new value (current + 1, or the snapshot's revision when the project is new) and
   `projects.saved_at` to now, so optimistic concurrency sees a change; the snapshot's revision is
   informational, not restored as the live revision;
5. create the collection path when missing, reusing an existing collection with the same name under
   the same parent; a name collision at a different level is reported, not guessed;
6. report counts: project, annotations, links restored, links skipped;
7. `restore-all`: for each project, use the **latest** snapshot in its directory (by timestamp,
   then revision); create/find collections and projects first, then links, so a link to a project
   later in the same directory resolves. Restoring an old revision of one project uses the
   single-file command. A project that was deleted before the disaster may reappear from its last
   active snapshot; delete it again or add a future `deletedAt` marker.

`--new-id` generates a fresh project id and keeps the document/annotations; links that pointed to
the old id are not rewritten (report them). The normal restore keeps the id so `project_links` and
Manga ↔ Atlas references survive.

If the schema itself is broken, the JSON cannot help: fix or revert the migration, bring the schema
back, then run the restore. If the `projects` table is gone, run the migrations first, then
`project:restore --dir`.

## 5. Migrations and development safety

The JSON snapshot is a data recovery path, not a schema recovery path. The schema still needs the
same discipline:

- migrations are generated (`drizzle-kit generate`), reviewed, and tested on a copy of the database;
- `drizzle-kit push` is not used on the real database;
- destructive changes use expand/contract, and applied migrations are never edited;
- `bun run db:migrate` runs `project:export-all` first and **aborts** if any project cannot be
  exported; the migration is not applied without a complete snapshot set;
- dev, test and the real database are separate SQLite files (`data/sdtoolbox.dev.sqlite`,
  `data/sdtoolbox.test.sqlite`, `data/sdtoolbox.sqlite`); seed/reset scripts refuse to run against
  the real file.

If a bad migration dropped or damaged data, the fix is: stop the server, revert the code/migration
to a working schema, restore the affected projects from JSON, then re-run the migration properly.
A SQLite file snapshot (`VACUUM INTO`) would make that a one-shot restore; the JSON path is per
project and still works.

## 6. Limits and the optional second copy

What this design deliberately does not cover:

| Not covered | Consequence / later step |
| --- | --- |
| Image blobs | documents read with `missing` badges; a separate asset backup/zip export can come later |
| Database schema / migrations | fix/revert the migration; the JSON restores rows, not DDL |
| Vocabulary and import metadata | re-import the merged `danbooru_e621_merged_….csv`; not user data |
| Snapshots on the same disk as the DB | a disk failure takes both; copy `backups/` to another disk/cloud later |
| Direct SQL changes outside the app | no snapshot is written for them; use the CLI/API or take a manual export |
| A backup directory that is deleted | no recovery; the optional external copy is the answer |

**Optional external copy.** A periodic `rsync`/copy of `backups/projects` to an external disk or an
encrypted cloud folder is a one-line cron/script, not a second backup system. It is not part of
phase 1; it is the first thing to add if the data matters beyond one disk. The JSON contains personal
notes and prompts, so an off-machine copy should be encrypted.

**Optional whole-database snapshot.** If a later need appears (schema recovery, other tables, a
single-command full restore), a periodic `VACUUM INTO 'backups/sdtoolbox-YYYY-MM-DD.sqlite'` is a
cheap addition. It is not required for the project-data recovery in this document.

## 7. Phase 1 tasks

- `BACKUP_DIR` in `.env.example`; host `backups/` directory; `.gitignore` entry.
- Server: envelope builder, parser validation, atomic writer, retention, per-project lock; hook
  before project save and before annotation save/delete; fail closed.
- CLI: `project:restore` (also `--dir`), `project:export-all`, `project:import`, `project:verify --hash`.
- `db:migrate` wrapper runs `project:export-all` first.
- Tests:
  - envelope round-trip for Atlas and Manga;
  - annotations (including detached) and links; an explicit delete is recoverable from the
    pre-delete snapshot;
  - collection path create/match;
  - missing link target; malformed JSON; newer version; revision conflict/`--force`;
  - retention keeps 20; a failed snapshot blocks the save;
  - `restore-all` with a link to a project later in the directory.
- `README`/`AGENTS` point at this document; `central-storage.md` §9 points here instead of a database-dump
  paragraph.
- Optional, later: external copy, `VACUUM INTO` file snapshot.

## 8. Dated record

- **2026-12-05** — the user chose the simple JSON recovery model over PITR/daily dumps: a complete
  project envelope, written before every mutation, 20 snapshots per project, stored on the host
  under `backups/`. The earlier PostgreSQL dump + assets tar sketch is replaced. The same day the
  database became SQLite with a fully relational Atlas; the envelope's `document` is assembled from
  those rows and restore writes them back.


## Snapshot retention

Each project keeps the newest `BACKUP_RETENTION` snapshots (default 20, clamped 1–1000). The Storage
panel can prune to a lower count immediately; this is destructive and confirmed before deletion.
Deep asset GC then reclaims resources referenced only by the removed snapshots.
