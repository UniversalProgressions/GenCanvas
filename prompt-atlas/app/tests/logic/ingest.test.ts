/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { describe, expect, test, vi } from 'vitest';
import { releaseBatches, displayUrl } from '../../src/lib/canvas/assets';
import {
  formatSeeds,
  ingestFiles,
  seenHashes,
} from '../../src/lib/canvas/ingest';

/**
 * What a drop turns into.
 *
 * Grouping itself lives in the shared package and is tested there; what is on
 * trial here is the wiring — which files are refused, what counts as a repeat,
 * and whether the parser's output reaches the fields the canvas reads.
 *
 * The Node types are pulled in for this file alone: these tests read a real
 * fixture off disk, and the app's own tsconfig deliberately keeps Node's globals
 * out of the code it typechecks.
 */
const PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * A real PNG, plus `extra` bytes of padding.
 *
 * Only the bytes matter: identity is the content hash, so padding is enough to
 * make two files distinct. It is appended after the end-of-image chunk, where a
 * reader that walks chunks by length will never look.
 */
function pngBytes(extra = 0): Uint8Array<ArrayBuffer> {
  const binary = atob(PIXEL_PNG_BASE64);
  const bytes = new Uint8Array(binary.length + extra);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function pngFile(name: string, extra = 0): File {
  return new File([pngBytes(extra)], name, { type: 'image/png' });
}

/** A real fixture, so the parser's output is real too. */
async function fixture(name: string): Promise<File> {
  const url = new URL(
    `../../../shared/test-fixtures/batches/comfyui-batch4/${name}`,
    import.meta.url,
  );
  const bytes = await readFile(url);
  return new File([new Uint8Array(bytes)], name, { type: 'image/png' });
}

describe('ingestFiles', () => {
  test('refuses a file that is not an image, by type or by extension', async () => {
    const notes = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const { batches, skipped } = await ingestFiles([notes], new Set());

    expect(batches).toEqual([]);
    expect(skipped).toEqual([
      { fileName: 'notes.txt', reason: 'not-an-image' },
    ]);
  });

  test('accepts a file whose MIME type is missing, if the name says image', async () => {
    // Drag sources hand over an empty type often enough that the extension has
    // to be the fallback, or real renders get called "not an image".
    const typeless = new File([pngBytes()], 'render.png', { type: '' });
    const { batches, skipped } = await ingestFiles([typeless], new Set());

    expect(skipped).toEqual([]);
    expect(batches).toHaveLength(1);
  });

  test('refuses the same file twice within one drop', async () => {
    // The second copy has to be caught while the first is still being ingested,
    // so the seen-set grows as the drop is walked.
    const { batches, skipped } = await ingestFiles(
      [pngFile('a.png'), pngFile('a-copy.png')],
      new Set(),
    );

    expect(skipped).toEqual([
      { fileName: 'a-copy.png', reason: 'duplicate' },
    ]);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.images).toHaveLength(1);
  });

  test('refuses a file the atlas already holds', async () => {
    const first = await ingestFiles([pngFile('a.png')], new Set());
    const again = await ingestFiles(
      [pngFile('a-again.png')],
      seenHashes(first.batches),
    );

    expect(again.batches).toEqual([]);
    expect(again.skipped).toEqual([
      { fileName: 'a-again.png', reason: 'duplicate' },
    ]);

    releaseBatches(first.batches);
  });

  test('hands the parser’s result to the fields the canvas reads', async () => {
    const { batches } = await ingestFiles([await fixture('Anima_00001_.png')], new Set());
    const batch = batches[0]!;
    const image = batch.images[0]!;

    expect(batch.software).toBe('comfyui');
    expect(batch.params).toBeDefined();
    expect(image.params).toBeDefined();

    // `params` and `seed` are copies kept for convenience: if the copies and the
    // parsed metadata ever disagree, every node card and every edge diff is
    // quietly reading the wrong number.
    expect(image.params).toEqual(image.metadata.params);
    expect(image.seed).toBe(image.metadata.params?.sampling.seed);
    expect(typeof image.seed).toBe('number');
    expect(displayUrl(image)).toMatch(/^blob:/);

    releaseBatches(batches);
  });

  test('groups real images from one batch into a single node', async () => {
    const files = await Promise.all([
      fixture('Anima_00001_.png'),
      fixture('Anima_00002_.png'),
    ]);
    const { batches } = await ingestFiles(files, new Set());

    expect(batches).toHaveLength(1);
    expect(batches[0]!.images).toHaveLength(2);

    // A batch is a run: same parameters, one seed per image. If the seeds ever
    // came back equal, the fixture would no longer be a batch at all.
    const seeds = batches[0]!.images.map((image) => image.seed);
    expect(new Set(seeds).size).toBe(2);

    releaseBatches(batches);
  });
});

describe('seenHashes', () => {
  test('covers every image in every batch, and nothing else', async () => {
    const { batches } = await ingestFiles(
      [pngFile('a.png'), pngFile('b.png', 8)],
      new Set(),
    );
    const hashes = seenHashes(batches);

    expect(hashes.size).toBe(2);
    for (const batch of batches) {
      for (const image of batch.images) {
        expect(hashes.has(image.asset.hash)).toBe(true);
      }
    }
    expect(hashes.has('not-a-hash')).toBe(false);

    releaseBatches(batches);
  });
});

describe('releaseBatches', () => {
  test('revokes the object URL of every image, and only those', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { batches } = await ingestFiles(
      [pngFile('a.png'), pngFile('b.png', 8)],
      new Set(),
    );
    const urls = batches.flatMap((batch) =>
      batch.images.map((image) => displayUrl(image)),
    );

    releaseBatches(batches);

    expect(revoke.mock.calls.map(([url]) => url)).toEqual(urls);
    revoke.mockRestore();
  });

  test('says nothing when there is nothing to release', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    releaseBatches([]);

    expect(revoke).not.toHaveBeenCalled();
    revoke.mockRestore();
  });
});

describe('formatSeeds', () => {
  test('says nothing for no seeds', () => {
    expect(formatSeeds([])).toBe('');
  });

  test('prints a single seed as it is', () => {
    expect(formatSeeds([1011])).toBe('1011');
  });

  test('collapses a consecutive run into a range', () => {
    expect(formatSeeds([1011, 1012, 1013, 1014])).toBe('1011–1014');
  });

  test('lists a few scattered seeds', () => {
    expect(formatSeeds([1, 5, 9])).toBe('1, 5, 9');
    expect(formatSeeds([1, 5, 9, 11])).toBe('1, 5, 9, 11');
  });

  test('elides the middle once the list gets long', () => {
    expect(formatSeeds([1, 5, 9, 11, 13])).toBe('1, 5, … 13');
  });

  test('does not mistake a gap at the end for a run', () => {
    // Three in a row, then a jump: the run does not cover the list.
    expect(formatSeeds([1, 2, 3, 9])).toBe('1, 2, 3, 9');
    // And a run that starts late is not a run either.
    expect(formatSeeds([1, 5, 6, 7, 8])).toBe('1, 5, … 8');
  });
});
