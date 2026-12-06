# Screentone and speed-line patterns

**Status: first effects slice implemented 2026-12-06.** The renderer is shared by the Studio layer
generator and can be tested independently; the brush engine itself (pressure, texture, stabilizer)
remains open.

## What it does

The Studio's **效果** panel parameterizes two paint-layer generators:

- **网点 / screentone** — a rotatable dot lattice: spacing, dot radius, lattice angle. Dots are drawn
  across the full panel at panel resolution; the brush colour is used as the dot colour.
- **速度线 / speed lines** — radial lines from the panel centre: count, inner radius, centre angle,
  angular spread (up to 360°) and line width. The brush colour is used as the line colour.

Both create a normal `paint` layer with a raster canvas, participate in layer visibility/opacity/
blend modes, go through the existing dirty/undo/Studio-draft path, and become an asset on **应用**.

Pure helpers live in `apps/manga/src/lib/patterns.ts`
(`drawTonePattern`, `drawSpeedLines`); the Studio only supplies options and handles the layer/Asset
lifecycle. The quick **网点 / 速度线** buttons use the current panel settings.

## Tests

- A browser test draws both patterns into small canvases and checks pixel coverage: denser tone beats
  sparse tone, larger dots beat small dots, rotated tone produces pixels, more speed lines beat fewer,
  and a 90° spread produces fewer pixels than a full 360° burst.
- A Studio browser test clicks 网点, waits for the `Tone` paint layer, applies, and verifies the saved
  layer has a paint asset.

## Remaining brush/effects work

- pressure/tilt-sensitive brush width and opacity;
- brush texture/stabilizer and more brush engines (marker/airbrush beyond the current hardness);
- smudge/blur/pattern brushes;
- layer-level effects (drop shadow, edge outline, texture overlays) beyond pattern paint layers;
- screentone screen angles/frequency presets suitable for print.
