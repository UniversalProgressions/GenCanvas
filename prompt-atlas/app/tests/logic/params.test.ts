import { describe, expect, test } from 'vitest';
import {
  diffParams,
  flattenParams,
  paramsFingerprint,
} from '../../src/domain';
import type { GenerationParams } from '../../src/domain';
import { makeParams } from './helpers';

describe('flattenParams', () => {
  test('returns nothing for missing params', () => {
    expect(flattenParams(undefined)).toEqual([]);
  });

  test('reports absent values as undefined rather than skipping them', () => {
    // This is what lets `diffParams` see "the parameter disappeared" as a change
    // instead of silently reporting no difference.
    const flat = flattenParams(makeParams({ model: undefined }));
    const vae = flat.find((row) => row.key === 'model.vae');
    expect(vae).toBeDefined();
    expect(vae?.value).toBeUndefined();
  });

  test('survives a params object with no sampler section at all', () => {
    // `sampling` is required by this package's `GenerationParams` and optional in
    // `@enslo/sd-metadata`, which is what actually produces one — `parse.ts` fills it
    // in on the way through, but a params object that came off a disk instead (a
    // project file written by an older version, or edited by hand) never passed that
    // door. The cast is the gap between the two types, written down on purpose.
    //
    // This used to throw. `flattenParams` runs during the inspector's render, so the
    // throw took out every section below the parameters — including the picture above
    // them, because the render effect that creates them is the one that dies.
    const partial = {
      prompt: 'a',
      negativePrompt: '',
      width: 512,
      height: 512,
    } as unknown as GenerationParams;

    const flat = flattenParams(partial);

    expect(flat.find((row) => row.key === 'sampling.sampler')?.value).toBeUndefined();
    // And the rest of the list is still read, so this is a missing section rather than
    // a function that gave up on the whole object.
    expect(flat.find((row) => row.key === 'size')?.value).toBe('512x512');
  });

  test('treats an empty prompt as absent', () => {
    const flat = flattenParams(makeParams({ prompt: '', negativePrompt: '' }));
    expect(flat.find((row) => row.key === 'prompt')?.value).toBeUndefined();
    expect(flat.find((row) => row.key === 'negativePrompt')?.value).toBeUndefined();
  });

  test('combines width and height into one size row', () => {
    const flat = flattenParams(makeParams({ width: 512, height: 768 }));
    expect(flat.find((row) => row.key === 'size')?.value).toBe('512x768');
  });

  test('omits size when the dimensions are unknown', () => {
    const flat = flattenParams(makeParams({ width: 0, height: 0 }));
    expect(flat.find((row) => row.key === 'size')?.value).toBeUndefined();
  });
});

describe('paramsFingerprint', () => {
  test('ignores the seed', () => {
    const a = makeParams({ seed: 1 });
    const b = makeParams({ seed: 999 });
    expect(paramsFingerprint(a)).toBe(paramsFingerprint(b));
  });

  test('changes when any other parameter changes', () => {
    const base = makeParams();
    const variations = [
      makeParams({ steps: 30 }),
      makeParams({ cfg: 9 }),
      makeParams({ sampler: 'DPM++ 2M' }),
      makeParams({ prompt: 'a dog' }),
      makeParams({ negativePrompt: 'blurry' }),
      makeParams({ model: 'other' }),
      makeParams({ width: 768, height: 768 }),
    ];
    for (const variation of variations) {
      expect(paramsFingerprint(variation)).not.toBe(paramsFingerprint(base));
    }
  });

  test('is empty for missing params', () => {
    expect(paramsFingerprint(undefined)).toBe('');
  });
});

describe('diffParams', () => {
  test('ignores the seed by default, because it defines a batch', () => {
    expect(diffParams(makeParams({ seed: 1 }), makeParams({ seed: 2 }))).toEqual([]);
  });

  test('includes the seed on request, because on an edge it is interesting', () => {
    const differences = diffParams(makeParams({ seed: 1 }), makeParams({ seed: 2 }), {
      includeVolatile: true,
    });
    expect(differences).toEqual([
      { key: 'sampling.seed', label: 'Seed', before: '1', after: '2' },
    ]);
  });

  test('returns changes sorted by key', () => {
    const differences = diffParams(
      makeParams({ steps: 20, cfg: 7 }),
      makeParams({ steps: 30, cfg: 9 }),
    );
    expect(differences.map((difference) => difference.key)).toEqual([
      'sampling.cfg',
      'sampling.steps',
    ]);
  });

  test('reports a parameter that exists on only one side', () => {
    const differences = diffParams(makeParams({ model: 'a' }), makeParams());
    const model = differences.find((difference) => difference.key === 'model.name');
    expect(model?.before).toBe('a');
    expect(model?.after).toBeUndefined();
  });
});
