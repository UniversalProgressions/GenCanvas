import { describe, expect, test } from 'vitest';
import type { AtlasImage } from 'prompt-atlas-shared';
import { coverImage } from '../../src/lib/canvas/cover';
import { NODE_TYPE_GENERATION, type AtlasNodeData } from '../../src/lib/canvas/types';

/**
 * Which image stands for a node.
 *
 * One function answers this for the four places that label a node with a picture, and it is here rather
 * than in any of them because four answers would eventually disagree. What is on trial is the fallback:
 * no pin and a broken pin both have to come out as the first image, because that is what every project
 * written before pins existed means.
 */

function image(hash: string): AtlasImage {
    return {
        id: `img-${hash}`,
        asset: { hash, name: `${hash}.png`, size: 10 },
        metadata: { status: 'parsed', container: 'png' },
    };
}

function data(images: string[], cover?: string): AtlasNodeData {
    return {
        batch: { id: 'n_1', images: images.map(image), issues: [] },
        cover,
    };
}

/** The hash the function chose, which is the whole answer. */
const chosen = (node: AtlasNodeData) => coverImage(node)?.asset.hash;

describe('coverImage', () => {
    test('no pin is the first image', () => {
        expect(chosen(data(['a', 'b', 'c']))).toBe('a');
    });

    test('a pin is the image it names, wherever it is in the batch', () => {
        expect(chosen(data(['a', 'b', 'c'], 'c'))).toBe('c');
    });

    test('a pin naming an image the batch does not hold falls back to the first', () => {
        // The record path drops these on the way in, so this is the second of the two places that
        // have to be sure — and the one that decides whether the card is empty or shows a picture.
        expect(chosen(data(['a', 'b'], 'elsewhere'))).toBe('a');
    });

    test('a batch with no images has no cover', () => {
        expect(coverImage(data([]))).toBeUndefined();
        expect(coverImage(data([], 'a'))).toBeUndefined();
    });

    test('the pin is not the batch order', () => {
        // Same batch, three answers: the function returns an image, and nothing about it reorders
        // anything. A pin that moved its image to the front would change what the filmstrip shows.
        const node = data(['a', 'b', 'c'], 'b');

        expect(chosen(node)).toBe('b');
        expect(node.batch.images.map((item) => item.asset.hash)).toEqual([
            'a',
            'b',
            'c',
        ]);
    });
});

describe('the node type this rides on', () => {
    test('a node with no pin is a node like any other', () => {
        // `cover` is optional on purpose: every project written before it existed has no such key, and
        // this is the shape `graphFromProject` builds for those.
        const node: AtlasNodeData = { batch: { id: 'n', images: [], issues: [] } };
        expect(node.cover).toBeUndefined();
        expect(NODE_TYPE_GENERATION).toBe('generation');
    });
});
