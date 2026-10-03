/// <reference types="node" />
import { treaty } from '@elysiajs/eden';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type App, server } from 'prompt-atlas-server';
import { afterEach, describe, expect, test } from 'vitest';
import { API_PREFIX } from '../../src/lib/api/prefix';
import { batchesFromScan, type ScanResult } from '../../src/lib/api/directory';

/**
 * What a scan turns into.
 *
 * The digests are real: they come from the server through Eden, over the same in-process
 * fetcher the client test uses, so nothing here is a hand-written idea of what the server
 * sends. What is on trial is the conversion — which fields survive into an `AtlasImage`,
 * what happens to a file already in the atlas, and how a file the server could not read is
 * reported.
 */
const fetcher = ((input: RequestInfo | URL, init?: RequestInit) =>
  server.handle(new Request(input, init))) as typeof fetch;

const client = treaty<App>(`http://atlas.test${API_PREFIX}`, { fetcher });

const BATCH = new URL(
  '../../../shared/test-fixtures/batches/comfyui-batch4',
  import.meta.url,
).pathname;

const temporary: string[] = [];

async function scan(dir: string): Promise<ScanResult> {
  const { data, error } = await client.import.scan.post({ dir });
  if (error || !data) throw new Error(`the scan failed: ${JSON.stringify(error)}`);
  return data;
}

afterEach(async () => {
  while (temporary.length > 0) {
    const dir = temporary.pop() as string;
    // Back to readable before removal, in case a test left a file unreadable.
    await chmod(dir, 0o755).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

describe('batchesFromScan', () => {
  test('turns a real scan into the same batches a drop would', async () => {
    const { batches, skipped } = batchesFromScan(await scan(BATCH), new Set());

    expect(skipped).toEqual([]);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.images).toHaveLength(4);
    expect(batches[0]?.software).toBeDefined();
  });

  test('gives a scanned image its location, which a dropped one never had', async () => {
    const { batches } = batchesFromScan(await scan(BATCH), new Set());
    const image = batches[0]?.images[0];

    expect(image?.asset.path?.startsWith('/')).toBe(true);
    expect(image?.asset.mtime).toBeGreaterThan(0);
    expect(image?.asset.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(image?.seed).toBeTypeOf('number');
  });

  test('carries the light metadata and nothing heavier', async () => {
    const { batches } = batchesFromScan(await scan(BATCH), new Set());
    const metadata = batches[0]?.images[0]?.metadata;

    // Exactly the members grouping and the badges read. Spreading the digest in would be
    // the easy mistake, and it would drag `path`, `size` and `hash` in with it. The other
    // end of the same claim — that the digest itself carries no `raw` or `comfyNodes` — is
    // asserted in the server's lane, where the response is actually produced.
    expect(Object.keys(metadata ?? {}).sort()).toEqual([
      'container',
      'detail',
      'params',
      'software',
      'status',
    ]);
  });

  test('reports a file already in the atlas rather than adding it twice', async () => {
    const first = batchesFromScan(await scan(BATCH), new Set());
    const again = batchesFromScan(await scan(BATCH), new Set());

    const seen = new Set(
      (again.batches[0]?.images ?? []).map((image) => image.asset.hash),
    );
    const { batches, skipped } = batchesFromScan(await scan(BATCH), seen);

    expect(batches).toEqual([]);
    expect(skipped).toHaveLength(4);
    expect(skipped.every((file) => file.reason === 'duplicate')).toBe(true);
    expect(first.batches).toHaveLength(1);
  });

  test('reports a file the server could not read, by name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'atlas-import-'));
    temporary.push(dir);
    await writeFile(join(dir, 'readable.png'), 'x');
    await writeFile(join(dir, 'locked.png'), 'x');
    await chmod(join(dir, 'locked.png'), 0o000);

    const result = await scan(dir);
    // The precondition: if the file were readable this would prove nothing.
    expect(result.skipped).toHaveLength(1);

    const { skipped } = batchesFromScan(result, new Set());

    expect(skipped).toEqual([{ fileName: 'locked.png', reason: 'read-failed' }]);
  });
});
