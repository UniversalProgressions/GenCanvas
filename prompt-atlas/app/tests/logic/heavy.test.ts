/// <reference types="node" />
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AtlasImage } from 'prompt-atlas-shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ownLocal } from '../../src/lib/canvas/assets';
import { loadHeavyMetadata } from '../../src/lib/inspector/heavy';

/**
 * The two members a digest leaves out, read from the bytes this tab is holding.
 *
 * **This file used to stub `fetch`**, because the bytes were a URL the server served and what was on
 * trial was which URL the loader asked for. There is no request any more (§4): the folder's handle
 * gave the canvas a `File`, and the loader reads it. So the assertions are about what comes out of a
 * real ComfyUI render going through a real parser — and about the fact that nothing was fetched,
 * which is the part a future edit could quietly undo.
 *
 * The bytes are still the real thing off the disk: a hand-made fixture would prove that the parser
 * can be made to produce the two members, which is not the question.
 */
const BATCH = new URL(
  '../../../shared/test-fixtures/batches/comfyui-batch4',
  import.meta.url,
).pathname;

async function realRender(): Promise<Uint8Array<ArrayBuffer>> {
  const files = await readdir(BATCH);
  const name = files.find((file) => file.endsWith('.png'));
  if (!name) throw new Error(`no fixture in ${BATCH}`);

  // Copied into a buffer of our own: a `Buffer` is a `Uint8Array<ArrayBufferLike>`, and the parsers
  // take one over plain memory.
  const onDisk = await readFile(join(BATCH, name));
  const bytes = new Uint8Array(onDisk.byteLength);
  bytes.set(onDisk);
  return bytes;
}

/** An image as opening a project produces one: the record's hash, and the file behind it. */
function heldImage(hash: string, bytes: Uint8Array<ArrayBuffer>): AtlasImage {
  const image: AtlasImage = {
    id: `img-${hash}`,
    asset: {
      hash,
      name: 'render.png',
      size: bytes.byteLength,
      path: 'assets/render-0001-71c480df.png',
      mtime: 1_700_000_000_000,
    },
    metadata: { status: 'parsed', container: 'png' },
  };

  ownLocal(image, new File([bytes], 'render.png', { type: 'image/png' }));
  return image;
}

/** An image whose bytes nobody holds — the record names it and nothing could be read. */
function unreadable(hash: string): AtlasImage {
  return {
    id: `img-${hash}`,
    asset: { hash, name: 'render.png', size: 1024 },
    // `no-metadata` rather than anything invented: it is the status a file with nothing readable in
    // it gets, which is exactly this image.
    metadata: { status: 'no-metadata', container: 'png' },
  };
}

/** A `fetch` that fails loudly, so "no request was made" is an assertion rather than a hope. */
function forbidFetch(): () => number {
  let calls = 0;
  vi.stubGlobal('fetch', async () => {
    calls += 1;
    throw new Error('the inspector must not fetch: the bytes are in this tab');
  });

  return () => calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadHeavyMetadata', () => {
  test('reads the bytes this tab holds, and asks nobody for them', async () => {
    const calls = forbidFetch();
    const bytes = await realRender();
    const hash = 'a'.repeat(64);

    const result = await loadHeavyMetadata(heldImage(hash, bytes));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The two members this whole module exists for, and they are only here because a real file went
    // through a real parser.
    expect(result.metadata.raw).toBeDefined();
    expect(result.metadata.comfyNodes).toBeDefined();
    // The assertion that would notice the day somebody reintroduced a route.
    expect(calls()).toBe(0);
  });

  test('parses once, however many sections want it', async () => {
    forbidFetch();
    const bytes = await realRender();
    const image = heldImage('b'.repeat(64), bytes);

    const first = await loadHeavyMetadata(image);
    const second = await loadHeavyMetadata(image);

    expect(first.ok).toBe(true);
    // The same parsed object, not two that happen to be equal: a ComfyUI graph is large, and moving
    // between the images of one batch should not read it again.
    expect(first.ok && second.ok && first.metadata === second.metadata).toBe(true);
  });

  test('says it could not have the bytes, rather than that there are none', async () => {
    forbidFetch();

    // Not `{ ok: true }` with nothing in it: the section has to be able to say "could not read"
    // instead of "there is nothing", and those are different facts to a user.
    expect(await loadHeavyMetadata(unreadable('c'.repeat(64)))).toEqual({
      ok: false,
    });
  });
});
