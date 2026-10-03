import { afterEach, describe, expect, test, vi } from 'vitest';
import { carriesFolder, fsa } from '../../src/lib/fsa/browser';

/**
 * The browser module's two doors, and the two things about them that a reader of `browser.ts` could
 * not see: what the picker *asks the browser for*, and what the drag item calls its own member.
 *
 * Both were invisible for the same reason, which is the reason this file exists: each is an argument
 * or a name rather than a behaviour, so every lane stayed green while the app could not save
 * (`pickFolder` asked for read only) or could not open a dropped folder at all (`acceptDrop` asked
 * for `handle()`, which no drag item has). `docs/fsa-checklist.md` is where the halves only a browser
 * can answer live — whether one prompt really is one, and what a real drag carries.
 */

/** A directory as the picker would hand one over: the members `asFolder` looks for, and no more. */
function pickedFolder() {
    return {
        kind: 'directory',
        name: 'chosen',
        getFileHandle: async () => undefined,
        getDirectoryHandle: async () => undefined,
        removeEntry: async () => undefined,
        // An empty folder is a folder: the door's question is about the handle, not its contents.
        async *keys() {},
    };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the picker door', () => {
    test('asks for write access in the same prompt as read', async () => {
        const asked: unknown[] = [];
        vi.stubGlobal('showDirectoryPicker', async (options: unknown) => {
            asked.push(options);
            return pickedFolder();
        });

        const picked = await fsa().pickFolder();

        expect(picked).not.toBe('cancelled');
        // Not "an object with mode readwrite": the *only* prompt the user sees has to carry it, and
        // a second argument later would be a second prompt.
        expect(asked).toEqual([{ mode: 'readwrite' }]);
    });

    test('a browser without a picker says so rather than throwing', async () => {
        vi.stubGlobal('showDirectoryPicker', undefined);

        const browser = fsa();

        expect(browser.supported()).toBe(false);
        await expect(browser.pickFolder()).resolves.toBe('cancelled');
    });
});

/**
 * One item a drag carried, as the drag interface really has it.
 *
 * `kind` is `'file'` for a folder too, which is the trap the door's own comment names; the member that
 * answers the question is `getAsFileSystemHandle`. The stub carries exactly that name, so a door that
 * asks for something else finds nothing — which is what it used to do.
 */
function droppedFolder(raw: unknown) {
    return { kind: 'file', getAsFileSystemHandle: async () => raw };
}

describe('the drop door', () => {
    test('finds a dropped folder through the member the item really has', async () => {
        const picked = await fsa().acceptDrop([
            droppedFolder(pickedFolder()),
        ]);

        // Not `'cancelled'`: the whole of this test is the name of the member it asks for, and the
        // name it used to ask for returned a cancelled pick for every folder, silently.
        expect(picked).not.toBe('cancelled');
        if (picked !== 'cancelled') expect(picked.name).toBe('chosen');
    });

    test('a drag with no folder in it is a cancelled pick, not a failure', async () => {
        const browser = fsa();

        // The three ways there is no folder: something the drag could not map (`null` is the call's
        // own answer for that), an item from a browser that has no such call at all, and nothing.
        await expect(browser.acceptDrop([droppedFolder(null)])).resolves.toBe(
            'cancelled',
        );
        await expect(browser.acceptDrop([{ kind: 'file' }])).resolves.toBe(
            'cancelled',
        );
        await expect(browser.acceptDrop([])).resolves.toBe('cancelled');
    });
});

/**
 * The question that decides which door owns a drop (§4), asked by both of them: `acceptDrop` takes the
 * folder, and the canvas steps aside for it. They have to agree, so they ask the same function.
 */
describe('whether a drag carried a folder', () => {
    /** A file handle, by the members that matter: no `keys`, no `getDirectoryHandle`. */
    const aFile = { name: 'render.png', getFile: async () => undefined };

    test('a folder says yes, files say no, and one folder among files is enough', async () => {
        expect(await carriesFolder([droppedFolder(pickedFolder())])).toBe(true);
        expect(await carriesFolder([droppedFolder(aFile)])).toBe(false);
        expect(
            await carriesFolder([
                droppedFolder(aFile),
                droppedFolder(pickedFolder()),
            ]),
        ).toBe(true);
    });

    test('nothing at all, and everything it cannot read, are not folders', async () => {
        // Each of these is an answer rather than an error: no items, something the drag could not map,
        // an item from a browser without the call, and a call that throws.
        expect(await carriesFolder([])).toBe(false);
        expect(await carriesFolder([droppedFolder(null)])).toBe(false);
        expect(await carriesFolder([{ kind: 'file' }])).toBe(false);
        expect(
            await carriesFolder([
                {
                    kind: 'file',
                    getAsFileSystemHandle: async () => {
                        throw new Error('the drag has gone');
                    },
                },
            ]),
        ).toBe(false);
    });
});
