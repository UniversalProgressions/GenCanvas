# Brush engine: stabilizer, pressure and texture

**Status: pressure + texture slice implemented 2026-12-07.** Tilt, more brush engines and
smudge/blur remain.

## Stabilizer

The Studio brush is a `PencilBrush` subclass (`StabilizedBrush` in `CellWorkspace.svelte`) whose point
intake is damped toward the previous point:

```text
stabilizer 0.0  → follow the pointer exactly
stabilizer 0.5  → move halfway to the new pointer
stabilizer 0.9  → move one tenth of the way
```

The value is clamped to `[0, 0.9]` so a stroke always advances. It applies to brush, eraser and
model-paint mask because all three use the same factory. `stabilizePoint` lives in
`apps/manga/src/lib/brush.ts`.

## Pressure and texture

`brush-engine.ts` rasterizes a stroke as overlapping stamps instead of one Path:

- Pressure comes from `PointerEvent.pressure`; it only affects **pen** pointers, so a mouse keeps
  full width. A pressure of 0 is treated as 0.5.
- Pressure modulates both stamp radius and opacity.
- **实心 / solid** uses a circle (or a radial falloff for hardness below 1).
- **颗粒 / grain** adds deterministic specks inside each soft stamp.
- **喷枪 / spray** replaces the solid center with fine droplets.
- Spacing is `size * 0.12`, sampled by linear interpolation between Fabric's stroke points.

The subclass sets `decimate = 0` so its pressure array stays aligned one-to-one with the points.
`path:created` no longer renders Fabric's single-width path: it takes the subclass points/pressures,
stamps them into the paint canvas, then removes the preview path. Undo still captures the before/after
canvas pixels.

The live drag preview is still Fabric's uniform path; the pressure/texture result appears as soon as
the pointer is released. That preview limitation is deliberate in this slice.

The eraser bypasses Fabric's `path:created` preview. With the eraser active, Studio handles
`mouse:down/move/up` itself, applies incremental `destination-out` stamps to the active paint/model
canvas and updates the Fabric image on every pointer move. The actual pixels are erased live; lower
layers show through immediately. The `before` ImageData is captured on down and the `after` image is
committed to the stroke undo stack on up.

## Remaining brush work

- non-destructive per-layer mask eraser (erase a mask, keep the original layer pixels); explicitly
  deferred until repeated non-destructive editing is needed;
- tilt/azimuth-sensitive width and rotation;
- more engines/textures (ink, marker, watercolor) and configurable spacing;
- further stabilizer modes and a visible guide;
- smudge/blur tools;
- screentone screen-angle/frequency presets for print (see [patterns.md](patterns.md)).
