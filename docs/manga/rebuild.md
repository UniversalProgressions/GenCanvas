# Manga: the document, M1 editor, and the road to M2

**Status: M1 and the M2 Fabric page layout + Panel Studio core implemented 2026-12-06, including inline CJK text and a browser smoke test; Stage A polygon panels, the Stage B vertex editor, the Stage C straight-line knife split (independent halves), M3 server autosave, the typography layout/auto-fit/shadow/vertical-punctuation work, custom font embedding/subsetting, parameterized screentone/speed-line effects, a stabilizer/pressure/texture brush and a storage inventory/GC panel landed 2026-12-06/07; tilt brushes, more brush engines, more effects, exact CSS-textarea typing line breaks and PWA/offline remain.** M0 (project kind + placeholder) shipped with Phase 1b.
This document records the Manga document model and the M1 editor so the next step does not have to
reverse-engineer either.

## 1. Scope

M1 is deliberately small:

- pages and rectangular panels;
- one image per panel, cover-fitted, with pan/zoom inside the panel;
- save/reopen with `revision` optimistic concurrency;
- PNG export of one page.

M2 adds layers, text/speech bubbles, undo/redo and panel editing beyond rectangles. Brushes, tones,
effects, references, AI providers, PWA and multi-page export stay M3.

## 2. Document format

```jsonc
{
  "format": "sdtoolbox-manga",
  "version": 1,
  "pages": [
    {
      "id": "page-…",
      "width": 1200,
      "height": 1800,
      "background": "#ffffff",
      "panels": [
        {
          "id": "panel-…",
          "x": 80, "y": 90, "width": 1040, "height": 620,
          "imageHash": "sha256…",     // null = empty panel
          "imageX": 0, "imageY": 0,   // panel-centre offsets, page pixels
          "imageScale": 1,            // relative to a cover fit
          "points": [                 // optional polygon outline, panel pixels
            { "x": 0, "y": 0 },
            { "x": 1040, "y": 0 },
            { "x": 0, "y": 620 }
          ]
        }
      ]
    }
  ]
}
```

- Page and panel ids are application-generated, globally unique; array order is page/panel order.
- Panel geometry is in page pixels. The image is always cover-fitted to the panel, then translated
  by `imageX`/`imageY` and scaled by `imageScale` around the panel centre. This means resizing a panel
  never needs to rewrite the image transform.
- `points` is optional: absent means the panel is its `x`/`y`/`width`/`height` rectangle. A polygon
  outline is panel-local, kept inside that bounding box, normalized to clockwise by the parser, and
  may not self-intersect. Moving translates `x`/`y`; resizing scales the outline with the box.
- `imageHash` is an asset hash, not a path. Missing blobs render as empty panels.
- Unknown keys are dropped by the parser; a newer `version` is refused, not guessed.
- `root`, `savedAt` and the project name live on `projects`, not in the Manga document. The backup
  envelope adds them.

Parser: `packages/shared/src/manga.ts` — `parseMangaDocument`, `MANGA_FORMAT`, `MANGA_VERSION`.

## 3. Storage

Relational, like Atlas; no document JSON column:

```text
manga_pages
  id text pk
  project_id text references projects(id) on delete cascade
  position integer
  width real, height real
  background text
  created_at/updated_at integer
  unique(project_id, position)

manga_panels
  id text pk
  page_id text references manga_pages(id) on delete cascade
  position integer
  x/y/width/height real
  image_hash text null
  image_x/image_y real default 0
  image_scale real default 1
  image_rotation/image_flip/image_crop/image_filter …
  panel_points text null            -- ordered panel-local outline JSON; null = rectangle
  created_at/updated_at integer
  unique(page_id, position)
```

A save is a full replacement of the project's pages and panels inside one transaction, followed by
`revision + 1`. This mirrors Atlas and is small enough that diff logic is not worth it yet. The
`project_assets` link is written by the shared upload endpoint; a panel image hash has no FK so a
missing asset is representable.

The server assembles the Manga document from rows on open and parses it on save. `snapshotProjectData`
dispatches on `projects.kind`; Manga snaps need no annotations, but links are included like Atlas.
`project:restore` parses `parseMangaDocument` and restores pages/panels.

## 4. API

```text
GET  /api/manga/projects/:id            { document, revision }
PUT  /api/manga/projects/:id            { document, revision } -> 409 on stale revision
POST /api/projects/:id/assets           shared upload
GET  /api/assets/:hash                  shared bytes
```

Project metadata, collection placement and delete remain platform routes. There is no Manga
annotation endpoint. `GET /api/atlas/projects/:id/export` is Atlas-only; M1 exports PNG in the
client, not a Manga zip.

## 5. M1 editor

`apps/manga` is Svelte 5 + Vite 8 + Tailwind 4.3.5. It uses the Eden client from `web-common`.

- **Canvas (M1):** SVG, one `<svg>` per page with a viewBox of the page size. M1 needed rectangles
  and images, so SVG was the smallest correct renderer. **M2 replaces it with Fabric.js**: object
  model, groups, Textbox, selection/transform, brush and image layers are all needed once paint and
  text land.
- **Panels:** drag the purple top-left handle to move; drag the bottom-right handle to resize; drag
  the image itself to pan; the scale slider changes `imageScale`; rotation, X/Y flip, a normalized source crop and monochrome and pixel/CSS filter presets are panel image transforms.
- **Images:** the hidden file input uploads through the shared asset endpoint, then sets the panel's
  `imageHash`. Image files can also be dropped directly on a page panel; the page canvas hit-tests
  the pointer against the panel polygon and uploads into that panel. Clipboard images paste into the
  selected panel. `Ctrl/Cmd+C` copies the selected panel and `Ctrl/Cmd+V` pastes a new independent
  panel when the clipboard has no image.
- **Pages:** add page; page list; one page is rendered at a time.
- **Save:** full document PUT with the current revision; a conflict is shown as an error.
- **PNG export:** canvas 2D, one page, cover fit + offsets/scale + panel strokes. Download is
  client-side, so no server export route is needed.

## 6. M1 files

- `packages/shared/src/manga.ts` — types and parser.
- `apps/server/src/db/schema.ts` — `manga_pages`, `manga_panels`.
- `apps/server/src/manga/index.ts` — open/save + snapshot-before-save.
- `apps/server/src/db/repository.ts` — `getMangaDocument`, `saveMangaDocument`.
- `apps/manga/src/App.svelte` — project list, SVG editor, image upload, save, PNG export.
- `apps/server/tests/server.test.ts` — Manga round-trip and snapshot restore.

## 7. M2 design decisions

**Rendering engine:** Canvas 2D + Fabric.js, with a shared canvas renderer for preview/export. WebGL
is not a replacement; see [rendering-engine.md](rendering-engine.md). Polygon panel outlines, the
vertex editor and the straight-line knife split (Stages A/B/C) are implemented; freehand knife paths
and the other deferred geometry work are listed in
[panel-geometry-upgrade.md](panel-geometry-upgrade.md).

- **Canvas engine: Fabric.js.** It is the upstream choice, and it covers the combination M2 needs:
  Textbox/groups/selection/transform, image objects, PencilBrush/Eraser and `toDataURL` export.
  Both the **page layout** and the **Panel Studio** are Fabric now.
- **Vertex editing is page-level.** The toolbar's 顶点编辑 mode adds amber vertex handles and blue
  midpoint (add) handles on the selected panel, with edge/page/grid snapping. Each completed drag,
  insert or delete is one document commit, so page history/autosave stay per-edit rather than
  per-pointer. The Studio keeps painting the full panel rectangle; the outline is a page-render clip.
- **Brush stabilizer.** The Studio brush is a `PencilBrush` subclass that damps each pointer sample
  toward the previous one (0–0.9); it applies to brush, eraser and model mask. See
  [brushes.md](brushes.md). Pressure/tilt/texture remain.
- **Effects first slice.** The Studio's 效果 panel parameterizes screentone dot lattices and radial
  speed lines (spacing/size/angle, count/inner radius/spread/width), generated as normal paint
  layers. See [patterns.md](patterns.md). The richer brush engine (pressure, texture, stabilizer)
  remains.
- **Typography first slice.** Page/export text now uses CJK-aware kinsoku wrapping, keeps Latin words
  together, preserves explicit newlines and applies `letterSpacing`; Fabric's `charSpacing` units are
  corrected. Auto-fit, text shadow, custom font embedding/subsetting and vertical punctuation are in; Studio
line-group parity for horizontal/vertical text and bubbles, and inline editor geometry/writing mode,
are in. Exact CSS-textarea typing line breaks remain. See
  [typography.md](typography.md).
- **Autosave is two-layered.** A 700 ms local draft protects the current browser; a 10 s-idle /
  30 s-max server autosave persists the document with content-fingerprint deduplication,
  single-flight writes, revision-conflict pause and no snapshot churn. See
  [autosave.md](autosave.md).
- **Grid templates are page-level.** A blank selected panel can be replaced by 1×2, 2×1, 2×2 or
  3×3 independent panels; occupied panels are rejected so content is never duplicated implicitly.
- **Random cut is page-level and blank-only.** A blank panel is recursively bisected into 2–6
  independent panels at random vertical/horizontal ratios, with a minimum cell size and 8px gaps.
- **Merge is page-level and blank-only.** Enter merge mode, click a second blank rectangular panel,
  and the two are replaced by one panel at their union bounds. Panels with content or custom
  outlines are rejected.
- **Knife split is page-level.** 刀具切分 locks panel selection and lets a straight drag cut the
  selected outline into two panels. The split copies the layer stack to both halves with fresh ids,
  translates layers into each tight bounding box, and is one document commit. Cuts through a vertex
  or cuts that would make more than two pieces are rejected in this milestone; freehand cutting is
  deferred.
- **Panel Studio is modal, one panel at a time.** Clicking a panel opens a dark Krita-like floating
  editor over the dimmed page: brush toolbar left, panel canvas center, layer stack right. Only one
  Studio is open; the page is inert behind it. Full UX in [`panel-studio.md`](panel-studio.md).
- **Paint is panel-level, results are new layers.** Each panel has a base image and an ordered
  stack of panel layers; externally generated images can be added as raster layers. AI generation
  is not part of GenCanvas.
- **Layers are panel-internal.** Paint/model raster layers and text/bubble vector layers live in
  the panel, move/resize with it, and share one z-order. Text/bubbles are visible on the page but
  excluded from the model source by default (`includeInModel` opt-in). There are no page-level text
  layers.
- **Undo/redo:** document-level command history. Vector edits and new paint layers are cheap to undo;
  brush strokes need either stroke commands or a raster snapshot policy (M2 decides with the
  Fabric brush implementation).
- **Text:** custom font embedding/subsetting, line breaking, CJK shaping, bubble tails; Fabric Textbox is the base,
  with an HTML overlay for IME if its hidden textarea is insufficient.
- **PWA:** installable shell + Workbox precache/offline shell are in place; API is network-only, so
  offline editing/sync is still pending.
- **Assets:** page thumbnails and large image caching; server-side heavy fetch if pages get large.
- **Export:** current-page PNG, page-to-clipboard PNG, SVG wrapper (embedded rendered page PNG),
  all-pages CBZ (`ComicInfo.xml` and page PNGs);
  PDF export supports 72/150/300 DPI and a bleed margin; per-page DPI/profile presets remain.
- **Links to Atlas:** Manga project-link API/UI and a Styles panel are in place; clicking a link or
  result opens the Atlas app with `?project=…&node=…`; Atlas shows “Used in” and opens the Manga
  project via `?project=…`.


## Export resolution (2026-12-22)

Each `MangaPage` has a base `dpi` (default 300). The page's `width`/`height` are layout pixels at
that base DPI, so its physical size is `width / dpi × 25.4 mm` by `height / dpi × 25.4 mm`.
The export DPI selector is independent: PNG/CBZ and PDF render the page at
`exportDpi / page.dpi` times the layout size. PDF keeps the physical point size based on `page.dpi`;
changing export DPI changes image resolution, not the page's printed size. This matches the
reference project's resolution model while retaining GenCanvas's server save/API.


## SVG and clipboard export (2026-12-22)

`复制图像` renders the current page at the selected export DPI and writes an `image/png`
`ClipboardItem` to the browser clipboard. `导出 SVG` writes a valid SVG containing the rendered page
as an embedded PNG at the same export pixel dimensions. This preserves the current Canvas 2D
pipeline and export DPI, but the SVG is not a vector-editable representation of text/layers.
