# Panel Studio: the modal per-panel editor

**Status: core implemented 2026-12-06, including the Fabric page layout, raster brush/eraser, inline text overlay and automated browser test; advanced typography remains M3.** This is the interaction and
data model for the floating per-panel editor. It supersedes the earlier idea of page-level
text/bubble layers: text and bubbles live **inside the panel**, in the panel's layer stack.

## 1. Model

The Manga page is the layout surface. Clicking a panel opens **Panel Studio**, a modal floating
editor for that one panel. Only one Studio is open at a time; the page is dimmed and inert behind it.

```text
Manga page (Fabric layout canvas)
  panels
    base image
    panel layers (Panel Studio)
      paint / model (raster)
      text / bubble (vector)
```

The page shows the panel's composed result. Panel Studio edits the panel's internal stack at panel
resolution. The panel is the unit for painting and for model repaint; the page is the unit for
layout.

## 2. Window

- Dark, semi-transparent window over a `black/60`–`black/75` backdrop with blur.
- One modal at a time; focus is trapped in the Studio.
- Header: panel number/name, dirty indicator, undo/redo, model-paint mode, **应用** and **关闭**.
- Left: Krita-like vertical brush toolbar.
- Center: panel canvas on a neutral/checker background.
- Right: Krita-like layer stack.
- The page cannot be edited while the Studio is open.
- Closing via X, Esc or “关闭” goes through the unsaved-changes flow (§5).

A compact layout:

```text
┌──────────────────────────────────────────────┐
│ 第 3 格 · Panel Studio     ↶ ↷  [模型重绘] 应用 关闭 │
│ ┌────┐ ┌──────────────────────────┐ ┌──────┐ │
│ │笔刷│ │                          │ │图层  │ │
│ │工具栏│ │       panel canvas       │ │管理  │ │
│ └────┘ └──────────────────────────┘ └──────┘ │
└──────────────────────────────────────────────┘
```

## 3. Layers

The panel's implicit **base image** is the locked bottom layer. Everything else is a
`manga_panel_layers` row:

```text
manga_panel_layers
  id text pk
  panel_id text fk manga_panels(id) on delete cascade
  position integer                  -- bottom → top, above the base image
  kind text                         -- 'paint' | 'model' | 'text' | 'bubble'
  name text
  visible integer                   -- 0/1
  locked integer                    -- 0/1
  include_in_model integer          -- 0/1
  opacity real                      -- 0..1
  asset_hash text                   -- paint/model only
  x real, y real, width real, height real
  text text                         -- text/bubble only
  font_family text, font_size real, color text, align text
  writing_mode text, bubble_style text, tail_style text, bubble_points text
  background text, border_color text, border_width real, corner_radius real
  tail_x real, tail_y real
  created_at integer, updated_at integer
  unique(panel_id, position)
```

Layer behavior:

- **Base image**: always visible, locked, included in the model input; not a row.
- **paint**: manual raster layer. `asset_hash` points at a transparent PNG at the panel's raster
  resolution (which defaults to, but is independent from, the panel layout size).
  `include_in_model` defaults to true.
- **model**: a Forge result stored as a raster asset. New layer, never an overwrite.
  `include_in_model` defaults to true.
- **text** / **bubble**: vector content inside the panel. Editable, visible on the page, and
  **excluded from the model input by default**. The creator can opt a layer in if they want its
  creative text to influence the model.
- Layer operations: add paint layer, add text, add bubble, delete, duplicate, reorder, rename,
  visibility, lock, opacity, blend mode (`source-over`/`multiply`/`screen`/`overlay`/`darken`/
  `lighten`), active layer. The base image cannot be deleted.
- Layers are panel-local; they move/resize with the panel. Layer coordinates are panel pixels
  relative to the panel's bounding box. If the panel has a custom outline, the page renderer clips
  the base image and the layer stack to that outline; the Studio still paints on the full rectangle
  because the outline is a clip, not a separate paint model. Outlines are edited on the page canvas
  with **顶点编辑** (Stage B) and split with **刀具切分** (Stage C), not inside the Studio.
- The page renderer and the Studio share the same layer stack; the page does not have a separate
  copy.

Document v2:

```jsonc
{
  "format": "sdtoolbox-manga",
  "version": 2,
  "pages": [{
    "id": "page-…", "width": 1200, "height": 1800, "background": "#fff",
    "panels": [{
      "id": "panel-…", "x": 80, "y": 90, "width": 1040, "height": 620,
      "imageHash": "…", "imageX": 0, "imageY": 0, "imageScale": 1,
      // Optional: polygon outline in panel pixels. Absent = the rectangle above.
      // The parser normalizes the ring to clockwise and rejects self-intersections.
      "points": [{ "x": 0, "y": 0 }, { "x": 1040, "y": 0 }, { "x": 0, "y": 620 }],
      "layers": [
        { "id": "layer-…", "kind": "paint", "name": "Paint 1",
          "position": 0, "visible": true, "locked": false,
          "includeInModel": true, "opacity": 1, "assetHash": "…",
          "x": 0, "y": 0, "width": 1040, "height": 620 },
        { "id": "layer-…", "kind": "text", "name": "Caption",
          "position": 1, "visible": true, "locked": false,
          "includeInModel": false, "opacity": 1,
          "x": 64, "y": 64, "width": 500, "height": 120,
          "text": "…", "fontFamily": "…", "fontSize": 36,
          "color": "#111", "align": "left" }
      ]
    }]
  }]
}
```

`parseMangaDocument` accepts v1 (panels only) and produces v2 with `layers: []`; a v2 save writes
the stack. Unknown keys are dropped. `points` is optional at both versions: old rectangles have no
`points`, and a polygon panel keeps `x`/`y`/`width`/`height` as its selection bounding box.

## 4. Brush toolbar

Krita-like, but M2-small:

- brush / eraser (raster paint layer; eraser uses `destination-out`);
- size, color, opacity, hardness (soft shadow edge), and a 0–0.9 stabilizer that damps pointer
  samples for brush, eraser and model mask;
- one-click tone dots and speed-line raster layers, plus an **效果** panel for dot spacing/size/angle
  and line count/inner radius/spread/width (see [patterns.md](patterns.md));
- reference layers (upload, opacity, shown in the editor, excluded from export/model input);
- layer groups (visibility/opacity inherited; a group moves with all descendants) and optional image
  masks for paint/model/reference layers (add, replace or remove);
- pan/zoom;
- undo/redo;
- mask mode (for model repaint).

Reference layers upload through the shared asset store, render in the page preview and Studio, and are
excluded from export and model input. Groups are one or more nested `groupId` parents; visibility and
opacity are inherited, the layer list is shown as a collapsible tree with drag-and-drop ordering (into/out of groups, tree-indented insertion lines, auto-expanding a
collapsed group, edge auto-scroll, and cycle protection), and the group picker excludes the active
layer's own descendants to prevent cycles. Masks apply to paint/model/reference image layers, text/bubble layers, and group composites (Fabric clip path for
editing, offscreen alpha mask for PNG/CBZ/PDF); group-level blend modes composite the group as a unit in the page preview and PNG/CBZ/PDF export;
the Panel Studio preview still draws children individually, so use the page preview for final group
blend judgement.

Brush strokes go onto the **active paint/model layer**. If the active layer is text/bubble, the
brush is disabled until the user adds or selects a paint layer. Text and bubbles are added and
edited through the layer panel, not painted by hand.

## 5. Dirty state and exit

Unapplied Studio edits also autosave to IndexedDB (layers plus unsaved paint PNG blobs). Reopening the
same panel offers 恢复编辑 / 丢弃草稿. Applying or choosing 不保存退出 deletes the Studio draft.

The Studio keeps a working copy. Page and server are not mutated on every stroke.

- Any layer/brush/text/style change marks the Studio dirty.
- **应用**: commit the working copy to the page document, upload any new paint PNGs as assets,
  then save the project (PUT with revision). Close the Studio only on success.
- **关闭 / X / Esc**: if not dirty, close. If dirty, show:

```text
工作还没有保存

保存并退出    不保存退出
```

- **保存并退出**: same as 应用 then close. If upload or project save fails, keep the Studio open
  and show the error.
- **不保存退出**: discard the working copy and close; page remains as it was.
- A small “取消” / close-X on the confirm dialog returns to the Studio. The two primary actions are
  the destructive/keep pair above.
- If the browser tab is closed with unsaved page changes, a separate `beforeunload` warning is a
  later hardening step; the Studio dialog covers the in-app flow.
- The page's own save state must not be silently marked clean by the Studio: “保存并退出” persists
  the project; “不保存退出” does not.

## 6. Model paint

- Toggle **模型重绘**. The brush becomes a red semi-transparent mask brush at panel resolution.
- Source = panel composed from base image + visible layers with `includeInModel = true`. Text and
  bubbles are excluded by default; the layer checkbox controls this.
- Mask = white where painted, black elsewhere; no “invert” UI in v1.
- Prompt, negative prompt, denoising, steps and CFG live in the model-paint panel; defaults come
  from the server config. The request goes through the GenCanvas server to Forge Classic
  `/sdapi/v1/img2img`; the contract is [`forge-paint.md`](forge-paint.md).
- On success, the returned PNG is stored as an asset and added as a new `model` layer above the
  active layer. It is selected, visible and included in future model inputs.
- On failure, the mask and layer stack are unchanged; a clear error is shown.
- Generation is asynchronous; the Studio shows progress and keeps the current document.
- A model layer can be hidden/deleted like any other layer; the original base image is untouched.

## 7. Acceptance criteria

- Clicking a panel opens a modal dark Studio with brush toolbar, canvas and layer stack.
- The base image is locked; paint/model/text/bubble layers can be added, reordered, hidden, locked
  and deleted.
- Text/bubble layers are visible in the page composition and excluded from the model source by
  default; the opt-in works.
- Edits are local until 应用/保存并退出; 不保存退出 leaves the page unchanged.
- Dirty close always shows the two-option prompt; a failed save does not close or lose work.
- A Forge result is a new `model` layer and survives save/reopen.
- PNG export on the page includes the panel's visible layers.
- Save/reopen preserves layer order, opacity, visibility and text styles.

## 8. Open implementation decisions

- Text/bubble editing UX inside Fabric: Fabric `Textbox` with a hidden textarea vs an HTML overlay
  for CJK/IME. The latter is more reliable for large text; decide during the Fabric spike.
- Brush undo granularity: one stroke per undo entry; raster layer snapshots vs command history.
- Whether panel resize scales all layer geometry or only the raster layers; M2 defaults to scaling
  layer geometry with the panel.
- Whether the page can show a small “has paint layers” badge on panels that have a non-base stack.


## Canvas and raster resolution (2026-12-10)

Three sizes are now separate:

- **Page** — the paper layout (`page.width × page.height`);
- **Panel** — the page-space `x/y/width/height` box and optional polygon outline;
- **Raster** — the paint/model canvas pixels and the model request size.

`panel.rasterWidth/rasterHeight` are optional; when absent the panel box is used. The Studio header
shows all three (`页面 · 分格 · 绘图`). The layer sidebar has editable raster width/height fields,
a **设置** button and a `contain` / `cover` / `stretch` fit select; the change is resampled into
existing paint canvases and persisted when Studio is applied. The default is `contain`: a mismatched
aspect keeps its proportions, centers, and leaves transparent margins. `cover` fills the panel by
cropping; `stretch` is explicit and warned. Paint/model layers remain full-panel and are not
selectable or movable on the canvas; use the layer list.

The page renderer keeps layer coordinates in panel layout units and uses the same `rasterFitRect`
mapping for paint assets. The model source is rendered at the raster size (`renderPanelToCanvas`
accepts separate `scaleX/scaleY`), and the mask is exported at the same size. Page preview/export
maps the result back into the panel box and clips at the page paper boundary; the stored panel itself
is not clamped when it extends outside the page. The Studio warns when the raster is below the
layout width and shows the source/layout ratio; aspect mismatch is annotated next to the fit
control.

Studio's viewport is independent of the document: it has zoom in/out/reset, mouse-wheel zoom and a
hand tool (plus middle-button drag) for panning. The view transform is CSS-only on the studio view
wrapper; it changes neither panel geometry nor outline points. The canvas starts centered on both
axes at fit size, and **适应** returns to that state. Because Fabric derives pointer coordinates
from the transformed upper-canvas bounds, painting/erasing/selection continue to map correctly.

Normal Studio editing keeps the real panel outline in document space, so it pans/zooms with the
layers, matching the upstream model. Studio applies the panel polygon as a Fabric clip to every
paint/model/text/bubble/reference object and the base image (panel masks are nested inside that
clip). Generated/paint content therefore cannot appear outside the cell; a model layer can still be
moved/scaled inside the clip with its X/Y/width/height controls. The outline itself remains visible
and moveable with the viewport.

Studio also has a **分格轮廓** toggle that draws the panel outline (including a custom polygon) as a
dashed amber overlay over the layers and dims everything outside it with 42% black. The overlay is
view-only and is never included in the model source, mask, page preview or export; group preview
uses the same dimming. The inspector's **分格轮廓 · 相对画布** X/Y fields offset the outline within
the canvas. Applying an offset expands/shifts the panel box (the same rule as vertex editing) and
closes Studio so its canvas can be reopened at the new geometry.

For a selected model layer, the inspector exposes `X/Y/宽/高` controls, so a generated image can be
positioned/scaled relative to the rendered outline without turning the raster layer into an
accidental drag target.
