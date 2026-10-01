import { describe, expect, test } from 'bun:test';
import { hashBytes } from '../src/index';

const bytes = (...values: number[]) => new Uint8Array(values);

describe('hashBytes', () => {
  test('is stable for the same content', () => {
    const content = bytes(1, 2, 3, 4);
    expect(hashBytes(content)).toBe(hashBytes(bytes(1, 2, 3, 4)));
  });

  test('differs when content differs', () => {
    expect(hashBytes(bytes(1, 2, 3))).not.toBe(hashBytes(bytes(1, 2, 4)));
  });

  test('differs when the trailing bytes differ, not just the length', () => {
    // Two files of equal size are the interesting case for a duplicate check.
    expect(hashBytes(bytes(1, 2, 3, 4))).not.toBe(hashBytes(bytes(1, 2, 3, 5)));
  });

  test('differs when only the length differs', () => {
    expect(hashBytes(bytes(1, 2, 3))).not.toBe(hashBytes(bytes(1, 2, 3, 0)));
  });

  test('handles empty input', () => {
    expect(hashBytes(bytes())).toBe(hashBytes(new Uint8Array([])));
  });
});
