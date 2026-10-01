import { describe, expect, test } from 'vitest';
import type { ParamsComparison } from 'prompt-atlas-shared';
import {
  comparisonParts,
  estimateTextWidth,
  shortenNote,
  summarizeComparison,
  summarizeComparisonFitting,
  truncateToWidth,
} from '../../src/lib/canvas/comparison';

/**
 * The edge label is drawn as SVG `<rect>` + `<text>`: SVG text cannot measure or
 * wrap itself, so every width here is estimated and every string pre-truncated
 * to fit a box that was sized from the same estimate. That makes these functions
 * load-bearing in a way that is easy to forget — get a width wrong and the label
 * silently overflows the rectangle it was drawn in.
 */
const FONT = 10;

/** A comparison whose scalars, added tags and removed tags are all controllable. */
function buildComparison(
  options: { scalars?: number; addedTags?: number; removedTags?: number } = {},
): ParamsComparison {
  const { scalars = 0, addedTags = 0, removedTags = 0 } = options;
  return {
    comparable: true,
    identical: scalars === 0 && addedTags === 0 && removedTags === 0,
    scalars: Array.from({ length: scalars }, (_, index) => ({
      key: `key.${index}`,
      label: `Label${index}`,
      before: '1',
      after: '2',
    })),
    prompt: {
      added: Array.from({ length: addedTags }, (_, index) => `added${index}`),
      removed: [],
    },
    negativePrompt: {
      added: [],
      removed: Array.from(
        { length: removedTags },
        (_, index) => `removed${index}`,
      ),
    },
  };
}

describe('estimateTextWidth', () => {
  test('is zero for nothing', () => {
    expect(estimateTextWidth('', FONT)).toBe(0);
  });

  test('counts CJK at the full font size and everything else at 0.55 of it', () => {
    expect(estimateTextWidth('abcd', FONT)).toBeCloseTo(4 * FONT * 0.55);
    expect(estimateTextWidth('中文', FONT)).toBeCloseTo(2 * FONT);
    // A full-width comma is CJK, an ASCII one is not — the label mixes both.
    expect(estimateTextWidth('，', FONT)).toBeCloseTo(FONT);
    expect(estimateTextWidth(',', FONT)).toBeCloseTo(FONT * 0.55);
  });

  test('never shrinks as characters are appended', () => {
    const text = 'Steps 30→32 · +8 −31 标签';
    let previous = 0;
    for (let end = 1; end <= text.length; end += 1) {
      const width = estimateTextWidth(text.slice(0, end), FONT);
      expect(width).toBeGreaterThanOrEqual(previous);
      previous = width;
    }
  });
});

describe('truncateToWidth', () => {
  test('returns text that already fits untouched', () => {
    const text = 'Steps 30→32';
    expect(truncateToWidth(text, 1000, FONT)).toBe(text);
  });

  test('keeps the result inside the width it was given', () => {
    const text = 'Steps 30→32 · Hires upscale 1→1.5 · +8 −31 标签';
    let truncated = 0;
    let untouched = 0;

    for (let maxWidth = 20; maxWidth <= 300; maxWidth += 7) {
      const result = truncateToWidth(text, maxWidth, FONT);

      // The whole point: the label's rect is sized from this same estimate, so a
      // result that estimates wider than its box is how text overflows.
      expect(estimateTextWidth(result, FONT)).toBeLessThanOrEqual(maxWidth);
      // It may only ever be a prefix of the input, plus the marker.
      const content = result.endsWith('…') ? result.slice(0, -1) : result;
      expect(text.startsWith(content)).toBe(true);

      if (result.endsWith('…')) truncated += 1;
      else untouched += 1;
    }

    // Without this the loop could pass while only ever taking one path.
    expect(truncated).toBeGreaterThan(0);
    expect(untouched).toBeGreaterThan(0);
  });

  test('keeps as much as it can', () => {
    const text = 'abcdefghij';
    const maxWidth = estimateTextWidth('abcde…', FONT);
    expect(truncateToWidth(text, maxWidth, FONT)).toBe('abcde…');
  });

  test('says so when it cuts', () => {
    const text = 'a'.repeat(50);
    const result = truncateToWidth(text, 30, FONT);
    expect(result.endsWith('…')).toBe(true);
    expect(text.startsWith(result.slice(0, -1))).toBe(true);
  });

  test('a limit narrower than the ellipsis yields just the ellipsis', () => {
    // The documented degenerate case: there is no room to say anything, so the
    // result is the ellipsis rather than nothing — and is wider than the limit.
    const result = truncateToWidth('abcdef', 1, FONT);
    expect(result).toBe('…');
    expect(estimateTextWidth(result, FONT)).toBeGreaterThan(1);
  });
});

describe('summarizeComparisonFitting', () => {
  test('returns everything when there is room', () => {
    const comparison = buildComparison({ scalars: 1, addedTags: 2 });
    expect(summarizeComparisonFitting(comparison, 1000, FONT)).toBe(
      summarizeComparison(comparison),
    );
  });

  test('never exceeds the width it was given', () => {
    const comparison = buildComparison({
      scalars: 3,
      addedTags: 8,
      removedTags: 31,
    });
    for (let maxWidth = 24; maxWidth <= 400; maxWidth += 13) {
      const result = summarizeComparisonFitting(comparison, maxWidth, FONT);
      expect(estimateTextWidth(result, FONT)).toBeLessThanOrEqual(maxWidth);
    }
  });

  test('drops whole fragments rather than cutting one in half', () => {
    // This fixture deliberately has no `…` inside any fragment, so "ends with an
    // ellipsis" means "was truncated" — the one case where a partial fragment is
    // allowed, because dropping everything would say nothing at all.
    const comparison = buildComparison({
      scalars: 3,
      addedTags: 8,
      removedTags: 31,
    });
    const parts = comparisonParts(comparison);
    const wholePrefixes = parts.map((_, index) =>
      parts.slice(0, index + 1).join(' · '),
    );
    let dropped = 0;
    let whole = 0;

    for (let maxWidth = 24; maxWidth <= 400; maxWidth += 13) {
      const result = summarizeComparisonFitting(comparison, maxWidth, FONT);
      if (result.endsWith('…')) {
        dropped += 1;
      } else {
        whole += 1;
        expect(wholePrefixes).toContain(result);
      }
    }

    // The property above only means something if both paths were reached.
    expect(dropped).toBeGreaterThan(0);
    expect(whole).toBeGreaterThan(0);
  });

  test('still says something when nothing fits', () => {
    const comparison = buildComparison({ scalars: 3 });
    expect(summarizeComparisonFitting(comparison, 10, FONT).length)
      .toBeGreaterThan(0);
  });
});

describe('shortenNote', () => {
  test('leaves a short note alone apart from trimming', () => {
    expect(shortenNote('  换个方向  ')).toBe('换个方向');
  });

  test('caps a long note and marks the cut', () => {
    const result = shortenNote('x'.repeat(100));
    expect(result.length).toBe(28);
    expect(result.endsWith('…')).toBe(true);
  });

  test('is idempotent, so re-rendering cannot keep eating it', () => {
    const note = '构图救不回来，换个方向重开，这次换成 Forge Neo 并且换一个模型';
    const once = shortenNote(note);
    expect(shortenNote(once)).toBe(once);
  });
});
