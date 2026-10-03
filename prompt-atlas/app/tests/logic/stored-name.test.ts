import { describe, expect, test } from 'vitest';
import { ASSETS_DIR, storedName } from 'prompt-atlas-shared';

/**
 * The naming rule, which no longer belongs to the server and did not go away with it.
 *
 * It moved out of `server/src/asset.ts` because two very different places now write images into a
 * project: a server with a filesystem, and a browser with a folder handle the user gave it
 * (`local-files.md` §4). The name an image gets on disk is what both of them have to agree on, and
 * the record's `assets[].path` is written by one and read by the other — so it is a rule of the
 * *format*, and it lives in the package the format lives in.
 *
 * The assertions are about the parts a person would notice: the original name survives, the
 * extension survives the way it was written, and only the last dot counts.
 */

const HASH = '71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73';

describe('storedName', () => {
    test('keeps the name, shortens the hash, keeps the extension', () => {
        expect(storedName('render-0001.png', HASH)).toBe(
            'render-0001-71c480df.png',
        );
    });

    test('only the last dot starts the extension', () => {
        // A seed is part of the stem, however much it looks like one.
        expect(storedName('sdxl.00042.webp', HASH)).toBe(
            'sdxl.00042-71c480df.webp',
        );
    });

    test('the extension is kept as it was written, because a name is shown to a person', () => {
        expect(storedName('RENDER.PNG', HASH)).toBe('RENDER-71c480df.PNG');
    });

    test('a name that is only an extension has none', () => {
        // The surprising case, and the reason this rule is spelled out rather than reached for in
        // `node:path`: `.gitignore` is not a file called `gitignore` with a `gitignore` extension.
        expect(storedName('.gitignore', HASH)).toBe('.gitignore-71c480df');
    });

    test('a name with no dot at all still gets its hash', () => {
        expect(storedName('render', HASH)).toBe('render-71c480df');
    });
});

describe('ASSETS_DIR', () => {
    test('is the single string the writes and the removals both use', () => {
        // Pinned because it is load-bearing in a way a constant usually is not: deletion is bounded
        // to this folder, and the check that bounds it has to compare against the same string the
        // writes used. A second copy of "assets" anywhere is how a removal list slips out of it.
        expect(ASSETS_DIR).toBe('assets');
    });
});
