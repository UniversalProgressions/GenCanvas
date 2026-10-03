import { describe, expect, test } from 'vitest';
import {
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    hashBytes,
    type AtlasProjectRecord,
} from 'prompt-atlas-shared';
import {
    locateIn,
    openProject,
    saveProject,
    type OpenResult,
} from '../../src/lib/fsa/project';
import { fakeFs, type FakeFs } from '../fake-fs';

/**
 * The project as a folder — which is everything the server's `open.ts` and `save.ts` did, with the
 * filesystem replaced by something that can be made to lie.
 *
 * The rules under test are the ones `local-files.md` §3 says survive the transport: the three refusals,
 * the version rule, the hash that verifies a file by being recomputed, the bound that keeps deletion
 * inside `assets/`. What is new here is the two things a browser has to say for itself — a path in a
 * record is *walked*, so it can be refused, and a permission is asked for at the door.
 */

/** The folder `fakeFs` hands out is called `picked`, so the file named after it is this. */
const FILE = `picked${PROJECT_SUFFIX}`;

function encode(text: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}

function record(overrides: Partial<AtlasProjectRecord> = {}): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        // Deliberately not the folder's name: nothing resolves against `root` any more, and a save
        // must replace it rather than trust it (§4).
        root: '/somewhere/else',
        name: 'picked',
        savedAt: '2026-10-02T09:00:00.000Z',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

function put(fake: FakeFs, value: unknown): void {
    fake.picked.put(FILE, `${JSON.stringify(value, null, 2)}\n`);
}

function opened(result: OpenResult) {
    if (!result.ok) throw new Error(`refused: ${result.code} — ${result.message}`);
    return result.opened;
}

/** An asset in the record, pointing at bytes the fake holds. */
async function linked(
    fake: FakeFs,
    name: string,
    text: string,
): Promise<AtlasProjectRecord['assets'][number]> {
    fake.picked.put(`assets/${name}`, text);
    return {
        hash: await hashBytes(encode(text)),
        name,
        size: text.length,
        path: `assets/${name}`,
        mtime: 1,
    };
}

describe('which file in the folder is the project', () => {
    test('the one named after the folder, when it is there', () => {
        expect(locateIn([FILE, 'other.atlas.json'], 'picked')).toEqual({
            ok: true,
            file: FILE,
        });
    });

    test('the only candidate, when it is not named after the folder', () => {
        expect(locateIn(['notes.md', 'sdxl.atlas.json'], 'picked')).toEqual({
            ok: true,
            file: 'sdxl.atlas.json',
        });
    });

    test('none at all is a new project, not a failure', () => {
        expect(locateIn(['assets'], 'picked')).toEqual({ ok: true, file: FILE });
    });

    test('several, none named after the folder, is a refusal rather than a guess', () => {
        const found = locateIn(['a.atlas.json', 'b.atlas.json'], 'picked');

        expect(found.ok).toBe(false);
        if (!found.ok) expect(found.code).toBe('NOT_A_PROJECT');
    });
});

describe('opening', () => {
    test('a folder with no project file is a new one, named after the folder', async () => {
        const fake = fakeFs();

        const open = opened(await openProject(fake.picked));

        expect(open.existing).toBe(false);
        expect(open.file).toBe(FILE);
        expect(open.record.format).toBe(PROJECT_FORMAT);
        expect(open.record.version).toBe(PROJECT_VERSION);
        expect(open.record.root).toBe('picked');
        expect(open.record.name).toBe('picked');
        // Empty on purpose: it is what says "never saved", and the save is what puts a time there.
        expect(open.record.savedAt).toBe('');
        expect(open.stamp).toBe(0);
    });

    test('a file that was found is read, and the folder gets to say where it is', async () => {
        const fake = fakeFs();
        put(fake, record());

        const open = opened(await openProject(fake.picked));

        expect(open.existing).toBe(true);
        // Not `/somewhere/else`, which is what the file says.
        expect(open.record.root).toBe('picked');
        expect(open.stamp).toBeGreaterThan(0);
    });

    test('an asset is unchanged when the bytes still hash to what the record said', async () => {
        const fake = fakeFs();
        const asset = await linked(fake, 'render-0001.png', 'the same bytes');
        put(fake, record({ assets: [asset] }));

        const open = opened(await openProject(fake.picked));

        // Matched rather than compared whole: an opened asset also carries the file itself, which is
        // what an `<img>` gets pointed at, and that is not what this test is about.
        expect(open.images[0]).toMatchObject({ hash: asset.hash, state: 'unchanged' });
        expect(open.images[0]?.digest?.hash).toBe(asset.hash);
    });

    test('an asset whose bytes changed is reported as changed, under its own new hash', async () => {
        const fake = fakeFs();
        const asset = await linked(fake, 'render-0001.png', 'before');
        put(fake, record({ assets: [asset] }));
        // Somebody replaced the file. The record still names the old hash, and that is the point:
        // parameters are never stored, so this is noticed by reading the bytes, not by trusting them.
        fake.picked.put('assets/render-0001.png', 'after');

        const open = opened(await openProject(fake.picked));
        const [report] = open.images;

        expect(report?.state).toBe('changed');
        expect(report?.digest?.hash).not.toBe(asset.hash);
    });

    test('an asset with an absolute path is missing, and says why', async () => {
        const fake = fakeFs();
        put(
            fake,
            record({
                assets: [
                    {
                        hash: 'a'.repeat(64),
                        name: 'render-0002.png',
                        size: 1,
                        // What a directory import left behind before this: a link, which FSA cannot
                        // reach (§5.3). It reads as missing, with a note, and not as a crash.
                        path: '/home/someone/renders/render-0002.png',
                    },
                ],
            }),
        );

        const open = opened(await openProject(fake.picked));

        expect(open.images[0]?.state).toBe('missing');
        expect(open.images[0]?.note).toContain('render-0002.png');
        expect(open.images[0]?.digest).toBeUndefined();
    });

    test('a path that would leave the folder is refused rather than walked', async () => {
        const fake = fakeFs();
        fake.picked.put('assets/render-0003.png', 'inside');
        put(
            fake,
            record({
                assets: [
                    { hash: 'b'.repeat(64), name: 'x.png', size: 1, path: '../render-0003.png' },
                ],
            }),
        );

        const open = opened(await openProject(fake.picked));

        expect(open.images[0]?.state).toBe('missing');
    });

    test('the listing reports every file in assets/, and reads none of them', async () => {
        const fake = fakeFs();
        const asset = await linked(fake, 'named.png', 'the one the record names');
        for (let index = 0; index < 4; index += 1) {
            fake.picked.put(`assets/orphan-${index}.png`, 'nobody names this one');
        }
        put(fake, record({ assets: [asset] }));

        const open = opened(await openProject(fake.picked));

        expect(open.files.map((file) => file.path)).toEqual([
            'assets/named.png',
            'assets/orphan-0.png',
            'assets/orphan-1.png',
            'assets/orphan-2.png',
            'assets/orphan-3.png',
        ]);
        // One read, and it is the project file. One blob, and it is the one asset the record names —
        // as a *claim*, so the bytes are not pulled until something shows the picture. The four
        // orphans cost one `info()` each and nothing more, which is what `info()` exists for: the
        // housekeeping panel can ask its four questions about three hundred pictures without
        // decoding any of them.
        expect(fake.reads()).toBe(1);
        expect(fake.blobs()).toBe(1);
    });

    test('a half-finished save from last time is found by shape', async () => {
        const fake = fakeFs();
        put(fake, record());
        fake.picked.put(`${FILE}.9f2c1a4b.tmp`, '{ "format": ');

        const open = opened(await openProject(fake.picked));

        expect(open.leftovers).toEqual([`${FILE}.9f2c1a4b.tmp`]);
    });

    test('a folder the browser will not let this page write in is refused, not opened', async () => {
        const fake = fakeFs();
        put(fake, record());
        fake.setPermission('denied');

        const result = await openProject(fake.picked);

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('NOT_ALLOWED');
    });

    test('a file that is not a project is refused with a reason', async () => {
        const fake = fakeFs();
        fake.picked.put(FILE, '{ "format": "something-else" }');

        const result = await openProject(fake.picked);

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('NOT_A_PROJECT');
    });
});

describe('saving', () => {
    test('the record lands, with the folder deciding where it is and a fresh timestamp', async () => {
        const fake = fakeFs();
        const open = opened(await openProject(fake.picked));

        const saved = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
        });

        expect(saved.ok).toBe(true);
        if (!saved.ok) return;

        expect(saved.atomic).toBe(false);
        expect(saved.record.root).toBe('picked');
        expect(saved.record.savedAt).not.toBe('');
        expect(JSON.parse(fake.picked.text(FILE) ?? '{}')).toEqual(saved.record);
    });

    test('the atomic path is taken where the browser has `move()`', async () => {
        const fake = fakeFs({ move: true });
        const open = opened(await openProject(fake.picked));

        const saved = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
        });

        expect(saved.ok).toBe(true);
        if (saved.ok) expect(saved.atomic).toBe(true);
        expect(fake.renames()).toBe(1);
        // Nothing left over: the temporary became the target rather than sitting beside it.
        expect(fake.picked.names()).toEqual([FILE]);
    });

    test('a removal list that leaves assets/ is refused before anything is written', async () => {
        const fake = fakeFs();
        const open = opened(await openProject(fake.picked));
        fake.picked.put('notes.md', 'not mine to delete');

        const saved = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
            removeAssets: ['notes.md'],
        });

        expect(saved.ok).toBe(false);
        if (!saved.ok) expect(saved.code).toBe('PATH_OUTSIDE_ROOT');
        expect(fake.picked.has(FILE)).toBe(false);
        expect(fake.picked.has('notes.md')).toBe(true);
    });

    test('deletes what was there, and never a file the record it just wrote still names', async () => {
        const fake = fakeFs();
        const asset = await linked(fake, 'kept.png', 'the record names this');
        put(fake, record({ assets: [asset] }));
        const open = opened(await openProject(fake.picked));
        fake.picked.put('assets/orphan.png', 'nobody names this');

        const saved = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
            removeAssets: ['assets/orphan.png', 'assets/kept.png', 'assets/gone.png'],
        });

        expect(saved.ok).toBe(true);
        if (!saved.ok) return;

        // The orphan went; the file the record still names did not, because a path in both the list
        // and the record means the panel and the record disagree, and deleting a live asset is the one
        // mistake here that cannot be undone. A path that was never there is not a deletion to report.
        expect(saved.removed).toEqual(['assets/orphan.png']);
        expect(fake.picked.has('assets/kept.png')).toBe(true);
        expect(fake.picked.has('assets/orphan.png')).toBe(false);
    });

    test('a file that changed on disk is refused, and written over when the user says so', async () => {
        const fake = fakeFs();
        put(fake, record());
        const open = opened(await openProject(fake.picked));

        // Another tab, or an editor, or a sync client. §5.4: `lastModified` is the only thing left
        // that can notice, now that there is no session registry to compare against.
        fake.touch(FILE);

        const refused = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
        });
        expect(refused.ok).toBe(false);
        if (!refused.ok) expect(refused.code).toBe('PROJECT_CHANGED_ON_DISK');

        const forced = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
            force: true,
        });
        expect(forced.ok).toBe(true);
    });

    test('a document that does not read back is not published, and the temporary is findable', async () => {
        const fake = fakeFs();
        put(fake, record());
        const open = opened(await openProject(fake.picked));
        const before = fake.picked.text(FILE);

        // A store that says yes and keeps less: the failure no `try`/`catch` can see, and the reason
        // the save reads the temporary back before anything is renamed into place (§5.1).
        fake.truncateWrites(30);

        const saved = await saveProject(fake.picked, FILE, {
            record: open.record,
            stamp: open.stamp,
        });

        expect(saved.ok).toBe(false);
        if (saved.ok) return;

        expect(saved.code).toBe('NOT_VERIFIED');
        expect(fake.picked.text(FILE)).toBe(before);
        expect(saved.leftover).toBeDefined();
        // And the next open will offer it, because it is found by shape rather than by a fixed name.
        const reopened = opened(await openProject(fake.picked));
        expect(reopened.leftovers).toEqual([saved.leftover]);
    });
});
