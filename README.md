# GenCanvas

> Formerly **SD Toolbox**. The repository directory and on-disk `sdtoolbox-*` formats keep their old names for compatibility.

A personal toolbox for AI image generation, built on [Bun](https://bun.com).
**Prompt Atlas** and **Manga Editor** are one product — **GenCanvas** — with two separate
frontends and one shared backend. Both editors are image-heavy, so they do not share a browser
document; they share the platform underneath.

> **Status, 2026-12-22.** Manga keeps its full non-AI editing surface: Cell Workspace with
> panel-internal layers, brushes, text/bubbles, masks, effects, fonts, and the Page Editor with
> page/panel layout, image transforms, autosave and PNG/CBZ/PDF export. AI/Forge generation remains
> removed. Project import/export and Krita `.kra` linking are deferred.
>
> Design: [`structure.md`](docs/platform/structure.md) · [`central-storage.md`](docs/platform/central-storage.md) ·
> [`backups.md`](docs/platform/backups.md) · [`style-annotations.md`](docs/atlas/style-annotations.md) ·
> [`vocabulary.md`](docs/vocabulary.md) · [`manga/rebuild.md`](docs/manga/rebuild.md) ·
> [`performance-baseline.md`](docs/platform/performance-baseline.md) · [`rendering-engine.md`](docs/manga/rendering-engine.md) · [`panel-geometry-upgrade.md`](docs/manga/panel-geometry-upgrade.md).

## Packages

| Path | Package | Stack |
| --- | --- | --- |
| `apps/atlas` | `@gencanvas/atlas` | Svelte 5 + Vite 8 + Svelte Flow; project graph, annotations, Styles |
| `apps/manga` | `@gencanvas/manga` | Svelte 5 + Vite 8 + Tailwind 4.3.x; Fabric.js page + Cell Workspace |
| `apps/server` | `@gencanvas/server` | Bun + Elysia 1.x + SQLite (`bun:sqlite`); one process, one migration history |
| `packages/shared` | `@gencanvas/shared` | Atlas/Manga documents, DTOs, tag normalization |
| `packages/web-common` | `@gencanvas/web-common` | Eden typed API client |

A project has `kind = 'atlas' | 'manga'`. Atlas is the graph journal: nodes, edges, parameter
diffs, notes, covers and style annotations. Manga is pages, panels and panel-internal layers/text/bubbles; Manga can
link the Atlas explorations it used.

## Atlas

The Atlas app is a project list, create/open, the existing Svelte Flow canvas and inspector, image
drops, asset upload, save/reopen, node style annotations and the global Styles search. The server
owns the SQLite file and assembles `.atlas.json`; there is no document JSON column.

- **Annotations**: one per project/node, with note, prompt excerpt, tags and subjects; detached
  annotations are preserved in snapshots and reattach when a node returns. The **归档标注**
  management view lists detached annotations and can restore one onto a current node or delete it.
- **Styles search**: free text + exact tags AND, facets, per-project counts, open a result's project
  and node.
- **Edges**: draw a note/diff edge between nodes; select an edge to reveal source/target reconnect
  anchors. Reconnecting keeps the same guard as creating an edge (no self-links or duplicate pairs).
- **Vocabulary**: merged Danbooru + e621 CSV import; tags, aliases, categories, source and provenance.
- **Legacy**: read-only FSA import of an old `.atlas.json` folder; zip export with document,
  annotations and assets.
- **Recovery**: every Atlas save/delete/annotation mutation writes a project JSON snapshot under
  `BACKUP_DIR/<projectId>/`; 20 retained; restore with `project:restore`.

## Manga

`apps/manga` is a separate Tailwind frontend with a Fabric.js Page Editor and a modal Cell Workspace:

- Page Editor: page/polygon-panel layout, image upload/drag-drop/clipboard, image transforms,
  vertex editing, straight knife split, ratio/grid/random split, blank-panel merge, page history,
  autosave, PNG/CBZ/PDF export.
- Cell Workspace: panel-internal layer stack (paint/model/text/bubble/reference/group), raster
  brush/eraser, masks, blend modes, groups, opacity, layer history, CJK horizontal/vertical text,
  bubble shapes/tails/custom outlines, font upload/subsetting, auto-fit, shadows, vertical
  punctuation, screentone/speed-line effects, group preview and view pan/zoom.
- **No AI generation**: the Forge img2img proxy, Base model/LoRA controls and model-paint UI were
  removed in 2026-12-22. `model` layers remain as imported/external raster layers.
- Project save stays on the GenCanvas server (SQLite/revision/autosave); Manga Editor Desu's
  Zip-per-save project management is not used.
- Project import/export and Krita `.kra` linking are deferred.

Cross-tool: link Atlas projects from a Manga project; the shared `web-common` Styles panel searches
Atlas annotations. PWA shell caches the app shell; API calls stay network-only.

## Run

```bash
bun install

# server
bun run db:migrate
bun run dev:server        # 127.0.0.1:3000

# Atlas (Vite proxies /api)
bun run dev:atlas         # 127.0.0.1:5173

# Manga
bun run dev:manga         # 127.0.0.1:5174
```

The default database is `data/sdtoolbox.sqlite`; `DATABASE_PATH`, `ASSET_DIR` and `BACKUP_DIR`
override it. Copy `.env.example` to `.env` when overriding.

One-time / quarterly vocabulary import:

```bash
bun run vocab:import
```

Recovery:

```bash
bun run project:export-all
bun run project:restore --file "$PWD/backups/projects/<id>/<snapshot>.json"
bun run project:verify --hash
bun run backup:external --to <external-folder>
bun run project:import --root <old-projects-folder>            # dry-run
bun run project:import --root <old-projects-folder> --write    # import
```

## Checks

```bash
bun run test   # Atlas logic lane + server integration tests
bun run check  # Atlas, server and Manga checks/builds
cd apps/manga && bun run test  # page-editor browser smoke (needs Playwright Chromium)
```

`apps/atlas` has 319 logic tests; `apps/server` has 8 integration tests covering Atlas and Manga
round-trips, annotations/search, vocabulary, zip export and snapshot restore. The retired old FSA
apps (`archive/prompt-atlas-app`, `archive/sd-manga-editor-app`) are kept as historical source and are not root
workspaces.

## Repository notes

- `apps/atlas`, `apps/manga`, `apps/server`, `packages/shared`, `packages/web-common` — the product.
- `docs/platform/` — platform/storage/backup/structure; `docs/atlas/` — Atlas design; `docs/manga/` — Manga design; `docs/vocabulary.md` — vocabulary.
- `TODO.md` — phases; `docs/archive/` — historical FSA notes.
- `AGENTS.md` — repository conventions, toolchain traps and vendored repositories.
- `agent-patterns/` — non-obvious dependency behaviour; read before code against that dependency.
- `research/manga-editor-*` — upstream Manga Editor research, not architecture.

## License

GenCanvas is licensed under the **GNU Affero General Public License v3.0**. See [LICENSE](LICENSE).

Vendored reference checkouts under `repos/` are git submodules and retain their own licenses
(GPL-3.0, AGPL-3.0 and MIT); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
[docs/platform/vendored.md](docs/platform/vendored.md). They are read-only reference material, not
imported by the application.
