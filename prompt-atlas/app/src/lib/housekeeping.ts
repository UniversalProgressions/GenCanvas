import type { AtlasAsset, AtlasProjectRecord } from 'prompt-atlas-shared';
import type { ProjectFile } from './project-source';

/**
 * The four questions about a project's files, answered from what the app already has.
 *
 * Nothing here reads anything: the answers are a diff between the record the canvas currently
 * describes and the listing `open` returned, which is what makes them *live* rather than a report
 * from the moment the project was opened. Deleting a node puts its images into the orphan list on
 * the spot, and a fresh drop appears as something to upload on the spot.
 *
 * The listing is what makes the orphan question answerable at all: a file nothing refers to is
 * invisible from the record, because the record only ever names the files it wants. `open` stats
 * `assets/` once and hands the paths over, so the app can subtract.
 */
export interface Housekeeping {
    /** Assets with no `path`: what the next save has to write before it can record them. */
    toUpload: AtlasAsset[];
    /** Assets whose `path` is absolute — the files a save with `collect` would copy in. */
    outside: AtlasAsset[];
    /** Files in `assets/` that nothing in the record refers to. */
    orphans: ProjectFile[];
    /**
     * Recorded files that are not in the listing.
     *
     * A list of paths rather than assets, because that is the whole claim: the record says this
     * path holds this image, and the folder says there is no such file. What to do about it — find
     * the file, or delete the node — is the user's, and it is the reason this is worth saying twice
     * (the canvas also badges the image itself).
     */
    gone: string[];
}

/**
 * Whether a path is absolute, which on this side means "not a path inside the project folder".
 *
 * The server writes an asset's `path` relative to the root when it has a home there and absolute
 * when it does not, and `collect` is defined over the absolute ones — so this has to agree with
 * `node:path.isAbsolute` as the server sees it. A second description of a platform rule is a smell,
 * and the failure it can cause is the mild kind: a file offered for collection that the server
 * declines to collect, or a list that misses one. Nothing is written to a path on the strength of
 * this answer, which is why it can be a handful of cases rather than a library.
 */
function isAbsolute(path: string): boolean {
    return (
        path.startsWith('/') ||
        path.startsWith('\\\\') ||
        /^[A-Za-z]:[\\/]/.test(path)
    );
}

/** The diff, as the panel shows it. */
export function housekeeping(
    record: AtlasProjectRecord,
    files: ProjectFile[],
): Housekeeping {
    const toUpload: AtlasAsset[] = [];
    const outside: AtlasAsset[] = [];
    /** The record's own files, which is what the listing is subtracted from. */
    const recorded = new Set<string>();

    for (const asset of record.assets) {
        if (asset.path === undefined) {
            toUpload.push(asset);
        } else if (isAbsolute(asset.path)) {
            outside.push(asset);
        } else {
            recorded.add(asset.path);
        }
    }

    const listed = new Set(files.map((file) => file.path));

    return {
        toUpload,
        outside,
        // By path, never by hash: a file renamed by hand would otherwise be neither an orphan nor
        // a repair, and the user would be shown half of the problem.
        orphans: files.filter((file) => !recorded.has(file.path)),
        // Only the record's own paths are checked, and an absolute one is never among them: its
        // file is outside the folder by definition, so the folder's listing cannot report on it.
        gone: [...recorded].filter((path) => !listed.has(path)),
    };
}
