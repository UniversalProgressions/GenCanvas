/**
 * Where a half of the comparison window is looking, and how close.
 *
 * A transform rather than a zoom level, because the two halves pan as well as zoom and the pan is what
 * makes a detail comparable: the same corner of two faces, the same hand, the same seam.
 *
 * `scale` is relative to the *fitted* image — the picture as `contain` puts it in the box — not to the
 * source pixels. That distinction is the whole reason the window says so when the two scales differ:
 * equal boxes with different aspect ratios are already not at the same pixels-per-source-pixel, so the
 * readout is telling the truth about a difference that exists before anybody zooms anything.
 */
export interface Transform {
    x: number;
    y: number;
    scale: number;
}

export const IDENTITY: Transform = { x: 0, y: 0, scale: 1 };

/**
 * How far in and out a half may go.
 *
 * The floor keeps a picture from shrinking to a speck it is impossible to grab back; the ceiling is
 * where a 1024px-wide render stops showing anything but resampling, which is a fact about the source
 * rather than about taste.
 */
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 8;

/** How different two scales have to be before saying so. Below this they are the same number. */
const SAME_SCALE = 0.005;

function clamp(value: number, low: number, high: number): number {
    return Math.min(high, Math.max(low, value));
}

/**
 * Zoom in or out about a point, in the box's own coordinates — the cursor, when there is one.
 *
 * The point is what stays put: content under the cursor is content still under the cursor after the
 * wheel, which is the difference between zooming and throwing the picture away. The arithmetic is one
 * line of it — a content point `c` sits at `x + c * scale`, so keeping `c` under `p` means
 * `x' = p - (p - x) * (scale' / scale)` — and it is the line worth having in a test.
 */
export function zoomAbout(
    transform: Transform,
    factor: number,
    point: { x: number; y: number },
): Transform {
    const scale = clamp(transform.scale * factor, ZOOM_MIN, ZOOM_MAX);
    const grown = scale / transform.scale;

    return {
        scale,
        x: point.x - (point.x - transform.x) * grown,
        y: point.y - (point.y - transform.y) * grown,
    };
}

/** Drag the picture by a distance in box coordinates. */
export function pan(
    transform: Transform,
    dx: number,
    dy: number,
): Transform {
    return { ...transform, x: transform.x + dx, y: transform.y + dy };
}

/**
 * Whether the two halves are at the same scale — the question behind the line that says they are not.
 *
 * Deliberately about the scale alone: two halves can be panned to different corners and still be
 * comparable, while two at different scales are showing different amounts of zoom and any judgement
 * made from them is about the zoom.
 */
export function sameScale(left: Transform, right: Transform): boolean {
    return Math.abs(left.scale - right.scale) < SAME_SCALE;
}
