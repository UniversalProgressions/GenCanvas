/// <reference types="node" />
import { treaty } from '@elysiajs/eden';
import { type App, server } from 'prompt-atlas-server';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    hashBytes,
    type AtlasProjectRecord,
    type AtlasImage,
} from 'prompt-atlas-shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { projectSourceOn } from '../../src/lib/api/project';
import { deadline } from '../../src/lib/deadline';
import { API_PREFIX } from '../../src/lib/api/prefix';
import type { PendingUpload } from '../../src/lib/project-source';

/**
 * The app's four project calls, against the routes the server really registered.
 *
 * The fetcher hands each request to the app in process, which is what `client.test.ts` does for the
 * scan route and for the same reason: what is on trial here is the path Eden builds from the
 * property chain, the base belonging to the tool's segment, and the bodies this module assembles —
 * a hand-written `fetch` stub would assert those against my own description of them.
 */
const fetcher = ((input: RequestInfo | URL, init?: RequestInit) =>
    server.handle(new Request(input, init))) as typeof fetch;

/**
 * An absolute base, even though the fetcher never opens a socket.
 *
 * Eden resolves a relative one against `location`, which this lane does not have, and the URL it
 * then hands the fetcher cannot be turned into a `Request` at all — the failure arrives as a
 * status of 0 with an `Error` for a value, which reads like a server that refused something.
 */
const source = projectSourceOn(
    treaty<App>(`http://atlas.test${API_PREFIX}`, { fetcher }),
);

const BATCH = new URL(
    '../../../shared/test-fixtures/batches/comfyui-batch4',
    import.meta.url,
).pathname;

const roots: string[] = [];

async function workspace(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'atlas-api-'));
    roots.push(root);
    return root;
}

async function projectFolder(): Promise<{ root: string; file: string }> {
    const root = await workspace();
    const file = join(root, `proj${PROJECT_SUFFIX}`);
    await writeFile(
        file,
        `${JSON.stringify(
            {
                format: PROJECT_FORMAT,
                version: PROJECT_VERSION,
                root,
                name: 'proj',
                savedAt: '2026-10-02T09:00:00.000Z',
                assets: [],
                nodes: [],
                edges: [],
                viewport: { x: 0, y: 0, zoom: 1 },
            } satisfies AtlasProjectRecord,
            null,
            2,
        )}\n`,
    );
    return { root, file };
}

/** A real render, as a dropped file would arrive: bytes and a name, and no location. */
async function pending(): Promise<PendingUpload> {
    const name = 'Anima_00001_.png';
    const raw = await readFile(join(BATCH, name));
    // Copied rather than sliced: `Buffer` is a `Uint8Array<ArrayBufferLike>`, which `File` refuses
    // because it could be a `SharedArrayBuffer`.
    const bytes = new Uint8Array(raw.byteLength);
    bytes.set(raw);

    const image: AtlasImage = {
        id: 'img-1',
        asset: { hash: await hashBytes(bytes), name, size: bytes.byteLength },
        metadata: { status: 'parsed', container: 'png' },
    };

    return {
        image,
        file: new File([bytes], name, { type: 'image/png' }),
    };
}

afterEach(async () => {
    vi.unstubAllGlobals();
    while (roots.length > 0) {
        await rm(roots.pop() as string, { recursive: true, force: true });
    }
});

describe('the project calls', () => {
    test('opens a file, uploads an image into it, and writes the record back', async () => {
        const { root, file } = await projectFolder();

        const opened = await source.open(file);
        if (!opened.ok) throw new Error(`open failed: ${opened.message}`);
        expect(opened.project.record.root).toBe(root);
        expect(opened.project.alreadyOpen).toBe(false);

        const upload = await pending();
        const written = await source.upload(opened.project.token, upload);
        if (!written.ok) throw new Error(`upload failed: ${written.message}`);
        expect(written.path).toBe(
            `assets/${upload.image.asset.name.slice(0, -4)}-${upload.image.asset.hash.slice(0, 8)}.png`,
        );

        // The record a save would carry: the image now has a home, which is what `path` being
        // there means.
        const record: AtlasProjectRecord = {
            ...opened.project.record,
            assets: [
                {
                    hash: upload.image.asset.hash,
                    name: upload.image.asset.name,
                    size: upload.file.size,
                    path: written.path,
                    mtime: written.mtime,
                },
            ],
            nodes: [
                {
                    id: 'n_1',
                    x: 10,
                    y: 20,
                    images: [upload.image.asset.hash],
                },
            ],
        };

        const saved = await source.save(
            opened.project.token,
            record,
            { savedAt: opened.project.record.savedAt },
        );
        if (!saved.ok) throw new Error(`save failed: ${saved.message}`);

        // What comes back is the record as written: the server's clock, and the root the token
        // named rather than the one the record carried.
        expect(saved.saved.record.savedAt).not.toBe(opened.project.record.savedAt);
        expect(saved.saved.record.root).toBe(root);
        expect(saved.saved.record.nodes).toEqual(record.nodes);

        const onDisk = JSON.parse(await readFile(file, 'utf8')) as AtlasProjectRecord;
        expect(onDisk).toEqual(saved.saved.record);
        expect(onDisk.assets[0]?.path).toBe(written.path);
        // The bytes are really there: the round trip is the part that has to work.
        const bytes = new Uint8Array(await readFile(join(root, written.path)));
        expect(await hashBytes(bytes)).toBe(upload.image.asset.hash);
    });

    test('sends the baseline it was given, and the server refuses a stale one', async () => {
        const { file } = await projectFolder();
        const opened = await source.open(file);
        if (!opened.ok) throw new Error('open failed');

        const first = await source.save(
            opened.project.token,
            opened.project.record,
            { savedAt: opened.project.record.savedAt },
        );
        if (!first.ok) throw new Error('the first save should have gone through');

        const stale = await source.save(
            opened.project.token,
            opened.project.record,
            { savedAt: opened.project.record.savedAt },
        );
        expect(stale).toMatchObject({ ok: false, code: 'PROJECT_CHANGED_ON_DISK' });

        // The refused save must not have written anything.
        const onDisk = JSON.parse(await readFile(file, 'utf8')) as AtlasProjectRecord;
        // The boundary's own promise, and the reason `recordFrom` exists: Elysia's normalization
        // hands a date-time string back as a `Date`, and a date — or a boxed `String` — would break
        // every comparison in the app and every `Map` keyed by a hash.
        expect(typeof first.saved.record.savedAt).toBe('string');
        expect(onDisk.savedAt).toBe(first.saved.record.savedAt);
    });

    test('an overwrite gets through what the same stale baseline was refused by', async () => {
        const { file } = await projectFolder();
        const opened = await source.open(file);
        if (!opened.ok) throw new Error('open failed');

        const first = await source.save(
            opened.project.token,
            opened.project.record,
            { savedAt: opened.project.record.savedAt },
        );
        if (!first.ok) throw new Error('the first save should have gone through');

        // The stale baseline again, and one flag this time. What the flag buys is on the wire, not
        // in this module: the request that was refused a moment ago now lands.
        const forced = await source.save(
            opened.project.token,
            { ...opened.project.record, name: 'renamed' },
            { savedAt: opened.project.record.savedAt, force: true },
        );
        if (!forced.ok) throw new Error(`forced save failed: ${forced.message}`);

        expect(
            (JSON.parse(await readFile(file, 'utf8')) as AtlasProjectRecord).name,
        ).toBe('renamed');
    });

    test('collects a linked file, and deletes the file it was told to', async () => {
        const { root, file } = await projectFolder();
        const opened = await source.open(file);
        if (!opened.ok) throw new Error('open failed');

        // A real render, linked from outside the folder — the state `collect` exists for. Its bytes
        // stay where they are; nothing about it crosses the wire.
        const name = 'Anima_00001_.png';
        const raw = await readFile(join(BATCH, name));
        const bytes = new Uint8Array(raw.byteLength);
        bytes.set(raw);

        const outside = {
            hash: await hashBytes(bytes),
            name,
            size: bytes.byteLength,
            path: join(BATCH, name),
        };

        // A file the record does not name, so the removal list is something the user could have
        // ticked in the panel: `left-over.png` is not in the record's assets either, which is what
        // makes it an orphan rather than a live file the save would refuse to delete.
        await mkdir(join(root, 'assets'), { recursive: true });
        await writeFile(join(root, 'assets', 'left-over.png'), 'x');

        const saved = await source.save(
            opened.project.token,
            {
                ...opened.project.record,
                assets: [{ ...outside, mtime: 1 }],
                nodes: [{ id: 'n_1', x: 0, y: 0, images: [outside.hash] }],
            },
            {
                savedAt: opened.project.record.savedAt,
                collect: true,
                removeAssets: ['assets/left-over.png'],
            },
        );
        if (!saved.ok) throw new Error(`save failed: ${saved.message}`);

        // The two members the tab cannot see for itself, which is why the route sends them: what
        // moved into the folder, and which of the paths it asked to remove were really there.
        expect(saved.saved.collected.map((one) => one.from)).toEqual([
            outside.path,
        ]);
        expect(saved.saved.removed).toEqual(['assets/left-over.png']);

        // And the record says where the copy went, relative to the root.
        const collected = saved.saved.record.assets.find(
            (asset) => asset.hash === outside.hash,
        );
        expect(collected?.path?.startsWith('assets/')).toBe(true);
        expect(
            await readFile(join(root, collected?.path ?? ''), 'utf8').catch(
                () => 'missing',
            ),
        ).not.toBe('missing');
    });

    test('says which image the server would not take, and why', async () => {
        const { file } = await projectFolder();
        const opened = await source.open(file);
        if (!opened.ok) throw new Error('open failed');

        const upload = await pending();
        const lying: PendingUpload = {
            ...upload,
            image: {
                ...upload.image,
                asset: { ...upload.image.asset, hash: '0'.repeat(64) },
            },
        };

        const refused = await source.upload(opened.project.token, lying);

        expect(refused).toMatchObject({ ok: false, code: 'HASH_MISMATCH' });
        // Named, because a batch of one has to be as diagnosable as a batch of forty.
        expect(refused.ok === false && refused.message).toContain(
            upload.image.asset.name,
        );
    });

    test('asks for a project that was never opened', async () => {
        const upload = await pending();

        const refused = await source.upload('not-a-token', upload);

        expect(refused).toMatchObject({ ok: false, code: 'PROJECT_NOT_OPEN' });
    });

    test('a token given back with a beacon is no longer good for anything', async () => {
        const { file } = await projectFolder();
        const opened = await source.open(file);
        if (!opened.ok) throw new Error('open failed');

        // The beacon is fire-and-forget and its answer cannot be read, so the stub performs the
        // request and the test waits for it. The body's type is left to the `Blob` rather than set
        // here: a form body would be a CORS "simple request", and the server takes JSON only.
        let beacon: Promise<unknown> | undefined;
        const urls: string[] = [];
        vi.stubGlobal('navigator', {
            sendBeacon: (url: string, body: Blob) => {
                urls.push(url);
                beacon = server.handle(
                    new Request(new URL(url, 'http://atlas.test'), {
                        method: 'POST',
                        body,
                    }),
                );
                return true;
            },
        });

        source.close(opened.project.token);
        await beacon;

        expect(urls).toEqual([`${API_PREFIX}/project/close`]);
        expect(
            await source.save(opened.project.token, opened.project.record, {
                savedAt: '',
            }),
        ).toMatchObject({ ok: false, code: 'PROJECT_NOT_OPEN' });
    });

    test('a backend that is not running says so, rather than looking like a refusal', async () => {
        // A real dead port and the real `fetch`, because a fetcher that throws is not the same test:
        // Eden wraps that in an error with a status of its own, which reads as a refusal. This is the
        // case a user hits when the server is not up, so it is worth measuring rather than assuming.
        const offline = projectSourceOn(
            treaty<App>('http://127.0.0.1:9/api/atlas'),
        );

        const refused = await offline.open('/nowhere');

        // 503 rather than a thrown error, which is what made `try`/`catch` around the call useless:
        // measured here, and it decided how the layer tells "no answer" from a refusal.
        expect(refused).toMatchObject({ ok: false, code: 'UNREACHABLE' });
    });
});

describe('the deadline and the stop', () => {
    test('a call that was stopped says so, rather than blaming the backend', async () => {
        const budget = deadline(1_000);
        budget.stop();

        try {
            // The server answers in this lane — the fetcher is in process — and the answer is still
            // not wanted: a call the user stopped is stopped.
            const refused = await source.open('/nowhere', budget.signal);

            expect(refused).toMatchObject({ ok: false, code: 'ABORTED' });
        } finally {
            budget.release();
        }
    });

    test('an abort is not read as a dead backend, even at the end of a real socket', async () => {
        // The only place this can be settled. A custom fetcher never sees the signal — Eden applies
        // a call's options to its own fetch, not to one handed to it — so this uses a real server and
        // the real transport, and asserts the one thing the layer promises: a call that was stopped
        // says it was stopped.
        const stalled = Bun.serve({
            port: 0,
            fetch: async () => {
                await Bun.sleep(5_000);
                return new Response('late');
            },
        });

        try {
            const slow = projectSourceOn(
                treaty<App>(
                    `http://localhost:${stalled.port}${API_PREFIX}`,
                ) as unknown as Parameters<typeof projectSourceOn>[0],
            );

            const budget = deadline(30);
            try {
                expect(await slow.open('/nowhere', budget.signal)).toMatchObject({
                    ok: false,
                    code: 'ABORTED',
                });
                expect(budget.ended()).toBe('timed-out');
            } finally {
                budget.release();
            }
        } finally {
            await stalled.stop(true);
        }
    });
});
