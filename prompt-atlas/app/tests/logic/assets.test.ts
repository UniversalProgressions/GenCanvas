import { describe, expect, test } from 'vitest';
import type { AtlasBatch, AtlasImage } from 'prompt-atlas-shared';
import {
    displayUrl,
    isUnavailable,
    markUnavailable,
    ownLocal,
    releaseBatches,
} from '../../src/lib/canvas/assets';

/**
 * What an `<img>` is pointed at.
 *
 * Three sources of bytes, and the order they are tried in is the whole module: what this session
 * holds in memory, then the server under one hash or another. The third case is the one that needed
 * saying out loud — a file that changed since a project was saved is fetched under *its own* hash,
 * because nothing lives under the hash the project recorded.
 */
const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

function image(): AtlasImage {
    return {
        id: 'img-1',
        asset: { hash: HASH, name: 'a.png', size: 3 },
        metadata: { status: 'parsed', container: 'png' },
    };
}

function batchOf(one: AtlasImage): AtlasBatch {
    return { id: 'b_1', images: [one], issues: [] };
}

describe('displayUrl', () => {
    test('is empty when there is nothing to show', () => {
        // Nothing to point at and nothing to fetch: the bytes are this tab's or there are none, and
        // the caller is expected to have asked `isUnavailable` first. An empty `src` draws nothing,
        // where a URL would draw the browser's broken-image glyph.
        expect(displayUrl(image())).toBe('');
    });

    test('prefers bytes this session is holding', () => {
        const local = image();
        ownLocal(
            local,
            new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' }),
        );

        try {
            expect(displayUrl(local)).toMatch(/^blob:/);
        } finally {
            releaseBatches([batchOf(local)]);
        }
    });

    test('letting an image go takes its URL with it', () => {
        const held = image();
        ownLocal(held, new File([new Uint8Array([1])], 'a.png'));

        releaseBatches([batchOf(held)]);

        // Otherwise a later image that happened to reuse the id would be pointed at another image's
        // bytes, and a wrong picture is worse than a missing one.
        expect(displayUrl(held)).toBe('');
    });
});

describe('images nobody can fetch', () => {
    test('nothing is unavailable until something says so', () => {
        expect(isUnavailable(image())).toBe(false);
    });

    test('marking one leaves the others alone', () => {
        const gone = image();
        const here: AtlasImage = { ...image(), id: 'img-2' };

        markUnavailable(gone);

        // Keyed by id, like the other two tables: the same asset in another session is another
        // image, and whether *its* bytes are there is a separate question.
        expect(isUnavailable(gone)).toBe(true);
        expect(isUnavailable(here)).toBe(false);
    });

    test('letting a batch go forgets it, like the other two tables', () => {
        const gone = image();
        markUnavailable(gone);

        releaseBatches([batchOf(gone)]);

        expect(isUnavailable(gone)).toBe(false);
    });
});
