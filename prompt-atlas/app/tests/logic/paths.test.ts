import { describe, expect, test } from 'vitest';
import { folderOf } from '../../src/lib/paths';

/**
 * The folder a path is in, which is only ever used to offer a way out of `ROOT_MISSING`.
 *
 * Every case here is a path the user could have typed into the one field, and the ones that return
 * `undefined` matter as much as the others: an offer that points somewhere else would open, or
 * start, a project that is not the one the user asked for.
 */
describe('folderOf', () => {
    test('takes the last segment off a path', () => {
        expect(folderOf('/home/you/atlas/myproj.atlas.json')).toBe(
            '/home/you/atlas',
        );
    });

    test('a name with no separator names no folder', () => {
        // A name is resolved under the server's projects root, and this side does not know where
        // that is — so there is nothing to offer, and offering the name back is not an answer.
        expect(folderOf('my journal')).toBeUndefined();
        expect(folderOf('')).toBeUndefined();
    });

    test('a name in a subfolder is a path like any other', () => {
        expect(folderOf('sub/one.atlas.json')).toBe('sub');
    });

    test('a file at the top of the tree is in the root, not in nothing', () => {
        // `''` would be read by the server as a relative path, and resolved under its projects root:
        // the offer would open, or start, a project somewhere the user never mentioned.
        expect(folderOf('/myproj.atlas.json')).toBe('/');
    });

    test('a Windows path keeps its drive', () => {
        expect(folderOf('C:\\atlas\\myproj.atlas.json')).toBe('C:\\atlas');
        // And the drive root keeps its separator, for the same reason as `/`: `C:` alone is relative.
        expect(folderOf('C:\\myproj.atlas.json')).toBe('C:\\');
    });
});
