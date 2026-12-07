# Central storage: SQLite, the relational Atlas, and the folder it replaces

**Status: Phase 1b core and Manga M1 implemented 2026-12-06.** GenCanvas keeps its project data in a single
**SQLite** database file, read and written by one Bun/Elysia process. The Atlas graph is
**fully relational**; `.atlas.json` is the import/export format, not a database column. The Manga
editor is a placeholder in phase 1 and gets its own tables with its editor design. The server/new Atlas app are in `apps/server` and `apps/atlas`; the old FSA app is retired from the
workspaces and kept as historical source.

This replaces the earlier PostgreSQL/JSONB design. The reasons are in `structure.md` §1 and §12 and
the schema discussion: the app is single-user and local, SQLite removes a database service, and a
relational Atlas avoids JSON queries entirely.

Read with:

- `structure.md` — one product, two frontends, two project kinds, backend plugin composition;
- `backups.md` — per-project JSON snapshots and the SQLite file backup;
- `../atlas/style-annotations.md` — annotations, tags and the shared Styles view;
- `../vocabulary.md` — the offline merged Danbooru/e621 vocabulary and its provenance;
- `../atlas/persistence.md` — the Atlas document format, still the import/export shape;
- `api-wiring.md` — the Elysia/Eden traps, current again.

> Relative paths assume the target `docs/` layout from `structure.md`. Until the phase 1 move the
> files now live under `docs/platform/`; the content is the same.

## 1. The decision

| | |
| --- | --- |
| Application | one product, GenCanvas; two frontends, `apps/atlas` and `apps/manga` |
| Projects | one `projects` table with `kind = 'atlas' \| 'manga'`; metadata only, no document column |
| Runtime | Bun; one server process serves the API and the built apps |
| API | Elysia; one `App` composed from `platform`, `atlas` and `manga` plugins; Eden typed client |
| Front end | Svelte 5 + Vite; Manga uses Tailwind 4.3.x, Atlas keeps CSS and adopts Tailwind incrementally |
| Database | **SQLite** (`bun:sqlite`), one file at `data/sdtoolbox.sqlite`; Drizzle `bun-sqlite` |
| Atlas graph | relational: `atlas_nodes`, `atlas_node_images`, `atlas_edges`; no JSON document |
| Assets | server-local disk, content-addressed: `data/assets/<hh>/<sha256>` |
| Organization | a `collections` tree; `project_links` joins Manga and Atlas |
| Annotation | one style annotation per Atlas node; tags in `annotation_tags`; subjects relational |
| Users | one. No authentication, no user tables, no permission model |
| Deployment | local only: bind `127.0.0.1`; one process and one database file |
| FSA | kept for importing legacy Atlas projects and for export only; not the storage layer |

SQLite is the right size for this product: one user, one server process, personal data. The server
is the only writer, so the single-writer model is not a bottleneck; WAL keeps readers from blocking
the writer. There is no database service to start, no port, no connection string, and the file is
easy to copy.

## 2. What stays, what retires

**Stays**

- the Atlas canvas: Svelte Flow, nodes, edges, placement, connection rules, covers, comparison;
- the inspector, the i18n layer, the visual language;
- the Atlas document format, `parseRecord`'s three refusals, and the import/export path;
- metadata parsing, batch grouping, parameter diffing and prompt-tag diffing;
- SHA-256 as asset identity, `storedName` as the export naming rule;
- the Manga research under `research/manga-editor-*`.

**Retires or changes meaning**

| Old | New |
| --- | --- |
| PostgreSQL + JSONB document | SQLite + relational Atlas tables; `.atlas.json` is import/export only |
| `projects.document` | no document column; the API assembles it from rows |
| `text[]` + GIN + `pg_trgm` | `annotation_tags` join table + indexes; `LIKE` for notes |
| Docker Postgres / `pg_dump` | one SQLite file; `VACUUM INTO` for a file snapshot |
| FSA folder as the Atlas project's home | `projects` rows + `data/assets`; FSA is import/export only |
| `fsa/project.ts` open/save/write | API client + server repositories; the read side survives for import |
| `fsa/store.ts` recents | server project list + `collections` |
| `housekeeping.ts` and `Tidy…` | gone; missing assets are reported, orphan blobs can be GC'd later |
| `asset-changed` issue | gone: a hash is the bytes; an asset cannot drift |
| `PROJECT_CHANGED_ON_DISK` | `PROJECT_CHANGED` (409), based on `projects.revision` |
| "the folder is the unit" | `collections` are the hierarchy; a project is identified by id |
| drop a folder to open a project | import a legacy Atlas project folder |
| `local-files.md`, `fsa-checklist.md` | historical; kept for the import/export checks |

## 3. Single user, local only

The user's decision was explicit: **one person, no multi-user, no reserved interface for it**. So:

- no `users`, `sessions`, `owner_id`, `created_by` or `project_members`;
- no login, no registration, no tokens;
- the server binds `127.0.0.1` by default; the deployment note says not to expose it;
- annotations carry timestamps, not authors.

Cheap protections that stay:

- same-origin only; mutating requests require an `Origin` match or a custom client header;
- no user-supplied paths; assets are addressed by SHA-256 only;
- upload size cap, MIME sniff for PNG/JPEG/WebP, and a hash recomputation;
- the server never reads outside `data/assets`, `data/tmp`, `data/vocabulary` (read-only import) and
  the database file; the restore CLI reads `backups/`.

If the service is ever reached from another machine, an access token or a reverse proxy with
authentication has to be added first; that is a migration, and the data model does not pretend
otherwise.

## 4. Repository layout

Target:

```text
sdtoolbox/
  apps/
    atlas/                       # Prompt Atlas SPA: Svelte 5 + Vite + Svelte Flow
      src/app/                   # shell, routes, layout
      src/features/              # projects, assets, styles, atlas, annotations
      src/lib/                   # app-local UI/i18n
    manga/                       # Manga Editor SPA: Svelte 5 + Vite + Tailwind
      src/app/                   # shell, routes, layout
      src/features/              # projects, assets, styles, manga editor
      src/lib/                   # app-local UI/i18n
    server/                      # one Bun + Elysia process
      src/app.ts                 # compose platform + atlas + manga
      src/platform/              # projects, collections, assets, styles, tags
      src/atlas/                 # Atlas document routes, annotations
      src/manga/                 # Manga document open/save
      src/db/schema.ts           # Drizzle SQLite schema
      src/db/client.ts           # bun:sqlite + drizzle
      src/db/repositories/       # queries per feature
      src/storage/               # AssetStore (local disk; S3 later)
      src/import/                # legacy Atlas import, vocabulary import
      drizzle/                   # generated SQL migrations + custom SQL
      tests/
  packages/
    shared/                      # Atlas document, Manga document, DTOs, tag normalization
    web-common/                  # API client, project/collection UI, Styles, i18n, UI primitives
  docs/
    platform/
      structure.md
      central-storage.md
      backups.md
      api-wiring.md
    atlas/
      persistence.md
      comparison.md
      covers.md
      style-annotations.md
      local-files.md             # historical (FSA era)
      fsa-checklist.md           # historical (FSA era)
    manga/
      rebuild.md
    vocabulary.md
  data/                          # runtime, gitignored
    sdtoolbox.sqlite
    sdtoolbox.sqlite-wal / -shm
    assets/<hh>/<sha256>
    vocabulary/                  # local merged CSV; never committed
    tmp/
  backups/                       # project JSON snapshots, gitignored
  research/
  repos/
  .env.example
  AGENTS.md
  README.md
  TODO.md
```

Current state after M1: `apps/atlas`, `apps/server`, `apps/manga`, `packages/shared` and
`packages/web-common` are the product; the old FSA apps are retired from the workspaces and kept as
source history. Design docs live under `docs/platform/`, `docs/atlas/`, `docs/manga/` and `docs/vocabulary.md`.

Package names: `@gencanvas/atlas`, `@gencanvas/manga`, `@gencanvas/server`,
`@gencanvas/shared`, `@gencanvas/web-common`; root workspaces `apps/*` and `packages/*`.

**One TypeScript version** (6.x) across the two apps, server and packages. The root's TypeScript 7
peer stays for tooling only. `drizzle-orm/bun-sqlite` is server-only; the web apps and
`packages/shared` must not import it.

## 5. SQLite setup

```ts
// apps/server/src/db/client.ts
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import * as schema from './schema';

const sqlite = new Database(process.env.DATABASE_PATH ?? 'data/sdtoolbox.sqlite');
sqlite.exec('PRAGMA journal_mode = WAL;');
sqlite.exec('PRAGMA foreign_keys = ON;');
sqlite.exec('PRAGMA busy_timeout = 5000;');
sqlite.exec('PRAGMA synchronous = NORMAL;');

export const db = drizzle(sqlite, { schema });
```

- **WAL** lets the two frontends read while a save writes; there is still one writer, and the server
  is the only process that writes.
- **Foreign keys** are off by default in SQLite; the pragma is required on every connection.
- **`busy_timeout`** makes a concurrent write wait rather than fail immediately.
- **`STRICT` tables** and `CHECK` constraints replace PostgreSQL's type rigor where it matters.
- **IDs** are UUIDs generated by the application (`crypto.randomUUID()`), stored as `TEXT`.
- **Timestamps** are Unix milliseconds (`INTEGER`), mapped to `Date` by Drizzle.
- **Booleans** are `INTEGER` 0/1.
- The file lives on the host (`DATABASE_PATH`); it is not inside a Docker database volume.

**Migrations** use `drizzle-kit` with the SQLite dialect:

```ts
// apps/server/drizzle.config.ts
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_PATH ?? 'data/sdtoolbox.sqlite' },
});
```

- `db:generate` writes SQL migrations; they are reviewed and committed.
- `db:migrate` applies them; it first runs `project:export-all` (`backups.md`).
- `drizzle-kit push` is not used against the real database.
- SQLite's `ALTER TABLE` is limited; destructive changes use the expand/migrate/contract pattern or
  a table rebuild in a migration.
- `STRICT`, expression indexes, FTS or other unsupported DDL go in hand-written migration SQL.
- `drizzle-orm` is still 0.x: pin the exact 0.45.x version (and its matching `drizzle-kit`) and treat
  an upgrade as a reviewed migration, not a floating dependency.

## 6. The database

The Atlas graph is relational. A project save is a **full replacement** of its graph rows inside one
transaction; the row count is small (hundreds of nodes at most) and this keeps the save code simple.

```text
collections
  id TEXT pk
  parent_id TEXT null references collections(id) on delete restrict
  name TEXT not null check (length(trim(name)) > 0)
  position INTEGER not null default 0
  created_at INTEGER not null
  updated_at INTEGER not null
  -- unique sibling names: unique index on (coalesce(parent_id, ''), lower(name))

projects
  id TEXT pk
  collection_id TEXT null references collections(id) on delete restrict
  kind TEXT not null check (kind in ('atlas', 'manga'))
  name TEXT not null check (length(trim(name)) > 0)
  viewport_x REAL not null default 0
  viewport_y REAL not null default 0
  viewport_zoom REAL not null default 1
  revision INTEGER not null default 1 check (revision > 0)
  saved_at INTEGER not null
  created_at INTEGER not null
  updated_at INTEGER not null
  deleted_at INTEGER null

atlas_nodes
  project_id TEXT not null references projects(id) on delete cascade
  node_id TEXT not null
  x REAL not null
  y REAL not null
  note TEXT not null default ''
  pivot INTEGER not null default 0 check (pivot in (0, 1))
  cover TEXT null
  primary key (project_id, node_id)

atlas_node_images
  project_id TEXT not null
  node_id TEXT not null
  hash TEXT not null
  ord INTEGER not null check (ord >= 0)
  primary key (project_id, node_id, hash)
  foreign key (project_id, node_id) references atlas_nodes(project_id, node_id) on delete cascade

atlas_edges
  project_id TEXT not null
  edge_id TEXT not null
  source_id TEXT not null
  target_id TEXT not null
  note TEXT not null default ''
  primary key (project_id, edge_id)
  check (source_id <> target_id)
  foreign key (project_id, source_id) references atlas_nodes(project_id, node_id) on delete cascade
  foreign key (project_id, target_id) references atlas_nodes(project_id, node_id) on delete cascade

assets
  hash TEXT pk
  mime TEXT not null
  size INTEGER not null check (size >= 0)
  storage_key TEXT not null unique
  created_at INTEGER not null

project_assets                 -- the document's asset table, as rows; missing files allowed
  project_id TEXT not null references projects(id) on delete cascade
  hash TEXT not null
  name TEXT not null
  size INTEGER not null check (size >= 0)
  mtime INTEGER not null
  primary key (project_id, hash)

node_style_annotations
  id TEXT pk
  project_id TEXT not null references projects(id) on delete cascade
  node_id TEXT not null check (length(trim(node_id)) > 0)
  note TEXT not null default ''
  prompt_excerpt TEXT not null default ''
  detached_at INTEGER null
  created_at INTEGER not null
  updated_at INTEGER not null
  unique (project_id, node_id)

annotation_tags
  annotation_id TEXT not null references node_style_annotations(id) on delete cascade
  tag TEXT not null
  primary key (annotation_id, tag)

annotation_subjects
  annotation_id TEXT not null references node_style_annotations(id) on delete cascade
  position INTEGER not null check (position >= 0)
  kind TEXT not null check (kind in ('artist', 'material', 'other'))
  name TEXT not null check (length(trim(name)) > 0)
  artist_tag TEXT not null default ''
  note TEXT not null default ''
  primary key (annotation_id, position)

project_links
  source_id TEXT not null references projects(id) on delete cascade
  target_id TEXT not null references projects(id) on delete cascade
  label TEXT not null default ''
  created_at INTEGER not null
  primary key (source_id, target_id)
  check (source_id <> target_id)
```

Manga pages/panels are `manga_pages` and `manga_panels`: page size/background/position, panel
geometry, optional `image_hash`, and the image pan/scale fields. They are deleted and reinserted on
a manga save, like the Atlas graph. The exact model is in `../manga/rebuild.md`.

The vocabulary tables are in `../vocabulary.md`: `vocabulary_imports`, `vocabulary_tags`,
`tag_aliases`. They are in the same SQLite file in v1; the vocabulary is re-importable and is the
largest fixed part of the file.

**Why no JSON document:** every piece the app reads or searches has a table and an index. Node
lookup is a primary-key read; tags are a join; notes use `LIKE`. Nothing calls `json_each` or
`json_extract`, and the database does not carry a duplicate of the exported `.atlas.json`.

**Missing assets.** `atlas_node_images.hash` and `atlas_nodes.cover` are plain text, with no FK:
a legacy project can reference a hash whose blob is gone. `project_assets` keeps its name/size/mtime;
an `assets` row exists only for a blob on disk, so `GET /api/assets/:hash` returns 404 and the client
marks that image missing.
`project_assets` has no FK to `assets` for the same reason.

**Indexes**

- `collections (parent_id)`; `projects (collection_id)`; `projects (kind, deleted_at)`;
- `atlas_nodes (project_id)` (primary key prefix); `atlas_node_images (project_id, node_id)`;
- `atlas_edges (project_id)`; explicit `(project_id, source_id)` and `(project_id, target_id)` indexes
  (SQLite does not auto-index FK child columns);
- `project_assets (hash)`; `project_links (target_id)`;
- `node_style_annotations (project_id)` and unique `(project_id, node_id)`;
- `annotation_tags (tag)`; `annotation_subjects (artist_tag)`;
- `vocabulary_tags (source, category)`, `(post_count desc)`, `(name)`;
- `tag_aliases (alias)`, `(tag)`.

**Collections**

`collections.parent_id` is a self-reference. Cycles are refused by the repository; an empty
collection can be deleted, a non-empty one cannot. Sibling names are unique case-insensitively via
an expression index on `(coalesce(parent_id, ''), lower(name))`; different levels may reuse a name.
Project names are not unique; a duplicate in one collection is a warning.

**Deletion**

`projects.deleted_at` is a soft delete. Graph rows and annotations stay; search and lists exclude
deleted projects. Assets are shared content-addressed blobs; deleting a project never deletes a
blob. A GC script for unreferenced blobs is a later maintenance task.

## 7. Saving and opening an Atlas project

The API still speaks the `.atlas.json` document shape; the database does not store it.

```text
GET    /api/health

GET    /api/collections
POST   /api/collections                  { name, parentId? }
PATCH  /api/collections/:id              { name?, parentId?, position? }
DELETE /api/collections/:id              refuses when non-empty

GET    /api/projects?kind=&collectionId=
GET    /api/projects/:id                  metadata
POST   /api/projects                     { kind, name, collectionId? }
PATCH  /api/projects/:id                 { name?, collectionId? }
DELETE /api/projects/:id                 soft delete
POST   /api/projects/:id/assets          multipart, links the uploaded hashes
GET    /api/assets/:hash                 binary, immutable cache

GET    /api/atlas/projects/:id           assembled document (assets fetched separately)
PUT    /api/atlas/projects/:id           { document, revision }
GET    /api/manga/projects/:id           { document, revision }
PUT    /api/manga/projects/:id           { document, revision }
GET    /api/atlas/projects/:id/annotations
PUT    /api/atlas/projects/:id/nodes/:nodeId/annotation     
DELETE /api/atlas/projects/:id/nodes/:nodeId/annotation    

GET    /api/styles/search?q=&tags=&projectId=&collectionId=&limit=&offset=
GET    /api/styles/projects             
GET    /api/tags?q=&source=&category=   

GET    /api/atlas/projects/:id/export    zip
```

The generic project routes are platform; `/api/atlas/*` is the Atlas feature. Manga routes arrive with M1; the platform can create a
`kind = 'manga'` project in M0 without a document route yet.

**Save** (`PUT /api/atlas/projects/:id`, body `{ document, revision }`):

1. validate `document` with `parseAtlasDocument` / `parseRecord` and refuse the known problems;
2. begin a transaction;
3. `UPDATE projects SET name = ?, viewport_* = ?, revision = revision + 1, saved_at = ?, updated_at = ?
   WHERE id = ? AND revision = ?`; no row means `409 PROJECT_CHANGED`;
4. delete the project's `atlas_edges`, `atlas_node_images`, `atlas_nodes` (in that order);
5. insert nodes, then images, then edges from the document; validate every edge endpoint against the
   new node set first, so a bad edge is a `422` and not an FK `500`;
6. for annotations: `detached_at = now` for node ids no longer present, clear `detached_at` for ids
   that came back;
7. sync `project_assets` from `document.assets` (upsert by `(project_id, hash)`, delete links the
   document no longer names); do not require an `assets` row;
8. commit; return the assembled document and the new revision.

The full replacement is deliberate: it avoids diff logic, and the graph is small. It also means the
document is the single source of truth for the graph, exactly as before.

**Open** (`GET /api/atlas/projects/:id`):

1. read the project row;
2. read nodes, their images (ordered by `ord`), and edges;
3. read `project_assets`; the client fetches each hash from `/api/assets/:hash` and marks a 404 as
   missing (no separate `present` flag in the Phase 1a document);
4. read annotation summaries (active, keyed by node id);
5. assemble the `.atlas.json` document:
   `{ format, version, root, name, savedAt, assets, nodes, edges, viewport }`
   with `assets[].path` omitted in the API and written only on export.

The client still receives the familiar document; nothing above the repository layer knows the graph
is relational.

**Node annotations** are saved separately (`PUT /api/atlas/projects/:id/nodes/:nodeId/annotation`);
they update `node_style_annotations` and `annotation_tags`/`annotation_subjects` and do not touch
`projects.revision`. The node must exist in `atlas_nodes`; the API refuses otherwise. Deleting a node
during a project save detaches the annotation; a detached note is excluded from search but kept.

## 8. The Atlas document mapping

The `.atlas.json` format stays version 1 and `parseRecord` still rebuilds it field by field. The
mapping:

| Document field | Database |
| --- | --- |
| `root` | the project name (documentation only) |
| `name` | `projects.name` |
| `savedAt` | `projects.saved_at` |
| `viewport` | `projects.viewport_x/y/zoom` |
| `assets[]` | `project_assets` rows, joined with `assets` for presence |
| `assets[].path` | export only: `assets/<storedName>` |
| `nodes[]` | `atlas_nodes` + `atlas_node_images` |
| `nodes[].images` | ordered `atlas_node_images.hash` |
| `nodes[].cover` | `atlas_nodes.cover` |
| `edges[]` | `atlas_edges` |
| `format` / `version` | constants on export; the parser validates on import |

Node and edge ids are the client's ids and remain stable. A node's id is the key for its annotation.
Deleting a node detaches the annotation instead of deleting it; a future undo or maintenance view can
reattach it by restoring the same id.

**Manga.** `kind = 'manga'` projects have `manga_pages` and `manga_panels` rows. The document is
assembled and parsed like Atlas; the model and M1 editor are in `../manga/rebuild.md`. `GET/PUT
/api/manga/projects/:id` are implemented; annotations are Atlas-only.

## 9. Import, export, backup

**Importing a legacy Atlas project.** The client keeps a read-only FSA surface:

1. pick a project folder (read permission only);
2. find the project file with the existing `locateIn` rule and read it;
3. read `annotations.json` when the legacy folder has one;
4. upload every asset the document names, verifying the recorded hash against the bytes;
5. create a `kind = 'atlas'` project in a chosen collection, then save the document through the same
   relational save path; a missing file stays in `project_assets` and the client's fetch reads as
`missing`.

The import is a one-way door into the server. It does not write back to the folder.

**Export.** `GET /api/atlas/projects/:id/export` returns a zip:

```text
<project>/
  <project>.atlas.json
  annotations.json
  assets/<storedName>
```

The document is assembled from the relational tables; `annotations.json` has its own format/version
and is described in `../atlas/style-annotations.md`. Detached annotations are not exported (the
recovery envelope in `backups.md` includes them). The Atlas format is not bumped.

**Backup.** Project data is backed up as **per-project JSON envelopes** before every project or
annotation mutation, keeping the last 20 per project on the host in `backups/projects/`. The
envelope's `document` is assembled from the relational rows; restore writes rows back, not a JSON
column. The full model and limits are in `backups.md`. A SQLite file snapshot (`VACUUM INTO`) is an
optional whole-database copy; it is not required for project recovery.

## 10. What the client loses and gains

**Loses:** offline use, the folder picker as a save target, local-file change detection, the
housekeeping panel, the "one prompt covers read and write" story, and the promise that the project is
a folder the user can open in a file manager. The export zip is the replacement for the last one.

**Gains:** one project list for both tools, immutable assets, a cross-project style search, a
database that can answer the annotation questions without JSON scans, and a platform the Manga
editor shares without a second backend or a database service.

## 11. Implementation order

| Phase | Work | Exit |
| --- | --- | --- |
| 0 | `structure.md`, this document, `backups.md`, `../atlas/style-annotations.md`, `../vocabulary.md`; update `AGENTS.md`, `README.md`, `TODO.md`; Manga rebuild note; mark FSA docs historical | documents reviewed |
| 1a (done) | `apps/atlas` + `apps/server` + `packages/shared` + `packages/web-common`; SQLite client/PRAGMAs + Drizzle schema/migrations; `platform` plugin (collections/projects/assets); `atlas` plugin (document save/open, graph tables); Atlas shell + Library + port; project JSON snapshots + `project:restore` | an Atlas project round-trips through the server, can be restored from a snapshot, and the database has no JSON document |
| 1b (done) | annotations + Styles; `annotation_tags`/`LIKE` search; vocabulary import; legacy Atlas import/export; retire FSA storage/Tidy/recents; `apps/manga` scaffold + Manga project kind + placeholder | an old Atlas folder imports, opens and exports; Styles works in the Atlas app; a Manga project can be created but has no editor |
| 2 (done) | Manga tables/document design + M1 basic editor (pages, panels, images, save, PNG export) | a simple manga page can be created, saved, reopened and exported |
| 3 | Manga M2/M3; Atlas ↔ Manga project links; cross-tool capture | both apps share projects, assets and styles through the platform |
| 4 | migrate all Atlas projects; SQLite file backup/restore drill; cleanup; E2E/performance | no storage path depends on FSA; restore tested |

The Atlas tests (481 at the time of the merge) are the safety net for phase 1.

## 12. Not decided here

- **Manga tables.** Pages/panels/layers/columns or a document table; designed with M1.
- **Orphan asset GC.** When a blob loses its last `project_assets` reference, when to delete it, and
  whether a storage panel is worth it. The save path never deletes blobs.
- **Detached annotations.** Kept and excluded from search; a maintenance view is open.
- **FTS5.** Not in v1; `LIKE` at personal scale. Revisit if search feels slow or English notes grow.
- **Vocabulary file split.** Same SQLite file in v1; a separate `vocabulary.sqlite` is an option if
  the fixed vocabulary size becomes a problem.
- **Project-name collisions.** Warn in one collection; no unique index until a rename UI exists.

## 13. Provenance

- Decided 2026-12-05, at the user's direction: centralized storage, single-user/local-only,
  node-level style annotations; then SQLite instead of PostgreSQL, with the Atlas graph fully
  relational, tags in a join table, `LIKE` search and the vocabulary in the same file.
- Supersedes the PostgreSQL/JSONB design and `../atlas/local-files.md` (2026-10-03), whose FSA
  reasoning remains the record of the prior regime and the reference for import/export.
- The Atlas document format remains `../atlas/persistence.md`'s; see the dated note added there.
- The vocabulary source and license are recorded in `../vocabulary.md`.
