import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { forget, parse, recents, remember } from '../../src/lib/recents.svelte';

/**
 * The recents list: a `localStorage` key, and the rules for keeping it.
 *
 * `parse` is tested directly, because that is the half that reads something the app did not write
 * this run — plain JSON in a browser, which outlives versions of this code. The rest is tested
 * through the module's own state, with storage stubbed: what matters is that the list in memory and
 * the list on disk never disagree.
 */
const KEY = 'prompt-atlas.recent';

/** A store that keeps what it is given, so a test can read what the module wrote. */
function fakeStorage(): Storage {
    const map = new Map<string, string>();

    return {
        get length() {
            return map.size;
        },
        clear: () => map.clear(),
        getItem: (key: string) => map.get(key) ?? null,
        key: (index: number) => [...map.keys()][index] ?? null,
        removeItem: (key: string) => void map.delete(key),
        setItem: (key: string, value: string) => void map.set(key, value),
    };
}

let storage: Storage;

beforeEach(() => {
    storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    // The state the module starts with was read when it was imported, which in this lane was with
    // no storage at all. Start each test from a list that matches what is on the fake disk.
    recents.items = [];
});

afterEach(() => {
    vi.unstubAllGlobals();
});

/** What is on the fake disk, as the module would read it back next time. */
function onDisk(): unknown {
    return JSON.parse(storage.getItem(KEY) ?? 'null');
}

describe('the recents list', () => {
    test('remembers a project, newest first, and writes it down', () => {
        remember('my journal', 'my journal');
        remember('/renders/other', 'other');

        expect(recents.items.map((item) => item.path)).toEqual([
            '/renders/other',
            'my journal',
        ]);
        // The reload half: what is in memory is what is on disk, which is the only reason the list
        // survives the page it was made in.
        expect(onDisk()).toEqual(recents.items);
    });

    test('opening a project again moves it up rather than adding it twice', () => {
        remember('a', 'a');
        remember('b', 'b');
        remember('a', 'renamed');

        expect(recents.items.map((item) => item.path)).toEqual(['a', 'b']);
        // And under the name it has now: a renamed project listed under its old name is a list
        // that cannot be trusted to point at anything.
        expect(recents.items[0]?.name).toBe('renamed');
    });

    test('keeps a handful and no more', () => {
        for (let index = 0; index < 12; index += 1) remember(`p${index}`, `p${index}`);

        expect(recents.items).toHaveLength(8);
        expect(recents.items[0]?.path).toBe('p11');
        expect(recents.items.map((item) => item.path)).not.toContain('p0');
    });

    test('forgetting one leaves the rest, and is written down', () => {
        remember('a', 'a');
        remember('b', 'b');

        forget('a');

        expect(recents.items.map((item) => item.path)).toEqual(['b']);
        expect(onDisk()).toEqual(recents.items);
    });

    test('reads back what it wrote', () => {
        const items = [{ path: '/p', name: 'p', at: 7 }];

        expect(parse(JSON.stringify(items))).toEqual(items);
    });

    test('comes back after a reload', async () => {
        storage.setItem(KEY, JSON.stringify([{ path: '/p', name: 'p', at: 1 }]));
        vi.resetModules();

        const fresh = await import('../../src/lib/recents.svelte');

        // Read when the module is imported, which is what "recent" has to mean across a page load:
        // the state a reload starts from is the store the last one left behind. A module imported
        // fresh rather than the one this file has been using, because that is the difference being
        // tested — the same code, a new page.
        expect(fresh.recents.items.map((item) => item.path)).toEqual(['/p']);
    });

    test('drops what it cannot read, and keeps what it can', () => {
        // Every shape a hand-edited or older store might have. None of them is worth refusing the
        // whole list over: the cost of a bad entry is one bad entry.
        const raw = JSON.stringify([
            { path: 'good', name: 'good', at: 1 },
            { path: 'no-time', name: 'x' },
            { path: 7, name: 'y', at: 1 },
            'not an object',
            null,
            { path: 'also-good', name: 'also', at: 2 },
        ]);

        expect(parse(raw).map((item) => item.path)).toEqual([
            'good',
            'also-good',
        ]);
    });

    test('a store it cannot read is an empty list, not a failure', () => {
        expect(parse('{ not json')).toEqual([]);
        expect(parse('{"path":"/p"}')).toEqual([]);
        expect(parse(null)).toEqual([]);
    });

    test('a browser that refuses storage loses the list and nothing else', () => {
        const refusing: Storage = {
            ...fakeStorage(),
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('denied');
            },
        };
        vi.stubGlobal('localStorage', refusing);

        expect(() => remember('a', 'a')).not.toThrow();
        // In memory, because this session can still use it — which is the point: the recents are a
        // convenience, and a browser refusing them is not an error to report.
        expect(recents.items.map((item) => item.path)).toEqual(['a']);
    });
});
