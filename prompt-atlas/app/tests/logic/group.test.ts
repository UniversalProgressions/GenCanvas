import { describe, expect, test } from 'vitest';
import { buildBatches } from '../../src/domain';
import { makeImage, makeParams, makeUnparsedImage } from './helpers';

describe('buildBatches', () => {
  test('groups images that differ only by seed into one node', () => {
    const batches = buildBatches([
      makeImage({ id: 'c', fileName: 'c.png', params: makeParams({ seed: 3 }) }),
      makeImage({ id: 'a', fileName: 'a.png', params: makeParams({ seed: 1 }) }),
      makeImage({ id: 'b', fileName: 'b.png', params: makeParams({ seed: 2 }) }),
    ]);

    expect(batches).toHaveLength(1);
    expect(batches[0]?.images.map((image) => image.asset.name)).toEqual([
      'a.png',
      'b.png',
      'c.png',
    ]);
    expect(batches[0]?.issues).toEqual([]);
  });

  test('sorts a batch by ascending seed and sinks unknown seeds', () => {
    const batches = buildBatches([
      makeImage({ fileName: 'unknown.png', params: makeParams({ seed: undefined }) }),
      makeImage({ fileName: 'later.png', params: makeParams({ seed: 50 }) }),
      makeImage({ fileName: 'earlier.png', params: makeParams({ seed: 2 }) }),
    ]);

    expect(batches[0]?.images.map((image) => image.asset.name)).toEqual([
      'earlier.png',
      'later.png',
      'unknown.png',
    ]);
  });

  test('splits a drop that is not actually one batch, and says why', () => {
    const batches = buildBatches([
      makeImage({ fileName: 'a.png', params: makeParams({ seed: 1, steps: 20 }) }),
      makeImage({ fileName: 'b.png', params: makeParams({ seed: 2, steps: 20 }) }),
      makeImage({ fileName: 'c.png', params: makeParams({ seed: 3, steps: 20 }) }),
      makeImage({ fileName: 'odd.png', params: makeParams({ seed: 9, steps: 30 }) }),
    ]);

    expect(batches).toHaveLength(2);
    const [reference, outlier] = batches;
    expect(reference?.images).toHaveLength(3);
    expect(reference?.issues).toEqual([]);
    expect(outlier?.images.map((image) => image.asset.name)).toEqual(['odd.png']);
    expect(outlier?.issues).toEqual([
      {
        code: 'params-differ',
        differences: [
          { key: 'sampling.steps', label: 'Steps', before: '20', after: '30' },
        ],
      },
    ]);
  });

  test('measures differences against the largest group', () => {
    const batches = buildBatches([
      makeImage({ fileName: 'a.png', params: makeParams({ seed: 1, cfg: 7 }) }),
      makeImage({ fileName: 'b.png', params: makeParams({ seed: 2, cfg: 7 }) }),
      makeImage({ fileName: 'c.png', params: makeParams({ seed: 3, cfg: 9 }) }),
    ]);

    const outlier = batches.find((batch) => batch.images.length === 1);
    expect(outlier?.issues[0]).toMatchObject({
      code: 'params-differ',
      differences: [{ key: 'sampling.cfg', before: '7', after: '9' }],
    });
  });

  test('groups images without parameters separately by reason', () => {
    const batches = buildBatches([
      makeUnparsedImage('no-metadata', { id: 'plain' }),
      makeUnparsedImage('unsupported', { id: 'avif', container: 'avif' }),
      makeUnparsedImage('unsupported', { id: 'heic', container: 'heic' }),
      makeUnparsedImage('provenance-only', { id: 'chatgpt', detail: 'openai' }),
    ]);

    expect(batches).toHaveLength(3);
    const avif = batches.find((batch) => batch.images.length === 2);
    expect(avif?.issues).toEqual([
      { code: 'unsupported-format', container: 'avif' },
      // More than one image, and nothing to verify the grouping with.
      { code: 'unverified-batch' },
    ]);

    const plain = batches.find(
      (batch) => batch.images[0]?.asset.name === 'plain.png',
    );
    expect(plain?.issues).toEqual([{ code: 'no-metadata' }]);

    const provenance = batches.find(
      (batch) => batch.images[0]?.asset.name === 'chatgpt.png',
    );
    expect(provenance?.issues).toEqual([
      { code: 'provenance-only', detail: 'openai' },
    ]);
  });

  test('never mixes parsed and unparsed images in one node', () => {
    const batches = buildBatches([
      makeImage({ fileName: 'a.png', params: makeParams({ seed: 1 }) }),
      makeImage({ fileName: 'b.png', params: makeParams({ seed: 2 }) }),
      makeUnparsedImage('no-metadata', { id: 'screenshot' }),
    ]);

    expect(batches).toHaveLength(2);
    expect(batches.flatMap((batch) => batch.images)).toHaveLength(3);
    for (const batch of batches) {
      const allParsed = batch.images.every((image) => image.params !== undefined);
      const noneParsed = batch.images.every((image) => image.params === undefined);
      expect(allParsed || noneParsed).toBe(true);
    }
  });

  test('keeps the software label of the batch', () => {
    const params = makeParams();
    const batches = buildBatches([
      {
        ...makeImage({ fileName: 'a.png', params }),
        metadata: { status: 'parsed', container: 'png', software: 'forge-neo', params },
      },
    ]);
    expect(batches[0]?.software).toBe('forge-neo');
  });

  test('returns nothing for an empty drop', () => {
    expect(buildBatches([])).toEqual([]);
  });
});
