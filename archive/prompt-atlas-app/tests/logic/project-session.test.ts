import { describe, expect, test } from 'vitest';
import {
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    hashBytes,
    type AtlasImage,
    type AtlasProjectRecord,
} from '../../src/domain';
import type { PendingUpload } from '../../src/lib/project';
import { projectSession } from '../../src/lib/project-session.svelte';
import { fakeFs, type FakeFs } from '../fake-fs';

/**
 * One tab's project, against a folder that answers without a disk.
 *
 * The seam moved down to `Fsa`, so what this drives is a session over `tests/fake-fs.ts` rather than
 * the old `ProjectSource` with its tokens. Everything worth testing here is the same as it was, and
 * none of it is visible through a rendered component: the order of the writes, one refused image not
 * costing the other ninety-nine, what a save keeps as its next baseline, and which of the two ways a
 * call can end. Budgets are injected as milliseconds for the same reason as before — a deadline of
 * 110 seconds is a fact about production and an untestable one.
 */

const FILE = `picked${PROJECT_SUFFIX}`;

function encode(text: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}

function record(overrides: Partial<AtlasProjectRecord> = {}): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root: 'picked',
        name: 'picked',
        savedAt: '2026-10-02T09:00:00.000Z',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

/**
 * An image as the canvas would hand one over: bytes in this tab, no home on disk yet.
 *
 * The hash is computed from the bytes rather than made up, because that is what the writer checks:
 * the identity in the record was computed on this side, and the only thing that makes the two agree
 * is reading the same bytes twice. A fixture with a decorative hash would be refused, correctly.
 */
async function upload(name: string, text: string): Promise<PendingUpload> {
    const bytes = encode(text);
    const image: AtlasImage = {
        id: `img_${name}`,
        asset: {
            hash: await hashBytes(bytes),
            name,
            size: bytes.byteLength,
        },
        metadata: { status: 'no-metadata', container: 'png' },
        params: undefined,
        seed: undefined,
    };

    return { image, file: new File([bytes], name) };
}

function session(fake: FakeFs) {
    return projectSession(fake.fs, { open: 5_000, save: 5_000 });
}

describe('opening', () => {
    test('a folder with no project file is a new project, and the graph is empty', async () => {
        const fake = fakeFs();
        const projects = session(fake);

        const graph = await projects.open(fake.picked);

        expect(graph).toEqual({ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
        expect(projects.project?.existing).toBe(false);
        expect(projects.project?.name).toBe('picked');
        expect(projects.project?.file).toBe(FILE);
    });

    test('a refusal is a notice, and no project is left open', async () => {
        const fake = fakeFs();
        fake.picked.put(FILE, '{ "format": "something-else" }');
        const projects = session(fake);

        const graph = await projects.open(fake.picked);

        expect(graph).toBeUndefined();
        expect(projects.project).toBeUndefined();
        expect(projects.notice?.key).toBe('project.error.notAProject');
    });

    test('the folder is remembered when the open works, and the list comes back', async () => {
        const fake = fakeFs();
        const projects = session(fake);

        await projects.open(fake.picked);
        // The session loads the list once at construction and again after a successful open, so this
        // is a `tick` away rather than synchronous.
        await Promise.resolve();

        expect(projects.recent.map((item) => item.name)).toEqual(['picked']);

        await projects.forget('picked');
        expect(projects.recent).toEqual([]);
    });
});

describe('saving', () => {
    test('the images go in first, then the record that names them', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        const saved = await projects.save(record(), [
            await upload('render-0001.png', 'some bytes'),
        ]);

        expect(saved).toBe(true);
        const written = JSON.parse(fake.picked.text(FILE) ?? '{}') as AtlasProjectRecord;
        expect(written.assets).toHaveLength(1);
        // The name on disk is the stored name, and the path is where the record says it is.
        expect(written.assets[0]?.path).toMatch(/^assets\/render-0001-[0-9a-f]{8}\.png$/);
        expect(fake.picked.has(written.assets[0]?.path ?? '')).toBe(true);
        // And the listing the panel reads is brought forward, so it does not offer to delete the file
        // this save just wrote.
        expect(projects.project?.files.map((file) => file.path)).toEqual([
            written.assets[0]?.path,
        ]);
    });

    test('one image that will not go in does not cost the other one its home', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        const good = await upload('render-0001.png', 'the good one');
        // A name that is not an image: refused before anything is written, and reported alone.
        const bad = await upload('notes.txt', 'not a picture');

        const saved = await projects.save(record(), [bad, good]);

        expect(saved).toBe(true);
        expect(projects.refused.map((refusal) => refusal.name)).toEqual(['notes.txt']);
        expect(projects.refused[0]?.code).toBe('NOT_AN_IMAGE');

        const written = JSON.parse(fake.picked.text(FILE) ?? '{}') as AtlasProjectRecord;
        expect(written.assets.map((asset) => asset.name)).toEqual(['render-0001.png']);
    });

    test('a grant that has lapsed is asked for at the click, and the save finishes', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        // The grant does not survive a session (§4), so a tab that comes back to a remembered folder
        // is a tab whose next save starts without one. What must not happen is what happened before
        // 2026-10-03: the work going image by image into a folder that refuses every write, each one
        // reported as a picture that could not be written, and the record written afterwards.
        fake.setPermission('prompt');

        const saved = await projects.save(record(), [
            await upload('render-0001.png', 'some bytes'),
            await upload('render-0002.png', 'some other bytes'),
        ]);

        expect(saved).toBe(true);
        expect(projects.refused).toEqual([]);
        // **One ask for the whole save.** Not an attribution of which of the two places asks — the
        // test below is about what the up-front ask buys — but a claim about the number of dialogs a
        // save of two pictures produces, which is invisible in the result: a prompt per picture ends
        // with the same folder written the same way.
        expect(fake.requests()).toBe(1);
        const written = JSON.parse(fake.picked.text(FILE) ?? '{}') as AtlasProjectRecord;
        expect(written.assets).toHaveLength(2);
        for (const asset of written.assets) {
            expect(fake.picked.has(asset.path ?? '')).toBe(true);
        }
    });

    test('a write refused for permission is asked about once, and written after that', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        // The refusal that arrives **after** the check: `permission()` still says `granted` and the
        // write throws anyway. This is the case the retry exists for, and the only one where asking
        // again is not the same question twice.
        fake.refuseWrites(1);

        expect(await projects.save(record())).toBe(true);
        expect(projects.notice).toBeUndefined();
        expect(fake.picked.has(FILE)).toBe(true);
    });

    test('a grant the user declines is one permission notice, and nothing is attempted', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        fake.setPermission('prompt');
        fake.refuseRequests();

        const saved = await projects.save(record(), [
            await upload('render-0001.png', 'some bytes'),
        ]);

        expect(saved).toBe(false);
        expect(projects.notice?.key).toBe('project.error.notAllowed');
        // Not one refusal per picture: the answer to "this tab may not write" is not ninety-nine
        // reports about ninety-nine pictures, and the folder is untouched — no asset, no temporary.
        expect(projects.refused).toEqual([]);
        expect(fake.picked.names()).toEqual([]);
    });

    test('a file that changed on disk is refused, and written over only when forced', async () => {
        const fake = fakeFs();
        // A project that has been saved before: a folder with no file in it has no baseline to
        // disagree with, which is why the conflict needs one to exist first.
        fake.picked.put(FILE, `${JSON.stringify(record(), null, 2)}\n`);
        const projects = session(fake);
        await projects.open(fake.picked);

        fake.touch(FILE);

        expect(await projects.save(record())).toBe(false);
        expect(projects.notice?.key).toBe('project.error.changedOnDisk');

        expect(await projects.save(record(), [], { force: true })).toBe(true);
    });

    test('a save that did not finish says so, and leaves the project file alone', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);
        // The store that says yes and keeps less: the failure no `try`/`catch` sees (§5.1).
        fake.truncateWrites(20);

        expect(await projects.save(record())).toBe(false);
        expect(projects.notice?.key).toBe('project.error.notVerified');
        expect(fake.picked.has(FILE)).toBe(false);
    });

    test('the next save compares against the file this one wrote', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        expect(await projects.save(record())).toBe(true);
        // The baseline has to move with the write. If it did not, this second save would compare
        // against the timestamp from *before* the first one and call its own work somebody else's.
        expect(await projects.save(record())).toBe(true);
        expect(projects.notice).toBeUndefined();
    });

    test('a stop lands between images, and leaves the record unwritten', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        const first = await upload('render-0001.png', 'the first');
        const second = await upload('render-0002.png', 'the second');

        // Hold the first image's write so the stop lands while it is in flight. Where the loop checks
        // is *between* images: inside one would leave a file half-written, and after the last one
        // there would be nothing left to stop.
        //
        // **The stop is signalled from inside the first image rather than fired at the call**
        // (2026-10-03): a save now asks for write permission before its loop, so a `stop()` issued the
        // instant `save()` returns lands in that check instead — and the save ends before it has
        // written anything, which is a different test than this one. The signal keeps the moment being
        // tested the same as it was.
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let started: () => void = () => {};
        const insideTheFirstImage = new Promise<void>((resolve) => {
            started = resolve;
        });
        const createFolder = fake.picked.createFolder.bind(fake.picked);
        fake.picked.createFolder = async (name) => {
            started();
            const inner = await createFolder(name);
            return {
                ...inner,
                async createFile(leaf: string) {
                    await held;
                    return inner.createFile(leaf);
                },
            };
        };

        const saving = projects.save(record(), [first, second]);
        await insideTheFirstImage;
        projects.stop();
        release();

        expect(await saving).toBe(false);
        expect(projects.notice?.key).toBe('project.notice.stopped');
        // Exactly one image went in, which is the thing the loop check decides: without it the save
        // would write every image and *then* be refused by the record's own check, and the count here
        // would be two. The one that did land stays where it is and nothing names it — a file nobody
        // refers to is the recoverable half of stopping a save.
        const assets = await fake.picked.folder('assets');
        expect((await assets?.files()) ?? []).toHaveLength(1);
        expect(fake.picked.has(FILE)).toBe(false);
    });
});

describe('the tab', () => {
    test('dismiss clears the notice', async () => {
        const fake = fakeFs();
        fake.setPermission('denied');
        const projects = session(fake);

        await projects.open(fake.picked);
        expect(projects.notice?.key).toBe('project.error.notAllowed');

        projects.dismiss();
        expect(projects.notice).toBeUndefined();
    });

    test('release lets the folder go, and keeps what was remembered', async () => {
        const fake = fakeFs();
        const projects = session(fake);
        await projects.open(fake.picked);

        projects.release();

        expect(projects.project).toBeUndefined();
        // The handle stays in the store: releasing a folder is not forgetting it (§4).
        expect((await fake.fs.recents()).map((item) => item.name)).toEqual(['picked']);
    });

    test('a second call while one is running is declined rather than queued', async () => {
        const fake = fakeFs();
        const projects = session(fake);

        const first = projects.open(fake.picked);
        const second = projects.open(fake.picked);

        expect(await first).toBeDefined();
        expect(await second).toBeUndefined();
    });
});
