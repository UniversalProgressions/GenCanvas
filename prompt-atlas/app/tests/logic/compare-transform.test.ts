import { describe, expect, test } from 'vitest';
import {
    IDENTITY,
    ZOOM_MAX,
    ZOOM_MIN,
    pan,
    sameScale,
    zoomAbout,
    type Transform,
} from '../../src/lib/compare/transform';

/**
 * The transform a half of the comparison window is looking through.
 *
 * The one that has to be right is `zoomAbout`: zooming at the cursor is the difference between
 * looking closely at something and losing it. Everything else here is bookkeeping.
 */

/** Where a content point ends up on screen, which is what "stays still" is measured in. */
function screenPoint(transform: Transform, content: { x: number; y: number }) {
    return {
        x: transform.x + content.x * transform.scale,
        y: transform.y + content.y * transform.scale,
    };
}

describe('zoomAbout', () => {
    test('the point under the cursor is the point under the cursor afterwards', () => {
        const before: Transform = { x: 40, y: -12, scale: 1.5 };
        const at = { x: 300, y: 180 };
        // The content point currently under the cursor.
        const content = {
            x: (at.x - before.x) / before.scale,
            y: (at.y - before.y) / before.scale,
        };

        const after = zoomAbout(before, 1.25, at);

        expect(screenPoint(after, content).x).toBeCloseTo(at.x, 6);
        expect(screenPoint(after, content).y).toBeCloseTo(at.y, 6);
        expect(after.scale).toBeCloseTo(1.875, 6);
    });

    test('in and back out about the same point leaves it where it was', () => {
        // Not the same as the test above: this one would catch an offset that drifts by a little
        // each time rather than one that is simply wrong.
        const start: Transform = { x: 17, y: 6, scale: 1 };
        const at = { x: 100, y: 100 };

        const out = zoomAbout(zoomAbout(start, 2, at), 0.5, at);

        expect(out.scale).toBeCloseTo(start.scale, 6);
        expect(out.x).toBeCloseTo(start.x, 6);
        expect(out.y).toBeCloseTo(start.y, 6);
    });

    test('stops at the ceiling, still about the point it was asked about', () => {
        // The clamp is applied to the scale, and the offsets follow the clamped scale — otherwise
        // the picture would slide off by however much the wheel asked for and did not get.
        const at = { x: 200, y: 0 };
        const before: Transform = { x: 0, y: 0, scale: ZOOM_MAX / 2 };
        const content = {
            x: (at.x - before.x) / before.scale,
            y: (at.y - before.y) / before.scale,
        };

        const after = zoomAbout(before, 4, at);

        expect(after.scale).toBe(ZOOM_MAX);
        expect(screenPoint(after, content).x).toBeCloseTo(at.x, 6);
    });

    test('stops at the floor from either side of it', () => {
        expect(zoomAbout({ x: 0, y: 0, scale: 1 }, 0.001, { x: 0, y: 0 }).scale).toBe(
            ZOOM_MIN,
        );
        expect(zoomAbout({ x: 0, y: 0, scale: ZOOM_MIN }, 0.5, { x: 0, y: 0 }).scale).toBe(
            ZOOM_MIN,
        );
    });

    test('zooming about the corner the transform already sits at does not move anything', () => {
        // A wheel over the top-left corner of a picture that has not been panned: the offsets are
        // the only thing the arithmetic could get wrong, and here they must come out unchanged.
        const after = zoomAbout(IDENTITY, 3, { x: 0, y: 0 });

        expect(after).toEqual({ x: 0, y: 0, scale: 3 });
    });
});

describe('pan', () => {
    test('moves the picture without changing how close it is', () => {
        const before: Transform = { x: 5, y: 5, scale: 2 };
        const after = pan(before, -20, 8);

        expect(after).toEqual({ x: -15, y: 13, scale: 2 });
        expect(before).toEqual({ x: 5, y: 5, scale: 2 });
    });
});

describe('sameScale', () => {
    test('two halves panned apart are still at the same scale', () => {
        // The distinction the window's warning line rests on: a different corner is not a different
        // amount of zoom, and a window that cried wolf about panning would be ignored when it
        // mattered.
        expect(
            sameScale({ x: 400, y: -50, scale: 2 }, { x: 0, y: 0, scale: 2 }),
        ).toBe(true);
    });

    test('a visibly different zoom is not the same scale', () => {
        expect(sameScale({ x: 0, y: 0, scale: 2 }, { x: 0, y: 0, scale: 2.5 })).toBe(false);
    });

    test('a difference smaller than the readout can show is the same scale', () => {
        // The two are printed to two decimals; calling them different at a thousandth of a step
        // would put the warning on screen to argue with the number next to it.
        expect(sameScale({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0, scale: 1.002 })).toBe(true);
    });
});
