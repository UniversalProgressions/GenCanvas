# Manga: simplified page editor

**Status (2026-12-22): simplified to a page/panel image compositor.** The old Cell Workspace,
panel-internal layers, brushes, text/bubbles, effects, fonts and AI model paint were removed.
Drawing and AI generation happen outside GenCanvas (Krita / Krita AI Diffusion); GenCanvas manages
the page, panels and one image per panel.

## Scope

- Projects, pages, page size/layout presets, page add/duplicate/reorder/delete.
- Panel geometry: move/resize, polygon outlines, vertex editing, straight knife split, ratio split,
  blank-panel grid/random split and merge.
- One image per panel: upload, file drop, clipboard paste, panel copy/paste, image pan/zoom/rotate/
  flip/crop/filter.
- Page-level undo/redo, autosave/draft recovery, thumbnails, PNG/CBZ/PDF export.
- Atlas links and Styles search remain shared platform features.

Removed from Manga:

- Cell Workspace / Panel Studio
- panel-internal layers, groups, masks, text, bubbles, references, blend modes
- brush/eraser, pressure/texture/stabilizer, patterns/effects, custom fonts
- Forge model-paint client/API and AI controls

## Document format

```jsonc
{
  "format": "sdtoolbox-manga",
  "version": 2,
  "pages": [{
    "id": "page-…", "width": 1200, "height": 1800, "background": "#ffffff",
    "panels": [{
      "id": "panel-…", "x": 80, "y": 90, "width": 1040, "height": 620,
      "imageHash": "sha256…",       // null = empty panel
      "imageX": 0, "imageY": 0, "imageScale": 1,
      "imageRotation": 0, "imageFlipX": false, "imageFlipY": false,
      "imageCropX": 0, "imageCropY": 0, "imageCropWidth": 1, "imageCropHeight": 1,
      "imageFilter": "none",
      "points": []                  // optional panel-local polygon
    }]
  }]
}
```

The parser drops legacy layer/raster keys. Existing `MangaPanel` rows no longer store layers;
migration `0019_minor_genesis.sql` drops `manga_panel_layers` and the obsolete raster columns. Old
Manga test projects were deleted on 2026-12-22.

## Rendering / tests

- `apps/manga/src/lib/render-panel.ts` renders one panel image with crop/rotation/scale/filters and
  the panel polygon clip; `renderPageToCanvas` composes the page.
- `apps/manga/src/lib/PageCanvas.svelte` is the page canvas; `App.svelte` is the Page Editor.
- Browser tests: `apps/manga/tests/page-editor.test.ts` and `cross-tool.test.ts`.
