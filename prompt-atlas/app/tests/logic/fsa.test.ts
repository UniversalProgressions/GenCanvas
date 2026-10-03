import { describe, expect, test } from 'vitest';
import type { DropItem, FolderHandle } from '../../src/lib/fsa/surface';
import { temporaryNames, writeDocument } from '../../src/lib/fsa/write';
import { fakeFs, type FakeFs } from '../fake-fs';

/**
 * The save's durability, against a folder that can be made to misbehave.
 *
 * `local-files.md` §5.1 is one promise — a crash mid-save cannot corrupt a project — and one
 * fallback: where the browser has no `move()`, the rename becomes a plain write and the promise
 * becomes "the last save is recoverable by hand". Both halves are asserted here, because a design
 * that only wrote down the good path would have no way of noticing the day the good path stopped
 * being taken.
 *
 * The reader the save is handed is `parseRecord` in production. Here it is the shape of one: a
 * document parses, and a document with no `format` does not — which is what makes the truncated
 * write below a *failure* rather than a file nobody checked.
 */

const TARGET = 'sweep.atlas.json';
const OLD = '{ "format": "prompt-atlas/atlas", "version": 3, "name": "before" }\n';
const NEW = '{ "format": "prompt-atlas/atlas", "version": 3, "name": "after" }\n';

/** What `parseRecord` will be, in one line: a document that cannot be read is not a document. */
function readable(bytes: Uint8Array<ArrayBuffer>): boolean {
    try {
        const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
        return (
            typeof value === 'object' &&
            value !== null &&
            'format' in value &&
            value.format === 'prompt-atlas/atlas'
        );
    } catch {
        return false;
    }
}

function encode(text: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}

async function read(folder: FolderHandle, name: string): Promise<number> {
    const handle = await folder.file(name);
    if (handle === undefined) throw new Error(`${name} is not there`);
    return (await handle.read()).lastModified;
}

/** A file the page was told to write, over a fresh folder. */
function save(
    fake: FakeFs,
    text = NEW,
): ReturnType<typeof writeDocument> {
    return writeDocument(fake.picked, TARGET, encode(text), readable);
}

describe('a save that works', () => {
    test('the document is in the target, and nothing is beside it', async () => {
        const fake = fakeFs();

        const result = await save(fake);

        expect(result.ok).toBe(true);
        expect(result.leftover).toBeUndefined();
        expect(fake.picked.text(TARGET)).toBe(NEW);
        // Not "no file starts with `.tmp`" but the listing itself: a leftover would be a file, and
        // the only names in this folder are the ones this save put there.
        expect(fake.picked.names()).toEqual([TARGET]);
        expect(temporaryNames(TARGET, await fake.picked.files())).toEqual([]);
    });

    test('where the browser has `move()`, the temporary becomes the target by a rename', async () => {
        const fake = fakeFs({ move: true });

        const result = await save(fake);

        expect(result.ok).toBe(true);
        expect(result.atomic).toBe(true);
        // The count, not a boolean: one rename means the document went into place as a whole file,
        // which is the difference between a promise kept and a promise written down.
        expect(fake.renames()).toBe(1);
        expect(fake.picked.text(TARGET)).toBe(NEW);
        expect(fake.picked.names()).toEqual([TARGET]);
    });

    test('where it does not, the same save still lands — by writing the target instead', async () => {
        const fake = fakeFs();

        const result = await save(fake);

        expect(result.ok).toBe(true);
        expect(result.atomic).toBe(false);
        expect(fake.renames()).toBe(0);
        expect(fake.picked.text(TARGET)).toBe(NEW);
    });

    test("another session's half-save is not this save's temporary", async () => {
        const fake = fakeFs();
        fake.picked.put(`${TARGET}.otherops.tmp`, '{ "format": "prompt-atlas/atlas"');

        const result = await save(fake);

        expect(result.ok).toBe(true);
        // Untouched: the unique part of the name is the whole reason a second tab can save the same
        // project without the two of them writing into one temporary.
        expect(fake.picked.text(`${TARGET}.otherops.tmp`)).toBe(
            '{ "format": "prompt-atlas/atlas"',
        );
        expect(temporaryNames(TARGET, await fake.picked.files())).toEqual([
            `${TARGET}.otherops.tmp`,
        ]);
    });
});

describe('a save that does not', () => {
    test('a store that reports success and kept less never reaches the target', async () => {
        const fake = fakeFs();
        fake.picked.put(TARGET, OLD);
        // The failure no `try`/`catch` can see: the write says yes.
        fake.truncateWrites(20);

        const result = await save(fake);

        expect(result.ok).toBe(false);
        expect(result.code).toBe('NOT_VERIFIED');
        // The whole point of writing the temporary first: the project file is still the version it
        // was, so this save cost a save and not a journal.
        expect(fake.picked.text(TARGET)).toBe(OLD);
        expect(fake.renames()).toBe(0);
        expect(result.leftover).toBeDefined();
        expect(fake.picked.has(result.leftover as string)).toBe(true);
    });

    test('a write that fails part-way leaves the journal, and the half-save findable', async () => {
        const fake = fakeFs();
        fake.picked.put(TARGET, OLD);
        fake.failWrites(8);

        const result = await save(fake);
        const names = await fake.picked.files();

        expect(result.ok).toBe(false);
        expect(result.code).toBe('WRITE_FAILED');
        expect(fake.picked.text(TARGET)).toBe(OLD);
        // "The next open offers it" is a listing, not a fixed filename: the temporary is found by
        // shape, which is what the recovery door needs to be able to do at all.
        expect(temporaryNames(TARGET, names)).toEqual([result.leftover]);
        expect(fake.picked.text(result.leftover as string)).toBe(NEW.slice(0, 8));
    });

    test('a folder the browser will not write to is reported, and nothing is touched', async () => {
        const fake = fakeFs();
        fake.picked.put(TARGET, OLD);
        fake.setPermission('denied');

        const result = await save(fake);

        expect(result.ok).toBe(false);
        // `NOT_ALLOWED` rather than `WRITE_FAILED` since 2026-10-03: a refusal the caller can answer
        // has to be distinguishable from a disk that said no for its own reasons, because the caller
        // is what asks the user for the permission and tries again (`project.ts`). The sentence the
        // user reads is the same shape either way, and the detail says which.
        expect(result.code).toBe('NOT_ALLOWED');
        expect(result.leftover).toBeUndefined();
        expect(fake.picked.text(TARGET)).toBe(OLD);
        expect(fake.picked.names()).toEqual([TARGET]);
    });
});

/**
 * The second door — and here the implementation under test is the **fake's**, not the app's.
 *
 * That is deliberate: these assertions pin the **contract** — which of the things a drag can carry is
 * a project, what happens to the rest, and which of two folders wins — and each is a decision that
 * would otherwise be made by accident.
 *
 * Until 2026-10-03 this comment also claimed that the real `acceptDrop` "cannot be reached from a test
 * at all", because the items exist only while a drop is being handled. That was wrong twice over: a
 * drop is a native gesture, but `DropItem` is a **structural** type, so plain objects reach the real
 * door — and the real door was asking for a member no drag item has (`handle()`, where the interface
 * is `getAsFileSystemHandle()`), while this file's helper and `fake-fs.ts` both used the same wrong
 * name. Every lane therefore agreed with the bug, and the browser said nothing. The real door is
 * tested in `fsa-browser.test.ts` now.
 */
describe('the second door', () => {
    /** One dragged item, as the platform hands it over. `kind` says "file" for folders too. */
    function drop(handle: unknown): DropItem {
        return { kind: 'file', getAsFileSystemHandle: async () => handle };
    }

    test('a dropped folder is the project, and a dropped file is not', async () => {
        const fake = fakeFs();
        fake.picked.put(TARGET, NEW);

        // The §5.3 reason, as an assertion: a file was dropped on a page that can do nothing with
        // it — no parent, so no `assets/` — and the answer is "no", not a half-open project.
        expect(
            await fake.fs.acceptDrop([drop(await fake.picked.file(TARGET))]),
        ).toBe('cancelled');
        expect(await fake.fs.acceptDrop([drop(fake.picked)])).toBe(fake.picked);
    });

    test('a drag this browser cannot map is not a folder either', async () => {
        const fake = fakeFs();

        expect(await fake.fs.acceptDrop([])).toBe('cancelled');
        // `getAsFileSystemHandle` absent, which is a browser with the drag interface and not the
        // call — `kind` is then all there is, and it cannot answer the question.
        expect(await fake.fs.acceptDrop([{ kind: 'file' }])).toBe('cancelled');
        // A drag from another application: `null` is the call's own word for "not something I can
        // map". A page cannot refuse to receive it, so it has to have an answer.
        expect(await fake.fs.acceptDrop([drop(null)])).toBe('cancelled');
        expect(
            await fake.fs.acceptDrop([
                {
                    kind: 'file',
                    getAsFileSystemHandle: async () => {
                        throw new Error('the drag has gone');
                    },
                },
            ]),
        ).toBe('cancelled');
    });

    test('two folders dropped together: the first one is the project', async () => {
        const fake = fakeFs();

        // A rule rather than an accident: the order is the platform's, and taking the first is what
        // makes "two folders at once" deterministic instead of whatever the listing happened to be.
        expect(
            await fake.fs.acceptDrop([drop(fake.second), drop(fake.picked)]),
        ).toBe(fake.second);
    });
});

describe('the shapes the write depends on', () => {
    test('a temporary is found by its shape, and a name that merely starts the same is not', async () => {
        const fake = fakeFs();
        fake.picked.put(`${TARGET}.9f2c1a4b.tmp`, '{');
        fake.picked.put(`${TARGET}.backup`, '{');
        fake.picked.put(`other.atlas.json.9f2c1a4b.tmp`, '{');

        expect(temporaryNames(TARGET, await fake.picked.files())).toEqual([
            `${TARGET}.9f2c1a4b.tmp`,
        ]);
    });

    test('a write moves the file it writes, so `lastModified` can say it changed', async () => {
        const fake = fakeFs();
        fake.picked.put(TARGET, OLD);

        const before = await read(fake.picked, TARGET);
        fake.touch(TARGET);
        const after = await read(fake.picked, TARGET);

        // §5.3's freshness check is a comparison of this number, and the fake is the only lever that
        // can move it. Asserted here so that the day the check is written, a `touch` that quietly
        // stopped moving the clock would be this test failing rather than the new one passing.
        expect(after).toBeGreaterThan(before);
    });
});
