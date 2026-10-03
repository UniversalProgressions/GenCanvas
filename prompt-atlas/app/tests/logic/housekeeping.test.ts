import { describe, expect, test } from 'vitest';
import {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    type AtlasAsset,
    type AtlasProjectRecord,
} from 'prompt-atlas-shared';
import { housekeeping } from '../../src/lib/housekeeping';
import type { ProjectFile } from '../../src/lib/project-source';

/**
 * The four questions, against a record and a listing built by hand.
 *
 * Pure input and output, which is the point: every rule here is one the design states in §7, and
 * each is a comparison rather than a call — so a test can contradict the code without a server, a
 * canvas or a file system.
 */
function asset(overrides: Partial<AtlasAsset> & { hash: string }): AtlasAsset {
    return { name: `${overrides.hash}.png`, size: 10, ...overrides };
}

function record(assets: AtlasAsset[]): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root: '/proj',
        name: 'proj',
        savedAt: '2026-10-03T09:00:00.000Z',
        assets,
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
    };
}

function file(path: string): ProjectFile {
    return { path, size: 10, mtime: 1 };
}

describe('housekeeping', () => {
    test('sorts the record into the three kinds of home an asset can have', () => {
        const sorted = housekeeping(
            record([
                asset({ hash: 'a' }),
                asset({ hash: 'b', path: 'assets/b-12345678.png' }),
                asset({ hash: 'c', path: '/renders/c.png' }),
            ]),
            [file('assets/b-12345678.png')],
        );

        expect(sorted.toUpload.map((one) => one.hash)).toEqual(['a']);
        expect(sorted.outside.map((one) => one.hash)).toEqual(['c']);
        // The one with a home inside the folder is in none of the three: it is not something to do.
        expect(sorted.orphans).toEqual([]);
        expect(sorted.gone).toEqual([]);
    });

    test('a file the record does not name is an orphan, whatever its name says', () => {
        const sorted = housekeeping(
            record([asset({ hash: 'a', path: 'assets/a-12345678.png' })]),
            [
                file('assets/a-12345678.png'),
                file('assets/a-1e47b9c2.png'),
                file('assets/left-over.png'),
            ],
        );

        // Judged by path, not by hash: two files with the same hash prefix are two files, and a
        // file renamed by hand is one nothing refers to — which is exactly what to offer to delete.
        expect(sorted.orphans.map((one) => one.path)).toEqual([
            'assets/a-1e47b9c2.png',
            'assets/left-over.png',
        ]);
    });

    test('a recorded path the folder does not list is one whose file has gone', () => {
        const sorted = housekeeping(
            record([
                asset({ hash: 'a', path: 'assets/a-12345678.png' }),
                asset({ hash: 'b', path: 'assets/b-12345678.png' }),
            ]),
            [file('assets/a-12345678.png')],
        );

        expect(sorted.gone).toEqual(['assets/b-12345678.png']);
    });

    test('a file outside the folder is never reported as gone', () => {
        const sorted = housekeeping(
            record([asset({ hash: 'c', path: '/renders/c.png' })]),
            // The listing is of `assets/`, so it can say nothing about a file elsewhere — and a
            // record that linked a file which has since been deleted is the one case this cannot
            // see. `open`'s own per-asset state is what covers that, on the canvas.
            [],
        );

        expect(sorted.gone).toEqual([]);
        expect(sorted.outside.map((one) => one.hash)).toEqual(['c']);
    });

    test('an empty project has nothing to tidy', () => {
        const sorted = housekeeping(record([]), []);

        expect(sorted).toEqual({
            toUpload: [],
            outside: [],
            orphans: [],
            gone: [],
        });
    });
});
