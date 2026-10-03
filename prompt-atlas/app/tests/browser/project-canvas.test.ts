import { afterEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { AtlasBatch, AtlasImage } from 'prompt-atlas-shared';
import AtlasCanvas from '../../src/lib/canvas/AtlasCanvas.svelte';
import {
    NODE_TYPE_GENERATION,
    type AtlasNode,
} from '../../src/lib/canvas/types';

/**
 * Restoring a project onto the canvas.
 *
 * The two things `addBatches` deliberately does not do: it places nodes where the *viewport* is
 * looking rather than where a record says, and it adds rather than replaces. A journal is supposed
 * to come back the way it was left, so both matter — and both are layout questions, which is why
 * they are asserted here rather than in the logic lane.
 */
let host: HTMLElement | undefined;
let mounted: ReturnType<typeof mount> | undefined;

afterEach(() => {
    if (mounted) unmount(mounted);
    host?.remove();
    mounted = undefined;
    host = undefined;
});

function makeImage(id: string): AtlasImage {
    return {
        id,
        asset: { hash: `hash-${id}`, name: `${id}.png`, size: 1024 },
        metadata: { status: 'no-metadata', container: 'png' },
    };
}

function makeBatch(id: string): AtlasBatch {
    return { id, images: [makeImage(id)], issues: [] };
}

function makeNode(id: string, x: number, y: number): AtlasNode {
    return {
        id,
        type: NODE_TYPE_GENERATION,
        position: { x, y },
        data: { batch: makeBatch(id) },
    };
}

/** The canvas with nothing in it, so `showProject` is what puts something there. */
function mountEmpty(): void {
    window.scrollTo(0, 0);

    host = document.createElement('div');
    host.style.width = '1200px';
    host.style.height = '800px';
    document.body.append(host);

    mounted = mount(AtlasCanvas, {
        target: host,
        props: { nodes: [], edges: [], onskipped: () => {}, onselect: () => {} },
    });
    flushSync();
}

/** Where a node's card ended up, relative to the canvas. */
function cardAt(id: string): { x: number; y: number } {
    const card = host?.querySelector(`.svelte-flow__node[data-id="${id}"]`);
    if (!card || !host) throw new Error(`no card for ${id}`);

    const box = card.getBoundingClientRect();
    const frame = host.getBoundingClientRect();
    return { x: box.left - frame.left, y: box.top - frame.top };
}

describe('showProject', () => {
    test('places nodes where the record says, under the viewport it was saved with', () => {
        mountEmpty();
        if (!mounted) throw new Error('not mounted');

        mounted.showProject({
            nodes: [makeNode('n_1', 40, 60), makeNode('n_2', 400, 300)],
            edges: [],
            viewport: { x: 7, y: 9, zoom: 0.5 },
        });
        flushSync();

        // Both the node transform and the viewport transform are in these numbers: 40 * 0.5 + 7
        // and 60 * 0.5 + 9. Asserting the arithmetic rather than the canvas's position means the
        // test says what it means — the record's coordinates, seen through the record's viewport.
        expect(cardAt('n_1').x).toBeCloseTo(27, 0);
        expect(cardAt('n_1').y).toBeCloseTo(39, 0);
        expect(cardAt('n_2').x).toBeCloseTo(207, 0);
        expect(cardAt('n_2').y).toBeCloseTo(159, 0);
    });

    test('replaces what was on the canvas rather than adding to it', () => {
        mountEmpty();
        if (!mounted) throw new Error('not mounted');

        mounted.showProject({
            nodes: [makeNode('n_1', 10, 10)],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
        });
        flushSync();

        mounted.showProject({
            nodes: [makeNode('n_2', 10, 10)],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
        });
        flushSync();

        // Opening a project is not importing more images: one atlas stands where the other was.
        expect(host?.querySelectorAll('.svelte-flow__node')).toHaveLength(1);
        expect(host?.querySelector('[data-id="n_1"]')).toBeNull();
        expect(cardAt('n_2').x).toBeCloseTo(10, 0);
    });

    test('a batch with two files missing wears two badges', () => {
        mountEmpty();
        if (!mounted) throw new Error('not mounted');

        // Two of one code, which is what a batch with two deleted files produces. The card's issue
        // list was keyed by the code, so this threw `each_key_duplicate` and took the card — and
        // with it the whole canvas — down. A fixture with two deleted files found it; no amount of
        // clicking on a project with one would have.
        const node = makeNode('n_1', 10, 10);
        node.data.batch.issues = [
            { code: 'asset-missing', detail: 'assets/a.png' },
            { code: 'asset-missing', detail: 'assets/b.png' },
        ];

        mounted.showProject({
            nodes: [node],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
        });
        flushSync();

        expect(host?.querySelectorAll('.svelte-flow__node')).toHaveLength(1);
        const badges = host?.querySelectorAll('.badge.danger') ?? [];
        expect(badges).toHaveLength(2);
        // Named, not just counted: the two badges are about two different files.
        expect(badges[0]?.getAttribute('title')).toContain('assets/a.png');
        expect(badges[1]?.getAttribute('title')).toContain('assets/b.png');
    });
});
