/// <reference types="node" />
import { treaty } from '@elysiajs/eden';
import { type App, server } from 'prompt-atlas-server';
import { describe, expect, test } from 'vitest';
import { API_PREFIX } from '../../src/lib/api/client';

/**
 * The typed client, against the routes the server really registered.
 *
 * The server's own lane reaches routes through `handle` with hand-written paths, so it
 * could never notice a client that builds the wrong one — that is the half on trial here.
 * Eden assembles a URL out of the property chain plus the base it was given, and the base
 * carries the tool's segment, so a chain of `import.scan` has to arrive at
 * `/api/atlas/import/scan`.
 *
 * The base is built from the same constant the app's client uses, which makes this the test
 * that notices if that constant and the server's namespace stop agreeing.
 *
 * The fetcher hands each request to the app in-process instead of over a socket. The cast is
 * for Bun: Eden wants a `typeof fetch`, and the `fetch` this program sees is Bun's, which
 * carries a `preconnect` static a plain function has no reason to implement.
 */
const fetcher = ((input: RequestInfo | URL, init?: RequestInit) =>
  server.handle(new Request(input, init))) as typeof fetch;

const client = treaty<App>(`http://atlas.test${API_PREFIX}`, { fetcher });

/** Four real ComfyUI images, read off disk the way a scan reads them. */
const BATCH = new URL(
  '../../../shared/test-fixtures/batches/comfyui-batch4',
  import.meta.url,
).pathname;

describe('the typed client', () => {
  test('reaches the scan route at the path Eden builds for it', async () => {
    const { data, error } = await client.import.scan.post({ dir: BATCH });

    expect(error).toBeNull();
    expect(data?.dir).toBe(BATCH);
    expect(data?.files).toHaveLength(4);
    expect(data?.skipped).toEqual([]);
  });

  test('hands back digests the canvas can build a node from', async () => {
    const { data } = await client.import.scan.post({ dir: BATCH });
    const first = data?.files[0];

    expect(first?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.path.startsWith(BATCH)).toBe(true);
    expect(first?.name).toMatch(/\.png$/);
  });

  test('serves the bytes of a hash it just scanned', async () => {
    const { data: scan } = await client.import.scan.post({ dir: BATCH });
    const hash = scan?.files[0]?.hash ?? '';
    // The precondition, so the request below cannot pass by asking for nothing.
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const { status, response } = await client.asset({ hash }).get();

    expect(status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
  });

  test('surfaces a refusal as an error rather than as data', async () => {
    const { data, error } = await client.asset({ hash: '0'.repeat(64) }).get();

    expect(data).toBeNull();
    expect(error?.status).toBe(404);
    // A status alone would be a 404 from a misfired path too, so read the body: this
    // is the refusal the route wrote, which means the route was the one reached.
    expect(error?.value).toMatchObject({ code: 'ASSET_UNKNOWN' });
  });
});
