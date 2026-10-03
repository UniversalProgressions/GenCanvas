import type { AtlasProjectRecord, ProjectViewport } from 'prompt-atlas-shared';
import type { AtlasEdge, AtlasNode } from './canvas/types';
import {
    PROJECT_BUDGET_MS,
    UPLOAD_BUDGET_MS,
    deadline,
    type Deadline,
} from './deadline';
import type { MessageKey } from './i18n/messages';
import { graphFromProject, withWritten } from './project';
import type {
    PendingUpload,
    ProjectFailure,
    ProjectFailureCode,
    ProjectFile,
    ProjectSource,
} from './project-source';

/**
 * One tab's project: which one is open, what is running, and what to tell the user.
 *
 * The shell renders this and nothing else about projects, which is why it exists: `App.svelte` owns a
 * canvas, a selection, a skipped-files panel and the layout, and a fifth thing of this size inside it
 * would be the file that has everything in it. Nothing here knows there is a canvas — `open` hands
 * back a graph for the shell to place — so the whole protocol is testable in the logic lane, against a
 * source that answers without a server, exactly as Door B's is.
 *
 * Every call goes through a `deadline`, and every deadline is released: a budget that was never spent
 * still holds a timer, and a timer nobody cleared is how a test process hangs.
 */
export interface OpenProject {
    token: string;
    /**
     * The path this tab asked for. Kept so the tab can ask the same question again: reloading is
     * `open` on this, and nothing else reconstructs it — `open` accepts a file, a folder, or a name,
     * and the tab cannot derive one from the other.
     */
    path: string;
    /** The record as the server last wrote or read it: the baseline the next save sends. */
    record: AtlasProjectRecord;
    /**
     * What was in `assets/` when the project was opened, kept live by the saves since.
     *
     * A listing rather than a count: the housekeeping panel's orphan question is "which of these
     * files does the record not name", which the record alone cannot answer — it only ever names
     * the files it wants. Stat only, so `open` can afford it, and compared by path, so a file
     * renamed by hand is an orphan rather than an invisible half-problem.
     */
    files: ProjectFile[];
    /** Another tab already had this folder open when this one opened it. */
    alreadyOpen: boolean;
}

/** The part of a save the canvas does not decide. */
export interface SaveOptions {
    /**
     * Write over a file that changed on disk, after the user was told and chose this tab's version.
     */
    force?: boolean | undefined;
    /** Copy every asset that lives outside the folder into it, and rewrite its path. */
    collect?: boolean | undefined;
    /** Files to delete, named exactly as the panel showed them. */
    removeAssets?: string[] | undefined;
}

export interface Busy {
    kind: 'open' | 'save';
    /** Uploads finished, over the total — which counts the write itself as the last one. */
    done: number;
    total: number;
}

export interface Notice {
    key: MessageKey;
    /** The server's own words, when it had any. */
    detail?: string | undefined;
}

/** An image the server would not take during the last save, and why. */
export interface RefusedUpload {
    name: string;
    code: ProjectFailureCode;
}

export interface Budgets {
    open: number;
    upload: number;
    save: number;
}

export interface ProjectSession {
    readonly project: OpenProject | undefined;
    readonly busy: Busy | undefined;
    readonly notice: Notice | undefined;
    readonly refused: RefusedUpload[];

    /**
     * Open a file, a folder, or a name.
     *
     * Resolves to everything the shell needs to replace the canvas — the nodes, the edges, and where
     * the viewport was looking — because the record is the only place that last one is written down.
     */
    open(path: string): Promise<
        | {
              nodes: AtlasNode[];
              edges: AtlasEdge[];
              viewport: ProjectViewport;
          }
        | undefined
    >;

    /**
     * Upload everything that has no home yet, then write the record.
     *
     * The record comes in from the caller rather than being built here, because building it needs the
     * canvas — the nodes, the edges, the viewport. What this adds is the part the canvas cannot know:
     * where each uploaded image landed.
     */
    save(
        record: AtlasProjectRecord,
        pending: PendingUpload[],
        options?: SaveOptions,
    ): Promise<boolean>;

    /** Stop whatever is running. The call it is waiting on gets an aborted signal. */
    stop(): void;

    /** Forget the notice, and the refusals it was reporting. */
    dismiss(): void;

    /** Give the token back, on the way out. */
    release(): void;
}

/**
 * What to say about a failure, in the user's language.
 *
 * A `Record` over the codes rather than a switch, for the reason the issue labels are: a code without
 * a key does not compile. `ABORTED` is not here because it is not a failure the server reported — it
 * is the thing the caller did, and the deadline says which of the two it was.
 */
const FAILURE_KEYS: Record<Exclude<ProjectFailureCode, 'ABORTED'>, MessageKey> = {
    NOT_A_PROJECT: 'project.error.notAProject',
    VERSION_TOO_NEW: 'project.error.versionTooNew',
    MALFORMED: 'project.error.malformed',
    ROOT_MISSING: 'project.error.rootMissing',
    PATH_OUTSIDE_ROOT: 'project.error.pathOutsideRoot',
    PROJECT_CHANGED_ON_DISK: 'project.error.changedOnDisk',
    NOT_AN_IMAGE: 'project.error.notAnImage',
    HASH_MISMATCH: 'project.error.hashMismatch',
    BODY_TOO_LARGE: 'project.error.bodyTooLarge',
    PROJECT_NOT_OPEN: 'project.error.notOpen',
    REQUEST_FAILED: 'project.error.requestFailed',
    UNREACHABLE: 'project.error.unreachable',
};

/**
 * What to say about something the server refused, for a caller holding only its code.
 *
 * The session uses this for the notice; the shell needs it again for the images a save could not
 * upload, which are listed one per row. Exported rather than copied, so a code without a sentence
 * stays a compile error in one place instead of drifting in two.
 */
export function projectFailureKey(code: ProjectFailureCode): MessageKey {
    return code === 'ABORTED'
        ? 'project.notice.stopped'
        : FAILURE_KEYS[code];
}

/**
 * The listing, a save later: what it deleted is gone, and what it wrote is there.
 *
 * This is what the save's `collected` and `removed` are for. Without it, every file a save wrote
 * would be *absent* from the folder as far as anything asking the listing afterwards could tell —
 * the panel would offer a file it had just written for deletion, and call the record's own new paths
 * missing. `added` is built by the caller, from values it is holding: the size of the bytes that were
 * uploaded, or the size the record already had for a file that was only copied.
 *
 * A save that failed after uploading has no entry here, and its files are genuinely unreferenced —
 * but nothing in this session knows about them, so they stay invisible until the next open. That is
 * the one place the listing is a snapshot rather than the truth, and it is the price of not reading
 * the folder again after every call.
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
    // file, and the save's upload skipped writing it rather than writing it again.
    return [...kept, ...added.filter((file) => !known.has(file.path))];
}

export function projectSession(
    source: ProjectSource,
    budgets: Budgets = {
        open: PROJECT_BUDGET_MS,
        upload: UPLOAD_BUDGET_MS,
        save: PROJECT_BUDGET_MS,
    },
): ProjectSession {
    let project = $state<OpenProject>();
    let busy = $state<Busy>();
    let notice = $state<Notice>();
    let refused = $state<RefusedUpload[]>([]);
    let running: Deadline | undefined;

    /**
     * Start an operation, or decline to.
     *
     * One at a time, deliberately. A second would have to share the token, the progress and the
     * notice, and there is no story for what the user meant if they ask to open a project while a
     * save is halfway through.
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

    function failed(run: Deadline, failure: ProjectFailure): void {
        notice =
            failure.code === 'ABORTED'
                ? {
                      key:
                          run.ended() === 'stopped'
                              ? 'project.notice.stopped'
                              : 'project.notice.timedOut',
                  }
                : { key: FAILURE_KEYS[failure.code], detail: failure.message };
    }

    function progressed(kind: Busy['kind'], done: number, total: number): void {
        busy = { kind, done, total };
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

        async open(path) {
            const current = project;
            const run = begin('open', 1);
            if (run === undefined) return undefined;

            try {
                const answer = await source.open(path, run.signal);
                if (!answer.ok) {
                    failed(run, answer);
                    return undefined;
                }

                // Whatever this tab was holding, it is not holding it any more: a token is only ever
                // used by the tab it was handed to, so giving it back takes nothing from another
                // tab. After the new one succeeds, never before — a reload that fails has to leave
                // the tab holding what it had, and a token that is closed cannot be brought back.
                //
                // One consequence of that ordering, for a reopen of the *same* folder: the server
                // saw our own session when it answered, so `alreadyOpen` comes back true even when
                // no other tab is involved. A warning about a session that has just been given back
                // is the kind `persistence.md` already calls one users learn to ignore.
                if (current !== undefined) source.close(current.token);

                project = {
                    token: answer.project.token,
                    path,
                    record: answer.project.record,
                    files: answer.project.files,
                    alreadyOpen: answer.project.alreadyOpen,
                };
                progressed('open', 1, 1);

                // The graph, not the canvas: placing it needs a viewport, and that is the shell's —
                // but where to look is part of what a project remembers.
                return {
                    ...graphFromProject(
                        answer.project.record,
                        answer.project.images,
                    ),
                    viewport: answer.project.record.viewport,
                };
            } finally {
                finish(run);
            }
        },

        async save(record, pending, options) {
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

                for (const upload of pending) {
                    const written = await source.upload(
                        current.token,
                        upload,
                        run.signal,
                    );

                    if (!written.ok) {
                        if (written.code === 'ABORTED') {
                            failed(run, written);
                            return false;
                        }

                        // One image the server will not take does not stop the save. The other
                        // ninety-nine still have homes to record, and a save that threw away their
                        // work because one was corrupt would be the batch behaving worse than the
                        // single call it replaced.
                        refused = [
                            ...refused,
                            { name: upload.image.asset.name, code: written.code },
                        ];
                    } else {
                        next = withWritten(next, {
                            hash: upload.image.asset.hash,
                            name: upload.image.asset.name,
                            size: upload.file.size,
                            path: written.path,
                            mtime: written.mtime,
                        });
                        added.push({
                            path: written.path,
                            size: upload.file.size,
                            mtime: written.mtime,
                        });
                    }

                    done += 1;
                    progressed('save', done, total);
                }

                const saved = await source.save(
                    current.token,
                    next,
                    {
                        savedAt: current.record.savedAt,
                        force: options?.force,
                        collect: options?.collect,
                        removeAssets: options?.removeAssets,
                    },
                    run.signal,
                );
                if (!saved.ok) {
                    failed(run, saved);
                    return false;
                }

                // A collected file ends up in the record like any other, and its size is the size
                // the record already had: the bytes were copied, not changed.
                for (const copy of saved.saved.collected) {
                    const asset = next.assets.find(
                        (candidate) => candidate.hash === copy.hash,
                    );
                    if (asset === undefined) continue;
                    added.push({
                        path: copy.path,
                        size: asset.size,
                        mtime: asset.mtime,
                    });
                }

                // The record as written is the next save's baseline: its `savedAt` is the server's,
                // and a collected path may have been rewritten.
                project = {
                    token: current.token,
                    path: current.path,
                    record: saved.saved.record,
                    // And the listing is brought forward rather than left as it was, which is what
                    // keeps the panel from offering to delete a file this save just wrote — or
                    // calling the record's own new paths missing from the folder.
                    files: listingAfter(
                        current.files,
                        added,
                        saved.saved.removed,
                    ),
                    alreadyOpen: current.alreadyOpen,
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

        release() {
            if (project === undefined) return;
            source.close(project.token);
            project = undefined;
        },
    };
}
