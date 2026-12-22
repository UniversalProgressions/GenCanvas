# TODO

What is left, written to be picked up cold.

**2026-12-05: the direction changed twice, in one day.** Prompt Atlas and Manga Editor are being
merged into one product, **GenCanvas**; the backend is Bun + Elysia + **SQLite**; the front ends are
two separate Svelte 5 + Vite apps (`apps/atlas`, `apps/manga`) sharing one platform. The target layout and the project-kind model are in
`docs/platform/structure.md`. The storage design is `docs/platform/central-storage.md` (already generalized
to the platform), the style feature is `docs/atlas/style-annotations.md`, and the tag list is
`docs/vocabulary.md`.

**Docs migration is complete (2026-12-07):** the design docs live under `docs/platform`, `docs/atlas`,
`docs/manga`, `docs/vocabulary.md`; `docs/archive` holds the historical FSA notes.

**Phase 1a is in place:** `apps/atlas`, `apps/server`, `packages/shared` and `packages/web-common`.
The old FSA apps (`archive/prompt-atlas-app`, `archive/sd-manga-editor-app`) remain as references;
phase 1b scaffolds `apps/manga` and retires the prototype. The
previous FSA journal is in git history at `0fef4d8`; its lessons that still matter are kept below.
FSA survives only for importing legacy Atlas projects and exporting.

## Where things stand

- **Atlas edge reconnect is in (2026-12-06):** selecting an edge shows source/target anchors; a
  reconnect runs through the same `canConnect` guard (`canReconnect` ignores the moved edge) and the
  derived label follows the new endpoints.
- **Browser-test waiting refactor is in (2026-12-06):** Manga browser tests wait on
  `data-save-state`/`data-render-ready`/API responses instead of fixed sleeps; `manga:test` dropped
  from ~95 s to ~27 s and `cross-tool:test` from ~15 s to ~10 s. See `docs/platform/testing.md`.
- **Cross-tool browser E2E is in (2026-12-06):** `bun run cross-tool:test` starts the server plus
  both Vite apps. It covers Atlas annotation creation, Styles search/open, the Manga link panel and
  the Manga → Atlas → Manga round-trip, plus full UI lifecycles: Atlas create → drop image → save →
  annotate → Styles → export → legacy import, and Manga create → upload → save → export → add page →
  reopen.
- **Panel geometry A/B/C is in (2026-12-06):** optional polygon panel outlines (`points` +
  `manga_panels.panel_points`), a page-level vertex editor with snapping and one-commit-per-edit
  history, and a straight-line knife split that creates two fresh panels with copied layers. See
  `docs/manga/panel-geometry-upgrade.md`. Cuts through vertices/edges, cuts producing more than two
  pieces, freehand knife paths, holes, bezier outlines and perspective transforms remain deferred.
- **M2 Panel Studio core is in (2026-12-06):** Fabric.js page layout and modal editor, panel-internal
  layers (`manga_panel_layers`), text/bubbles, raster brush/eraser, layer history, inline CJK text,
  dirty-exit prompt, automated browser test, and a Forge Classic img2img proxy with mock tests. Forge Classic is vendored; contracts are
  `docs/manga/panel-studio.md` and `docs/manga/forge-paint.md`.
- **M1 is implemented (2026-12-06):** `apps/manga` has pages, panels, image upload/placement,
  save/reopen and PNG export; `docs/manga/rebuild.md` records the document and next decisions.
- **Phase 1b is implemented:** `apps/atlas` has annotation editing, Styles search, vocabulary
  autocomplete, legacy folder import and zip export; `apps/server` has annotation/search/vocab
  routes, snapshots including annotations, and 8 integration tests; `apps/manga` is a Tailwind
  project-list/placeholder. `apps/atlas` has 319 logic tests; root `test`/`check` pass.
- The old FSA app is retired from the workspaces and kept as historical source. The new Atlas app
  keeps FSA only for reading a legacy project folder on import; no storage path writes through FSA.
  The five manual FSA checks in `docs/archive/fsa-checklist.md` §0 are historical; they no longer gate the app.
- The style feature is a node annotation, not a card: one annotation per Atlas node, multiple
  `artist`/`material`/`other` subjects, Danbooru/e621 tags, a note, a prompt excerpt; a global Styles view
  searches them across projects with per-project counts. Manga consumes the search; it does not get
  annotation targets in v1.

## Decisions locked 2026-12-05

| | |
| --- | --- |
| App | one product, two frontends: `apps/atlas` and `apps/manga`, one `apps/server` |
| Projects | `projects.kind = 'atlas' \| 'manga'`; Atlas graph is relational, API assembles `.atlas.json`; Manga can link Atlas projects |
| Backend | one Bun process; Elysia plugins `platform` + `atlas` + `manga`; one DB, one migration history |
| Front end | two Svelte 5 + Vite apps; Manga uses Tailwind 4.3.x from day one, Atlas incrementally; shared `web-common`, including the Styles view |
| Database | SQLite (`bun:sqlite`); relational Atlas tables, no JSON document; Drizzle `bun-sqlite` |
| Assets | server-local disk, content-addressed `data/assets/<hh>/<sha256>`; `project_assets` keeps name/size/mtime; missing blobs allowed |
| Organization | `collections` tree with unique sibling names; `project_links` for Manga ↔ Atlas |
| Users | one; no auth, no user tables, no permission model; bind `127.0.0.1` |
| FSA | import/export only |
| Annotation | Atlas nodes only in v1; `annotation_tags` join table; multiple subjects; detach on node deletion; hard delete + JSON snapshot |
| Vocabulary | offline merged Danbooru+e621 list; `source` column; out-of-vocabulary tags allowed and marked |
| Export | zip per kind; Atlas document assembled from rows, includes `assets/` + `annotations.json` |
| Recovery | per-project JSON envelopes before each mutation; last 20; host `backups/projects/`; `project:restore`; see `docs/platform/backups.md` |
| Manga | project kind + placeholder in phase 1b; M1 basic editor after; separate canvas engine |
| Metadata parsing | client-side in v1; a server cache is a later additive step |

## Phase 0 — design (done 2026-12-05)

- [x] `docs/platform/structure.md` — one product, two frontends, two project kinds, target tree,
      Tailwind policy, Elysia plugin composition, Manga milestones.
- [x] `docs/platform/central-storage.md` — generalized to the platform: SQLite relational Atlas, `kind`
      metadata, platform/atlas/manga plugins, Atlas-only annotations, Manga placeholder.
- [x] `docs/atlas/style-annotations.md` — Atlas-node annotation, subjects, global Styles search, counts,
      detach, export.
- [x] `docs/vocabulary.md` — source URL, file/date, license, CSV format, import and update procedure.
- [x] `AGENTS.md`, `README.md`, this file; Manga rebuild note.
- [x] Dated historical notes on `docs/archive/local-files.md`, `docs/archive/fsa-checklist.md`, `docs/atlas/persistence.md`,
      `docs/platform/api-wiring.md`.

## Phase 1a — Atlas walking skeleton (done 2026-12-05)

The goal is one Atlas project that round-trips through the Atlas app and server: create, upload one
image, save, reopen.

- [x] Create `apps/atlas`, `apps/server`, `packages/shared`, `packages/web-common`; one TypeScript 6.
      The old workspaces remain as a reference/test lane until phase 1b.
- [x] Tailwind is not needed in 1a: the new Atlas shell keeps the existing CSS and reuses the
      canvas/inspector styles. The `@tailwindcss/vite` setup and preflight-vs-Svelte Flow spike move
      to phase 1b with the Manga app.
- [x] `packages/shared`: Atlas format/parser/types/stored-name/digest, the `kind` discriminator,
      API DTOs, tag normalization. The Manga data type stub is phase 1b. No Bun globals, no DOM.
- [x] `apps/server`: composition root, `platform`/`atlas`/`manga` Elysia plugins, `db/` (Drizzle
      SQLite schema, client/PRAGMAs, repositories), `storage/` (`AssetStore` + local disk);
      `/api/health`. Import code is phase 1b.
- [x] SQLite file `data/sdtoolbox.sqlite` + `bun run db:generate` / `db:migrate`; WAL,
      foreign_keys, busy_timeout, STRICT tables; `.env.example` added.
- [x] Schema: `collections`, `projects` (metadata + viewport, no document), `assets`,
      `project_assets`, `atlas_nodes`, `atlas_node_images`, `atlas_edges`, `project_links`.
      Annotation/vocabulary tables are already in the migration; annotation routes are 1b.
- [x] Routes: collections CRUD; project metadata CRUD with `kind`; asset upload/serve; project save
      with `revision` (409); project open assembled from rows. Annotation summaries are 1b.
- [x] `apps/atlas`: project list/create/open/save, existing canvas/inspector/comparison, asset
      upload and reload; Eden typed client in `web-common`, with the Bun-global guard. Styles
      route/annotations are 1b.
- [x] Recovery: project JSON envelope writer before save/delete; validation, atomic write,
      20-snapshot retention, fail-closed; `project:restore` / `project:export-all`; `db:migrate`
      pre-exports; server test covers save + restore. See `docs/platform/backups.md`.
- [x] Root scripts: `dev:server`, `dev:atlas`, `db:generate`, `db:migrate`, `server:test`,
      `atlas:check`; root `test`/`check` include the old app, the new Atlas app and the server
      (3 server tests, 401 Atlas logic tests). The Manga prototype lane retires in 1b.
- [x] Exit: an Atlas project created in the Atlas app survives reload; an image is uploaded, saved,
      served from the server and reloaded; stale save returns 409. Verified with the server test and a
      headless browser drop/save/reload.

## Current Manga state (2026-12-22)

The simplification experiment removed Cell Workspace/layers/brushes/text/bubbles/effects/fonts,
but the owner then restored **all non-AI Manga Editor Desu editing features**. Cell Workspace,
panel layers, brushes, text/bubbles, masks, effects, fonts and server-side save are active again.
AI/Forge generation remains removed. Project import/export and Krita `.kra` linking are deferred.
Old Manga test projects were deleted; the pre-simplification backup is
`backups/db/before-manga-simplification-2026-12-22.sqlite`. Migrations `0019` (drop) and `0020`
(restore layers/raster) are both applied; old Manga data is not restored.

- [x] Export DPI resolution handling (2026-12-22): page `dpi` is separate from layout pixels;
      PNG/CBZ/PDF render at `exportDpi / page.dpi`, PDF physical size stays based on page DPI.

## Phase 1b — annotations, Styles, import/export, Manga placeholder (core done 2026-12-05)

This is the Atlas-completion phase; it ends with the old FSA storage gone.

- [x] Annotation schema/API: `node_style_annotations`, `annotation_tags`, `annotation_subjects`;
      unique `(project_id, node_id)`; `detached_at`; `/api/atlas/...` routes; detach on project save;
      reattach when the node id returns. Annotations, including detached ones, enter the project
      envelope; hard-deleted annotations are recovered from the pre-delete snapshot.
- [x] Annotation editor (separate style panel): note, tag autocomplete, prompt excerpt,
      subjects, save/delete; annotation summaries in the project GET. Dirty-state explanation and
      node badge are follow-ups.
- [x] Vocabulary import script: CSV parser, normalization, alias collision priority, upsert,
      `active` flag, `source` (`danbooru`/`e621`), original category, `vocabulary_imports`
      provenance; no full CSV in git; fixture tests; import the supplied merged
      `danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv` and record source/file/commit/license
      (Unlicense).
- [x] Tag autocomplete `GET /api/tags`; `GET /api/styles/search` (free text, exact tags AND,
      project/collection filters, facets, node/project counts, per-project breakdown); SQLite
      `LIKE` + `annotation_tags` indexes, no FTS5 in v1; `GET /api/styles/projects`.
- [x] Styles view (Atlas): search box, tag chips, facets, per-project chips, result list, open
      node. Grouped results and the Library dashboard counts are follow-ups.
- [x] Legacy Atlas import: read-only FSA picker; `.atlas.json` + assets; hash verification; missing
      reporting; `annotations.json` if present. A collection picker during import is a follow-up.
- [x] Export: per-kind zip; Atlas includes the document, `assets/` and `annotations.json`; paths are
      written for the first time since FSA.
- [x] Retire: `fsa/project.ts` open/save/write, `fsa/write.ts`, `fsa/store.ts` recents,
      `housekeeping.ts`, `Tidy…`, `removeAssets`, the `asset-changed` issue and its i18n.
- [x] Asset client: fetched asset bytes become object URLs; not-yet-uploaded images also use object
      URLs. Direct `/api/assets/<hash>` display and server-side heavy fetch are follow-ups.
- [x] Manga placeholder: scaffold `apps/manga`, `kind = 'manga'` project creation via the platform
      project metadata route, and an editor placeholder ("M1 in progress"); no Manga document route
      and no drawing tools. The `MangaDocument` type/validator belongs to M1.
- [x] Tests: annotation validation/canonicalization, detach/reattach, search/facets/counts,
      vocabulary import, export zip, snapshot restore; manual browser checks for the editor/Styles.
      Automated editor interaction and legacy-picker tests are follow-ups.
- [x] Exit: an Atlas node can be annotated and searched across projects; an old folder imports,
      opens and exports; a Manga project can be created but has no editor; no normal path touches
      FSA for storage.

**Known Phase 1b gaps:** Styles UI is Atlas-only and flat; the Manga slot for it is M1. Legacy
import has no collection chooser (the automated FSA path is now covered by the fake directory handle
in `apps/manga/tests/cross-tool.test.ts`). Annotation dirty-state/badge and
asset-URL/direct-heavy-fetch are follow-ups. These are cleanup items, not blockers for M1.

## Phase 2 — Manga document and M1 basic editor (done 2026-12-06)

- [x] `docs/manga/rebuild.md`: `MangaDocument` schema, page/panel model, ids, asset references,
      export pipeline, the M1 SVG decision, and the M2 Fabric.js decision.
- [x] M1: pages, panel rectangles, image placement, save/reopen, PNG export; server document save
      with `revision`; tests.
- [x] Exit: a simple manga page can be created, saved, reopened and exported to PNG.

## Phase 3 — Manga features and cross-tool links

- [x] M2 core: Fabric page layout plus modal Panel Studio; panel-internal paint/model/text/bubble
      layers; Krita-like layer/brush tools; layer undo/redo; dirty-exit prompt; Forge Classic
      `/sdapi/v1/img2img` proxy for panel-level model paint as a new layer.
- [x] M2 polish: inline CJK text; automated Panel Studio browser test; real base image + broad mask
      visual pass. Advanced typography remains M3.
- [x] M3B first slice: current-page PNG, multi-page CBZ (`ComicInfo.xml` + page PNGs), and PDF with
      configurable 72/150/300 DPI + bleed, verified in the browser smoke test.
- [x] M3 first paint slice: raster brush opacity/hardness, layer blend modes, tone/speed-line
      layers, reference layers, collapsible tree groups with cycle guard/block moves, and removable image
      masks, text/bubble masks with feather, group masks, group-level blend compositing in
      page/export, and a read-only Panel Studio preview/page preview backed by the shared canvas
      renderer, with an alpha-cutoff regression test, page-raster caching across exports, tree-indented drag
      lines, drag hints/auto-scroll, DPR supersampling for previews, and cold/warm PDF measurements
      with export progress and Worker-based PDF assembly, fit/100% page views, page thumbnails/drag reorder, duplicate/delete page and panel, insert-after-current, page size
      presets, page layout templates, keyboard shortcuts, and a 100%-preview/export pixel regression test.
      Cold PDF optimization is frozen at ~3.3 s/20 pages; revisit only on 50+ pages, reported pain,
      or a changed print/DPI requirement. Text now supports vertical writing and six bubble shapes. Rendering engine decision: Canvas 2D + Fabric, WebGL deferred (see
      `docs/manga/rendering-engine.md`). Remaining M3: the richer brush engine
      (tilt, more brush types, smudge), more effects, exact CSS-textarea typing line breaks,
      PWA/offline.
- [x] `project_links` API + both UIs: a Manga project links Atlas experiments; Manga opens Atlas;
      Atlas shows “Used in” and opens Manga; Manga Styles searches Atlas annotations.
- [x] Cross-tool capture: the Manga link panel can create a new Atlas exploration, link it, and
      open it. (The Atlas exploration starts empty; importing page content is still M3.)
- [x] Panel geometry upgrade (2026-12-06): polygon outlines, vertex editor and straight-line knife
      split, with parser/storage/render/browser tests; see `docs/manga/panel-geometry-upgrade.md`.
- [x] M3 brush stabilizer (2026-12-06): a damped `PencilBrush` for brush/eraser/mask, 0–0.9 slider;
      see `docs/manga/brushes.md`.
- [x] M3 pressure + texture brush (2026-12-07): pen pressure modulates stamp radius/opacity; solid,
      grain and spray textures; stamped rasterization at release; see `docs/manga/brushes.md`.
- [x] Live raster eraser (2026-12-10): the active paint/model canvas is stamped with live
      `destination-out` strokes on pointer move; no Fabric path preview/white workaround.
- [x] Studio viewport pan/zoom (2026-12-10): view-only CSS zoom/pan with wheel and hand tool, centered
      fit start, without touching panel/outline data.
- [x] Studio panel clipping (2026-12-10): Studio clips base/layer content to the panel polygon like
      the upstream `clipPath` model; the visible outline/dim/offset overlay was removed. Model/paint
      content can move inside the clip via its own controls.
- [x] Model paint checkpoint + LoRA selectors (2026-12-10): proxied Forge model/LoRA catalogues,
      `override_settings.sd_model_checkpoint`, LoRA prompt tags/strengths, and per-project last-use
      preferences.
- [x] Project deletion (2026-12-07): the Manga header snapshots and soft-deletes the current
      project, then returns to the project list.
- [x] M3 effects first slice (2026-12-06): parameterized screentone and speed-line paint layers
      with a Studio effects panel; see `docs/manga/patterns.md`.
- [x] M3 custom font embedding/subsetting (2026-12-06): upload full TTF/OTF/WOFF/WOFF2 assets,
      `FontFace` in the Studio, server-side woff2 subsets keyed by glyph set, and page/export use of
      the subset; the full font is retained for editing.
- [x] Snapshot retention + deep asset GC (2026-12-07): `BACKUP_RETENTION` policy, Storage panel
      snapshot pruning, and deep GC that unlinks stale project assets before deleting them.
- [x] Inline text editor parity (2026-12-07): the overlay uses the renderer's 12px inset, font,
      line height, letter spacing, strict CJK line-break mode, and vertical writing mode; committed
      text remains exact. Browser textarea line breaking can still differ while typing.
- [x] Storage inventory + safe asset GC (2026-12-07): shared Atlas/Manga **存储** panel, live/
      snapshot/linked/orphan classification, and cleanup limited to assets with no document, snapshot
      or project-link reference; see `docs/platform/storage.md`.
- [x] Detached annotation management (2026-12-07): **归档标注** lists a project's detached
      annotations, restores one onto a chosen current node, or deletes it, with pre-mutation snapshots.
- [x] M3 Studio horizontal/vertical text parity (2026-12-07): text layers and bubbles render as
      positioned Fabric line/glyph groups sharing `wrapTextLines` / `layoutVerticalText` with
      page/export; the inline textarea overlay remains the only editing-time difference.
- [x] M3 Studio vertical text parity (2026-12-07): text layers and vertical bubbles render as
      positioned Fabric glyph groups using the same columns and punctuation offsets as page/export;
      horizontal text still uses a Textbox.
- [x] M3 vertical punctuation (2026-12-06): closing-mark hanging, opening-mark carry and upright
      cell offsets in page/export vertical text.
- [x] M3 typography auto-fit + shadow (2026-12-06): horizontal/vertical shrink-to-box with a
      minimum size, Canvas/Fabric text shadows, shared Studio/renderer size helpers, and persistence
      through the new layer columns.
- [x] M3 typography first slice (2026-12-06): CJK kinsoku wrapping, Latin word grouping, explicit
      newlines and letter-spacing-aware page/export text; Fabric `charSpacing` units corrected. See
      `docs/manga/typography.md`.
- [x] M3 autosave (2026-12-06): 700 ms local draft plus 10 s-idle / 30 s-max server autosave,
      content-fingerprint no-op dedupe, single-flight writes, 409 pause/recovery, and snapshot-free
      autosave PUTs; see `docs/manga/autosave.md`.
- [x] Tests: Manga document, canvas, history, links; cross-tool browser flow
      (`apps/manga/tests/cross-tool.test.ts`, run with `bun run cross-tool:test`).

### Implemented — decouple page, panel and raster resolution (2026-12-10)

**Status: core implemented 2026-12-10.** The user's decision is **three fully independent layers**:

1. **Page canvas** — paper/layout size (`MangaPage.width/height`);
2. **Panel layout box** — page-space `x/y/width/height` plus optional polygon `points`;
3. **Raster resolution** — paint/model canvas pixels and the size sent to the model.

Implemented:

- `panel.rasterWidth/rasterHeight` are optional; migration `0017_married_falcon.sql` adds nullable
  columns and old panels default to their layout size.
- Studio shows page / panel / raster separately. Raster controls resample existing paint canvases;
  the value is persisted on Studio apply and never rescales the panel box.
- Paint/model canvases use the raster size; layer coordinates stay in panel layout units and are
  mapped by image scale. Brush points, undo ImageData and model source/mask use the same mapping.
- Model paint sends raster dimensions and fits the returned layer back into the panel.
- `rasterFit` defaults to `contain`; `cover` and explicit `stretch` are available. Studio warns about
  aspect mismatch and below-layout raster density.
- Page preview/export scales paint assets back into the panel box and clips at the page boundary.
  Stored panels may extend outside the page; the page canvas viewport remains page-sized.
- Tests: UI raster `640×480` on a `600×500` panel, paint asset dimensions, server round-trip,
  non-uniform render scale and the existing page/export suite.

Remaining follow-up: page-view pan/scroll for comfortably editing a panel wholly outside the paper.

## Phase 4 — migration, operations, cleanup

- [x] Legacy Atlas importer: `project:import` scans `*.atlas.json`, verifies hashes, uploads assets,
      imports annotations; dry-run is the default, duplicate names are skipped unless `--force`.
      Running it against the user's real old-project root is still to do.
- [x] Recovery drill at integration-test level: restore one project and a `restoreAll` directory
      into a scratch DB. Also drilled: 3 imported Atlas projects restored into a scratch DB with
      their asset links. `project:verify --hash` and `backup:external` (SQLite VACUUM INTO + assets
      + snapshots + manifest + verify) cover the runbook.
- [x] E2E: create, drop images, save, annotate, search, open node, export, import; Manga M1 flow
      (`apps/manga/tests/cross-tool.test.ts`, three tests; run with `bun run cross-tool:test`).
- [x] Server/repository performance baseline: 500 Atlas nodes save 44.7 ms/open 3.8 ms; 30 Manga
      pages (270 panels/1,080 layers) save 203 ms/open 9.4 ms. Browser/Fabric baseline: 20 pages /
      180 panels / 816 layers, project open 702 ms, page switch 355 ms, studio 594 ms, PDF 3.1 s.
      Asset-heavy decode benchmark is deferred until real usage/reported lag; see
      `docs/platform/performance-browser.md`. This is not an active main workstream.
- [x] FSA retirement closed (2026-12-06): no storage path writes through FSA; only the read-only
      legacy Atlas import (`apps/atlas/src/lib/legacy-import.ts`) and the browser export download use
      it. The historical `local-files.md` / `fsa-checklist.md` remain intentionally marked as history;
      README/AGENTS now describe the actual boundary and the full lifecycle E2E covers a fake folder
      picker.
- [x] Exit: no storage path depends on FSA; backup/restore tested; the two apps are the only
      frontends.

## What the FSA era established (history, keep)

The long cutover journal is in git history at `0fef4d8`; these are the parts that still inform the
migration:

- **A test that presses buttons finds what a unit test cannot.** The inspector's heavy sections
  never loaded (`bind:open` writes after `ontoggle`), a node with two missing files took the sidebar
  down (`each_key_duplicate`), and the Stop button did nothing (the signal was never read). The new
  UI needs the same browser lane.
- **A handle is an identity, and a `$state` proxy is a different object.** The FSA save failed when
  a folder handle was deep-proxied. The server work no longer stores handles, but the Svelte lesson
  applies to any identity value (files, controllers, clients): `$state.raw`.
- **A fixture must be able to disagree with the code.** The fake FS learned to lie (drop writes,
  fail part-way, refuse permission, hold a write). The fake `ProjectApi` must do the same.
- **Parameters are never stored; opening re-reads them.** That is still the price in the client-side
  parse design: opening an Atlas project fetches and parses its assets. See `docs/platform/central-storage.md` §7.
- **The five FSA manual checks are historical.** A cancelled picker, a private window, a moved
  folder, two tabs, and a save whose grant has gone described the FSA storage. The server replaces
  them; two tabs become the 409 conflict, and the import/export path gets its own shorter checklist.
- **The old server's traps are current again.** Read `docs/platform/api-wiring.md` before wiring: two
  TypeScript compilers mean two Elysias, and importing the server's runtime type brings Bun globals
  into the app. One compiler, one Elysia, `import type` only.
- **A folder was the unit because a file handle has no parent.** The server removes that constraint;
  `collections` are now the hierarchy, and a project is identified by id, not by a path.

## Things to remember

- **`bind:open` is a write, and it happens after `ontoggle` runs.** Read the element's own `open`.
- **A list keyed by an issue code collides.** Key by position or a unique id.
- **`DataTransferItem.kind` says `"file"` for folders**, and a dropped item is readable only during
  the drop event. This still matters for the import path.
- **The document is the client's value.** The server rebuilds it by `kind` (`parseAtlasDocument` / `parseMangaDocument`) and replaces the relational graph rows; a document field
  the parser does not name survives zero saves.
- **Assets are immutable.** The hash is the bytes; there is no `changed`, and there is no reason to
  re-hash on every open. A missing blob is a `missing` badge, not a silent re-upload.
- **Save is a revision, not a timestamp.** `projects.revision` makes two tabs a 409; the client
  offers overwrite/reload.
- **Deleting a node detaches its annotation.** Do not cascade-delete the note on a canvas save; the
  canvas has no undo.
- **The annotation's tags are curated metadata, not the prompt.** Offer the prompt's comma-separated
  fragments as suggestions; never add weights or LoRA syntax as tag names.
- **`paint` must find `oil_painting`.** Tag matching is token/prefix, not exact-only; exactness is
  the clicked chip.
- **One user means no auth, not no security.** Bind `127.0.0.1`, require same-origin/custom-header
  mutations, cap uploads, never accept a path, verify hashes.
- **The vocabulary's source is part of the data.** `docs/vocabulary.md` records the repo, file, date,
  license (Unlicense), cadence and the import row; a future snapshot must be able to say which one
  it replaced.
- **A flex column squeezes its items, and an `aspect-ratio` box has no minimum.** The inspector's
  picture and the comparison column both needed `flex: 0 0 auto`.
- **`params.sampling` can be absent**, whatever the type says; fill it at the parser and dereference
  optionally.
- **The DB has no JSON document.** Atlas graph rows are the source; `.atlas.json` is assembled on
  export. Do not add `json_each`/`json_extract` queries; use tables and `LIKE`.
- **Manga is not Svelte Flow.** The two editors share the platform, projects and assets, not a
  canvas. M1 used SVG; M2 uses Fabric.js, with panel-internal paint layers and the Forge proxy in
  `docs/manga/rebuild.md` and `docs/manga/forge-paint.md`.
- **Tailwind preflight can fight Svelte Flow.** The spike comes before the shell is styled; import
  order and `@layer` placement are part of it.
- **Elysia plugins compose, they do not isolate data.** `platform` first, then `atlas`/`manga`; one
  DB and one migration history; features never import each other.
- **Web Crypto needs a secure context.** `localhost` works; plain `http://` to another machine does
  not.

## Wanted later — nothing here is scheduled

- **Atlas undo/redo.** Still a graph-editing problem; the hard part is what undoing a node delete
  means for its object URLs and now for a detached annotation. Manga history is M2, not this.
- **Merging nodes, or adding images to an existing node.** Still a question about what a node means
  before it is a code question.
- **Search and filtering for large graphs.** The style search is a separate surface; filtering the
  canvas itself (by tag, note, project, annotation) is still open.
- **Annotation history.** Timestamps only today; an audit trail is a new table, not a v1 need.
- **Per-subject tags.** If one node's two artists need different tag sets, the current node-wide
  tags are too coarse; add `subject_tags` or multiple annotations after the feature is used.
- **An artist/style count view.** The primary count is nodes; a "how many artists match" view is a
  facet on the same data, if it turns out to be wanted.
- **Server-side metadata cache.** Only if client-side parsing makes large projects slow to open.
- **Asset GC and a storage panel.** The save path never deletes blobs; a maintenance script and a
  "how much space" view can come later.
- **A detached-annotation view.** The data is kept; the UI to restore/delete detached notes is not
  built.
- **Two small comparison-window items.** A focus trap and true optical equality (`docs/atlas/comparison.md`
  §10).
- **Pinning from the cover's thumbnail** (`docs/atlas/covers.md` §10).
- **PWA/offline.** The server is required now, for both tools; offline editing is a different
  project, not a service-worker step.
- [x] Page Editor / Cell Workspace split (2026-12-22): Cell Workspace is a lazy-loaded surface,
      Page Editor keeps page/cell ownership, and the same-tab overlay is the first launch mode;
      see `docs/manga/cell-workspace-split.md`.
- **Krita `.kra` cell linking — deferred to the end (2026-12-12).** Each cell should eventually link
  to one Krita project file, with a cached `mergedimage.png` preview, open/relink/refresh actions and
  optional file-watching. Deferred because GenCanvas runs in WSL while Krita and `.kra` files live on
  Windows; testing the link/open/sync loop currently requires copying files between the two systems.
  Finish the basic Page Editor and image workflow first.
- **Non-destructive per-layer mask eraser.** The current eraser is live but destructive: it stamps
  transparent pixels directly into the active paint/model canvas. A future advanced mode would erase
  a per-layer mask instead, preserving the original pixels and allowing the erased areas to be
  painted back later. Page/model preview and export would composite layer × mask. The existing
  `maskHash`/`maskFeather` fields are an external-mask foundation, not this editable mask. Deferred
  by explicit product decision; build only if repeated non-destructive editing is needed.
- **Manga annotation targets.** v1 searches Atlas annotations from Manga; annotating pages/panels is
  a later `target_type`/`target_id` generalization.
- **Multi-user.** Explicitly not now. If it arrives, it is a migration with users, access checks and
  author columns, not a reserved interface in the current schema.

## Open, and deliberately not decided here

- Orphan asset GC timing and policy (`docs/platform/central-storage.md` §12).
- Project-name collisions in one collection: warn now, unique index only if a rename UI arrives.
- Whether detached annotations need a maintenance view.
- Whether a server-side metadata cache is worth it after the performance pass.
- Whether FTS5 is worth adding for English notes, or the vocabulary should move to a separate
  `vocabulary.sqlite`.
- The Manga document schema and canvas engine (M1 design, not the platform phase).
- Whether Tailwind preflight needs to be disabled or scoped for Svelte Flow.
