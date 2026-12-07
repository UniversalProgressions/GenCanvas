# Panel geometry upgrade: polygons, vertex editing and knife splits

**Status: Stages A (polygon model and rendering), B (vertex editor), C (straight-line knife
split) and linked split resizing implemented 2026-12-06/07.** Freehand knife paths and the other
explicitly deferred items remain open. Read this with [`rendering-engine.md`](rendering-engine.md),
[`panel-studio.md`](panel-studio.md) and [`rebuild.md`](rebuild.md).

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

### Stage A implementation notes (2026-12-06)

- `MangaPanel.points` is optional; absent still means the rectangle. The parser accepts 3–64 points,
  clamps them to the bounding box, removes consecutive duplicates, rejects self-intersections and
  zero-area rings, orients the ring clockwise and starts it at its top-left-most point. Malformed
  outlines fail the document parse (HTTP 422), so a bad hand edit cannot become a stored project.
- The nullable `manga_panels.panel_points` text column stores the ordered ring as JSON; migration
  `0013_low_korg.sql`. Reads fall back to `undefined` (rectangle) for missing or malformed JSON, and
  writes leave old rows alone. Snapshot/restore needed no envelope change.
- `render-panel.ts` owns `panelOutline`, `tracePanelOutline` and `drawPanelBorder`.
  `renderPanelToCanvas` clips the base image and every layer to the outline; `renderPageToCanvas`
  strokes the same outline (polygon path, or the existing `strokeRect` for rectangles).
- `PageCanvas.svelte` uses a Fabric `Polygon` result for the clip and border when `points` exists,
  and keeps the `Rect` path for old rectangles. Panel Studio's working canvas stays rectangular by
  design: the outline is a rendering clip, not a second paint model.
- An unlinked panel resizes by scaling `points` together with its bounding box through
  `scalePanelPoints`; moving only changes `x`/`y`. A knife-split panel instead uses its shared split
  metadata (below): resizing one half regenerates both halves so the cut edge keeps its angle.
  Duplicate/copy clears split metadata. The ratio split refuses polygon panels.
- Tests: the server round-trip test covers normalization, rejection and snapshot restore; the Manga
  browser suite covers triangle/concave clipping, polygon border pixels, the PageCanvas preview, PNG
  export and reopen. Old rectangle tests are unchanged.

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

### Stage B implementation notes (2026-12-06)

- Entry is the page toolbar's **顶点编辑** button on the selected panel. The panel's Fabric group
  controls are hidden and its move/resize axes are locked; the width/height fields and the ratio
  split buttons are disabled while the mode is active. The vertex handles are amber circles, the
  add-vertex handles are smaller blue circles at edge midpoints, and the live outline is a dashed
  amber polygon. This keeps them visually distinct from the purple panel move/resize controls.
- Gestures: drag an amber handle to move a vertex; drag a blue midpoint handle to insert a vertex
  and drag it; click a vertex and press Delete/Backspace to remove it (minimum 3, and the result must
  stay simple); **完成顶点** exits keeping the edits. Escape during a drag cancels only that drag;
  Escape with no drag (or **取消顶点**) restores the outline captured when the mode was entered and
  exits. A changed outline is committed to the document once per completed edit, so page history
  and autosave see one document update rather than one per pointer move. Undo/redo exits the mode
  but restores the document outline.
- Snapping: panel edges (0/width/height), page edges and a page-anchored grid; the grid is coarsened
  as the view zooms out so grid lines stay at least 20 screen pixels apart, and the snap radius is
  6 screen pixels. Points are clamped to the panel bounding box, and a drag that would create a
  self-intersection, a duplicate edge or zero area is rejected before commit.
- Pure helpers live in `apps/manga/src/lib/vertex-edit.ts` (`snapVertexPoint`, `isValidOutline`,
  `moveVertex`, `insertVertex`, `removeVertex`, `sameOutline`). `PageCanvas.svelte` owns the Fabric
  overlay and pointer gestures; `App.svelte` owns the mode, one-shot document commit, history and
  autosave integration.
- Tests: browser tests cover rectangle→trapezoid + save/reopen/export pixels, one-undo-per-drag,
  redo, midpoint insertion and deletion, the minimum-3 guard, Escape session rollback and snapping.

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

### Stage C implementation notes (2026-12-06)

- Entry is the page toolbar's **刀具切分** button. The page becomes modal for the selected panel:
  panel selection/movement is locked, and dragging on the canvas draws a red dashed cut preview
  extended to the panel bounding box. The cut is applied on pointer-up; Escape (or **取消切分**)
  leaves the panel untouched.
- Geometry lives in `apps/manga/src/lib/knife.ts` (`splitOutlineByLine`, `clipLineToBounds`). A cut
  must properly cross the outline boundary exactly twice and may not pass through a vertex or along
  an edge; the polygon is clipped against both half-planes, both halves must be simple non-degenerate
  polygons, and their signed areas must add up to the source area. Cuts that would produce more than
  two pieces (for example a line through both arms of a U-shaped panel) are rejected with an error
  rather than creating self-touching outlines. A straight line is the Stage C scope; freehand paths
  remain deferred.
- Both halves get fresh panel and layer ids. All layers are copied to each half, matching the
  existing ratio split's copy rule, and their `x`/`y` are translated into each half's tight bounding
  box. Panel `x`/`y`/`width`/`height` are recomputed from the half's points; the base-image transform
  fields are cloned, so each half cover-fits the source image (the same recentering the ratio split
  already does). Points are stored panel-local, ready for the parser's clockwise normalization.
- The replacement is one `patchPage` call, so page history and autosave see one split, not one per
  pointer move. Undo restores the original panel; redo restores both halves; save/reopen/export use
  the normal Stage A rendering path.
- Tests: a browser geometry test covers rectangle and concave splits, area sums and rejection cases
  (no crossing, through a vertex, four crossings). Browser flows cover the rectangle split with
  fresh ids and copied/translated layers, one-undo restore, redo/save/reopen/preview/PNG export, and
  a concave split that survives reopen.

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

## Explicitly deferred (parked 2026-12-06)

These are intentionally out of scope for the current milestone, not known bugs. When one becomes
necessary, pick the concrete scenario and implement it with its own tests rather than doing a broad
speculative pass.

- cuts through a vertex/edge, and cuts that produce more than two pieces (Stage C conservatively
  rejects them; the document still stores one ring per panel);
- holes/multi-contour panels;
- bezier/curved outlines;
- freehand knife paths;
- panel-level perspective/3D transforms;
- collaborative editing;
- PWA offline editing/sync;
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

### Linked split resizing (2026-12-07)

A straight knife split stores shared metadata on both halves:

```ts
split: {
  id: string
  source: { x, y, width, height }  // page-space source rectangle
  line: { x1, y1, x2, y2 }         // page-space cut line
  side: 1 | -1                     // which half-plane this panel occupies
}
```

Selected panel controls are brought above overlapping siblings so a split panel's inner top/bottom
handles are not hit-tested against the other half.

The metadata lives in `manga_panels.panel_split` (JSON; migration 0016) and is part of the Manga
document, so snapshots and export retain it. The parser validates it and the repository copies it
through save/read.

Resizing either half of a linked split (`resizeSplitPanels` in `apps/manga/src/lib/split.ts`)
computes the union of the requested box and the sibling box as the new source, keeps the cut line's
**direction** fixed while moving it with the source, and re-splits the source rectangle. Both panels
get new tight bounding boxes/points and their layers are scaled into the new boxes. The two half-planes
therefore share exactly the same line endpoints and retain the original cut angle. Moving either half
only moves that panel and detaches both halves from the split record, so post-cut movement is not
magnetic; deleting one half also clears the survivor's split metadata.

Manual vertex editing intentionally clears `split` (the outline is no longer the two half-planes of
the recorded cut). Panels split before the metadata existed have no `split` record; re-split once to
adopt the linked behavior. Tests: `linked split resize keeps the shared cut angle` (geometry) and
`resizing one linked split panel keeps the shared cut angle` (UI/save/reload).
