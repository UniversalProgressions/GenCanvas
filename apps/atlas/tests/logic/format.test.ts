import { describe, expect, test } from 'vitest';
import {
  ARROW_MARKER_ID,
  ARROW_MARKER_SELECTED_ID,
  arrowMarkerUrl,
} from '../../src/lib/canvas/markers';
import { formatBytes } from '../../src/lib/inspector/format';

describe('formatBytes', () => {
  test('counts plain bytes up to a kilobyte', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  test('switches to kilobytes at a kilobyte, rounded', () => {
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('2 KB');
    expect(formatBytes(10 * 1024 + 400)).toBe('10 KB');
  });

  test('switches to megabytes at a megabyte, with one decimal', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1024 * 1024 * 1.44)).toBe('1.4 MB');
  });

  test('shows 1024 KB just below the megabyte boundary', () => {
    // A rounding artifact of the branch order, pinned so that a change to it has
    // to be deliberate: one byte below a megabyte rounds up to a whole "1024 KB"
    // rather than reading as "1.0 MB".
    expect(formatBytes(1024 * 1024 - 1)).toBe('1024 KB');
  });
});

describe('arrowMarkerUrl', () => {
  test('picks the selected arrow only when the edge is selected', () => {
    expect(arrowMarkerUrl(true)).toBe(`url(#${ARROW_MARKER_SELECTED_ID})`);
    expect(arrowMarkerUrl(false)).toBe(`url(#${ARROW_MARKER_ID})`);
    expect(arrowMarkerUrl(undefined)).toBe(`url(#${ARROW_MARKER_ID})`);
  });

  test('the two arrows have different ids', () => {
    // If these ever collapsed to one value, selecting an edge would silently
    // stop changing its arrowhead — and the url() above would still look right.
    expect(ARROW_MARKER_ID).not.toBe(ARROW_MARKER_SELECTED_ID);
  });
});
