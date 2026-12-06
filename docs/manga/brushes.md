# Brush stabilizer: first brush-engine slice

**Status: implemented 2026-12-06.** This is the first piece of the richer M3 brush engine. Pressure,
tilt, texture and additional brush types remain.

## What changed

The Studio brush is now a small `PencilBrush` subclass (`StabilizedBrush` in `PanelStudio.svelte`)
whose point intake is damped toward the previous point:

```text
stabilizer 0.0  → follow the pointer exactly
stabilizer 0.5  → move halfway to the new pointer
stabilizer 0.9  → move one tenth of the way
```

The value is clamped to `[0, 0.9]` so a stroke always advances. The **稳定** slider sits below
hardness; it applies to the brush, eraser and model-paint mask because all three are created through
the same factory. The math is isolated in `apps/manga/src/lib/brush.ts` (`stabilizePoint`) and is
tested independently of Fabric.

## Why a subclass, not a post-process

Fabric's `PencilBrush` feeds every pointer sample into `_addPoint` and builds one smooth path from
the accumulated points. Damping at `_addPoint` means the live stroke and the committed path use the
same smoothed points; smoothing after `path:created` would only change the final stroke and would
disagree with what the user saw. The subclass keeps Fabric's decimation, straight-line modifier,
mask/eraser handling and undo integration.

## Remaining brush work

- pressure/tilt-sensitive width and opacity (needs a stamped/segmented stroke, not one path);
- brush texture and spacing (ink, marker, airbrush beyond hardness);
- further stabilizer modes (pull-string/weighted average) and a visible guide;
- smudge/blur tools;
- screentone screen-angle/frequency presets for print (see [patterns.md](patterns.md)).
