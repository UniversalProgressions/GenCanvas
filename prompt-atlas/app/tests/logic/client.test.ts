/// <reference types="node" />
import { treaty } from '@elysiajs/eden';
import { app, type App } from 'prompt-atlas-server';
import { describe, expect, test } from 'vitest';

/**
 * The typed client, against the routes the server really registered.
 *
 * The server's own lane reaches routes through `app.handle`, so it could never notice
 * a client that builds the wrong path — that is the half on trial here. Eden turns a
 * property chain into a URL, and the chain starts one level deeper than it looks,
 * because the server mounts everything under `/api`.
 *
 * The fetcher hands each request to the app in-process instead of over a socket. Eden
 * allows it, and sockets are not what this is about.
 */
/**
 * Hand each request to the app in-process instead of over a socket.
 *
 * The cast is for Bun. Eden wants a `typeof fetch`, and the `fetch` this program sees
 * is Bun's, which carries a `preconnect` static that a plain function has no reason to
 * have — nothing here goes near a network, so there is nothing to preconnect.
 */
const fetcher = ((input: RequestInfo | URL, init?: RequestInit) =>
  app.handle(new Request(input, init))) as typeof fetch;

const client = treaty<App>('http://atlas.test', { fetcher });

/** Four real ComfyUI images, read off disk the way a scan reads them. */
const BATCH = new URL(
  '../../../shared/test-fixtures/batches/comfyui-batch4',
  import.meta.url,
).pathname;

describe('the typed client', () => {
  test('reaches the scan route at the path Eden builds for it', async () => {
    const { data, error } = await client.api.import.scan.post({ dir: BATCH });

    expect(error).toBeNull();
    expect(data?.dir).toBe(BATCH);
    expect(data?.files).toHaveLength(4);
    expect(data?.skipped).toEqual([]);
  });

  test('hands back digests the canvas can build a node from', async () => {
    const { data } = await client.api.import.scan.post({ dir: BATCH });
    const first = data?.files[0];

    expect(first?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.path.startsWith(BATCH)).toBe(true);
    expect(first?.name).toMatch(/\.png$/);
  });

  test('serves the bytes of a hash it just scanned', async () => {
    const { data: scan } = await client.api.import.scan.post({ dir: BATCH });
    const hash = scan?.files[0]?.hash ?? '';
    // The precondition, so the request below cannot pass by asking for nothing.
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const { status, response } = await client.api.asset({ hash }).get();

    expect(status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
  });

  test('surfaces a refusal as an error rather than as data', async () => {
    const { data, error } = await client.api.asset({ hash: '0'.repeat(64) }).get();

    expect(data).toBeNull();
    expect(error?.status).toBe(404);
    // A status alone would be a 404 from a misfired path too, so read the body: this
    // is the refusal the route wrote, which means the route was the one reached.
    expect(error?.value).toMatchObject({ code: 'ASSET_UNKNOWN' });
  });
});
