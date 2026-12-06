# One product, two frontends: the unified structure

**Status: Phase 1b, Manga M1 and the M2 Panel Studio core implemented 2026-12-06; page-layout Fabric migration and M2 polish remain.** Prompt
Atlas and Manga Editor are one product — **SD Toolbox** — but **two frontends** sharing one backend
and one set of packages. The
storage design is in `central-storage.md`; the Atlas style feature is in
`../atlas/style-annotations.md`; the tag vocabulary is in `../vocabulary.md`. The new apps are `apps/atlas`, `apps/server` and the `apps/manga` placeholder; the old FSA app is
retired from the workspaces and kept as historical source.

> Relative paths in this document and the design docs point at the target `docs/` layout. Until the
> phase 1b move the Atlas docs are under `prompt-atlas/docs/`; the content is already written for the
> target.

## 1. The decision

The two tools share a platform: one user, one library, collections, projects, assets, the merged Danbooru/e621
vocabulary, the style index, and a centralized SQLite database. They do **not** share a runtime.

The first version of this document merged them into one SPA. That was wrong for this product: both
editors are resource-heavy (Atlas loads node images and a Svelte Flow canvas; Manga loads pages,
layers and a separate canvas engine), and one browser document would carry both heaps, both
dependency trees and both CSS worlds. Lazy routes reduce the initial bundle but do not guarantee that
an editor's canvas, object URLs and decoded images are released when the route changes.

So:

- **two independent frontends**, `apps/atlas` and `apps/manga`, each its own Vite build, dependency
  tree, CSS and tab;
- **one backend**, `apps/server`, one Bun process, one SQLite database file, one asset store;
- **shared packages**: `packages/shared` (domain/API/tag types) and `packages/web-common` (API
  client, project/collection UI, Styles search, i18n, UI primitives);
- the product is one repo, one docs set, one database and one style index; the frontends are separate
  binaries.

This gives resource isolation without duplicating the platform. A Manga tab and an Atlas tab can be
open side by side; each can be closed, frozen or discarded independently; a canvas failure in one
does not take the other down. Content-addressed asset URLs are cached at the origin, so the two apps
share the HTTP cache even though their memories are separate.

## 2. Product model

```text
project.kind = 'atlas' | 'manga'
```

- **Atlas** — the graph journal: nodes, edges, parameter diffs, notes, covers, style annotations.
- **Manga** — pages, panels, layers, text; a separate canvas engine, not Svelte Flow.
- A project has one kind and kind-specific data: the Atlas graph is relational rows; the API
  assembles the `.atlas.json` document for open/export. Manga data is designed with M1.
- A Manga project can link Atlas projects (`project_links`) whose style explorations it used; both
  can live in the same collection.
- Collections group projects of either kind. A "Manga series" collection is the natural place for a
  manga project and its Atlas explorations.
- The global **Styles** search reads Atlas node annotations across projects and is available in both
  apps through `web-common`. v1 does not annotate Manga pages; see §7.

If a single project ever must own both data models, a `workspace` entity can be added later; the
current model does not assume it.

## 3. Stack

| Layer | Choice |
| --- | --- |
| Atlas frontend | Svelte 5 + Vite 8 + TypeScript 6; Svelte Flow; existing CSS, Tailwind incrementally |
| Manga frontend | Svelte 5 + Vite 8 + TypeScript 6 + Tailwind 4.3.x; SVG M1, Fabric.js from M2 |
| Shared frontend code | `packages/web-common`: API client, projects/collections, Styles, i18n, UI primitives |
| Back end | Bun + Elysia 1.x; one process, `platform`/`atlas`/`manga` plugins |
| API client | Eden, one composed `App` type, `import type` only |
| Database | SQLite (`bun:sqlite`); Drizzle `bun-sqlite` + drizzle-kit; one file |
| Atlas graph | relational tables (`atlas_nodes`, `atlas_node_images`, `atlas_edges`); no JSON document |
| Assets | server-local disk, content-addressed |
| Auth | none; single user; bind `127.0.0.1` |
| Docs | `docs/platform`, `docs/atlas`, `docs/manga`, `docs/vocabulary.md` |

One TypeScript version (6.x) across the two apps, server and shared, to avoid the two-Elysia/two-
compiler traps in `../platform/api-wiring.md`. The root's TypeScript 7 peer stays for tooling only.

Drizzle is the database layer, not the API validation layer: `drizzle-typebox` is deliberately not
used. Elysia 1.x and its TypeBox are pinned; Elysia `t` validates requests. The Elysia 2/TypeBox
conflict is recorded in `../platform/api-wiring.md`.

## 4. Repository layout

Target:

```text
sdtoolbox/
  apps/
    atlas/                       # Prompt Atlas SPA
      src/
        app/                     # shell, routes, layout
        features/                # projects, assets, styles, atlas, annotations
        lib/                     # app-local UI/i18n; imports web-common
      tests/
    manga/                       # Manga Editor SPA
      src/
        app/                     # shell, routes, layout
        features/                # projects, assets, styles, manga editor
        lib/                     # app-local UI/i18n; imports web-common
      tests/
    server/                      # one Bun + Elysia process
      src/
        app.ts                   # new Elysia().use(platform).use(atlas).use(manga)
        index.ts                 # Bun.serve, static apps, env
        platform/                # Elysia plugin: projects, collections, assets, styles, tags
        atlas/                   # Elysia plugin: Atlas document routes, annotations
        manga/                   # Elysia plugin: Manga routes (placeholder; M0 in phase 1b)
        db/                      # Drizzle SQLite schema, client/PRAGMAs, repositories
        storage/                 # AssetStore; local disk implementation
        import/                  # legacy Atlas import, vocabulary import
      drizzle/                   # generated SQL migrations + custom SQL
      tests/
  packages/
    shared/                      # Atlas document, Manga document, DTOs, tag normalization
    web-common/                  # API client, project/collection UI, Styles, tag input, i18n, UI
  docs/
    platform/
      structure.md               # this file
      central-storage.md
      backups.md                 # project JSON snapshots and restore
      api-wiring.md
    atlas/
      persistence.md
      comparison.md
      covers.md
      style-annotations.md
      local-files.md             # historical (FSA era)
      fsa-checklist.md           # historical (FSA era)
    manga/
      rebuild.md                 # the Manga design/roadmap (to be written)
    vocabulary.md
  data/                          # runtime, gitignored
    sdtoolbox.sqlite
    assets/<hh>/<sha256>
    vocabulary/                  # local merged CSV; never committed
    tmp/
  backups/                       # project JSON snapshots, gitignored
  research/                      # manga editor source anatomy, rebuild discussion
  repos/                         # vendored, read-only
  .env.example
  AGENTS.md
  README.md
  TODO.md
```

Current state after Phase 1b: `apps/atlas`, `apps/server`, `apps/manga`, `packages/shared` and
`packages/web-common` exist and pass their checks. The old FSA Atlas app and Manga prototype are
retired from the workspaces and kept as source history; the design docs are still under
`prompt-atlas/docs`.

Package names: `@sdtoolbox/atlas`, `@sdtoolbox/manga`, `@sdtoolbox/server`,
`@sdtoolbox/shared`, `@sdtoolbox/web-common`; root workspaces `apps/*` and `packages/*`. The old
`prompt-atlas/*` and `sd-manga-editor/*` workspaces retire.

**Why not one package with two HTML entries:** it would still share one dependency install, one
Tailwind pipeline and one dev/build config across the two editors. That is a smaller separation than
two apps and does not buy back the resource concern; the shared `web-common` package already gives
the code reuse. Two apps are the clearer boundary for two canvas engines.

## 5. Front ends

### `apps/atlas`

- The existing Atlas UI, moved: canvas, inspector, comparison, covers, Atlas project session.
- Its own project list for `kind = 'atlas'`, using shared `web-common` components.
- Existing CSS stays; Tailwind is introduced incrementally for new/shared surfaces only. If
  preflight conflicts with Svelte Flow, the Atlas app can import Tailwind's theme/utilities without
  preflight; the Manga app can keep the full preflight.
- It does not import Manga editor code, and it does not load the Manga canvas engine.

### `apps/manga`

- The new editor: pages, panels, layers, text and the chosen canvas engine.
- Tailwind 4.3.x from day one, full preflight, its own CSS scope.
- Its own project list for `kind = 'manga'`, using shared `web-common` components.
- It does not import Atlas canvas/Svelte Flow code.
- Image-heavy by nature: page-level lazy loading, object URLs for decoded images, and a later
  decision on workers/IndexedDB caching. The separate tab is the first line of defence.

### `packages/web-common`

Shared only where two consumers exist:

- the HTTP/Eden client and typed errors;
- project and collection list/tree, create/import/export dialogs;
- the Styles view (search, facets, tag input) and the shared tag/subject editor pieces;
- i18n setup, design tokens, and small UI primitives (button, input, dialog, tabs, toast);
- **not** either editor's canvas, not the Atlas graph, not the Manga page model.

The two apps have their own shells; `web-common` supplies the platform-level pieces. This keeps the
project list and Styles from drifting without coupling the runtimes.

### Cross-tool navigation

- The server serves `/atlas/` and `/manga/`; `/api` is shared. A root landing page (server-served,
  or a tiny static page) links to both and can show the project library; it loads no editor.
- Links between tools open the other app in a **new tab**, so the user can keep an Atlas reference
  beside a Manga page. The URL is the state: `/atlas/projects/:id`, `/manga/projects/:id`.
- The Manga Styles panel calls the same `/api/styles/search`; it does not load the Atlas app.
- The Atlas app can show "used in" links to Manga projects; the Manga app can show "style
  explorations" links to Atlas projects via `project_links`.

### Deployment and development

- Production: one server serves the two built SPAs at `/atlas/` and `/manga/`, plus `/api`. Vite
  `base` is `/atlas/` and `/manga/`; each app has its own SPA fallback.
- Development: two Vite servers (`dev:atlas`, `dev:manga`) proxy `/api` to the one server; a root
  `dev` script starts all three.
- Two frontends mean two builds and two test lanes; the shared packages are compiled into each. This
  is the cost of isolation and it is accepted.

## 6. Back end: one process, three plugins

Elysia composition is the platform merge; it is independent of the frontend split.

```ts
// apps/server/src/app.ts
export const app = new Elysia({ prefix: '/api' })
  .use(platform)   // projects, collections, assets, styles, tags
  .use(atlas)      // Atlas document, node annotations
  .use(manga)      // Manga routes (placeholder; M0 in phase 1b)
  .onError(errorHandler)

export type App = typeof app
```

Rules:

- `platform` mounts first and decorates the shared services (`db`, `storage`, asset/project/style
  services). `atlas` and `manga` depend on those; platform never imports a feature.
- One SQLite file, one schema, one migration history. The split is by routes/services, not by data
  store.
- Route prefixes: `/api/projects`, `/api/collections`, `/api/assets`, `/api/styles`, `/api/tags` are
  platform; `/api/atlas/*` and `/api/manga/*` are the features.
- Project **metadata** CRUD belongs to platform; `kind` is part of the row. The feature document
  routes (`/api/atlas/projects/:id`, `/api/manga/...`) assemble and save the kind-specific data. The
  document validators are a discriminated union in `packages/shared`: `parseAtlasDocument`,
  `parseMangaDocument`.
- `App` is the composed type; both frontends import it with `import type` only. One Elysia, one
  TypeScript version.
- Each plugin can be mounted in a small test app; the composition root gets an integration test.
- If a feature later needs independent deployment, the same plugin can be mounted in another process;
  that is an extraction, not a v1 requirement.

## 7. Styles across the two apps

The style feature stays as designed in `../atlas/style-annotations.md`:

- one annotation per **Atlas node**;
- note, prompt excerpt, Danbooru/e621 tags, multiple artist/material subjects;
- global search across projects, with per-project counts;
- Atlas-only targets in v1.

The Styles view is shared code in `web-common`: each app hosts it, the Atlas app also edits
annotations on its nodes, and the Manga app only searches, copies or links. A Manga project does not
create style annotations in v1. Annotating a Manga page/panel is a later generalization
(`target_type`/`target_id` or `subject_tags`), not a schema change to bake in now.

## 8. Manga scope and milestones

The current `archive/sd-manga-editor-app` is a 844-line FSA prototype (create a demo directory, write
`project.json`, add an image), not the editor. The real feature set is much larger: pages, panels,
layers, brushes, tones, effects, speech bubbles, text, AI providers, reference sheets, export, PWA.
The merge gives it a platform, a project kind, a shared asset/style layer and its own frontend; it
does not make the editor smaller.

| Milestone | Content |
| --- | --- |
| M0 (done) | `apps/manga` scaffold, `kind = 'manga'` project kind, project metadata list/route, editor placeholder; no Manga document route and no drawing tools. `MangaDocument` type belongs to M1. |
| M1 (done) | Basic editor: pages, panel rectangles, image placement, save/reopen, PNG export |
| M2 (core) | Fabric Panel Studio: panel layers, brush, text/bubbles, dirty exit, Forge paint |
| M2 | Layers, text/speech bubbles, undo/redo, panel editing |
| M3 | Brushes/tones/effects, references, AI providers, PWA/offline |

M1 uses a custom SVG editor for pages/panels/images. M2 adopts **Fabric.js** for object editing,
text/bubbles, layers and brush/paint work; Svelte Flow is for Atlas only. The `MangaDocument` schema,
the panel-level paint model and the Forge Classic contract are in `docs/manga/rebuild.md` and
`docs/manga/forge-paint.md`; the image-heavy strategy (page lazy loading, object URL lifetime,
optional workers/IndexedDB cache) belongs there.

## 9. What happens to the current repository

- `archive/prompt-atlas-app` → `apps/atlas` (Phase 1a created the new app; the old FSA app remains as a
  reference/test lane until phase 1b).
- `archive/sd-manga-editor-app` → retired; its useful demo code is not the editor. `apps/manga` is a new
  build informed by `research/manga-editor-*`.
- `prompt-atlas/docs` → `docs/platform` (`central-storage.md`), `docs/atlas` (persistence, comparison,
  covers, style-annotations), and `docs/vocabulary.md` (phase 1b).
- `prompt-atlas/TODO.md` → root `TODO.md` (phase 1b).
- `docs/api-wiring.md` → `docs/platform/api-wiring.md`.
- `docs/The File System Access API …md` → `docs/reference/`.
- `repos/`, `research/`, `agent-patterns/`, `.agents/` stay.
- The old FSA docs are historical; FSA survives for importing legacy Atlas projects and exporting.

Phase 1a created the server/shared packages and `apps/atlas` directly in the final layout, so they
were not built in the old tool directory and moved later. Phase 1b removes the old FSA app and moves
the remaining design docs.

## 10. Phases

| Phase | Work |
| --- | --- |
| 0 (this) | structure/central-storage/style/vocabulary docs; AGENTS/README/TODO; Manga rebuild note |
| 1a (done) | `apps/atlas` + `apps/server` + `packages/shared` + `packages/web-common`; Tailwind in Atlas only as needed; SQLite client/PRAGMAs + Drizzle SQLite migrations; relational Atlas tables; platform/atlas/manga plugins; Atlas project list + port; project JSON snapshots + `project:restore` |
| 1b (done) | annotations + Styles; vocabulary import/search; legacy Atlas import/export; retire FSA storage/Tidy/recents; `apps/manga` scaffold + Manga project kind + placeholder |
| 2 (done) | Manga `MangaDocument` design + M1 basic editor |
| 3 | Manga M2/M3; Atlas ↔ Manga project links; cross-tool capture |
| 4 | backup/restore, performance, docs/cleanup |

The Atlas tests (481 at the time of the merge) are the safety net for phase 1. No feature is added
until the moved app is green.

## 11. Risks

- **Two builds, two test lanes, two dev servers.** Accepted in exchange for runtime isolation; the
  root scripts start them together.
- **Shared-component drift.** `web-common` owns the project/Styles/UI pieces; each app must not fork
  them. Canvas and editor internals stay app-local.
- **Tailwind in Atlas.** Keep it incremental; preflight can be omitted in the Atlas app if it fights
  Svelte Flow, while the Manga app keeps the full reset.
- **Cross-tool UX.** Links open a new tab; there is no shared in-memory state. That is deliberate:
  the URL/API is the interface.
- **Manga scope.** M0/M1 split; the full editor is a product, not a phase.
- **Backend coupling.** Features may depend on platform, never on each other; one SQLite file and one migration history.
- **Package churn.** `shared` and `web-common` both have two consumers, so they earn their place;
  do not create a `ui` package until a third consumer exists.
- **Two architecture changes in one day.** The storage decisions from 2026-12-05 hold with SQLite
  instead of PostgreSQL; this document changes packaging and runtime boundaries, not assets/styles.

## 12. Dated record

- **2026-12-05** — user decision: merge Prompt Atlas and Manga Editor into one product; backend
  Elysia; frontend Svelte + Tailwind + TypeScript. First interpretation was one SPA; the user
  objected on resource grounds (both editors are image-heavy and would share one tab). Revised the
  same day: **two frontends** (`apps/atlas`, `apps/manga`) sharing one backend and the
  `shared`/`web-common` packages; one product, two runtimes. The backend composition
  (`platform`/`atlas`/`manga` Elysia plugins), project kinds, central storage and Atlas-only style
  annotations remain as decided. Later the same day the user chose **SQLite** over PostgreSQL, with
  the Atlas graph fully relational, tags in a join table, `LIKE` search and the merged Danbooru/e621
  vocabulary in the same file.
