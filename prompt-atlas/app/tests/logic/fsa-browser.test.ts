import { afterEach, describe, expect, test, vi } from 'vitest';
import { fsa } from '../../src/lib/fsa/browser';

/**
 * The picker door, and the one thing about it that a reader of `browser.ts` could not see: what the
 * call *asks the browser for*.
 *
 * `docs/fsa-checklist.md` §2 owes a browser a run, and this is why it is written down there rather
 * than asserted here — the picker is native, and no driver can click it. But the *argument* it is
 * called with is not native at all, and the omission that made a user answer two prompts instead of
 * one shipped invisibly, because the type of the call had no parameter list: passing
 * `{ mode: 'readwrite' }` was a type error, and dropping it was not. So the argument is pinned here,
 * and the browser is left with the half only it can answer — whether one prompt really is one.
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
