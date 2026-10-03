import { describe, expect, test } from 'vitest';
import {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    type AtlasAsset,
    type AtlasBatch,
    type AtlasImage,
    type AtlasProjectRecord,
} from 'prompt-atlas-shared';
import { toBase64 } from '../../src/lib/base64';
import { ownLocal, releaseBatches } from '../../src/lib/canvas/assets';
import { NODE_TYPE_GENERATION, type AtlasNode } from '../../src/lib/canvas/types';
import { lightMetadata } from '../../src/lib/light-metadata';
import {
    graphFromProject,
    pendingUploads,
    recordFromGraph,
} from '../../src/lib/project';
import type { OpenedImage } from '../../src/lib/project-source';

/**
 * The two conversions between the canvas and a project file.
 *
 * What is on trial is mostly *what is not done*: a record's grouping is taken as given rather than
 * re-derived, and an asset's location is the server's to remember rather than this side's to
 * compute. Both are promises the design makes, and both would be easy to break by being helpful.
 */
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

let counter = 0;

function image(hash: string, asset: Partial<AtlasAsset> = {}): AtlasImage {
    counter += 1;
    return {
        id: `img-${counter}`,
        asset: { hash, name: `${hash.slice(0, 4)}.png`, size: 10, ...asset },
        metadata: { status: 'parsed', container: 'png' },
    };
}

function node(
    id: string,
    images: AtlasImage[],
    overrides: Partial<AtlasNode['data']> = {},
    position = { x: 0, y: 0 },
): AtlasNode {
    return {
        id,
        type: NODE_TYPE_GENERATION,
        position,
        data: { batch: { id, images, issues: [] }, ...overrides },
    };
}

function batch(id: string, images: AtlasImage[]): AtlasBatch {
    return { id, images, issues: [] };
}

function record(
    overrides: Partial<AtlasProjectRecord> = {},
): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root: '/proj',
        name: 'proj',
        savedAt: '2026-10-02T09:00:00.000Z',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

function asset(hash: string, path?: string): AtlasAsset {
    return { hash, name: `${hash.slice(0, 4)}.png`, size: 10, path, mtime: 7 };
}

function digested(hash: string): NonNullable<OpenedImage['digest']> {
    return { hash, size: 10, mtime: 7, status: 'parsed', container: 'png' };
}

describe('recordFromGraph', () => {
    test('carries the graph, and keeps what only the server knows', () => {
        const previous = record({ assets: [asset(HASH_A, 'assets/a-aaaaaaaa.png')] });

        const next = recordFromGraph(previous, {
            nodes: [
                node(
                    'n_1',
                    [image(HASH_A), image(HASH_B)],
                    { note: 'started here', pivot: true },
                    { x: 10, y: 20 },
                ),
            ],
            edges: [
                { id: 'e_1', source: 'n_1', target: 'n_1', data: { note: 'a note' } },
            ],
            viewport: { x: 3, y: 4, zoom: 2 },
        });

        // The header is the server's, not this side's to invent.
        expect(next.root).toBe(previous.root);
        expect(next.name).toBe(previous.name);
        expect(next.savedAt).toBe(previous.savedAt);

        expect(next.nodes).toEqual([
            {
                id: 'n_1',
                x: 10,
                y: 20,
                note: 'started here',
                pivot: true,
                images: [HASH_A, HASH_B],
            },
        ]);
        expect(next.edges).toEqual([
            { id: 'e_1', source: 'n_1', target: 'n_1', note: 'a note' },
        ]);
        expect(next.viewport).toEqual({ x: 3, y: 4, zoom: 2 });

        // The one already on disk is carried through untouched — its path and mtime are the
        // server's record of where the file lives. The new one has no location at all, and that
        // absence is exactly what a save uploads.
        expect(next.assets).toEqual([
            asset(HASH_A, 'assets/a-aaaaaaaa.png'),
            { hash: HASH_B, name: 'bbbb.png', size: 10 },
        ]);
    });

    test('an asset nothing refers to leaves the record', () => {
        const previous = record({ assets: [asset(HASH_A), asset(HASH_B)] });

        const next = recordFromGraph(previous, {
            nodes: [node('n_1', [image(HASH_B)])],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
        });

        // Its file becomes an orphan, which the housekeeping panel offers to clean up. Keeping it
        // in the record would make it look referenced, and the diff would never see it.
        expect(next.assets.map((entry) => entry.hash)).toEqual([HASH_B]);
    });
});

describe('graphFromProject', () => {
    test('a batch is the grouping the record froze, not a re-derived one', () => {
        const previous = record({
            assets: [asset(HASH_A, 'assets/a-aaaaaaaa.png'), asset(HASH_B, 'assets/b-bbbbbbbb.png')],
            nodes: [
                { id: 'n_1', x: 5, y: 6, note: 'kept', images: [HASH_B, HASH_A] },
            ],
        });

        const { nodes } = graphFromProject(previous, [
            { hash: HASH_A, state: 'unchanged', digest: digested(HASH_A) },
            { hash: HASH_B, state: 'unchanged', digest: digested(HASH_B) },
        ]);

        expect(nodes).toHaveLength(1);
        expect(nodes[0]?.position).toEqual({ x: 5, y: 6 });
        expect(nodes[0]?.data.note).toBe('kept');
        // The record's order, unchanged, and the node keeps its own id so its edges still match.
        expect(nodes[0]?.data.batch.id).toBe('n_1');
        expect(
            nodes[0]?.data.batch.images.map((entry) => entry.asset.hash),
        ).toEqual([HASH_B, HASH_A]);
        expect(nodes[0]?.data.batch.issues).toEqual([]);
    });

    test('a file that is gone keeps its node, with a badge naming the path', () => {
        const previous = record({
            assets: [asset(HASH_A, 'assets/a-aaaaaaaa.png')],
            nodes: [{ id: 'n_1', x: 0, y: 0, images: [HASH_A] }],
        });

        const { nodes } = graphFromProject(previous, [
            { hash: HASH_A, state: 'missing', note: 'could not be read' },
        ]);

        // The node is still placeable: a project that will not open because a picture moved is
        // worse than one with a placeholder in it.
        expect(nodes[0]?.data.batch.images).toHaveLength(1);
        expect(nodes[0]?.data.batch.issues).toEqual([
            { code: 'asset-missing', detail: 'assets/a-aaaaaaaa.png' },
        ]);
    });

    test('a pinned cover makes the trip, and one naming nothing does not', () => {
        const previous = record({
            assets: [
                asset(HASH_A, 'assets/a-aaaaaaaa.png'),
                asset(HASH_B, 'assets/b-bbbbbbbb.png'),
            ],
            nodes: [
                { id: 'n_1', x: 0, y: 0, images: [HASH_A, HASH_B], cover: HASH_B },
                // A pin naming an image this node does not hold. The record is untrusted input —
                // hand-edited, or written by a build this one has not met — and everything below
                // reads a pin as a promise that the image is in the batch.
                { id: 'n_2', x: 0, y: 0, images: [HASH_A], cover: HASH_B },
            ],
        });

        const { nodes } = graphFromProject(previous, [
            { hash: HASH_A, state: 'unchanged', digest: digested(HASH_A) },
            { hash: HASH_B, state: 'unchanged', digest: digested(HASH_B) },
        ]);

        expect(nodes[0]?.data.cover).toBe(HASH_B);
        // Dropped rather than carried, and dropped means the ordinary answer: the first image.
        expect(nodes[1]?.data.cover).toBeUndefined();

        // And out again, which is the other half of the trip — the half the server's own reader
        // sits in the middle of, and the reason the test above is in that lane as well.
        const written = recordFromGraph(previous, {
            nodes,
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
        });
        expect(written.nodes[0]?.cover).toBe(HASH_B);
        expect(written.nodes[1]?.cover).toBeUndefined();
    });

    test('a file that changed says so, without claiming the image is gone', () => {
        const previous = record({
            assets: [asset(HASH_A, 'assets/a-aaaaaaaa.png')],
            nodes: [{ id: 'n_1', x: 0, y: 0, images: [HASH_A] }],
        });

        const { nodes } = graphFromProject(previous, [
            {
                hash: HASH_A,
                state: 'changed',
                digest: digested(HASH_B),
            },
        ]);

        expect(nodes[0]?.data.batch.issues).toEqual([
            { code: 'asset-changed', detail: 'assets/a-aaaaaaaa.png' },
        ]);
        // The image carries the *record's* hash — that is the identity the nodes refer to — while
        // the bytes behind it are served under the digest's.
        expect(nodes[0]?.data.batch.images[0]?.asset.hash).toBe(HASH_A);
    });

    test('a record that lists an image its asset table does not names the hash', () => {
        const previous = record({
            nodes: [{ id: 'n_1', x: 0, y: 0, images: [HASH_A] }],
        });

        const { nodes } = graphFromProject(previous, []);

        expect(nodes[0]?.data.batch.images).toEqual([]);
        expect(nodes[0]?.data.batch.issues).toEqual([
            { code: 'asset-missing', detail: HASH_A },
        ]);
    });
});

describe('pendingUploads', () => {
    test('only an image with no home on disk and bytes in the browser', () => {
        const dropped = image(HASH_A);
        const file = new File([new Uint8Array([1, 2, 3])], 'dropped.png', {
            type: 'image/png',
        });
        ownLocal(dropped, file);

        // Already on disk, via a scan: nothing to send.
        const scanned = image(HASH_B, { path: '/renders/b.png', mtime: 7 });
        // From a project: no local bytes and no reason to upload anything.
        const restored = image('c'.repeat(64));
        // The case that needs *both* halves of the rule: dropped and since saved, so it has a
        // path on disk and its bytes are still in the browser. Without this the `path` check
        // could be deleted and every other case would still pass, because a scanned or restored
        // image has no local `File` for the other half to let through.
        const saved = image('d'.repeat(64), {
            path: '/proj/assets/d-dddddddd.png',
            mtime: 8,
        });
        ownLocal(saved, new File([new Uint8Array([4])], 'saved.png'));

        const graph = [node('n_1', [dropped, scanned, restored, saved])];

        try {
            const pending = pendingUploads(graph);

            expect(pending).toHaveLength(1);
            expect(pending[0]?.image.asset.hash).toBe(HASH_A);
            expect(pending[0]?.file).toBe(file);
        } finally {
            releaseBatches(graph.map((item) => item.data.batch));
        }
    });
});

describe('toBase64', () => {
    test('agrees with the vectors everybody else uses', () => {
        const encode = (text: string) =>
            toBase64(new TextEncoder().encode(text));

        expect(encode('')).toBe('');
        expect(encode('f')).toBe('Zg==');
        expect(encode('fo')).toBe('Zm8=');
        expect(encode('foo')).toBe('Zm9v');
        expect(encode('foob')).toBe('Zm9vYg==');
        expect(encode('fooba')).toBe('Zm9vYmE=');
        expect(encode('foobar')).toBe('Zm9vYmFy');
        // The high bit set, which is where a sign error shows up.
        expect(toBase64(new Uint8Array([0xff, 0xfe, 0xfd]))).toBe('//79');
        expect(toBase64(new Uint8Array([0x00, 0x01, 0x02]))).toBe('AAEC');
    });
});

describe('lightMetadata', () => {
    test('carries the five fields a digest has, and neither heavy member', () => {
        const metadata = lightMetadata({
            status: 'parsed',
            container: 'png',
            detail: 'a note',
        });

        // The heavy members are what the inspector fetches for itself; a digest must not pretend
        // to have them, or the inspector would show an empty section instead of a loading one.
        expect(metadata).toEqual({
            status: 'parsed',
            container: 'png',
            software: undefined,
            params: undefined,
            detail: 'a note',
        });
        expect(metadata.raw).toBeUndefined();
        expect(metadata.comfyNodes).toBeUndefined();
    });
});
