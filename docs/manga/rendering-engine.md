# Manga rendering engine: Canvas 2D + Fabric, not WebGL

**Status: accepted 2026-12-06.** This is a technical decision record for the Manga editor. It does not
change the document format or the server.

## Decision

Keep **Canvas 2D + Fabric.js** as the Manga rendering and editing engine.

- Fabric.js owns the object model, selection, transforms, text/bubble objects and the Panel Studio.
- The shared canvas renderer (`apps/manga/src/lib/render-panel.ts`) owns page/panel rasterization for
  page preview, PNG, CBZ and PDF.
- Do **not** rewrite the editor to WebGL.
- WebGL is allowed later only as a measured accelerator for a specific hotspot (filters, large-canvas
  compositing, or a brush texture layer), not as a replacement for Fabric.

## Context

Manga needs:

- pages and rectangular panels;
- panel image cover-fit/pan/scale;
- paint/model raster layers, text, bubbles, reference layers;
- groups, masks, feathering and blend modes;
- horizontal and vertical text with IME, line breaking and stroke;
- group/text/bubble mask compositing;
- PNG/CBZ/PDF output that matches the editor preview;
- browser/CI stability and a PWA shell.

The current page sizes are typically 1200×1800; the baseline fixture is 20 pages / 180 panels /
816 layers. The measured browser baseline is about 0.7 s project open, 0.33 s page switch, 0.6 s
100-layer Studio open, 0.8 s CBZ and 3.3 s cold PDF (see
[performance-browser.md](../platform/performance-browser.md)).

## Why Canvas 2D + Fabric wins for this workload

1. **Text is not a GPU problem.** CJK IME, line breaking, vertical layout, stroke and font selection
   are easier to keep correct through Canvas/HTML than through a WebGL text pipeline. Text usually
   still becomes a Canvas texture before it reaches the GPU.
2. **Masks and group compositing are direct.** Canvas `destination-in`, `filter: blur`, and ordered
   offscreen canvases already express our layer/group/text/bubble masks and feathering.
3. **Export parity is already solved once.** The page preview and PNG/CBZ/PDF use the same
   `render-panel.ts` path. A second WebGL renderer would create a second visual contract.
4. **Fabric gives the editor interactions we need.** Selection, transforms, text boxes, groups,
   lock/visibility and event handling are already integrated; replacing them is a large rewrite, not
   a renderer swap.
5. **PNG/PDF rasterization is straightforward.** `canvas.toBlob`/data URLs feed the CBZ and PDF
   pipelines. WebGL output requires readback, texture lifetime management and additional color/
   precision work.
6. **Browser and CI reliability.** GPU/driver/headless differences are a real support cost for a
   personal tool that also runs in WSL2 and headless Playwright.

## Why “WebGL” is not a drop-in alternative

WebGL is a rendering API, while Fabric is a scene graph and interaction layer. A WebGL path would
mean choosing or building:

- a scene graph (PixiJS or custom);
- text layout/IME integration;
- hit testing and transform controls;
- mask/group/export policy;
- a second preview/export parity implementation.

That is a product rewrite with ongoing dual-maintenance risk, not a performance flag.

## Consequences

- CPU-side Canvas filters remain slower than shader filters. We accept this until filters become a
  primary feature.
- Very large canvases or hundreds of simultaneously visible layers may eventually expose CPU limits.
  Optimize with caching/tiling/workers first; measure before changing engines.
- The renderer boundary is deliberate: keep page/panel rasterization in `render-panel.ts` so a future
  accelerator can be introduced behind it without spreading WebGL through the UI.
- The shared renderer stays the source of truth for preview/export parity.

## Revisit triggers

Only reopen this decision when there is measured evidence, not a hunch:

- real projects at 4K+ page dimensions or very large visible layer counts become slow;
- filters become a primary feature and CPU filtering blocks interaction;
- brush latency is dominated by GPU compositing rather than Canvas/CPU work;
- profiling shows the bottleneck is GPU compositing, not text, image decode, JSON/PDF assembly or
  asset loading.

If triggered, prefer a **hybrid** first:

1. keep Fabric for editing and the shared Canvas renderer for export;
2. add a WebGL filter/compositing/brush accelerator for the measured hotspot;
3. prove preview/export parity before considering a broader renderer change.

Do not maintain two independently rendered editors.

## Related

- Panel Studio/layer editing were removed in the 2026-12-22 simplification; see [rebuild.md](rebuild.md).
- [Browser/Fabric baseline](../platform/performance-browser.md)
- [Manga rebuild](rebuild.md)
