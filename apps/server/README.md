# @sdtoolbox/server

One Bun + Elysia process for SD Toolbox.

- **SQLite** (`bun:sqlite`) + Drizzle `bun-sqlite`; schema in `src/db/schema.ts`, migrations in
  `drizzle/`. The migration runner is `bun:sqlite`-based because Drizzle Kit's SQLite migrator
  requires better-sqlite3/libsql; `db:generate` still uses Drizzle Kit.
- **Platform plugin** (`src/platform`): health, collections, project metadata, asset upload/serve.
- **Atlas plugin** (`src/atlas`): document open/save with `revision` optimistic concurrency,
  annotation CRUD, Styles search and zip export. Platform also exposes tag autocomplete and
  project/collection-scoped Styles counts.
- **Vocabulary import** (`src/import`): merged Danbooru+e621 CSV, source/category, aliases,
  provenance. `bun run vocab:import --file …`.
- **Project links** (`src/platform`): `GET/PUT /api/projects/:id/links` and
  `GET /api/projects/:id/backlinks`; Manga sources can link Atlas targets.
- **Manga plugin** (`src/manga`): Manga document open/save with revision, panel-layer storage and
  the Forge Classic img2img proxy; no annotations. Forge config is `FORGE_API_URL`,
  `FORGE_API_AUTH` and `FORGE_TIMEOUT_MS`.
- **Snapshots** (`src/backup`): every Atlas save/delete/annotation mutation writes a complete
  project envelope under `BACKUP_DIR/projects/<id>/` (including annotations and links), keeps 20,
  and fails closed. `project:restore` / `project:export-all`.

```bash
bun run db:migrate
bun run dev
bun test
bun run check
bun run vocab:import --file ../../data/vocabulary/danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv
```

Default database: `data/sdtoolbox.sqlite`; assets: `data/assets`; backups: `backups/projects`.
Override with `DATABASE_PATH`, `ASSET_DIR`, `BACKUP_DIR`, `PORT`, `HOST`.

## Legacy Atlas import

```bash
# dry run (default)
bun run project:import --root /path/to/old/projects

# import; duplicate names are skipped unless --force
bun run project:import --root /path/to/old/projects --collection "Legacy" --write
```

The importer scans for `*.atlas.json` folders, verifies asset hashes, uploads the bytes, saves the
Atlas document and imports `annotations.json`. Legacy assets that are missing or fail hash
verification are reported and left as missing references.

## Verify backups

```bash
bun run project:verify --hash
```

Checks the latest snapshot of each project, document parse, asset links, asset files/sizes/hashes,
and link targets present in the backup set.
