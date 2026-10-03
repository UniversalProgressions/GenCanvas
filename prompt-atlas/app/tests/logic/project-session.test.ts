import { describe, expect, test } from 'vitest';
import {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    type AtlasImage,
    type AtlasProjectRecord,
} from 'prompt-atlas-shared';
import { projectSession } from '../../src/lib/project-session.svelte';
import type {
    CollectedAsset,
    OpenedProject,
    PendingUpload,
    ProjectFailure,
    ProjectSaveRequest,
    ProjectSource,
} from '../../src/lib/project-source';

/**
 * One tab's project, against a source that answers without a server.
 *
 * The injection `ProjectSource` exists for is what makes this possible, and it is why the session is a
 * module of its own: none of the behaviour worth testing here — the order of uploads and the write,
 * one refused image not costing the other ninety-nine, which of the two ways a call can end — is
 * visible through a rendered component.
 *
 * Budgets are injected as milliseconds for the same reason. A deadline of 110 seconds is a fact about
 * production and an untestable one; the code path behind it is the same at ten.
 */
const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

function record(
    overrides: Partial<AtlasProjectRecord> = {},
): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root: '/proj',
        name: 'proj',
        savedAt: '2026-10-02T09:00:00.000Z',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

function opened(overrides: Partial<OpenedProject> = {}): OpenedProject {
    return {
        token: 'token-1',
        record: record(),
        images: [],
        files: [],
        alreadyOpen: false,
        ...overrides,
    };
}

function image(hash: string): AtlasImage {
    return {
        id: `img-${hash.slice(0, 2)}`,
        asset: { hash, name: `${hash.slice(0, 2)}.png`, size: 12 },
        metadata: { status: 'parsed', container: 'png' },
    };
}

function pending(hash: string): PendingUpload {
    return {
        image: image(hash),
        file: new File([new Uint8Array([1])], `${hash.slice(0, 2)}.png`, {
            type: 'image/png',
        }),
    };
}

/** Answers only once the call is aborted — the shape a stalled call has. */
async function stall(signal?: AbortSignal): Promise<void> {
    await new Promise<void>((resolve) => {
        if (signal === undefined) return;
        signal.addEventListener('abort', () => resolve());
    });
}

interface Fake extends ProjectSource {
    calls: string[];
    /** Every save request as it was made, which is where the baseline and the flag are decided. */
    requests: ProjectSaveRequest[];
}

type UploadResult = { ok: true; path: string; mtime: number } | ProjectFailure;

function fake(options: {
    open?: (path: string, signal?: AbortSignal) => Promise<
        { ok: true; project: OpenedProject } | ProjectFailure
    >;
    /** A promise rather than an answer, so a test can hold one call open and look at the session. */
    upload?: (hash: string) => UploadResult | Promise<UploadResult>;
    /** What the server says it copied into the folder, and which paths it deleted. */
    collected?: CollectedAsset[];
    removed?: string[];
} = {}): Fake {
    const calls: string[] = [];
    const requests: ProjectSaveRequest[] = [];

    return {
        calls,
        requests,
        async open(path, signal) {
            calls.push(`open ${path}`);
            if (options.open) return options.open(path, signal);
            return { ok: true, project: opened() };
        },
        async upload(token, upload) {
            calls.push(`upload ${upload.image.asset.name}`);
            if (options.upload) return options.upload(upload.image.asset.hash);
            return { ok: true, path: `assets/${upload.image.asset.name}`, mtime: 7 };
        },
        async save(token, next, request) {
            calls.push('save');
            requests.push(request);
            return {
                ok: true,
                saved: {
                    record: { ...next, savedAt: 'later' },
                    collected: options.collected ?? [],
                    removed: options.removed ?? [],
                },
            };
        },
        close(token) {
            calls.push(`close ${token}`);
        },
    };
}

const STEADY = { open: 1_000, upload: 1_000, save: 1_000 };

describe('the project session', () => {
    test('opening remembers the project and answers with a graph to place', async () => {
        const source = fake({
            open: async () => ({
                ok: true,
                project: opened({
                    record: record({
                        assets: [
                            { hash: HASH, name: 'a.png', size: 12, path: 'assets/a.png' },
                        ],
                        nodes: [{ id: 'n_1', x: 5, y: 6, images: [HASH] }],
                    }),
                    images: [{ hash: HASH, state: 'unchanged' }],
                }),
            }),
        });
        const session = projectSession(source, STEADY);

        const graph = await session.open('/proj/proj.atlas.json');

        expect(session.project?.token).toBe('token-1');
        expect(session.notice).toBeUndefined();
        // Nothing is running any more, and the timer behind it is not still counting.
        expect(session.busy).toBeUndefined();
        expect(graph?.nodes).toHaveLength(1);
        expect(graph?.nodes[0]?.position).toEqual({ x: 5, y: 6 });
        expect(graph?.edges).toEqual([]);
        // Where to look is part of what a project remembers, so it comes back with the graph.
        expect(graph?.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    });

    test('an open that is refused says why, and opens nothing', async () => {
        const source = fake({
            open: async () => ({
                ok: false,
                code: 'NOT_A_PROJECT',
                message: 'format is undefined',
            }),
        });
        const session = projectSession(source, STEADY);

        expect(await session.open('/elsewhere/notes.json')).toBeUndefined();

        expect(session.project).toBeUndefined();
        expect(session.notice).toEqual({
            key: 'project.error.notAProject',
            detail: 'format is undefined',
        });
    });

    test('saving uploads what has no home first, then writes once', async () => {
        const source = fake();
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        const draft = record({
            nodes: [{ id: 'n_1', x: 0, y: 0, images: [HASH, OTHER] }],
        });

        expect(await session.save(draft, [pending(HASH), pending(OTHER)])).toBe(true);

        // Order matters: the record names where each image landed, so the writes come first.
        expect(source.calls).toEqual([
            'open /proj',
            'upload aa.png',
            'upload bb.png',
            'save',
        ]);
        // And the baseline is what the server wrote, not what was sent to it.
        expect(session.project?.record.savedAt).toBe('later');
    });

    test('a save says what it is doing, and how far it has got', async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        const source = fake({
            upload: async () => {
                await held;
                return { ok: true, path: 'assets/aa.png', mtime: 7 };
            },
        });
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        const saving = session.save(record(), [pending(HASH), pending(OTHER)]);

        // Two uploads, and the write itself counted as the last one: the bar has to reach the end
        // it promises, and a total that forgot the write would sit at 39/40 through the long part.
        expect(session.busy).toEqual({ kind: 'save', done: 0, total: 3 });

        release();
        expect(await saving).toBe(true);
        expect(session.busy).toBeUndefined();
    });

    test('one image the server will not take does not take the save with it', async () => {
        const source = fake({
            upload: (hash) =>
                hash === OTHER
                    ? {
                          ok: false,
                          code: 'HASH_MISMATCH',
                          message: 'bb.png: HASH_MISMATCH',
                      }
                    : { ok: true, path: 'assets/aa.png', mtime: 7 },
        });
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        expect(await session.save(record(), [pending(HASH), pending(OTHER)])).toBe(true);

        expect(source.calls).toContain('save');
        expect(session.refused).toEqual([
            { name: 'bb.png', code: 'HASH_MISMATCH' },
        ]);
        // The one that landed is in the record; the one that did not is not pretending to be.
        const written = session.project?.record.assets ?? [];
        expect(written.map((asset) => asset.path)).toEqual(['assets/aa.png']);
    });

    test('stopping a call says it was stopped, not that the backend is missing', async () => {
        const source = fake({
            open: async (_path, signal) => {
                await stall(signal);
                return { ok: false, code: 'ABORTED', message: 'stopped' };
            },
        });
        const session = projectSession(source, STEADY);

        const opening = session.open('/slow');
        session.stop();

        expect(await opening).toBeUndefined();
        expect(session.notice).toEqual({ key: 'project.notice.stopped' });
    });

    test('a budget running out is a different sentence from being stopped', async () => {
        const source = fake({
            open: async (_path, signal) => {
                await stall(signal);
                return { ok: false, code: 'ABORTED', message: 'stopped' };
            },
        });
        const session = projectSession(source, { ...STEADY, open: 10 });

        expect(await session.open('/slow')).toBeUndefined();

        // Nobody asked for this one, and the notice has to say so.
        expect(session.notice).toEqual({ key: 'project.notice.timedOut' });
    });

    test('a second operation is declined while one is running', async () => {
        const source = fake({
            open: async (_path, signal) => {
                await stall(signal);
                return { ok: false, code: 'ABORTED', message: 'stopped' };
            },
        });
        const session = projectSession(source, STEADY);

        const first = session.open('/slow');
        const second = await session.open('/other');

        expect(second).toBeUndefined();
        // Declined, not queued: the second call never reached the source at all.
        expect(source.calls).toEqual(['open /slow']);

        session.stop();
        await first;
    });

    test('a save writes over a changed file only when it is told to', async () => {
        const source = fake();
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        await session.save(record(), []);
        await session.save(record(), [], { force: true });

        expect(source.requests.map((request) => request.force)).toEqual([
            undefined,
            true,
        ]);
        // The baseline is the version this tab read, either way: forcing says "write over whatever
        // is there", not "this is what is there".
        expect(source.requests.map((request) => request.savedAt)).toEqual([
            '2026-10-02T09:00:00.000Z',
            'later',
        ]);
    });

    test('a save carries what the panel asked for', async () => {
        const source = fake();
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        await session.save(record(), [], {
            collect: true,
            removeAssets: ['assets/left-over.png'],
        });
        await session.save(record(), []);

        // The list is the exact paths the panel showed, and the flag is the toggle beside them —
        // neither is inferred on this side, which is why both are simply passed on.
        expect(source.requests[0]?.collect).toBe(true);
        expect(source.requests[0]?.removeAssets).toEqual([
            'assets/left-over.png',
        ]);
        expect(source.requests[1]?.collect).toBeUndefined();
        expect(source.requests[1]?.removeAssets).toBeUndefined();
    });

    test('the listing learns what a save wrote, and forgets what it deleted', async () => {
        const source = fake({
            open: async () => ({
                ok: true,
                project: opened({
                    files: [{ path: 'assets/old.png', size: 3, mtime: 1 }],
                }),
            }),
            removed: ['assets/old.png'],
        });
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        await session.save(record(), [pending(HASH)]);

        // Both halves matter, and each is a bug on its own: without the deletion the panel keeps
        // offering a file that is gone, and without the upload it offers the file the save just
        // wrote — and calls the record's own new path missing from the folder.
        expect(session.project?.files).toEqual([
            { path: 'assets/aa.png', size: 1, mtime: 7 },
        ]);
    });

    test('a collected file joins the listing under the name the record gave it', async () => {
        const source = fake({
            collected: [
                {
                    hash: HASH,
                    from: '/renders/a.png',
                    path: 'assets/a-aaaaaaaa.png',
                },
            ],
        });
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        await session.save(
            record({
                assets: [
                    {
                        hash: HASH,
                        name: 'a.png',
                        size: 12,
                        path: '/renders/a.png',
                        mtime: 5,
                    },
                ],
            }),
            [],
        );

        // The size and the time come from the record, which is where they already were: the bytes
        // were copied, not changed, so there is nothing to stat and nothing to guess.
        expect(session.project?.files).toEqual([
            { path: 'assets/a-aaaaaaaa.png', size: 12, mtime: 5 },
        ]);
    });

    test('opening again gives the token it was holding back', async () => {
        const source = fake();
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        await session.open('/proj');

        // A reload, or the same folder named another way: either way this tab is no longer
        // addressing the first session, and a token nobody will use again is one that turns into a
        // warning about a tab that does not exist. What it is *not* is another tab's token.
        expect(source.calls).toEqual([
            'open /proj',
            'open /proj',
            'close token-1',
        ]);
        expect(session.project?.path).toBe('/proj');
    });

    test('a reload that fails leaves the tab holding what it had', async () => {
        let first = true;
        const source = fake({
            open: async () => {
                if (first) {
                    first = false;
                    return { ok: true, project: opened() };
                }
                return {
                    ok: false,
                    code: 'MALFORMED',
                    message: 'nodes[0].images[2]',
                };
            },
        });
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        expect(await session.open('/proj')).toBeUndefined();

        // Nothing succeeded, so nothing was given back, and the tab still has a project it can
        // save: the ordering — open, *then* close — is what buys that.
        expect(source.calls).toEqual(['open /proj', 'open /proj']);
        expect(session.project?.token).toBe('token-1');
        expect(session.notice).toEqual({
            key: 'project.error.malformed',
            detail: 'nodes[0].images[2]',
        });
    });

    test('giving the token back is what the way out does', async () => {
        const source = fake();
        const session = projectSession(source, STEADY);
        await session.open('/proj');

        session.release();

        expect(source.calls).toEqual(['open /proj', 'close token-1']);
        expect(session.project).toBeUndefined();
    });
});
