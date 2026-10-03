import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    type AtlasProjectRecord,
} from "prompt-atlas-shared";
import { ASSETS_DIR } from "./asset";
import { parseRecord, type ProjectProblem } from "./project";
import { rememberAsset } from "./registry";
import { describeAsset, type AssetDigest } from "./scan";
import { isOpen, openSession } from "./sessions";

/**
 * Opening a project: the one call that turns a path into everything the canvas needs.
 *
 * It reads, hashes and parses every asset the record names, which is why verification is not a
 * feature of its own — a hash that does not match what the project recorded *is* a changed file,
 * and it falls out of work that had to happen anyway, because parameters are not stored and the
 * bytes have to be read in order to have them.
 *
 * Nothing in here fails because of one bad file. A missing or changed image is reported and the
 * node still appears: a project that will not open because a picture was moved is worse than a
 * project with a placeholder in it.
 */

/** One file in the project's `assets/`, as a listing sees it — `stat`, and no reads. */
export interface FileEntry {
    /** Relative to the root, which is the form the record uses too. */
    path: string;
    size: number;
    mtime: number;
}

/**
 * What became of one asset.
 *
 * `missing` covers two situations on purpose: a file that has gone, and an asset the record gives
 * no `path` for at all — one that was dropped and never uploaded. To the app they are the same
 * thing to do something about: no bytes to show, and something to offer the user.
 */
export type AssetState = "unchanged" | "changed" | "missing";

export interface OpenedAsset {
    /** The hash the project recorded, which is what its nodes refer to. */
    hash: string;
    state: AssetState;
    /**
     * The file as it is now, when there was something to read.
     *
     * For a **changed** asset, `digest.hash` is not `hash`: those bytes are a different image from
     * the one the project was saved with, and a cover has to be fetched under the **new** hash —
     * nothing lives under the recorded one any more. Both cases are why the registry is filled
     * with the hash of the file as it is, rather than the hash of the record.
     */
    digest?: AssetDigest | undefined;
    /** Why there is nothing to read, when there is nothing. */
    detail?: string | undefined;
}

export type OpenProblem =
    /** Not one of our files, a later version, or a field of the wrong shape. */
    | ProjectProblem
    /** A project file was found, but the folder it says its paths live in is gone. */
    | "ROOT_MISSING";

export interface OpenedProject {
    /** What the tab keeps in memory and sends with every call that acts on this project. */
    token: string;
    /** The record as read, with `root` resolved — the value the session holds, not the raw file. */
    record: AtlasProjectRecord;
    /** One entry per asset the record names, in its order, including the ones with no bytes. */
    assets: OpenedAsset[];
    /** What is in `assets/` right now. Orphans and missing files are worked out from this. */
    files: FileEntry[];
    /** Another tab already has this folder open. A warning to pass on, never a lock. */
    alreadyOpen: boolean;
}

export type OpenResult =
    | { ok: true; opened: OpenedProject }
    | { ok: false; code: OpenProblem; message: string };

/** A project that has been located but not yet opened. */
interface Located {
    root: string;
    file: string;
    record: AtlasProjectRecord;
}

type LocateResult =
    | { ok: true; at: Located }
    | { ok: false; code: OpenProblem; message: string };

/**
 * Turn a path into a project.
 *
 * Three shapes of path, and the design's §6 covers the first two: a **project file**, a **folder**
 * holding one, or **nothing at all** — which is how a project is created. §1 says saving a new
 * project asks for a `name` rather than a path, the app resolves that name under the default
 * projects root, and what arrives here is a folder that does not exist yet. Opening it registers a
 * session and nothing else: the first `save` is what writes a file. That keeps `open` from
 * creating anything on disk, so a path typed by mistake costs a warning rather than a stray folder.
 */
export async function openProject(path: string): Promise<OpenResult> {
    const located = await locate(path);
    if (!located.ok) return located;

    // Asked before this session exists, or the answer would always be yes.
    const alreadyOpen = isOpen(located.at.root);
    const session = openSession(located.at.root, located.at.file);

    return {
        ok: true,
        opened: {
            token: session.token,
            record: located.at.record,
            assets: await readAssets(session.root, located.at.record),
            files: await listAssets(session.root),
            alreadyOpen,
        },
    };
}

async function locate(path: string): Promise<LocateResult> {
    // A relative path is a *name*, and a name lives under the projects root; an absolute path is
    // taken as written. See the note on `projectsRoot` for why it is decided here.
    const wanted = isAbsolute(path) ? path : join(projectsRoot(), path);
    const found = await stat(wanted).catch(() => undefined);

    if (found?.isFile()) {
        const record = await read(wanted);
        if (!record.ok) return record;
        return fromFile(record.record, wanted);
    }

    if (found?.isDirectory()) return fromFolder(wanted);

    return fresh(wanted);
}

/**
 * The folder a project *name* lands in.
 *
 * §1 says saving a new project asks for a name rather than a path, and something has to turn that
 * name into a path. It cannot be the app: the app has no idea what the server's home directory
 * is, and telling it would mean an endpoint that exists only to hand out a path. So a relative
 * path is read as a name here, under the same default §1 names — and "configurable" means this
 * environment variable, in practice.
 *
 * Read per call rather than once at import, so a running server can be pointed somewhere else, and
 * so a test can point it at a temporary folder.
 */
function projectsRoot(): string {
    return Bun.env.ATLAS_PROJECTS_ROOT ?? join(homedir(), "atlas-projects");
}

/**
 * A project file that was found.
 *
 * The `root` comes from the record, not from where the file happens to sit — a `*.atlas.json`
 * dragged in from anywhere has to say what its relative paths are relative to, which is the whole
 * reason the field is stored. When that folder is gone the open is refused rather than half-done:
 * nothing relative can be resolved, and the app's answer is to ask the user where the project went.
 */
async function fromFile(
    record: AtlasProjectRecord,
    file: string,
): Promise<LocateResult> {
    const root = resolve(record.root);
    const where = await stat(root).catch(() => undefined);

    if (where?.isDirectory() !== true) {
        return {
            ok: false,
            code: "ROOT_MISSING",
            message: `${file} puts its files in ${root}, and that is not a folder`,
        };
    }

    return { ok: true, at: { root, file: resolve(file), record: { ...record, root } } };
}

/**
 * A folder that was pointed at.
 *
 * The project file inside it is the one named after the folder, which is the layout §1 uses — and
 * when there is only one candidate, that one, since a folder holding a single project is not a
 * question. More than one with none named after the folder is: picking one would be a guess about
 * which project the user meant.
 *
 * The **folder** decides `root` here even when the file says otherwise. Pointing at a folder is a
 * statement about where the project is, and the alternative is resolving this project's relative
 * paths against some other directory the file remembers.
 */
async function fromFolder(dir: string): Promise<LocateResult> {
    const here = resolve(dir);
    const candidates = (await readdir(here, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith(PROJECT_SUFFIX))
        .map((entry) => entry.name);

    const own = `${basename(here)}${PROJECT_SUFFIX}`;
    const chosen = candidates.includes(own) ? own : candidates[0];

    if (chosen === undefined) return fresh(here);

    if (candidates.length > 1 && !candidates.includes(own)) {
        return {
            ok: false,
            code: "NOT_A_PROJECT",
            message: `${here} holds more than one project file: ${candidates.join(", ")}`,
        };
    }

    const record = await read(join(here, chosen));
    if (!record.ok) return record;

    return {
        ok: true,
        at: {
            root: here,
            file: join(here, chosen),
            record: { ...record.record, root: here },
        },
    };
}

/** A project that has never been written: §1's "save asks for a name" starts here. */
function fresh(path: string): LocateResult {
    const absolute = resolve(path);
    const isFile = absolute.endsWith(PROJECT_SUFFIX);

    const root = isFile ? dirname(absolute) : absolute;
    const file = isFile
        ? absolute
        : join(absolute, `${basename(absolute)}${PROJECT_SUFFIX}`);

    return {
        ok: true,
        at: {
            root,
            file,
            record: {
                format: PROJECT_FORMAT,
                version: PROJECT_VERSION,
                root,
                name: basename(root),
                // Empty because it has never been written; see the note on the field.
                savedAt: "",
                assets: [],
                nodes: [],
                edges: [],
                viewport: { x: 0, y: 0, zoom: 1 },
            },
        },
    };
}

/** Read a project file and check it is one of ours. */
async function read(
    file: string,
): Promise<
    | { ok: true; record: AtlasProjectRecord }
    | { ok: false; code: ProjectProblem; message: string }
> {
    try {
        return parseRecord(await Bun.file(file).json());
    } catch {
        return { ok: false, code: "NOT_A_PROJECT", message: `${file} is not JSON` };
    }
}

/**
 * Read every asset the record names, and say what each one turned out to be.
 *
 * Sequential, because the work is disk and interleaving reads does not make a disk faster. Each
 * asset is registered under the hash of the file as it is *now*, which is the only hash anything
 * can be served under — for a changed file that is not the one the record knows, and the app has
 * to ask for the cover under the new one.
 */
async function readAssets(
    root: string,
    record: AtlasProjectRecord,
): Promise<OpenedAsset[]> {
    const opened: OpenedAsset[] = [];

    for (const asset of record.assets) {
        if (asset.path === undefined) {
            opened.push({
                hash: asset.hash,
                state: "missing",
                detail: "the project records no path for it",
            });
            continue;
        }

        const absolute = isAbsolute(asset.path)
            ? asset.path
            : join(root, asset.path);

        try {
            const digest = await describeAsset(absolute);
            rememberAsset(digest.hash, digest.path);
            opened.push({
                hash: asset.hash,
                state: digest.hash === asset.hash ? "unchanged" : "changed",
                digest,
            });
        } catch {
            opened.push({
                hash: asset.hash,
                state: "missing",
                detail: `${absolute} could not be read`,
            });
        }
    }

    return opened;
}

/**
 * What is in `assets/`, without opening a single file.
 *
 * Flat, because §1's layout is flat, and `stat` only — the app compares this against the record's
 * relative paths and its own new files to work out what is an orphan and what has gone, and none
 * of that needs the bytes.
 */
async function listAssets(root: string): Promise<FileEntry[]> {
    const dir = join(root, ASSETS_DIR);
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);

    const files: FileEntry[] = [];
    for (const entry of entries) {
        if (!entry.isFile()) continue;

        const info = await stat(join(dir, entry.name));
        files.push({
            path: `${ASSETS_DIR}/${entry.name}`,
            size: info.size,
            mtime: Math.round(info.mtimeMs),
        });
    }

    // Sorted, so that one folder always produces one answer.
    return files.sort((left, right) => left.path.localeCompare(right.path));
}
