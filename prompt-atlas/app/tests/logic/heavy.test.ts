/// <reference types="node" />
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AtlasImage } from 'prompt-atlas-shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { API_PREFIX } from '../../src/lib/api/prefix';
import { loadHeavyMetadata } from '../../src/lib/inspector/heavy';

/**
 * Fetching the two members a digest leaves out.
 *
 * The bytes are a real ComfyUI render off the disk, and `fetch` is stubbed, because what is
 * on trial is the loader: which URL it asks for, what it makes of the answer, and whether it
 * asks twice for the same thing.
 */
const BATCH = new URL(
  '../../../shared/test-fixtures/batches/comfyui-batch4',
  import.meta.url,
).pathname;

async function realRender(): Promise<Uint8Array<ArrayBuffer>> {
  const files = await readdir(BATCH);
  const name = files.find((file) => file.endsWith('.png'));
  if (!name) throw new Error(`no fixture in ${BATCH}`);

  // Copied into a buffer of our own: a `Buffer` is a `Uint8Array<ArrayBufferLike>`, which
  // `Response` refuses because it could be shared memory.
  const onDisk = await readFile(join(BATCH, name));
  const bytes = new Uint8Array(onDisk.byteLength);
  bytes.set(onDisk);
  return bytes;
}

/** An image as a scan produces one: bytes in a file, nothing in the browser. */
function scannedImage(hash: string): AtlasImage {
  return {
    id: `img-${hash}`,
    asset: {
      hash,
      name: 'render.png',
      size: 1024,
      path: '/renders/render.png',
      mtime: 1_700_000_000_000,
    },
    metadata: { status: 'parsed', container: 'png' },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadHeavyMetadata', () => {
  test('asks for the asset by hash and parses what comes back', async () => {
    const bytes = await realRender();
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response(bytes, { status: 200 });
    });

    const hash = 'a'.repeat(64);
    const result = await loadHeavyMetadata(scannedImage(hash));

    expect(asked).toEqual([`${API_PREFIX}/asset/${hash}`]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The two members this whole module exists for, and they are only here because a real
    // file went through a real parser.
    expect(result.metadata.raw).toBeDefined();
    expect(result.metadata.comfyNodes).toBeDefined();
  });

  test('asks once, however many sections want it', async () => {
    const bytes = await realRender();
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      return new Response(bytes, { status: 200 });
    });

    const image = scannedImage('b'.repeat(64));
    const first = await loadHeavyMetadata(image);
    const second = await loadHeavyMetadata(image);

    expect(calls).toBe(1);
    expect(first).toEqual(second);
  });

  test('reports bytes it cannot have, rather than an empty parse', async () => {
    vi.stubGlobal('fetch', async () => new Response('gone', { status: 410 }));

    // Not `{ ok: true }` with nothing in it: the section has to be able to say "could not
    // read" instead of "there is nothing", and those are different facts.
    expect(await loadHeavyMetadata(scannedImage('c'.repeat(64)))).toEqual({
      ok: false,
    });
  });

  test('reports a backend that is not there', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });

    expect(await loadHeavyMetadata(scannedImage('d'.repeat(64)))).toEqual({
      ok: false,
    });
  });
});
