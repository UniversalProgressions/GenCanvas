import { describe, expect, test } from 'vitest';
import {
    ASSETS_DIR,
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    hashBytes,
    type AtlasProjectRecord,
} from '../../src/domain';
import {
    locateIn,
    openProject,
    projectPresence,
    saveProject,
    writeAsset,
    type OpenResult,
} from '../../src/lib/fsa/project';
import type { FolderHandle } from '../../src/lib/fsa/surface';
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

describe('whether a folder already holds a project', () => {
    test('an empty folder does not, and says which file would be its own', async () => {
        const fake = fakeFs();

        expect(await projectPresence(fake.picked)).toEqual({
            ok: true,
            file: FILE,
            existing: false,
        });
    });

    test('a folder with a project file does, without reading it', async () => {
        const fake = fakeFs();
        // Deliberately not a document: this is a listing, and a record that will not parse is the
        // open's to report, with the field it dislikes named. A presence query that had to read the
        // file could not answer about one this tab is about to refuse.
        fake.picked.put(FILE, 'this is not a project document at all');

        expect(await projectPresence(fake.picked)).toEqual({
            ok: true,
            file: FILE,
            existing: true,
        });
    });

    test('several candidates and none named after the folder is the open to refuse', async () => {
        const fake = fakeFs();
        fake.picked.put('a.atlas.json', '{}');
        fake.picked.put('b.atlas.json', '{}');

        const presence = await projectPresence(fake.picked);

        // The same refusal the open gives, rather than a guess in either direction: "there is no
        // project here" would let the shell adopt a folder it cannot decide about.
        expect(presence.ok).toBe(false);
        if (!presence.ok) expect(presence.code).toBe('NOT_A_PROJECT');
    });

    test('a folder it cannot list answers nothing, rather than answering "empty"', async () => {
        const fake = fakeFs();
        // A folder that has moved, or one whose grant was revoked: the *listing* is what fails, and
        // this is the shape `openProject` reports as `FOLDER_GONE` too. The fake itself does not
        // refuse to list — `setPermission` guards the writes — so the folder is wrapped rather than
        // asked, which is also what makes the case exactly one line about failing.
        const gone: FolderHandle = {
            ...fake.picked,
            async files() {
                throw new DOMException('picked is not there', 'NotFoundError');
            },
        };

        const presence = await projectPresence(gone);

        // "I could not look" must not read as "there is nothing there": the shell would adopt the
        // canvas into a folder nobody has seen.
        expect(presence.ok).toBe(false);
        if (!presence.ok) expect(presence.code).toBe('FOLDER_GONE');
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

/**
 * The folder, with one file inside `assets/` that is there and cannot be read.
 *
 * §5.4's real shape of this: a `File` stops being readable when the bytes under it change, and a
 * read that throws has to arrive as "not this one" rather than as a failed open.
 */
function unreadable(fake: FakeFs, name: string): FolderHandle {
    return {
        ...fake.picked,
        async folder(part: string) {
            const inner = await fake.picked.folder(part);
            if (inner === undefined || part !== ASSETS_DIR) return inner;

            return {
                ...inner,
                async file(leaf: string) {
                    const handle = await inner.file(leaf);
                    if (handle === undefined || leaf !== name) return handle;

                    return {
                        ...handle,
                        blob: async () => {
                            throw new Error('the bytes changed under us');
                        },
                    };
                },
            };
        },
    };
}

/**
 * The write's own refusals, and the two ways an asset can be missing.
 *
 * These came across with the FSA layer rather than being written here: they are the half of the
 * server's `asset.ts` that was never about a route — the re-hash, the basename rule, and saying which
 * kind of absence a picture is. `local-files.md` §7 says they must move rather than vanish with the
 * file, and the route-shaped half (`GET /asset/<hash>`, the 404 and the 410) went with the server.
 */
describe('writing an image into the folder', () => {
    test('lands under a name carrying the hash, and the bytes are the ones claimed', async () => {
        const fake = fakeFs();
        const bytes = encode('the picture');
        const hash = await hashBytes(bytes);

        const written = await writeAsset(
            fake.picked,
            bytes,
            'render-0001.png',
            hash,
        );

        expect(written.ok).toBe(true);
        if (!written.ok) return;

        // `render-0001.png` and `71c480df…` → `assets/render-0001-71c480df.png`.
        expect(written.path).toBe(`assets/render-0001-${hash.slice(0, 8)}.png`);
        expect(written.size).toBe(bytes.byteLength);
        // The trip is the thing being tested: identity is the hash, and the bytes really went in.
        expect(fake.picked.text(written.path)).toBe('the picture');
    });

    test('refuses bytes that are not the asset they claim to be', async () => {
        const fake = fakeFs();

        const refused = await writeAsset(
            fake.picked,
            encode('the bytes'),
            'render-0001.png',
            '0'.repeat(64),
        );

        expect(refused).toEqual({ ok: false, code: 'HASH_MISMATCH' });
        // A refusal that leaves a file behind is not a refusal, so nothing was created — not even
        // the folder, which is made only once the bytes have been accepted.
        expect(await fake.picked.folder(ASSETS_DIR)).toBeUndefined();
    });

    test('a write refused for permission is asked about, and written after that', async () => {
        const fake = fakeFs();
        const bytes = encode('the picture');
        const hash = await hashBytes(bytes);
        // Refused once, while `permission()` still says `granted`: the refusal that arrives *after* the
        // check. Asking again is the only thing that can help there, and it is what the user asked for
        // on 2026-10-03 — the alternative was reporting a picture as unwritable when a prompt would
        // have saved it.
        fake.refuseWrites(1);

        const written = await writeAsset(
            fake.picked,
            bytes,
            'render-0001.png',
            hash,
        );

        expect(written.ok).toBe(true);
        if (!written.ok) return;
        // The whole trip, not just the flag: the bytes are where the retry put them.
        expect(fake.picked.text(written.path)).toBe('the picture');
    });

    test('a refusal that survives the second attempt is named as a permission refusal', async () => {
        const fake = fakeFs();
        const bytes = encode('the picture');
        // Two refusals and one retry: what comes back is a permission refusal — named as one, so the
        // report says which of the two things went wrong — rather than an endless ask.
        fake.refuseWrites(2);

        const written = await writeAsset(
            fake.picked,
            bytes,
            'render-0001.png',
            await hashBytes(bytes),
        );

        expect(written).toEqual({ ok: false, code: 'NOT_ALLOWED' });
    });

    test('cannot be talked out of the folder by its name', async () => {
        const fake = fakeFs();
        const bytes = encode('the picture');
        const hash = await hashBytes(bytes);

        const written = await writeAsset(
            fake.picked,
            bytes,
            '../../escape.png',
            hash,
        );

        expect(written.ok).toBe(true);
        if (!written.ok) return;

        // The name on disk is built from the basename and the hash, so a name that tried to walk
        // out is not a name at all — and the proof is where the file is.
        expect(written.path.startsWith(`${ASSETS_DIR}/`)).toBe(true);
        expect(written.path).not.toContain('..');
        const assets = await fake.picked.folder(ASSETS_DIR);
        expect((await assets?.files()) ?? []).toEqual([
            `escape-${hash.slice(0, 8)}.png`,
        ]);
    });

    test('does not write an asset it has already written', async () => {
        const fake = fakeFs();
        const bytes = encode('the picture');
        const hash = await hashBytes(bytes);

        const first = await writeAsset(
            fake.picked,
            bytes,
            'render-0001.png',
            hash,
        );
        if (!first.ok) throw new Error('the first write should have succeeded');

        // Leave a mark: a second write would put the bytes back and take the mark with it. This is a
        // save retried after a failure it has no record of, and the name it would write under is the
        // same string both times.
        fake.picked.put(first.path, 'junk');

        const second = await writeAsset(
            fake.picked,
            bytes,
            'render-0001.png',
            hash,
        );
        if (!second.ok) throw new Error('the second write should have succeeded');

        expect(second.path).toBe(first.path);
        expect(fake.picked.text(first.path)).toBe('junk');
    });

    test('refuses a name that is not an image, before it hashes anything', async () => {
        const fake = fakeFs();

        // A hash that matches nothing, with a name that is not an image: the name is refused first,
        // which is the order the two checks have to run in — a file that is not a picture is not a
        // corrupted picture.
        expect(
            await writeAsset(
                fake.picked,
                encode('notes'),
                'notes.txt',
                '0'.repeat(64),
            ),
        ).toEqual({ ok: false, code: 'NOT_AN_IMAGE' });
        expect(await fake.picked.folder(ASSETS_DIR)).toBeUndefined();
    });
});

describe('an asset the folder cannot hand over', () => {
    test('a record with no path for it is missing, and says so', async () => {
        const fake = fakeFs();
        put(
            fake,
            record({
                assets: [{ hash: 'b'.repeat(64), name: 'dropped.png', size: 1 }],
            }),
        );

        const open = opened(await openProject(fake.picked));

        // No path means no home on disk — an image that was dropped and never written — and that is
        // not the same absence as a file that has gone, which is why each has its own note.
        expect(open.images[0]).toMatchObject({ hash: 'b'.repeat(64), state: 'missing' });
        expect(open.images[0]?.note).toMatch(/path/);
        expect(open.images[0]?.file).toBeUndefined();
    });

    test('a file the folder does not have is missing, and names the path', async () => {
        const fake = fakeFs();
        put(
            fake,
            record({
                assets: [
                    {
                        hash: 'c'.repeat(64),
                        name: 'gone.png',
                        size: 1,
                        path: 'assets/gone.png',
                    },
                ],
            }),
        );

        const open = opened(await openProject(fake.picked));

        expect(open.images[0]?.state).toBe('missing');
        expect(open.images[0]?.note).toContain('assets/gone.png');
    });

    test('a file that cannot be read is missing, with the reason', async () => {
        const fake = fakeFs();
        const asset = await linked(fake, 'broken.png', 'the bytes');
        put(fake, record({ assets: [asset] }));

        const open = opened(await openProject(unreadable(fake, 'broken.png')));

        // There *is* a file at the path, and reading it failed — the one case where "missing" would
        // be a lie without the note beside it, and the reason it is not a failed open.
        expect(open.images[0]?.state).toBe('missing');
        expect(open.images[0]?.note).toContain('the bytes changed under us');
    });
});
