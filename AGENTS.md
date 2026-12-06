# AGENTS.md

## Project

`GenCanvas` (formerly SD Toolbox; repository directory `sdtoolbox`) — a personal AI image-generation toolbox built on Bun.

On 2026-12-05 the user merged Prompt Atlas and Manga Editor into **one product**, **GenCanvas**,
but kept **two frontends**: the editors are both image-heavy and must not share a browser document.
One backend and one shared platform sit underneath. The decision and target repository layout are
`docs/platform/structure.md`; the storage design is `prompt-atlas/docs/central-storage.md`; the
project-data recovery model is `docs/platform/backups.md`; the style feature is
`prompt-atlas/docs/style-annotations.md`; the merged Danbooru+e621 vocabulary is
`prompt-atlas/docs/vocabulary.md`.

**Phase 1b, Manga M1, the M2 Fabric page + Panel Studio core and the panel geometry upgrade are in place (2026-12-06):** `apps/atlas` has node style annotations, Styles search and
legacy import/export; `apps/server` has annotation/search/vocabulary routes and snapshots that
include annotations; `apps/manga` has the Fabric page layout, the M2 Panel Studio (panel layers, text/bubbles, brush, dirty exit), the Forge Classic paint proxy, polygon panels with a vertex editor, a straight-line knife split and two-layer autosave; see `docs/manga/rebuild.md`, `docs/manga/panel-studio.md`, `docs/manga/panel-geometry-upgrade.md`, `docs/manga/autosave.md` and `docs/manga/forge-paint.md`. The old FSA app
under `archive/prompt-atlas-app` (and `archive/sd-manga-editor-app`) is retired from the workspaces
and kept only as a historical reference; the
new apps keep FSA solely for reading a legacy project folder on import. Design docs still live under
`prompt-atlas/docs/`.

| Target path | Package | Stack |
| --- | --- | --- |
| `apps/atlas` | `@gencanvas/atlas` | Svelte 5 + Vite 8 + Svelte Flow; existing CSS, Tailwind incrementally |
| `apps/manga` | `@gencanvas/manga` | Svelte 5 + Vite 8 + Tailwind 4.3.x; Fabric.js page layout + Panel Studio |
| `apps/server` | `@gencanvas/server` | Bun + Elysia 1.x + SQLite (`bun:sqlite`); one process, `platform`/`atlas`/`manga` plugins |
| `packages/shared` | `@gencanvas/shared` | pure TypeScript: Atlas document, Manga document, DTOs, tag normalization |
| `packages/web-common` | `@gencanvas/web-common` | Eden API client and shared DTO boundary |

One product, two project kinds:

- **Atlas** — the graph journal: nodes, edges, parameter diffs, notes, covers, style annotations;
- **Manga** — pages, panels, layers, text; a separate canvas engine, not Svelte Flow.

A project has `kind = 'atlas' | 'manga'` and kind-specific data: the Atlas graph is relational rows,
and the API assembles the `.atlas.json` document on read/export. A Manga project can link Atlas
projects. The Styles view is shared through `packages/web-common` and searches Atlas node
annotations across projects from both apps. A
Manga project does not create annotations in v1.

## Toolchain

- **One TypeScript version for the two apps, server and packages: 6.x.** `svelte-check` refuses 7,
  and the old apps already use 6. The root keeps `typescript: ^7` as a peer for Bun-side tooling
  that nobody runs today; it must stay out of the build. Two compilers mean two Elysias and Bun
  globals in an app's program — traps 2 and 3 in `docs/api-wiring.md`.
- **Elysia composition.** The server is one Bun process:
  `new Elysia().use(platform).use(atlas).use(manga)`. Each feature is an Elysia plugin; platform
  owns projects/collections/assets/styles, the features own their rows. One SQLite file, one
  migration history. The Atlas app uses the Eden composed-`App` client through
  `packages/web-common`; `@types/bun` is pinned and the app/web-common tsconfigs alias `elysia` to the
  server's copy, so Eden and the server share one Elysia type. `apps/atlas/tsconfig.guard.json` checks
  that Bun globals do not leak into components outside the client boundary.
- **Elysia 1.x is pinned; do not add `drizzle-typebox`.** Elysia 2 declares `typebox >= 1.3.0` as
  a peer, while the legacy `drizzle-typebox` generator uses `@sinclair/typebox` 0.x; mixing them
  causes symbol conflicts and the “Type instantiation is possibly infinite” error. Our API payloads
  are documents/commands, not table rows, so we use Elysia `t` for request validation and Drizzle
  types only inside repositories. The full note is in `docs/api-wiring.md` (moving to
  `docs/platform/api-wiring.md` in phase 1b).
- **SQLite, not PostgreSQL.** `bun:sqlite` + Drizzle `bun-sqlite`; one file (`data/sdtoolbox.sqlite`),
  WAL, `foreign_keys=ON`, `busy_timeout`, `STRICT` tables. The Atlas graph is relational
  (`atlas_nodes`/`atlas_node_images`/`atlas_edges`); `.atlas.json` is assembled for export and parsed
  on import. Tags are an `annotation_tags` join table; notes use `LIKE`; no JSON queries. No Docker
  Postgres and no `pg_dump`; the recovery model is project JSON snapshots (`docs/platform/backups.md`).
- **Two frontends, two CSS worlds.** `apps/atlas` keeps the existing CSS and introduces Tailwind
  incrementally; `apps/manga` uses Tailwind 4.3.x via `@tailwindcss/vite` from day one. This isolates
  preflight (the Manga app can keep the full reset; the Atlas app can omit or scope it if it fights
  Svelte Flow). `packages/web-common` is the API-client boundary; shared Tailwind UI moves there
  when the Manga Styles panel lands. No DaisyUI unless a later decision adds it.
- All the packages run the same strictness, including `exactOptionalPropertyTypes`. The
  convention that follows: types a **parser** builds declare `?: T | undefined` (see the
  comment in `archive/prompt-atlas-app/src/domain/metadata/types.ts`), while **options** objects stay
  strict and the call site is what changes.
- Commands today: `bun run test` runs the `apps/atlas` logic lane and the server tests;
  `bun run check` runs the Atlas, server and Manga checks. The retired FSA app is no longer in the
  root lanes. The `run` matters — bare `bun test` is Bun's runner and the app lanes need Vitest;
  the `bunfig.toml` files scope it. Entry points: `bun run dev:server`, `bun run dev:atlas`, `bun run dev:manga`,
  `bun run db:generate`, `bun run db:migrate`, `bun run server:test`, `bun run atlas:check`,
  `bun run manga:check`, `bun run manga:test`, `bun run cross-tool:test`, `bun run forge:check`, `bun run vocab:import`,
  `bun run project:import`, `bun run project:export-all`,
  `bun run project:restore`, `bun run project:verify`. Development needs no database service;
  `.env` sets `DATABASE_PATH`, `ASSET_DIR` and `BACKUP_DIR`. Browser-test waiting rules and timings
  are in `docs/platform/testing.md`.
- Current design docs are still under `prompt-atlas/docs/`; moving them to `docs/platform`,
  `docs/atlas`, `docs/manga` and `docs/vocabulary.md` is a cleanup. The new
  `docs/platform/structure.md` and `docs/platform/backups.md` are already in the target location.
  `prompt-atlas/TODO.md` still holds the phases.
  `prompt-atlas/docs/local-files.md` and `fsa-checklist.md` are historical records of the FSA era;
  no storage path writes through FSA today. FSA survives only in the read-only legacy Atlas import
  (`apps/atlas/src/lib/legacy-import.ts`) and the browser-side export download.

## Dependencies with a pattern file

Some dependencies in this project have behaviour that is not obvious from their
public API, and that cost real time to establish. Each has a note in
`agent-patterns/` — read the relevant one **before** writing code against that
dependency.

| Dependency | Read first | Covers |
| --- | --- | --- |
| `@enslo/sd-metadata` | `agent-patterns/sd-metadata.md` | Where each tool family stores metadata; the published-vs-vendored API gap; the deliberate AVIF gap |
| `@xyflow/svelte` (Svelte Flow) | `agent-patterns/svelte-flow.md` | Creation hooks vs notifications, delete/cleanup and theme props whose documented defaults are wrong, viewport behaviour on resize |
| `svelte` (runes) | `agent-patterns/svelte.md` | `$state` deep-proxies, so a handle stored in it is no longer the object the surface registered — `$state.raw` for anything that is an identity; `bind:x` writes after the `onx` handlers for the same event |

## Agent skills

`.agents/skills/` holds installed agent skills — the reference material for the
libraries they cover, currently Elysia. GenCanvas has a server as of the 2026-12-05 merge and
central-storage decision, so the Elysia skill is current.
`skills-lock.json` pins
the source repository and the hash each one was installed from. Both are
committed on purpose; treat the contents as reference rather than editable
source, the same way as `repos/`.

## Vendored Repositories

This project keeps external reference repositories under `repos/` as **git submodules**. The main
repository stores only the pinned commits, not their file contents.

- Use vendored repositories as **read-only reference material** when working with
  related libraries.
- Prefer examples and patterns from the vendored source code over generated
  guesses or web search results.
- **Do not edit files under `repos/`** unless explicitly asked.
- **Do not import from `repos/`** — application code should keep importing from
  normal package dependencies.
- Initialize with `git submodule update --init --recursive`; update instructions and the pinned
  commits are in `docs/platform/vendored.md`.

`repos/` is excluded from VS Code search, file watching, and auto-import (see
`.vscode/settings.json`). When exploring it with search tools, include ignored
files explicitly.

To update a vendored repository, fetch in the submodule, check out the new commit, then stage the
submodule pointer:

```bash
cd repos/sd-metadata
git fetch origin
git checkout <commit>
cd ../..
git add repos/sd-metadata
```

The upstream Manga Editor Desu source is vendored at `repos/manga-editor-desu`.
Its reverse-engineering notes live in `research/manga-editor-source-anatomy/`;
this is research material, not a project workspace or package.
Open reimplementation discussions are tracked separately in
`research/manga-editor-rebuild-discussion.md`; do not treat undecided options
there as settled architecture.

### `repos/sd-webui-forge-classic`

Vendored Forge Classic — the A1111-compatible WebUI we integrate with for model paint. The default
branch is `neo`; the initial subtree is a read-only reference (about 92 MB).

- API entry: `modules/api/api.py` — `POST /sdapi/v1/img2img`; mask is base64, generated from the
  same `StableDiffusionProcessingImg2Img` fields as the UI.
- Paint/mask semantics: `modules/processing.py` (`create_binary_mask`, `inpaint_full_res`,
  `inpainting_mask_invert`, `mask_blur`, `inpainting_fill`).
- Auth/CORS flags: `modules/cmd_args.py` (`--api`, `--api-auth`, `--cors-allow-origins`).
- Treat it as reference only: do not edit it and do not import from it. Our integration talks to its
  HTTP API; the contract is recorded in `docs/manga/forge-paint.md`.

### `repos/sd-metadata`

Vendored `@enslo/sd-metadata` — reads and writes generation metadata embedded in
AI-generated images (AUTOMATIC1111, ComfyUI, the Forge family, SD.Next, NovelAI,
and more).

- Treat `repos/sd-metadata/packages/core/` as the source of truth for behaviour.
- The `lite` package is vendored for reference only and is **not** used here.
