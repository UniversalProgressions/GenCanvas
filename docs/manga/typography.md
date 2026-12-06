# Manga typography: first slice

**Status: page/export text layout implemented 2026-12-06.** This is the first M3 typography slice.
Font embedding, shadows/outlines beyond the existing stroke, auto-fit and vertical-writing
punctuation refinement remain.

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
- **Studio parity:** Fabric's `charSpacing` is in 1/1000 em, while the document stores panel pixels.
  `PanelStudio.svelte` now converts (`letterSpacing / fontSize * 1000`). The Studio still uses
  Fabric's own Textbox wrapping, so its live edit preview can wrap slightly differently from the
  page/export renderer; the page and PNG/CBZ/PDF output use the shared layout.

## Rules and tests

`wrapTextLines(text, { maxWidth, letterSpacing, measure })` is pure except for the supplied measure
function. Browser tests cover:

- Latin word wrapping and long-word splitting;
- CJK closing-punctuation hanging;
- opening punctuation not left at a line end;
- letter-spacing-aware measurement;
- explicit blank lines.

## Remaining typography work

- bundled font faces and licensing/loading;
- text shadow, outline variants and per-layer effects;
- auto-fit/shrink-to-box and overflow policy;
- vertical writing punctuation/rotation and line-break refinement;
- Studio Textbox layout sharing the same line-break rules.
