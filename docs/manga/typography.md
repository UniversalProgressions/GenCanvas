# Manga typography

**Status: CJK layout, auto-fit and text shadow implemented 2026-12-06.** Font embedding,
vertical-writing punctuation refinement and exact Studio Textbox wrapping parity remain.

## What changed

`apps/manga/src/lib/text-layout.ts` now owns horizontal text wrapping for the shared page/export
renderer.

- **Latin/digit runs stay together.** A word is not split mid-word just because the next glyph does
  not fit. A single token wider than the whole line is split by glyph, so it still renders.
- **CJK kinsoku.** Closing punctuation (`。、，．！？：；）」』】…ー～` and ASCII equivalents) may not start a
  line; it hangs on the previous line. Opening punctuation (`（「『【〈《〔` and ASCII equivalents) may
  not end a line; it is carried down with the next glyph.
- **Whitespace** at a wrap point is discarded; explicit newlines and blank paragraphs are preserved.
- **Letter spacing** is measured by the layout helper and applied with Canvas 2D `letterSpacing`
  while drawing. The previous per-character loop ignored the document's `letterSpacing`.
- **Auto-fit.** A text layer can set `autoFit: true` and a `minFontSize`. The page/export renderer
  and Studio both call `fitFontSize` (horizontal) or `fitVerticalFontSize` (vertical) to choose the
  largest size whose wrapped lines fit `width - 2*12` by `height - 2*12`, never below the minimum.
  The stored `fontSize` remains the starting size; the fitted size is derived and not persisted.
- **Text shadow.** `shadowColor`, `shadowBlur`, `shadowOffsetX` and `shadowOffsetY` are rendered by
  Canvas 2D and by a Fabric `Shadow` in the Studio. An absent `shadowColor` means no shadow.
- **Studio parity:** Fabric's `charSpacing` is in 1/1000 em, while the document stores panel pixels.
  `PanelStudio.svelte` converts (`letterSpacing / fontSize * 1000`) and uses the same auto-fit
  helpers. The Studio still uses Fabric's own Textbox wrapping, so its live edit preview can wrap
  slightly differently from the page/export renderer; the page and PNG/CBZ/PDF output use the shared
  layout.

## Rules and tests

`wrapTextLines(text, { maxWidth, letterSpacing, measure })` is pure except for the supplied measure
function. Browser tests cover:

- Latin word wrapping and long-word splitting;
- CJK closing-punctuation hanging;
- opening punctuation not left at a line end;
- letter-spacing-aware measurement;
- explicit blank lines;
- horizontal and vertical auto-fit shrinking to the box and respecting the minimum;
- rendered auto-fit text staying inside the layer, and a coloured shadow producing pixels;
- `autoFit`/`minFontSize`/shadow fields surviving server save/reopen;
- Studio checkbox state for auto-fit and shadow.

## Remaining typography work

- bundled font faces and licensing/loading;
- vertical writing punctuation/rotation and line-break refinement;
- Studio Textbox layout sharing the exact line-break rules (auto-fit already uses the shared size
  helpers, but Fabric still wraps the drawn lines);
- more outline variants/per-layer effects beyond the existing stroke and shadow.
