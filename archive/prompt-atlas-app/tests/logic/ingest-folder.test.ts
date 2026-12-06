import { describe, expect, test } from 'vitest';
import { ingestFolder } from '../../src/lib/canvas/ingest';
import { fakeFs } from '../fake-fs';

/**
 * The import door: a folder the user picked, turned into the same batches a drop produces.
 *
 * What is under test is the walk and the three rules it kept from the server's scan — recursive,
 * dot-entries skipped, only names that look like images read — plus the thing that makes this door
 * different from the one it replaces: it ends in `ingestFiles`, so an imported image and a dropped one
 * arrive through the same code.
 */

const NOTHING: ReadonlySet<string> = new Set();

describe('ingestFolder', () => {
    test('finds images at the top and under subfolders', async () => {
        const fake = fakeFs();
        fake.picked.put('render-0001.png', 'one');
        fake.picked.put('2026-10-01/render-0002.png', 'two');
        fake.picked.put('2026-10-01/later/render-0003.webp', 'three');

        const { batches } = await ingestFolder(fake.picked, NOTHING);

        expect(batches.flatMap((batch) => batch.images).map((image) => image.asset.name)).toEqual([
            'render-0001.png',
            'render-0002.png',
            'render-0003.webp',
        ]);
    });

    test('leaves dot-entries and things that are not images alone', async () => {
        const fake = fakeFs();
        fake.picked.put('render-0001.png', 'one');
        // A cache, a sync dropping, a thumbnail folder: all of them dot-prefixed, all of them the
        // server's rule to skip, and none of them worth reporting as skipped either.
        fake.picked.put('.cache/render-0002.png', 'two');
        fake.picked.put('.DS_Store', 'three');
        fake.picked.put('notes.txt', 'four');
        fake.picked.put('2026-10-01/notes.md', 'five');

        const { batches, skipped } = await ingestFolder(fake.picked, NOTHING);

        expect(batches.flatMap((batch) => batch.images).map((image) => image.asset.name)).toEqual([
            'render-0001.png',
        ]);
        // Not reported: deliberately reading only names that look like images means a folder of notes
        // costs a listing rather than a decode per file, and there is nothing to say about a file
        // nobody offered.
        expect(skipped).toEqual([]);
    });

    test('a file already in the atlas is reported rather than imported twice', async () => {
        const fake = fakeFs();
        fake.picked.put('render-0001.png', 'the same bytes');

        const once = await ingestFolder(fake.picked, NOTHING);
        const hash = once.batches[0]?.images[0]?.asset.hash;
        expect(hash).toBeDefined();

        // The same folder again, with what the atlas already holds: the second door obeys the same
        // rule as the first, so re-importing a folder cannot quietly double a node's images.
        const twice = await ingestFolder(fake.picked, new Set([hash as string]));

        expect(twice.batches).toEqual([]);
        expect(twice.skipped).toEqual([
            { fileName: 'render-0001.png', reason: 'duplicate' },
        ]);
    });

    test('the bytes come with it, so a save can write them into the project', async () => {
        const fake = fakeFs();
        fake.picked.put('render-0001.png', 'some bytes');

        const { batches } = await ingestFolder(fake.picked, NOTHING);
        const [image] = batches[0]?.images ?? [];

        // Dropped and imported images are the same kind of thing in the atlas: what a *folder* adds is
        // a location, and §4's decision is that it does not keep one — the image is written into the
        // project's `assets/` on save, so what it needs is its bytes rather than its old path.
        expect(image?.asset.path).toBeUndefined();
        expect(image?.metadata.status).toBeTypeOf('string');
    });

    test('a folder that cannot be listed is the one failure that reaches the user', async () => {
        const fake = fakeFs();
        // The only thing a walk over a folder a person picked can still hit, now that the walk is
        // local: no cap, no wire to fail on, and no signal to abort. **This had no test at all** —
        // found on 2026-10-04 while deleting the four codes that could never happen beside it, which
        // is the worst version of the audit: the reachable failure was the untested one.
        fake.picked.files = async () => {
            throw new DOMException('nope', 'NotFoundError');
        };

        await expect(ingestFolder(fake.picked, NOTHING)).rejects.toThrow('nope');
    });

    test('a subfolder that cannot be listed is swallowed, and the rest still imports', async () => {
        const fake = fakeFs();
        fake.picked.put('render-0001.png', 'one');
        fake.picked.put('broken/render-0002.png', 'two');

        // The rule the walk states: a folder that will not list is the user's business when it is the
        // one they *chose*, and one buried inside it is not worth failing the whole import for. One
        // unreadable sync folder should not cost the ninety-nine pictures beside it.
        const folder = fake.picked.folder.bind(fake.picked);
        fake.picked.folder = async (name) => {
            const inner = await folder(name);
            return inner === undefined
                ? undefined
                : {
                      ...inner,
                      files: async () => {
                          throw new Error('that folder is not readable');
                      },
                  };
        };

        const { batches } = await ingestFolder(fake.picked, NOTHING);

        expect(
            batches.flatMap((batch) => batch.images).map((image) => image.asset.name),
        ).toEqual(['render-0001.png']);
    });
});
