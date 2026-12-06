import { describe, expect, test } from 'vitest';
import type { XYPosition } from '@xyflow/svelte';
import {
  CARD_HALF_HEIGHT,
  CARD_HALF_WIDTH,
  clearShift,
} from '../../src/lib/canvas/placement';

/**
 * Where a fresh drop lands.
 *
 * A node dropped exactly on top of another is invisible *and* unclickable — the
 * card above wins every hit test, so the drop looks like it did nothing at all.
 * The rule here is only ever "move the whole group until it is not on top of
 * anything", which is why it can be stated as a property instead of a recipe:
 * whatever shift comes back, the result must be clear (or deliberately not be,
 * when there is nowhere to go).
 */
const CARD_WIDTH = CARD_HALF_WIDTH * 2;
const CARD_HEIGHT = CARD_HALF_HEIGHT * 2;

/** The invariant, restated from the geometry: cards overlap on both axes. */
function overlaps(a: XYPosition, b: XYPosition): boolean {
  return (
    Math.abs(a.x - b.x) < CARD_WIDTH && Math.abs(a.y - b.y) < CARD_HEIGHT
  );
}

function shifted(spots: readonly XYPosition[], shift: XYPosition) {
  return spots.map((spot) => ({ x: spot.x + shift.x, y: spot.y + shift.y }));
}

function isClear(
  spots: readonly XYPosition[],
  taken: readonly XYPosition[],
): boolean {
  return !taken.some((other) =>
    spots.some((spot) => overlaps(other, spot)),
  );
}

describe('clearShift', () => {
  test('leaves a drop alone when nothing is in the way', () => {
    expect(clearShift([{ x: 0, y: 0 }], [])).toEqual({ x: 0, y: 0 });
    expect(clearShift([{ x: 0, y: 0 }], [{ x: 900, y: 900 }])).toEqual({
      x: 0,
      y: 0,
    });
  });

  test('counts a partly hidden card as in the way, not just an exact hit', () => {
    const wanted = [{ x: 0, y: 0 }];
    // One pixel short of a full card width away: still overlapping.
    expect(clearShift(wanted, [{ x: CARD_WIDTH - 1, y: 0 }])).not.toEqual({
      x: 0,
      y: 0,
    });
    expect(clearShift(wanted, [{ x: 0, y: CARD_HEIGHT - 1 }])).not.toEqual({
      x: 0,
      y: 0,
    });
  });

  test('cards that merely touch, or stand apart, are clear', () => {
    const wanted = [{ x: 0, y: 0 }];
    expect(clearShift(wanted, [{ x: CARD_WIDTH, y: 0 }])).toEqual({
      x: 0,
      y: 0,
    });
    expect(clearShift(wanted, [{ x: 0, y: CARD_HEIGHT }])).toEqual({
      x: 0,
      y: 0,
    });
    // Different on one axis only is enough to be clear of each other.
    expect(clearShift(wanted, [{ x: 0, y: CARD_HEIGHT * 2 }])).toEqual({
      x: 0,
      y: 0,
    });
  });

  test('moves a drop that would land exactly on an existing card', () => {
    const shift = clearShift([{ x: 40, y: 40 }], [{ x: 40, y: 40 }]);
    expect(shift).not.toEqual({ x: 0, y: 0 });
    expect(isClear(shifted([{ x: 40, y: 40 }], shift), [{ x: 40, y: 40 }]))
      .toBe(true);
  });

  test('moves the whole group, so a batch keeps its shape', () => {
    // A row of three, where only the last one is blocked. Moving just that card
    // would break up the row the batch was laid out in.
    const wanted = [
      { x: 0, y: 0 },
      { x: 232, y: 0 },
      { x: 464, y: 0 },
    ];
    const taken = [{ x: 464, y: 0 }];

    const shift = clearShift(wanted, taken);
    const moved = shifted(wanted, shift);

    expect(shift).not.toEqual({ x: 0, y: 0 });
    expect(isClear(moved, taken)).toBe(true);
    // Same relative layout as before, just somewhere else.
    expect(moved[1]!.x - moved[0]!.x).toBe(232);
    expect(moved[2]!.x - moved[1]!.x).toBe(232);
    expect(moved[1]!.y - moved[0]!.y).toBe(0);
  });

  test('never returns a shift that still overlaps, when a clear spot exists', () => {
    const crowd: XYPosition[][] = [
      // Somewhere else entirely: nothing to do.
      [{ x: 900, y: 900 }],
      // Exactly a card away: touching, not overlapping.
      [{ x: CARD_WIDTH, y: 0 }],
      [{ x: 0, y: 0 }],
      [
        { x: 0, y: 0 },
        { x: 232, y: 0 },
      ],
      [
        { x: 0, y: 0 },
        { x: 0, y: 260 },
      ],
      [
        { x: 0, y: 0 },
        { x: 232, y: 0 },
        { x: 0, y: 260 },
      ],
      // A diagonal wall with a gap in it.
      [
        { x: 0, y: 0 },
        { x: 232, y: 0 },
        { x: 464, y: 0 },
        { x: 696, y: 0 },
      ],
    ];

    let moved = 0;
    let untouched = 0;

    for (const taken of crowd) {
      const wanted = [{ x: 0, y: 0 }];
      const shift = clearShift(wanted, taken);
      expect(isClear(shifted(wanted, shift), taken)).toBe(true);
      if (shift.x === 0 && shift.y === 0) untouched += 1;
      else moved += 1;
    }

    // Both outcomes have to be reachable, or the loop above proves nothing.
    expect(moved).toBeGreaterThan(0);
    expect(untouched).toBeGreaterThan(0);
  });

  test('gives up rather than throwing the drop away when everywhere is taken', () => {
    const STEP_X = 232;
    const STEP_Y = CARD_HEIGHT + 20;
    const taken: XYPosition[] = [{ x: 0, y: 0 }];

    // Block every spot the search would try, in every ring it searches.
    for (let ring = 1; ring <= 8; ring += 1) {
      taken.push(
        { x: ring * STEP_X, y: 0 },
        { x: 0, y: ring * STEP_Y },
        { x: -ring * STEP_X, y: 0 },
        { x: 0, y: -ring * STEP_Y },
      );
    }

    // The documented degenerate case: it returns the spot it was given, which
    // does overlap. Losing the drop entirely would be worse.
    expect(clearShift([{ x: 0, y: 0 }], taken)).toEqual({ x: 0, y: 0 });
  });
});
