import { describe, expect, test } from 'vitest';
import { compareParams } from '../../src/domain';
import { makeParams } from './helpers';

describe('compareParams', () => {
  test('reports missing parameters as not comparable', () => {
    // A node with no metadata (an AVIF, a screenshot) is a different story from
    // two nodes that happen to be identical.
    expect(compareParams(undefined, makeParams())).toEqual({
      comparable: false,
      reason: 'missing-params',
    });
    expect(compareParams(makeParams(), undefined)).toEqual({
      comparable: false,
      reason: 'missing-params',
    });
  });

  test('reports identical runs', () => {
    const comparison = compareParams(makeParams(), makeParams());
    expect(comparison.comparable).toBe(true);
    expect(comparison).toMatchObject({ identical: true, scalars: [] });
  });

  test('treats a seed change as a difference, unlike batch grouping', () => {
    const comparison = compareParams(makeParams({ seed: 1 }), makeParams({ seed: 2 }));
    expect(comparison).toMatchObject({
      comparable: true,
      identical: false,
      scalars: [{ key: 'sampling.seed' }],
    });
  });

  test('routes prompts into tag diffs instead of scalar rows', () => {
    const comparison = compareParams(
      makeParams({ prompt: 'a, b' }),
      makeParams({ prompt: 'a, c' }),
    );
    expect(comparison).toMatchObject({
      comparable: true,
      identical: false,
      scalars: [],
      prompt: { added: ['c'], removed: ['b'] },
    });
  });

  test('reports negative prompt changes separately', () => {
    const comparison = compareParams(
      makeParams({ negativePrompt: 'blurry' }),
      makeParams({ negativePrompt: 'blurry, worst quality' }),
    );
    expect(comparison).toMatchObject({
      identical: false,
      scalars: [],
      prompt: { added: [], removed: [] },
      negativePrompt: { added: ['worst quality'], removed: [] },
    });
  });

  test('a scalar change plus a tag change counts as neither alone', () => {
    const comparison = compareParams(
      makeParams({ prompt: 'a', cfg: 7 }),
      makeParams({ prompt: 'a, b', cfg: 9 }),
    );
    expect(comparison).toMatchObject({
      identical: false,
      scalars: [{ key: 'sampling.cfg' }],
      prompt: { added: ['b'], removed: [] },
    });
  });
});
