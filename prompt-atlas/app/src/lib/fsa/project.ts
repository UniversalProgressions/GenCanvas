import {
    ASSETS_DIR,
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    describeBytes,
    isImageFileName,
    parseRecord,
    storedName,
    type AtlasProjectRecord,
    type BytesDigest,
    type ProjectProblem,
} from '../../domain';
import type { FileHandle, FolderHandle } from './surface';
import { temporaryNames, temporaryToken, writeDocument, refusedForPermission } from './write';

/**
 * A project as a folder: opening it, and writing it back.
 *
 * This is everything the server's `open.ts`, `save.ts` and `asset.ts` did, minus the filesystem and
 * minus the transport, plus the two things a browser has to say for itself. What it is *not* is a
 * different design: the rules are the ones those files had, and `local-files.md` §3 lists why they
 * survive — the record's reader, the three refusals, the version rule, the naming of a written image,
 * the bound on deletion. None of them ever knew about HTTP.
 *
 * ## What is genuinely new here
 *
 * **A path in a record is untrusted input.** A `*.atlas.json` may have been hand-edited, and under
 * FSA a path is walked rather than resolved — so `relative()` refuses anything that could leave the
 * folder: an absolute path, a `..`, a `\\`. The server could resolve and then check; here the walk is
 * the check, and a path that fails it reads as `missing` rather than as an error, because that is what
 * it is: an asset nobody can reach.
 *
 * **Absolute paths read as missing, and that is the honest answer.** A record written before this had
 * a *link* for an image that was imported from elsewhere and never collected (§5.3). No permission this
 * app holds reaches it, so it is `missing` with a note — the same thing an image that had been deleted
 * already got, which is why nothing new has to be taught to say it.
 *
 * **A permission is asked for at the door, once.** Opening asks for write access even before it reads
 * anything: one prompt, at the picker or at the drop (§4), covering both halves of what a project is
 * for. A folder the browser will only let this tab read is refused as `NOT_ALLOWED` rather than opened
 * — a project somebody can edit and not save is a trap, and the honest thing is to say so at the
 * beginning rather than after an hour's work.
 */

/** One file in the project's `assets/`, as a listing reports it. */
export interface ProjectFile {
    /** Relative to the project folder, which is the form the record uses too. */
    path: string;
    size: number;
    mtime: number;
}

/** What became of one image the record names. */
export interface AssetReport {
    /** The hash the project recorded, which is what its nodes refer to. */
    hash: string;
    state: 'unchanged' | 'changed' | 'missing';
    /** Why there is nothing to read, when there is nothing. */
    note?: string | undefined;
    /**
     * The file as it is now, when there was one to read.
     *
     * For a **changed** asset `digest.hash` is not `hash`: those bytes are a different picture from the
     * one the project was saved with, and a cover has to be shown from the *new* hash — nothing lives
     * under the recorded one any more. Computing it is not extra work: parameters are never stored, so
     * every asset is read and parsed on open anyway, and the hash falls out of bytes that had to be read.
     */
    digest?: (BytesDigest & { size: number; mtime: number }) | undefined;
    /**
     * The file itself, when the bytes are in this tab's hands.
     *
     * A `File` from `getFile()` is a claim on the bytes rather than the bytes, so carrying one costs
     * nothing and buys two things: an object URL the canvas can point a cover at, read lazily by the
     * browser (§4), and bytes the inspector can parse when a heavy section is opened without any
     * request. The same member is what makes an image "on hand" for the app's own bookkeeping —
     * `canvas/assets.ts` is where that lives, and `localFile()` is how everything above asks.
     */
    file?: File | undefined;
}

export type OpenProblem =
    /** Not one of ours, a later version, or a field of the wrong shape. */
    | ProjectProblem
    /** The folder is there but this tab is not allowed to write in it (`NOT_ALLOWED` below). */
    | 'NOT_ALLOWED'
    /** A remembered handle whose folder has gone, or that cannot be listed at all. */
    | 'FOLDER_GONE'
    /** Stopped before the last asset, or the budget ran out reading them. */
    | 'ABORTED';

export interface OpenedProject {
    /** The project file's name inside the folder. */
    file: string;
    /** Whether the folder had one. False is a **new** project, not a failure (§4). */
    existing: boolean;
    /** The record as read, with `root` and `name` the folder's. */
    record: AtlasProjectRecord;
    /** One report per asset the record names, in its order, including the ones with no bytes. */
    images: AssetReport[];
    /** What is in `assets/` right now — the housekeeping panel's four questions are answered from this. */
    files: ProjectFile[];
    /** The project file's `lastModified` when it was read, for the save's freshness check. */
    stamp: number;
    /** Half-finished saves of this project found in the folder, by name. */
    leftovers: string[];
}

export type OpenResult =
    | { ok: true; opened: OpenedProject }
    | { ok: false; code: OpenProblem; message: string };

/**
 * Whether a folder already holds a project of its own — the question the shell has to answer *before*
 * it opens one, because the answer is what decides whether opening a folder **replaces** the canvas
 * or **adopts** it (§4).
 *
 * The rule is the one `openProject` applies, asked one step earlier: the candidate file, and whether
 * it is there. Listing the folder is the whole of the work — no record is read and no asset is
 * touched — and the price of it is one root listing, which is a handful of names because the pictures
 * live one level down in `assets/`.
 *
 * The three lines of listing are `openProject`'s own, written twice rather than shared: handing the
 * listing out of the open would be more surface than the duplication costs, and the rule that has to
 * agree — `locateIn` — is the one function both call.
 *
 * It also does **not** ask whether this tab may write, which is the first thing `openProject` does:
 * `ensureWritable()` calls `requestPermission`, and a request is a prompt. A question about what a folder
 * *holds* must not make a dialog appear, so this is a listing and nothing else. A folder it cannot
 * list answers `FOLDER_GONE`, and the open that follows is where a missing grant is reported.
 */
export type ProjectPresence =
    | { ok: true; file: string; existing: boolean }
    | { ok: false; code: OpenProblem; message: string };

export async function projectPresence(
    folder: FolderHandle,
): Promise<ProjectPresence> {
    let names: string[];
    try {
        names = await folder.files();
    } catch (cause) {
        return { ok: false, code: 'FOLDER_GONE', message: `${folder.name}: ${String(cause)}` };
    }

    const located = locateIn(names, folder.name);
    if (!located.ok) return located;

    return { ok: true, file: located.file, existing: names.includes(located.file) };
}

export type SaveProblem =
    | ProjectProblem
    /** A path to delete that was not inside `assets/`. */
    | 'PATH_OUTSIDE_ROOT'
    /** The file on disk is not the one this tab opened. */
    | 'PROJECT_CHANGED_ON_DISK'
    | 'NOT_ALLOWED'
    /** Stopped before anything was written, so the target is exactly as it was. */
    | 'ABORTED'
    /** The write itself failed — permission, quota, a folder the browser will not write to. */
    | 'WRITE_FAILED'
    /** The temporary went down and did not read back as a document. The target was not touched. */
    | 'NOT_VERIFIED'
    /** It went into place and still does not read back. The one case with nothing to fall back on. */
    | 'TARGET_UNVERIFIED';

export interface SaveRequest {
    /** The record as the tab has it. Untrusted here, exactly as a request body was. */
    record: unknown;
    /** The `lastModified` this tab read when it opened. */
    stamp: number;
    /** The exact paths the user confirmed for deletion, as the panel showed them. */
    removeAssets?: readonly string[] | undefined;
    /**
     * Write over a file that changed on disk.
     *
     * Only ever after the user was told and chose this tab's version. Never as a retry: a retry that
     * skips the check is the one way a save can lose the work the check exists to protect.
     */
    force?: boolean | undefined;
}

export type SaveResult =
    | {
          ok: true;
          /** The record as written: a fresh `savedAt`, a `root` that is the folder's name. */
          record: AtlasProjectRecord;
          /** Only the paths that were there to delete; the caller asked for the rest. */
          removed: string[];
          /** Whether the document reached the target by a rename (§5.1). Reported rather than acted
           * on: the notice that was going to read it was dropped with the dead keys (2026-10-03), and
           * a test is what asserts the two paths now. */
          atomic: boolean;
          /** The project file's `lastModified` now, which is the next save's baseline. */
          stamp: number;
      }
    | {
          ok: false;
          code: SaveProblem;
          message: string;
          /** A temporary still on disk, when the failure left one — the save that is recoverable. */
          leftover?: string | undefined;
      };

/**
 * Open the project in a folder, or start one.
 *
 * The order is the door's, and it is deliberate: **permission first**, then the listing, then the
 * record, then every asset. A tab that cannot write is told so before it has read anything, and a
 * folder whose project file will not parse costs one read rather than a hundred.
 *
 * The `signal` is checked **between assets and nowhere else**, because that loop is the only thing
 * here that runs once per picture: it is what a budget of a few hundred files is spent on, and the
 * only place a stop can act without leaving a half-read project behind. Everything before it is a
 * handful of calls that either answer or throw.
 */
export async function openProject(
    folder: FolderHandle,
    signal?: AbortSignal,
): Promise<OpenResult> {
    if (!(await ensureWritable(folder))) {
        return {
            ok: false,
            code: 'NOT_ALLOWED',
            message: `${folder.name}: the browser will not give this page write access`,
        };
    }

    let names: string[];
    try {
        names = await folder.files();
    } catch (cause) {
        return { ok: false, code: 'FOLDER_GONE', message: `${folder.name}: ${String(cause)}` };
    }

    const located = locateIn(names, folder.name);
    if (!located.ok) return located;

    const file = located.file;
    const existing = names.includes(file);
    const stamp = existing ? await stampOf(folder, file) : 0;

    const record = existing
        ? await read(folder, file, folder.name)
        : { ok: true as const, record: fresh(folder.name) };
    if (!record.ok) return record;

    const images = await readAssets(folder, record.record, signal);
    if (images === undefined) {
        return { ok: false, code: 'ABORTED', message: 'stopped before the assets were read' };
    }

    return {
        ok: true,
        opened: {
            file,
            existing,
            record: record.record,
            images,
            files: await listAssets(folder),
            stamp,
            // The recovery door from §5.1: a save that died between the temporary and the rename left
            // one behind, and this is where the next open notices — by shape, not by a fixed name.
            leftovers: temporaryNames(file, names),
        },
    };
}

/**
 * Write the record, then do the deletions.
 *
 * The order is the server's and so is the reason: a save that failed halfway is worse than one that
 * never happened, the JSON goes down **before** anything is deleted because a deleted file whose path
 * is still in the record cannot be recovered, and every refusal happens before either.
 */
export async function saveProject(
    folder: FolderHandle,
    file: string,
    request: SaveRequest,
    signal?: AbortSignal,
): Promise<SaveResult> {
    // The one moment a stop may act on a save. A save is a single document written once, and a stop
    // that landed between the temporary and the rename would be exactly the failure §5.1 exists to
    // prevent — so the answer to "stop" is "this save never started" rather than "half of it did".
    if (signal?.aborted === true) {
        return { ok: false, code: 'ABORTED', message: 'stopped before anything was written' };
    }

    const read = parseRecord(request.record);
    if (!read.ok) return read;

    if (!(await ensureWritable(folder))) {
        return {
            ok: false,
            code: 'NOT_ALLOWED',
            message: `${folder.name}: the browser will not give this page write access`,
        };
    }

    const outside = outsideAssets(request.removeAssets ?? []);
    if (outside !== undefined) {
        return {
            ok: false,
            code: 'PATH_OUTSIDE_ROOT',
            message: `${outside} is not inside the project's ${ASSETS_DIR}/`,
        };
    }

    const changed = request.force === true ? undefined : await changedOnDisk(folder, file, request.stamp);
    if (changed !== undefined) {
        return { ok: false, code: 'PROJECT_CHANGED_ON_DISK', message: changed };
    }

    const written: AtlasProjectRecord = {
        ...read.record,
        // The folder decides, never the record — the invariant the server's token carried, in the
        // place where there is no token any more (§4).
        root: folder.name,
        name: read.record.name === '' ? folder.name : read.record.name,
        savedAt: new Date().toISOString(),
    };

    const bytes = new TextEncoder().encode(`${JSON.stringify(written, null, 2)}\n`);

    // **A refused write is asked about and tried again** (2026-10-03, at the user's suggestion: "ask
    // for the permission, and then finish the save"). Asking again is only worth anything because the
    // refusal happened *after* the check above said yes — a grant revoked between the two, a folder the
    // browser has decided not to write to. One prompt, one retry, and then the failure is the failure.
    //
    // One token for both attempts, deliberately: the second attempt writes the same temporary by
    // name, where a fresh token would leave the first attempt's temporary beside a copy of itself.
    const token = temporaryToken();
    let result = await writeDocument(folder, file, bytes, readsAsRecord, token);
    if (!result.ok && result.code === 'NOT_ALLOWED' && (await askedForWrite(folder))) {
        result = await writeDocument(folder, file, bytes, readsAsRecord, token);
    }

    if (!result.ok) {
        return {
            ok: false,
            code: result.code === undefined ? 'WRITE_FAILED' : result.code,
            message: result.message ?? 'the write failed',
            leftover: result.leftover,
        };
    }

    return {
        ok: true,
        record: written,
        removed: await remove(folder, request.removeAssets ?? [], written),
        atomic: result.atomic,
        // The target's own timestamp as it stands *after* the write. The session keeps it as the next
        // save's baseline, and without it that save would compare against the timestamp from before
        // this one and call its own work a change made by somebody else.
        stamp: await stampOf(folder, file),
    };
}

/** The project file this folder holds, or the one a new project would be written to. */
export function locateIn(
    names: readonly string[],
    folderName: string,
): { ok: true; file: string } | { ok: false; code: OpenProblem; message: string } {
    const candidates = names.filter((name) => name.endsWith(PROJECT_SUFFIX)).sort();
    const own = `${folderName}${PROJECT_SUFFIX}`;

    // Named after the folder when it is there, because that is the one a person made. The only
    // candidate otherwise: a folder holding one project is not a question.
    if (candidates.includes(own)) return { ok: true, file: own };
    const first = candidates[0];
    if (first === undefined) return { ok: true, file: own };

    if (candidates.length > 1) {
        return {
            ok: false,
            code: 'NOT_A_PROJECT',
            message: `${folderName} holds more than one project file: ${candidates.join(', ')}`,
        };
    }

    return { ok: true, file: first };
}

/**
 * A folder with no project file in it *is* a new project (§4).
 *
 * `root` and `name` are the folder's name because that is the only name this side has for it, and
 * because a record that has never been written is going to be written into it in a moment.
 * `savedAt` is empty on purpose: see the note on the field — it is what says "never saved", and the
 * save is what puts a time there.
 */
function fresh(folderName: string): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        root: folderName,
        name: folderName,
        savedAt: '',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
    };
}

/** Read a project file and check it is one of ours. */
async function read(
    folder: FolderHandle,
    file: string,
    folderName: string,
): Promise<
    | { ok: true; record: AtlasProjectRecord }
    | { ok: false; code: OpenProblem; message: string }
> {
    const handle = await folder.file(file);
    if (handle === undefined) {
        return { ok: false, code: 'NOT_A_PROJECT', message: `${file} is not there` };
    }

    let value: unknown;
    try {
        const { bytes } = await handle.read();
        value = JSON.parse(new TextDecoder().decode(bytes));
    } catch (error) {
        return { ok: false, code: 'NOT_A_PROJECT', message: `${file} is not JSON: ${String(error)}` };
    }

    const read = parseRecord(value);
    if (!read.ok) return read;

    // The folder's name, not the record's `root`: it is documentation now, and the thing the user
    // pointed at is what a `name` means (§4).
    return { ok: true, record: { ...read.record, root: folderName, name: folderName } };
}

/**
 * Every asset the record names, in its order. Sequential: the work is the disk.
 *
 * `undefined` means the caller stopped it or the budget ran out — not that the project has no
 * images, which is an empty array and a different answer. The check sits *before* each read rather
 * than after, so the loop stops without starting work nobody is waiting for any more.
 */
async function readAssets(
    folder: FolderHandle,
    record: AtlasProjectRecord,
    signal: AbortSignal | undefined,
): Promise<AssetReport[] | undefined> {
    const reports: AssetReport[] = [];

    for (const asset of record.assets) {
        if (signal?.aborted === true) return undefined;
        reports.push(await readAsset(folder, asset.hash, asset.path));
    }

    return reports;
}

/** One asset, as it is on disk right now. */
export async function readAsset(
    folder: FolderHandle,
    hash: string,
    path: string | undefined,
): Promise<AssetReport> {
    if (path === undefined) {
        return { hash, state: 'missing', note: 'the project records no path for it' };
    }

    const where = await locate(folder, path);
    if (where === undefined) {
        return { hash, state: 'missing', note: `${path} is not somewhere this page may read` };
    }

    const handle = await where.at.file(where.name);
    if (handle === undefined) {
        return { hash, state: 'missing', note: `${path} is not in the folder` };
    }

    try {
        // `blob()` and `info()` rather than `read()`: the bytes are wanted for the digest, and the
        // `File` is wanted *unread* so that a cover can be served from it lazily. Two calls into the
        // handle, neither of which pulls a picture off the disk by itself.
        const blob = await handle.blob();
        const info = await handle.info();
        const digest = await describeBytes(
            new Uint8Array(await blob.arrayBuffer()) as Uint8Array<ArrayBuffer>,
        );

        return {
            hash,
            // The hash we just computed is the file's own, and comparing it with the recorded one *is*
            // the verification — it falls out of bytes that had to be read for the parameters anyway.
            state: digest.hash === hash ? 'unchanged' : 'changed',
            digest: { ...digest, size: info.size, mtime: info.lastModified },
            file: new File([blob], handle.name, {
                lastModified: info.lastModified,
                type: blob.type,
            }),
        };
    } catch (error) {
        return { hash, state: 'missing', note: `${path}: ${String(error)}` };
    }
}

/** What is in `assets/` right now. A listing: sizes and timestamps, never the bytes. */
export async function listAssets(folder: FolderHandle): Promise<ProjectFile[]> {
    const assets = await folder.folder(ASSETS_DIR);
    if (assets === undefined) return [];

    const files: ProjectFile[] = [];
    for (const name of await assets.files()) {
        const handle = await assets.file(name);
        if (handle === undefined) continue;

        try {
            const info = await handle.info();
            files.push({ path: `${ASSETS_DIR}/${name}`, size: info.size, mtime: info.lastModified });
        } catch {
            // A file that cannot even be asked its size is not one to offer for deletion.
            continue;
        }
    }

    return files.sort((left, right) => (left.path < right.path ? -1 : 1));
}

/**
 * Write one image into `assets/`, and say where it landed.
 *
 * The bytes are hashed again here and checked against the hash the caller claimed, which is the whole
 * reason a hash is claimed: the identity in the project file was computed on the other side, and the
 * only thing that makes the two agree is reading the same bytes twice. A mismatch is refused rather
 * than repaired — writing the file under this side's own hash would hide either a corruption or a bug.
 */
export async function writeAsset(
    folder: FolderHandle,
    bytes: Uint8Array<ArrayBuffer>,
    name: string,
    claimedHash: string,
): Promise<
    | { ok: true; path: string; size: number; mtime: number }
    | {
          ok: false;
          /**
           * `NOT_ALLOWED` is separate from `WRITE_FAILED` so that a permission refusal can be
           * *answered* — see the retry below — and so that the report the panel shows names the
           * permission rather than the disk.
           */
          code: 'NOT_AN_IMAGE' | 'HASH_MISMATCH' | 'NOT_ALLOWED' | 'WRITE_FAILED';
      }
> {
    const fileName = baseName(name);
    if (!isImageFileName(fileName)) return { ok: false, code: 'NOT_AN_IMAGE' };

    const digest = await describeBytes(bytes);
    if (digest.hash !== claimedHash) return { ok: false, code: 'HASH_MISMATCH' };

    const stored = storedName(fileName, digest.hash);
    const relative = `${ASSETS_DIR}/${stored}`;

    async function once(): Promise<
        | { ok: true; path: string; size: number; mtime: number }
        | { ok: false; code: 'NOT_ALLOWED' | 'WRITE_FAILED' }
    > {
        try {
            const assets = await folder.createFolder(ASSETS_DIR);

            // The same asset arriving twice — a save retried after a failure — is not a reason to write it
            // again, and the name is the same string both times. `createFile` on a name that is already
            // there hands back the file that is there rather than truncating it, so the check has to be a
            // look before the create rather than a test of what came back.
            const existing = await assets.file(stored);
            if (existing === undefined) await (await assets.createFile(stored)).write(bytes);

            const written = await (await assets.file(stored))?.info();
            if (written === undefined) return { ok: false, code: 'WRITE_FAILED' };

            return { ok: true, path: relative, size: written.size, mtime: written.lastModified };
        } catch (error) {
            return {
                ok: false,
                code: refusedForPermission(error) ? 'NOT_ALLOWED' : 'WRITE_FAILED',
            };
        }
    }

    // The same answer the record gets, for the same reason: a picture the browser refused for
    // permission is a picture to ask about rather than to report as unwritable. One ask, one retry,
    // and then it is a refusal the panel names.
    let written = await once();
    if (!written.ok && written.code === 'NOT_ALLOWED' && (await askedForWrite(folder))) {
        written = await once();
    }

    return written;
}

/**
 * Delete what was asked for, and report what was really there.
 *
 * By now the document is written, so a failure in here leaves files nobody references rather than a
 * record pointing at files that are gone. Two paths are never deleted: one the written record still
 * names — the list comes from the panel's diff of *unreferenced* files, so a path in both means the app
 * and the record disagree, and deleting a live asset is the one mistake here that cannot be undone —
 * and one that is not there, which is not a deletion to report.
 */
async function remove(
    folder: FolderHandle,
    given: readonly string[],
    record: AtlasProjectRecord,
): Promise<string[]> {
    const live = new Set(
        record.assets.map((asset) => asset.path).filter((path): path is string => path !== undefined),
    );

    const removed: string[] = [];
    for (const path of given) {
        if (live.has(path)) continue;

        const where = await locate(folder, path);
        if (where === undefined) continue;
        if ((await where.at.file(where.name)) === undefined) continue;

        try {
            await where.at.remove(where.name);
            removed.push(path);
        } catch {
            continue;
        }
    }

    return removed;
}

/** The first of these paths that is not inside `assets/`, if any. */
function outsideAssets(given: readonly string[]): string | undefined {
    for (const path of given) {
        const parts = relative(path);
        // The whole list is refused rather than the offending entry filtered out: it is one request
        // the user confirmed as a whole, and honouring part of it is not something they could reason
        // about. `assets-old/` fails the first-segment test, which is the point of testing it.
        if (parts === undefined || parts[0] !== ASSETS_DIR) return path;
    }
    return undefined;
}

/** Why the file on disk is not the one this tab opened, or undefined when it is. */
async function changedOnDisk(
    folder: FolderHandle,
    file: string,
    stamp: number,
): Promise<string | undefined> {
    const handle = await folder.file(file);
    // No file at all is not a conflict: a project that has never been saved has nothing to lose by
    // being written.
    if (handle === undefined) return undefined;

    const info = await handle.info();
    if (info.lastModified === stamp) return undefined;

    return stamp === 0
        ? `${file} already exists, and this tab never read it`
        : `${file} has changed on disk since this tab read it`;
}

/** When the project file was last written, or 0 when there is none. */
async function stampOf(folder: FolderHandle, file: string): Promise<number> {
    const handle = await folder.file(file);
    return handle === undefined ? 0 : (await handle.info()).lastModified;
}

/** Whether this tab may write in the folder, asking if the grant is only a question. */
export async function ensureWritable(folder: FolderHandle): Promise<boolean> {
    if ((await folder.permission()) === 'granted') return true;
    return askedForWrite(folder);
}

/**
 * Ask for write access, whatever the folder says the grant is.
 *
 * The retry's step, and separate from `ensureWritable`'s check on purpose: a browser that refuses a
 * write is refusing *even though* `permission()` said `granted`, so asking again has to be an ask
 * rather than another look at the same answer. Asking when the grant is already there is not a
 * second prompt — the API answers `granted` without one — which is why this is safe to call on a
 * failure that turns out to be about something else entirely.
 *
 * A `request()` that throws is an answer too: with no user gesture left, Chromium refuses to ask, and
 * "we could not ask" and "the user said no" lead to the same place — the save reports what it could
 * not do rather than crashing on the way.
 */
async function askedForWrite(folder: FolderHandle): Promise<boolean> {
    try {
        return (await folder.request()) === 'granted';
    } catch {
        return false;
    }
}

/**
 * The path in a record, as a list of segments — or nothing when it may leave the folder.
 *
 * A project file is input, and a path is walked here rather than resolved, so this is where the walk is
 * made safe. Absolute paths are refused because FSA cannot reach one anyway (§5.3): an old record's
 * linked image is unreachable, and saying so is better than half-walking it. `..` is refused because a
 * record could otherwise name a file anywhere the page can reach, which would make the deletion bound
 * below decorative.
 */
function relative(path: string): string[] | undefined {
    if (path === '' || path.startsWith('/') || path.startsWith('\\')) return undefined;
    if (/^[A-Za-z]:/.test(path)) return undefined;

    const parts = path.split(/[\\/]/).filter((part) => part !== '');
    if (parts.length === 0) return undefined;
    if (parts.some((part) => part === '.' || part === '..')) return undefined;

    return parts;
}

/** The folder a path names, and its last segment — or nothing when the path may not be walked. */
async function locate(
    folder: FolderHandle,
    path: string,
): Promise<{ at: FolderHandle; name: string } | undefined> {
    const parts = relative(path);
    if (parts === undefined) return undefined;

    const name = parts[parts.length - 1];
    if (name === undefined) return undefined;

    let at = folder;
    for (const part of parts.slice(0, -1)) {
        const next = await at.folder(part);
        if (next === undefined) return undefined;
        at = next;
    }

    return { at, name };
}

/** The last segment of a name, because a name and a path are not the same promise. */
function baseName(name: string): string {
    const parts = name.split(/[\\/]/);
    return parts[parts.length - 1] ?? name;
}

/** The reader the write's read-back is given: a document that is not a record did not land. */
function readsAsRecord(bytes: Uint8Array<ArrayBuffer>): boolean {
    try {
        return parseRecord(JSON.parse(new TextDecoder().decode(bytes))).ok;
    } catch {
        return false;
    }
}
