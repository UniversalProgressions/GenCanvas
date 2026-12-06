# Panel geometry upgrade: polygons, vertex editing and knife splits

**Status: approved direction 2026-12-06; not started.** This is the handoff plan for the next
session. Read it with [`rendering-engine.md`](rendering-engine.md), [`panel-studio.md`](panel-studio.md)
and [`rebuild.md`](rebuild.md).

## Goal

Allow Manga panels to have a polygonal outline instead of only a rectangle, then add vertex editing
and an arbitrary-line knife split. Existing rectangular panels must continue to work unchanged.

This is a **geometry subsystem upgrade**, not a full application rewrite. The server, assets, pages,
text/bubbles, Panel Studio layer model, export pipeline, autosave and Atlas integration stay.

## Non-goals for the first milestone

- holes or multiple contours per panel;
- self-intersecting outlines;
- curved/bezier outlines;
- collaborative editing;
- PWA offline sync.

Start with **simple, non-self-intersecting polygons**, including concave polygons if the clipper
supports them. Reject or repair self-intersections at parse time.

## Current model

`MangaPanel` is a rectangle:

```ts
interface MangaPanel {
  id: string
  x: number
  y: number
  width: number
  height: number
  imageHash?: string | null
  imageX: number
  imageY: number
  imageScale: number
  imageRotation?: number
  imageFlipX?: boolean
  imageFlipY?: boolean
  imageCropX?: number
  imageCropY?: number
  imageCropWidth?: number
  imageCropHeight?: number
  imageFilter?: MangaImageFilter
  layers?: MangaPanelLayer[]
}
```

The rectangle is assumed by:

- `packages/shared/src/manga.ts` parser/types;
- `manga_panels` SQLite table and repository;
- `apps/manga/src/lib/render-panel.ts` clipping/borders;
- `PageCanvas.svelte` Fabric clip path, border and selection;
- `PanelStudio.svelte` panel working canvas;
- page split/layout templates and App selection;
- snapshots/export/tests.

## Proposed data model

Add an optional local outline:

```ts
interface MangaPanelPoint {
  x: number
  y: number
}

interface MangaPanel {
  // existing x/y/width/height remains the bounding box
  points?: MangaPanelPoint[] // panel-local pixels; absent = rectangle
}
```

- `x/y/width/height` stay the selection/geometry bounding box.
- `points` are ordered clockwise or counter-clockwise, in panel-local pixels.
- A rectangle can be represented by omitting `points`; do not rewrite old rows.
- Minimum 3 points, maximum 64 for the first milestone.
- Parser validates finite points, bounds and self-intersection; normalize the writing order.
- For a polygon panel, `width`/`height` are still the bounding box; points must fit inside it.
- Moving a panel translates `x/y` only; resizing scales points and width/height together.
- Keep layer coordinates relative to the panel bounding box; clipping applies to the outline.

Storage recommendation: a nullable `panel_points` JSON text column on `manga_panels` for the first
milestone. The point list is atomic, ordered and never queried independently. This is a deliberate
small exception to the relational-row preference; if point-level relational queries are later
needed, migrate to `manga_panel_vertices`.

Document compatibility:

- old rectangles have no `points`;
- snapshot restore accepts both;
- no destructive migration of existing projects;
- update `MangaPanel` docs and `docs/platform/backups.md` only if the envelope shape changes
  (it should not).

## Rendering rules

For a polygon panel:

1. Cover-fit the base image into the bounding box (existing image transform fields).
2. Build a clip path from `points`.
3. Draw the base image and all panel layers inside the clip.
4. Draw the panel border along the polygon outline.
5. Keep group compositing/masks inside the polygon clip.
6. Keep image pan/scale/rotation/crop/filter semantics.

`renderPanelToCanvas` should own this. PageCanvas should use the same panel raster as today, with a
Fabric `Polygon` clip/border for selection. Studio's internal working canvas remains rectangular;
the outline is a clip, not a separate paint model.

## Stage A: model and rendering

Deliver:

- `points` type/parser/validation;
- nullable `panel_points` column + repository;
- `renderPanelToCanvas` polygon clip and polygon border;
- `renderPageToCanvas` polygon border;
- PageCanvas polygon clip/border;
- rectangle fallback for old data;
- parser/restore tests;
- a rendering test for a triangle and a concave polygon.

Do **not** add vertex handles or knife yet.

Acceptance:

- all existing tests pass;
- old projects render identically;
- a hand-authored polygon panel opens, saves, exports and restores;
- preview and PNG export are visually consistent.

## Stage B: vertex editor

Deliver:

- a vertex-edit mode on the selected panel;
- move/add/delete vertices with a minimum-3 guard;
- snapping to panel/page edges and grid;
- Escape/cancel restores the previous outline;
- one page-history entry per completed edit;
- visual handles distinct from panel move/resize handles;
- autosave/page history integration;
- mobile/touch at least not worse than current.

Acceptance:

- edit a rectangle into a trapezoid, save, reopen, export;
- undo/redo restores the prior outline;
- page-level history and autosave do not create per-pointer histories.

## Stage C: knife split

Deliver:

- draw a straight cut line across the selected panel;
- split polygon by the line (half-plane clipping or a small polygon clipper);
- create two valid polygons with fresh panel/layer IDs;
- preserve/copy layers according to an explicit rule (start with copy, matching current rectangle
  split behavior);
- update bounding boxes and `points`;
- one history entry and normal save;
- reject cuts that produce degenerate polygons.

Start with **straight lines only**. Arbitrary freehand knife paths are later.

Acceptance:

- split a rectangle and a concave polygon into valid areas;
- sum of polygon areas approximately equals the original;
- both outputs export and restore;
- undo restores the original panel.

## Files likely touched

- `packages/shared/src/manga.ts`
- `apps/server/src/db/schema.ts`
- `apps/server/src/db/repository.ts`
- a new Drizzle migration
- `apps/server/tests/server.test.ts`
- `apps/manga/src/lib/render-panel.ts`
- `apps/manga/src/lib/PageCanvas.svelte`
- `apps/manga/src/lib/PanelStudio.svelte` (only if clip/geometry needs it)
- `apps/manga/src/App.svelte` (selection/vertex UI)
- `apps/manga/tests/studio.test.ts` / a new geometry test
- `docs/manga/panel-studio.md`, `docs/manga/rebuild.md`
- this document

## Test commands

```bash
bun run test
bun run check
bun run manga:test
bun run perf:fabric
```

The geometry path should be covered by browser tests, not only parser tests, because Fabric clip and
canvas export parity are the risky parts.

## Explicitly deferred

- holes/multi-contour panels;
- bezier outlines;
- freehand knife paths;
- panel-level perspective/3D transforms;
- PWA offline editing;
- AI multi-backend/ComfyUI.

## Baseline at handoff

Last commits before this plan:

```text
19ecad64 feat: adjust panel split ratio
08965c96 feat: add pixel image filters
18280c6a feat: split panels vertically and horizontally
```

Current status: page thumbnails/reorder/duplicate/delete, page history, local page drafts, Studio
drafts, text/bubble presets and custom outlines, image transforms/crop/filters, rectangle split with
ratio, and shared Canvas/Fabric rendering are implemented. PDF cold optimization is frozen; AI
multi-backend is deferred.
