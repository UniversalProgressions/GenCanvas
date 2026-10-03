import { mkdir, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { AtlasProjectRecord } from "prompt-atlas-shared";
import { ASSETS_DIR, writeAsset } from "./asset";
import { writeAtomically } from "./atomic";
import { parseRecord, type ProjectProblem } from "./project";
import type { ProjectSession } from "./sessions";

/** What a save was asked to do. Every field here arrived in a request body, so none is trusted. */
export interface SaveRequest {
    /** The record as the tab has it. */
    record: unknown;
    /**
     * The `savedAt` the tab last saw.
     *
     * A file on disk that says anything else is a file this tab did not open — another tab's
     * save, an edit by hand, a sync client — and writing over it would throw that work away.
     * Absent for a project that has never been saved, where there is no file to compare with.
     */
    savedAt?: string | undefined;
    /**
     * Write even though the file on disk is not the one this tab opened.
     *
     * The check below protects the user from a stale tab; this is the user saying they know — they
     * were told the file had changed and chose this tab's version over it. A flag rather than "send
     * the disk's `savedAt` instead", which would be a lie about the one thing the comparison is for:
     * this tab has never read that version.
     */
    force?: boolean | undefined;
    /** Copy every asset that lives outside the folder into it. */
    collect?: boolean | undefined;
    /** The exact paths the user confirmed for deletion, as the app showed them. */
    removeAssets?: string[] | undefined;
}

export type SaveProblem =
    /** The record is not one of ours, is a later version, or has a field of the wrong shape. */
    | ProjectProblem
    /** A path to delete that was not inside `assets/`. */
    | "PATH_OUTSIDE_ROOT"
    /** The file on disk is not the one this tab opened. */
    | "PROJECT_CHANGED_ON_DISK";

/** An asset that moved into the folder, and where it was before. */
export interface CollectedAsset {
    hash: string;
    /** Absolute, and outside the project folder — where it came from. */
    from: string;
    /** Relative to the root, inside `assets/` — where it is now. */
    path: string;
}

export type SaveResult =
    | {
          ok: true;
          /**
           * The record as written. Its `root`, its `savedAt` and any collected paths are this
           * server's, not the ones it was sent.
           */
          record: AtlasProjectRecord;
          collected: CollectedAsset[];
          /** Only the paths that were there to delete; the caller asked for the rest. */
          removed: string[];
      }
    | { ok: false; code: SaveProblem; message: string };

/**
 * Write a project's JSON into its folder, after doing the three things a save is allowed to do.
 *
 * **The token decides where this lands, never the record.** A record carrying a `root` of its own
 * is how a caller would name a path, and the point of a token is that a caller cannot. So the
 * root the tab sent is overwritten rather than compared — the record comes back with the truth in
 * it, and a tab that disagrees with the server about where it is saving has a bug worth noticing,
 * not a request worth honouring.
 *
 * The order is deliberate throughout. Everything that can be refused is refused before anything
 * is written, because a save that failed halfway is worse than a save that never happened. The
 * JSON is written *before* the deletions: a deleted file whose path is still in the record cannot
 * be recovered, while a file nobody references is only untidy. And collect happens before the
 * JSON, because the JSON is what records where the copies went.
 */
export async function saveProject(
    session: ProjectSession,
    request: SaveRequest,
): Promise<SaveResult> {
    const read = parseRecord(request.record);
    if (!read.ok) return read;

    const record = read.record;

    const outside = outsideAssets(session.root, request.removeAssets ?? []);
    if (outside !== undefined) {
        return {
            ok: false,
            code: "PATH_OUTSIDE_ROOT",
            message: `${outside} is not inside the project's ${ASSETS_DIR}/`,
        };
    }

    const changed =
        request.force === true
            ? undefined
            : await changedOnDisk(session.file, request.savedAt);
    if (changed !== undefined) {
        return { ok: false, code: "PROJECT_CHANGED_ON_DISK", message: changed };
    }

    const collected = request.collect === true ? await collect(session, record) : [];

    const written: AtlasProjectRecord = {
        ...record,
        root: session.root,
        // This server's clock: it is the side that compares the value next time.
        savedAt: new Date().toISOString(),
    };

    await writeProject(session.file, written);

    return {
        ok: true,
        record: written,
        collected,
        removed: await remove(request.removeAssets ?? [], session.root, written),
    };
}

/**
 * The first of these paths that is not inside the project's `assets/`, if any.
 *
 * `assets/` is the safety boundary the design draws around deletion — it is why collected images
 * live there rather than beside the JSON — and this is where it is enforced. The whole list is
 * refused rather than the offending entry filtered out: the list is one request that the user
 * confirmed as a whole, and honouring part of it is not something they could reason about. The
 * separator matters, or a folder named `assets-old` would pass.
 */
function outsideAssets(root: string, given: string[]): string | undefined {
    const inside = resolve(root, ASSETS_DIR) + sep;
    for (const path of given) {
        if (!resolve(root, path).startsWith(inside)) return path;
    }
    return undefined;
}

/**
 * Why the file on disk is not the one this tab opened, or undefined when it is.
 *
 * No file at all is not a conflict: a project that has never been saved, or one whose file was
 * deleted, has nothing to lose by being written. A file that will not parse counts as a change
 * for the same reason a different `savedAt` does — it is not what the tab expects — and
 * "overwrite or reload" is still the right pair of choices to offer. A tab that sent no baseline
 * at all is asking to write over whatever is there, which only a brand-new project may do.
 */
async function changedOnDisk(
    file: string,
    savedAt: string | undefined,
): Promise<string | undefined> {
    const onDisk = Bun.file(file);
    if (!(await onDisk.exists())) return undefined;

    try {
        const read = parseRecord(await onDisk.json());
        if (read.ok && read.record.savedAt === savedAt) return undefined;
    } catch {
        // Not JSON at all: handled by the same answer, since it is the same surprise.
    }

    return savedAt === undefined
        ? `${basename(file)} already exists, and this tab never read it`
        : `${basename(file)} has changed on disk since this tab read it`;
}

/**
 * Copy every asset that lives outside the folder into it, and rewrite its path.
 *
 * Not one byte crosses the wire for this: the file being copied is already on this machine, which
 * is the whole point of collecting a directory import rather than uploading it again. The copy
 * goes through `writeAsset`, so it gets the same naming, the same re-hash and the same refusal as
 * an upload — an asset whose file has changed since it was read therefore stays linked instead of
 * being collected under a hash it no longer has, and the record that comes back shows which ones
 * those were. An asset already collected lands on the same name and is left alone rather than
 * copied twice.
 */
async function collect(
    session: ProjectSession,
    record: AtlasProjectRecord,
): Promise<CollectedAsset[]> {
    const collected: CollectedAsset[] = [];

    for (const asset of record.assets) {
        const from = asset.path;
        if (from === undefined || !isAbsolute(from)) continue;

        try {
            const bytes = new Uint8Array(await Bun.file(from).arrayBuffer());
            const written = await writeAsset(
                session.root,
                bytes,
                asset.name,
                asset.hash,
            );
            if (!written.ok) continue;

            asset.path = written.path;
            collected.push({ hash: asset.hash, from, path: written.path });
        } catch {
            // A linked file that has gone, or that cannot be read. The asset stays linked, and
            // the record is the report: it still says where the file was.
            continue;
        }
    }

    return collected;
}

/**
 * Delete what was asked for, and report what was actually there to delete.
 *
 * By now the JSON is written, so a failure in here leaves files nobody references rather than a
 * record pointing at files that are gone. Two paths are never deleted: one the record still
 * references — the list comes from the app's diff of *unreferenced* files, so a path in both
 * means the app and the record disagree, and deleting a live asset is the one mistake here that
 * cannot be undone — and one that is not there, which is not a deletion to report.
 */
async function remove(
    given: string[],
    root: string,
    record: AtlasProjectRecord,
): Promise<string[]> {
    const live = new Set(
        record.assets
            .map((asset) => asset.path)
            .filter((path): path is string => path !== undefined),
    );

    const removed: string[] = [];
    for (const path of given) {
        if (live.has(path)) continue;

        const absolute = join(root, path);
        if (!(await Bun.file(absolute).exists())) continue;

        await rm(absolute);
        removed.push(path);
    }

    return removed;
}

/**
 * The file itself.
 *
 * Two-space indent and a trailing newline, because this file is meant to be read, hand-edited and
 * diffed. Written through the same temp-file-and-rename as a written image, for the same reason:
 * a crash in the middle must not leave a project file that is not a project.
 */
async function writeProject(
    file: string,
    record: AtlasProjectRecord,
): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    await writeAtomically(
        file,
        new TextEncoder().encode(`${JSON.stringify(record, null, 2)}\n`),
    );
}
