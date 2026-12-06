import type { XYPosition } from "@xyflow/svelte";

/**
 * The card's footprint. Used to centre a drop on the cursor, and to judge when
 * two cards are in each other's way.
 */
export const CARD_HALF_WIDTH = 100;
export const CARD_HALF_HEIGHT = 120;
/** Horizontal room a row of cards needs, so a batch does not overlap itself. */
export const NODE_SPACING = 232;

const CARD_WIDTH = CARD_HALF_WIDTH * 2;
const CARD_HEIGHT = CARD_HALF_HEIGHT * 2;
/** How far each ring of the search moves: one card plus a little air. */
const STEP_X = NODE_SPACING;
const STEP_Y = CARD_HEIGHT + 20;
const RINGS = 8;

const DIRECTIONS = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
] as const;

/**
 * A shift that keeps a fresh drop clear of the cards already on the canvas.
 *
 * Deliberately dumb. A drop that lands exactly on an existing card is invisible
 * *and* unclickable — the card on top wins every hit test, so the new node looks
 * like it was never created. All this does is move the whole group as a unit,
 * and only as far as it takes to stop overlapping.
 *
 * Anything cleverer — packing, or pushing the neighbours aside — is a layout
 * problem, not a rendering one, and the user can always drag a card away by
 * hand.
 */
export function clearShift(
    wanted: readonly XYPosition[],
    taken: readonly XYPosition[],
): XYPosition {
    const collides = (dx: number, dy: number) =>
        wanted.some((spot) =>
            taken.some(
                (other) =>
                    Math.abs(other.x - (spot.x + dx)) < CARD_WIDTH &&
                    Math.abs(other.y - (spot.y + dy)) < CARD_HEIGHT,
            ),
        );

    if (!collides(0, 0)) return { x: 0, y: 0 };

    for (let ring = 1; ring <= RINGS; ring += 1) {
        for (const [sx, sy] of DIRECTIONS) {
            const dx = sx * ring * STEP_X;
            const dy = sy * ring * STEP_Y;
            if (!collides(dx, dy)) return { x: dx, y: dy };
        }
    }

    // Every direction tried is occupied. Overlapping is bad; a node placed off in
    // the void is worse, so leave the drop where it was aimed and let the user
    // move it.
    return { x: 0, y: 0 };
}
