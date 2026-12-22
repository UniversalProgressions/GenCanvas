# Manga typography

**Status: CJK layout, auto-fit, text shadow, custom font embedding/subsetting, vertical punctuation,
Studio line-group parity and inline-editor geometry implemented 2026-12-06/07.** The inline editor
still uses a CSS textarea whose browser line breaking can differ from Canvas for edge cases.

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
- **Text decoration presets.** `textDecor` stores one of `plain`, `standard`, `inverse`, `comic`,
  `neon`, `band`, `glitch`. Presets derive fill/stroke/shadow (and a band background) from the base
  font size, and are applied consistently by the shared Canvas renderer and Fabric Studio. `comic`
  adds a sharp offset ghost; `glitch` adds cyan/magenta ghost passes behind the main text. Manual
  stroke/shadow fields remain available when the preset is `plain`.
- **Vertical punctuation.** `layoutVerticalText` builds right-to-left columns; a closing mark that
  would start a column hangs on the previous column, and an opening mark at a column bottom is
  carried to the next column. Closing marks sit at the upper-right of their cell and opening marks
  at the lower-left. The Studio still renders one glyph per Fabric Textbox line without these
  offsets. Studio text layers and bubbles use groups of per-glyph or per-line Fabric texts with the
  same positions and offsets; Fabric Textbox is no longer used for rendered text.
- **Studio parity:** Fabric's `charSpacing` is in 1/1000 em, while the document stores panel pixels.
  `PanelStudio.svelte` converts (`letterSpacing / fontSize * 1000`) and uses the same auto-fit
  helpers. The Studio still uses Fabric's own Textbox wrapping, so its live edit preview can wrap
  slightly differently from the page/export renderer; the page and PNG/CBZ/PDF output use the shared
  layout.

## Custom fonts and subsetting

A text/bubble layer can carry a custom font:

- `fontHash` — the uploaded full font asset (TTF/OTF/WOFF/WOFF2), with `fontName` for display;
- `fontSubsetHash` — a derived woff2 containing only the glyphs currently used by text layers with
  that font.

The Studio loads the **full** font with `FontFace` so newly typed characters exist. Page/PNG/CBZ
rendering loads the subset when present and falls back to the full font. On a Manga save, the server
runs `subset-font` (HarfBuzz `hb-subset` WASM) over the document's glyph set, stores the woff2,
links it to the project and writes `fontSubsetHash` back into the document. The full font remains on
the layer, so later edits are not limited by an old subset. The subset cache is keyed by
`fontHash + sorted glyphs`, so an unchanged autosave does not redo the work. Both the full font and
the derived subset are linked to the project, so a backup keeps them; the trade-off is that this
does **not** reduce the project's total stored bytes. It reduces the bytes the page/export renderer
must load and leaves a glyph-complete font available for a future text-based PDF.

`subset-font` is a **server-only** dependency: its `fontverter` front end expects a Node `Buffer`,
and it loads `harfbuzz-subset.wasm` from the filesystem. Do not import it from the Manga browser app.

The PDF exporter is still a full-page PNG embedder, so it has no PDF font objects. Subsetting here
reduces the font bytes loaded/stored by the editor and page renderer; it is not a PDF text feature.

## Rules and tests

`wrapTextLines(text, { maxWidth, letterSpacing, measure })` is pure except for the supplied measure
function. Browser tests cover:

- Latin word wrapping and long-word splitting;
- CJK closing-punctuation hanging;
- opening punctuation not left at a line end;
- letter-spacing-aware measurement;
- explicit blank lines;
- horizontal and vertical auto-fit shrinking to the box and respecting the minimum;
- vertical CJK punctuation hanging, opening-mark carry and upright cell offsets;
- horizontal Studio text rendering as line groups with the same `wrapTextLines` breaks as page/export;
- rendered auto-fit text staying inside the layer, and a coloured shadow producing pixels;
- `autoFit`/`minFontSize`/shadow fields surviving server save/reopen;
- Studio checkbox state for auto-fit and shadow;
- custom font upload, full-font persistence, and a server-generated woff2 subset served as
  `font/woff2`.

## Remaining typography work

- Exact CSS-textarea line breaking for edge cases while typing (committed layout is exact);
- richer image-text effects (the upstream text-2 SVG effect family) beyond the named text decoration presets;
- more outline variants/per-layer effects beyond the existing stroke and shadow;
- optional bundled font faces/licensing presets (uploaded fonts already embed);
- a true text-based PDF (selectable/searchable) would be a separate export mode.

## Next verification (deferred to next weekend)

- Upload a real, licensed CJK TTF/OTF in the Studio and check full-font editing, page/export
  rendering, save/reopen, and fallback when the font asset is missing.
- Measure the first save with a 10–20 MB font: subsetting runs synchronously under the project lock,
  so if it is noticeable, move it behind a queue or an explicit "prepare font subset" action.
- Compare the full font and woff2 subset sizes; the full font is intentionally retained for editing.
