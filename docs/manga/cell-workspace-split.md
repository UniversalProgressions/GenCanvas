# Page Editor / Cell Workspace split

**Status: architecture decision + first code split, 2026-12-22.**

## Decisions

1. **Two surfaces, one document.**
   - Page Editor owns project pages, page size/layout, cell geometry, cell order, and page/cell
     composition/export. It does not own the internal layer stack of a cell.
   - Cell Workspace owns one cell's internal state: layers, text, bubbles, brush/eraser, masks and
     (legacy) AI controls. It receives a project id and panel id and returns updated panel
     layers/raster only.
   - The document remains the source of truth; each `MangaPanel` owns its own `layers[]`.

2. **Cell Workspace is a lazy-loaded surface.**
   - `apps/manga/src/lib/CellWorkspace.svelte` is dynamically imported by `App.svelte` on first
     open. The Page Editor bundle does not contain the Cell Workspace code (currently a separate
     ~70 KB JS chunk plus CSS).
   - Page Editor passes `projectId`, the panel, API, page dimensions and `onapply`/`onclose`.
   - Cell Workspace must not mutate `MangaPanel` identity/geometry or the page structure; it only
     returns panel internals through `onapply`.

3. **First deployment is the same-tab overlay.**
   - This keeps one save owner and avoids a second-window document conflict protocol.
   - The component boundary is deliberately independent of the launch mode: later it can be hosted
     at a dedicated route or in a browser window without changing Page Editor.
   - A separate window/popup is a later deployment option. It requires either panel-level
     persistence with revision/CAS or an explicit single-writer/BroadcastChannel protocol. It should
     not be added while the current overlay still has one writer.

4. **Split/merge rules belong to Page Editor.**
   - Empty rectangular cells can be split/merged with templates.
   - Cells with content or polygons are not implicitly split/merged, because layers/text/masks have
     no unambiguous ownership after the operation.

5. **AI and Krita linking are not part of this split.**
   - Existing Forge/AI controls remain inside Cell Workspace as legacy/frozen code; no new AI work
     is planned in this stage.
   - Krita `.kra` linking remains deferred to the end; it is a future cell-source provider, not part
     of the current Component contract.

## Current implementation map

```text
App.svelte
  Page Editor shell (project/page/cell UI)
  dynamic import + host for CellWorkspace
  owns document save/revision

CellWorkspace.svelte
  panel-internal editor
  emits layers + raster through onapply
  no page/panel geometry or page-list authority
```

`Panel Studio` was the old name of this surface; the file/component and user-facing label are now
`Cell Workspace`. Historical docs and test descriptions may still mention Panel Studio.

## Next architectural work (not in this first split)

1. Extract Page Editor UI from `App.svelte` into its own component/route if the shell keeps growing.
2. If a separate window is needed, add a panel-level API with revision/CAS before launching it.
3. Decide whether frozen AI controls should be removed from Cell Workspace or moved to an optional
   extension; do not add new AI features while this is undecided.
