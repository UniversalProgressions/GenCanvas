import type { AtlasProjectRecord, ProjectViewport } from '../domain';
import type { AtlasEdge, AtlasNode } from './canvas/types';
import { PROJECT_BUDGET_MS, deadline, type Deadline } from './deadline';
import {
    ensureWritable,
    openProject,
    projectPresence,
    saveProject,
    writeAsset,
    type AssetReport,
    type OpenProblem,
    type ProjectFile,
    type ProjectPresence,
    type SaveProblem,
} from './fsa/project';
import type { FolderHandle, Fsa, RememberedFolder, Support } from './fsa/surface';
import type { MessageKey } from './i18n/messages';
import { graphFromProject, withWritten, type PendingUpload } from './project';

/**
 * One tab's project: which folder is open, what is running, and what to tell the user.
 *
 * The shell renders this and nothing else about projects, which is why it exists: `App.svelte` owns a
 * canvas, a selection, a skipped-files panel and the layout, and a fifth thing of this size inside it
 * would be the file that has everything in it. Nothing here knows there is a canvas — `open` hands back
 * a graph for the shell to place — so the whole protocol is testable in the logic lane against a folder
 * that answers without a disk.
 *
 * **The seam moved down.** It used to be a `ProjectSource` the entry point injected, partly to keep the
 * server's types out of the rest of the app. There is no server. What it is now is the File System
 * Access surface (`fsa/surface.ts`), which is where a test *can* reach — the fake in `tests/fake-fs.ts`
 * is a folder, and the real one is a browser's — and the project logic above it is plain functions
 * (`fsa/project.ts`) that this module calls directly. One indirection fewer, and the same thing bought:
 * this module and everything under it are testable without a disk.
 *
 * Every call goes through a `deadline`, and every deadline is released: a budget that was never spent
 * still holds a timer, and a timer nobody cleared is how a test process hangs. The budget is not
 * decoration — there is no wire to abort any more (§5.4 of the design), so what `signal` bounds is
 * the only thing left that can run long: the loop over a project's assets, and the writes a save
 * makes before its record. Both check it between items, which is the one place a stop can land
 * without leaving something half-done.
 */
export interface OpenProject {
    /** The folder the user gave. Every read and every write goes through it. */
    folder: FolderHandle;
    /** Its name, which is what the record's `root` and `name` now mean (§4). */
    name: string;
    /** The project file's name inside it. */
    file: string;
    /** Whether the folder had one. False until the first save. */
    existing: boolean;
    /** The record as it was read, or as it was last written: the baseline the next save sends. */
    record: AtlasProjectRecord;
    /** What was in `assets/` when it was opened, kept live by the saves since. */
    files: ProjectFile[];
    /** What became of every asset the record names, in its order. */
    images: AssetReport[];
    /** Half-finished saves found in the folder, by name. What the next open offers. */
    leftovers: string[];
    /** The project file's `lastModified` as this tab last saw it — the save's freshness check. */
    stamp: number;
}

/** The part of a save the canvas does not decide. */
export interface SaveOptions {
    /** Write over a file that changed on disk, after the user was told and chose this tab's version. */
    force?: boolean | undefined;
    /** Files to delete, named exactly as the panel showed them. */
    removeAssets?: string[] | undefined;
}

export interface Busy {
    kind: 'open' | 'save';
    /** Images finished, over the total — which counts the write itself as the last one. */
    done: number;
    total: number;
}

export interface Notice {
    key: MessageKey;
    /** Our own words for it, when there are any. */
    detail?: string | undefined;
}

/** An image that could not be written into the project, and why. */
export interface RefusedUpload {
    name: string;
    code: FailureCode;
}

/** How long one operation may take. Two, because they are two things a user waits for. */
export interface Budgets {
    /** Opening a folder: the listing, the record, and every asset it names. */
    open: number;
    /** A save: every image with no home, then the record, then the deletions. */
    save: number;
}

/** A graph, and where the viewport was looking: everything the shell needs to replace the canvas. */
export interface Graph {
    nodes: AtlasNode[];
    edges: AtlasEdge[];
    viewport: ProjectViewport;
}

export interface ProjectSession {
    readonly project: OpenProject | undefined;
    readonly busy: Busy | undefined;
    readonly notice: Notice | undefined;
    readonly refused: RefusedUpload[];
    /** The folders this browser has been given before, newest first. */
    readonly recent: RememberedFolder[];
    /**
     * What this browser has of the API, asked at load rather than after a button does nothing.
     *
     * Forwarded rather than derived: `browser.ts` is the only module that touches a global, and the
     * shell renders this answer (§5.4). Four members rather than a flag since 2026-10-03 — "no API" and
     * "an older half of it" are different things, and the shell says a different sentence for each.
     */
    readonly support: Support;

    /**
     * Open a folder the user has just handed over — picked, or dropped.
     *
     * One entry rather than one per door, deliberately: how a folder arrived is the shell's business
     * (it owns the picker's answer, the drop event, and the question "this replaces what is on
     * screen"), and what the session does with one is the same either way.
     */
    open(folder: FolderHandle): Promise<Graph | undefined>;

    /**
     * Whether a folder already holds a project, asked *before* an open.
     *
     * The shell needs it, and the shell cannot tell: a folder with no project file of its own is a
     * new project (§4), and the difference between that and an existing one is whether opening the
     * folder replaces the canvas or adopts it. One listing, no read, and no permission request —
     * see `projectPresence` for why that matters.
     */
    hasProject(folder: FolderHandle): Promise<ProjectPresence>;

    /**
     * Write everything that has no home yet, then the record.
     *
     * The record comes in from the caller rather than being built here, because building it needs the
     * canvas — the nodes, the edges, the viewport. What this adds is the part the canvas cannot know:
     * where each written image landed.
     */
    save(
        record: AtlasProjectRecord,
        pending?: PendingUpload[],
        options?: SaveOptions,
    ): Promise<boolean>;

    /** Stop whatever is running. The work it is in the middle of is left where it is. */
    stop(): void;

    /** Forget the notice, and the refusals it was reporting. */
    dismiss(): void;

    /** Drop one of the remembered folders, for one that no longer opens. */
    forget(name: string): Promise<void>;

    /** Let go of the open project on the way out. */
    release(): void;
}

/**
 * Everything that can go wrong, in one union.
 *
 * It is the union of what the layers below can refuse with, and it is closed on purpose: a code without
 * a sentence is a compile error here, which is what a code arriving over a wire could never be.
 */
export type FailureCode =
    | OpenProblem
    | SaveProblem
    | 'NOT_AN_IMAGE'
    | 'HASH_MISMATCH'
    /**
     * The work was stopped — by the user, or by its deadline.
     *
     * One code for both, deliberately: the deadline cannot tell the two apart and the caller who set the
     * budget can. `deadline.ts` remembers which, and the notice asks it.
     */
    | 'ABORTED';

/**
 * What to say about a failure, in the user's language.
 *
 * A `Record` over the codes rather than a switch, for the reason the issue labels are: a code without a
 * key does not compile.
 */
const FAILURE_KEYS: Record<Exclude<FailureCode, 'ABORTED'>, MessageKey> = {
    NOT_A_PROJECT: 'project.error.notAProject',
    VERSION_TOO_NEW: 'project.error.versionTooNew',
    MALFORMED: 'project.error.malformed',
    NOT_ALLOWED: 'project.error.notAllowed',
    FOLDER_GONE: 'project.error.folderGone',
    PATH_OUTSIDE_ROOT: 'project.error.pathOutsideRoot',
    PROJECT_CHANGED_ON_DISK: 'project.error.changedOnDisk',
    WRITE_FAILED: 'project.error.writeFailed',
    NOT_VERIFIED: 'project.error.notVerified',
    TARGET_UNVERIFIED: 'project.error.targetUnverified',
    NOT_AN_IMAGE: 'project.error.notAnImage',
    HASH_MISMATCH: 'project.error.hashMismatch',
};

/** What to say about something refused, for a caller holding only its code. */
export function failureKey(code: FailureCode): MessageKey {
    return code === 'ABORTED' ? 'project.notice.stopped' : FAILURE_KEYS[code];
}

/**
 * The listing, a save later: what it deleted is gone, and what it wrote is there.
 *
 * Without it, every file a save wrote would be *absent* from the folder as far as anything asking the
 * listing afterwards could tell — the panel would offer a file it had just written for deletion, and
 * call the record's own new paths missing.
 */
function listingAfter(
    files: ProjectFile[],
    added: ProjectFile[],
    removed: string[],
): ProjectFile[] {
    const gone = new Set(removed);
    const kept = files.filter((file) => !gone.has(file.path));
    const known = new Set(kept.map((file) => file.path));

    // A file the listing already has is not added twice: the same bytes under the same name are one
    // file, and the save's write skipped writing it rather than writing it again.
    return [...kept, ...added.filter((file) => !known.has(file.path))];
}

export function projectSession(
    fs: Fsa,
    budgets: Budgets = {
        open: PROJECT_BUDGET_MS,
        save: PROJECT_BUDGET_MS,
    },
): ProjectSession {
    /**
     * `$state.raw`, because this holds a **folder handle**, and a handle is an identity: the surface
     * maps the handle it hands out to the browser's own object, and a proxy is not that object —
     * `rawOf` in `fsa/browser.ts` has the whole story, including the save that failed because of it.
     * Nothing here is mutated in place (an open, a save and a release each replace the object whole),
     * so raw costs this state nothing.
     */
    let project = $state.raw<OpenProject>();
    let busy = $state<Busy>();
    let notice = $state<Notice>();
    let refused = $state<RefusedUpload[]>([]);
    /** The same `$state.raw`, for the same reason: every row carries a handle. Replaced by `load()`. */
    let recent = $state.raw<RememberedFolder[]>([]);
    let running: Deadline | undefined;

    /**
     * Start an operation, or decline to.
     *
     * One at a time, deliberately. A second would have to share the folder, the progress and the notice,
     * and there is no story for what the user meant if they ask to open a project while a save is
     * halfway through.
     */
    function begin(kind: Busy['kind'], total: number): Deadline | undefined {
        if (running !== undefined) return undefined;

        running = deadline(kind === 'open' ? budgets.open : budgets.save);
        busy = { kind, done: 0, total };
        notice = undefined;
        refused = [];

        return running;
    }

    function finish(run: Deadline): void {
        run.release();
        running = undefined;
        busy = undefined;
    }

    function failed(run: Deadline, code: FailureCode, message?: string): void {
        notice =
            code === 'ABORTED'
                ? {
                      key:
                          run.ended() === 'stopped'
                              ? 'project.notice.stopped'
                              : 'project.notice.timedOut',
                  }
                : { key: FAILURE_KEYS[code], detail: message };
    }

    function progressed(kind: Busy['kind'], done: number, total: number): void {
        busy = { kind, done, total };
    }

    /** The remembered folders, newest first. Storage can refuse, and an empty list is an answer. */
    async function load(): Promise<void> {
        recent = await fs.recents();
    }

    void load();

    /** Take a folder that is now in hand, whichever door it came through. */
    async function take(folder: FolderHandle): Promise<Graph | undefined> {
        const run = begin('open', 1);
        if (run === undefined) return undefined;

        try {
            const answer = await openProject(folder, run.signal);
            if (!answer.ok) {
                failed(run, answer.code, answer.message);
                return undefined;
            }

            const opened = answer.opened;
            project = {
                folder,
                name: folder.name,
                file: opened.file,
                existing: opened.existing,
                record: opened.record,
                files: opened.files,
                images: opened.images,
                leftovers: opened.leftovers,
                stamp: opened.stamp,
            };
            progressed('open', 1, 1);

            // Worth remembering, and worth asking again for next time: the store keeps the handle and
            // never the grant (§4).
            await fs.remember(folder);
            await load();

            return {
                ...graphFromProject(opened.record, opened.images),
                viewport: opened.record.viewport,
            };
        } finally {
            finish(run);
        }
    }

    return {
        get project() {
            return project;
        },
        get busy() {
            return busy;
        },
        get notice() {
            return notice;
        },
        get refused() {
            return refused;
        },
        get recent() {
            return recent;
        },
        get support() {
            return fs.support();
        },

        open: take,

        // Forwarded rather than reimplemented: the rule is the one `openProject` applies, and two
        // copies of it would be two answers to the same question. The declaration above says why the
        // shell needs it.
        hasProject: projectPresence,

        async save(record, pending = [], options) {
            const current = project;
            if (current === undefined) return false;

            const total = pending.length + 1;
            const run = begin('save', total);
            if (run === undefined) return false;

            try {
                let next = record;
                let done = 0;
                /** The files this save writes, which the listing has to be told about. */
                const added: ProjectFile[] = [];

                // **The permission is asked for here, at the click, before any of the work.**
                // (2026-10-03, at the user's suggestion.) A grant does not survive a session (§4), and a
                // tab that comes back to a remembered folder is a tab whose first write would otherwise
                // be refused once per picture; worse, the ask itself needs the user gesture the click
                // just made, and hashing a hundred images spends it (the same trap §6 records for the
                // picker). Asking first turns "ninety-nine pictures were refused" into one prompt and a
                // save that finishes — and when the grant is already there the API answers without a
                // dialog, so this costs an ordinary save nothing.
                if (!(await ensureWritable(current.folder))) {
                    failed(run, 'NOT_ALLOWED');
                    return false;
                }

                for (const upload of pending) {
                    // Between images, never inside one: a stop is the user saying "not this many",
                    // and an image written into a project whose record never follows is a file nobody
                    // refers to — which is recoverable, where a half-written one is not.
                    if (run.signal.aborted) {
                        failed(run, 'ABORTED');
                        return false;
                    }

                    const written = await writeImage(current.folder, upload);

                    if (!written.ok) {
                        // One image that will not go in does not stop the save. The other ninety-nine
                        // still have homes to record, and a save that threw away their work because one
                        // was corrupt would be the batch behaving worse than the single call it
                        // replaced.
                        refused = [
                            ...refused,
                            { name: upload.image.asset.name, code: written.code },
                        ];
                    } else {
                        next = withWritten(next, {
                            hash: upload.image.asset.hash,
                            name: upload.image.asset.name,
                            size: written.size,
                            path: written.path,
                            mtime: written.mtime,
                        });
                        added.push({
                            path: written.path,
                            size: written.size,
                            mtime: written.mtime,
                        });
                    }

                    done += 1;
                    progressed('save', done, total);
                }

                const saved = await saveProject(
                    current.folder,
                    current.file,
                    {
                        record: next,
                        stamp: current.stamp,
                        force: options?.force,
                        removeAssets: options?.removeAssets,
                    },
                    run.signal,
                );
                if (!saved.ok) {
                    failed(run, saved.code, saved.message);
                    return false;
                }

                project = {
                    folder: current.folder,
                    name: current.name,
                    file: current.file,
                    existing: true,
                    record: saved.record,
                    // Brought forward rather than left as it was, which is what keeps the panel from
                    // offering to delete a file this save just wrote.
                    files: listingAfter(current.files, added, saved.removed),
                    images: current.images,
                    // The temporary is out of the way now, whether it was renamed into place or the
                    // write went straight to the target. A recoverable leftover is the next open's
                    // business, and by then this listing is stale anyway.
                    leftovers: current.leftovers,
                    // The file's own timestamp as it stands now. Without this the next save would
                    // compare against the timestamp from *before* this write and call its own work a
                    // change made by somebody else.
                    stamp: saved.stamp,
                };
                progressed('save', total, total);

                return true;
            } finally {
                finish(run);
            }
        },

        stop() {
            running?.stop();
        },

        dismiss() {
            notice = undefined;
            refused = [];
        },

        async forget(name) {
            await fs.forget(name);
            await load();
        },

        release() {
            // Nothing to give back: a folder is not a lease, and the tab simply stops holding it. What
            // the store keeps is the *handle*, which is what makes the next visit one click (§4).
            project = undefined;
        },
    };
}

/** Write one image into the project, or say why it would not go. */
async function writeImage(
    folder: FolderHandle,
    upload: PendingUpload,
): Promise<
    | { ok: true; path: string; size: number; mtime: number }
    | {
          ok: false;
          /** `NOT_ALLOWED` included: a picture the browser would not write for permission is a
           * refusal the report names, and one `writeAsset` has already asked about once. */
          code: 'NOT_AN_IMAGE' | 'HASH_MISMATCH' | 'NOT_ALLOWED' | 'WRITE_FAILED';
      }
> {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
        // Nothing has been written yet, so this is the first time these bytes are read.
        bytes = new Uint8Array(await upload.file.arrayBuffer());
    } catch {
        return { ok: false, code: 'WRITE_FAILED' };
    }

    return writeAsset(folder, bytes, upload.image.asset.name, upload.image.asset.hash);
}
