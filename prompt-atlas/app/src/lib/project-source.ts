import type {
    AtlasImage,
    AtlasProjectRecord,
    ContainerFormat,
    GenerationParams,
    GenerationSoftware,
    MetadataStatus,
} from 'prompt-atlas-shared';

/**
 * What the app is allowed to know about projects on the server.
 *
 * The same shape as `directory-source.ts`, for the same reason: this module is compiled in a
 * program where `Bun` is undeclared, so it may not import the Eden client or anything the server's
 * types reach. The entry point injects something that satisfies this, which is also what lets the
 * browser tests hand the UI a source that answers without a server.
 */

/** One image, as the server described it when the project was opened. */
export interface OpenedImage {
    /** The hash the project recorded, which is what the record's nodes refer to. */
    hash: string;
    state: 'unchanged' | 'changed' | 'missing';
    /** Why there was nothing to read, in the server's own words. */
    note?: string | undefined;
    /**
     * The file as it is now, when there is one.
     *
     * Its `hash` is the file's own, which for a **changed** image is not the hash above: those
     * bytes are a different picture, and they are served under the new hash because nothing lives
     * under the recorded one any more.
     */
    digest?:
        | {
              hash: string;
              size: number;
              mtime: number;
              status: MetadataStatus;
              container: ContainerFormat;
              params?: GenerationParams | undefined;
              software?: GenerationSoftware | undefined;
              detail?: string | undefined;
          }
        | undefined;
    /**
     * The file itself, when the bytes never left the browser.
     *
     * A server cannot send one, so this is absent for every asset that came over the wire — which is
     * why the graph has a second way to point a cover at a changed file. A folder this tab holds gives
     * one for free: `getFile()` is a claim on the bytes rather than the bytes, and the app's own
     * `localFile()` is how everything above asks whether a picture can be shown without a request.
     */
    file?: File | undefined;
}

/** One file in the project's `assets/`, as a listing reports it. Nothing reads it yet. */
export interface ProjectFile {
    path: string;
    size: number;
    /**
     * Modification time on disk.
     *
     * Optional although the route always sends it, because the app builds entries of its own when a
     * save adds a file: the record has the size of what was written, and not always an `mtime`.
     * Nothing decides anything on it — the listing is compared by path — so an absent one is
     * unknown rather than zero.
     */
    mtime?: number | undefined;
}

export interface OpenedProject {
    token: string;
    record: AtlasProjectRecord;
    images: OpenedImage[];
    files: ProjectFile[];
    /** Another tab already has this folder open. A notice, never a lock. */
    alreadyOpen: boolean;
}

/**
 * Everything that can come back instead of an answer.
 *
 * One union rather than one per call, because the UI has one place to say it and the codes are the
 * ones the design's error table names.
 */
export type ProjectFailureCode =
    // Opening
    | 'NOT_A_PROJECT'
    | 'VERSION_TOO_NEW'
    | 'MALFORMED'
    | 'ROOT_MISSING'
    // Saving
    | 'PATH_OUTSIDE_ROOT'
    | 'PROJECT_CHANGED_ON_DISK'
    // Uploading, one image at a time
    | 'NOT_AN_IMAGE'
    | 'HASH_MISMATCH'
    | 'BODY_TOO_LARGE'
    // The wire itself
    | 'PROJECT_NOT_OPEN'
    | 'REQUEST_FAILED'
    | 'UNREACHABLE'
    /**
     * The call was stopped — by the user, or by its deadline.
     *
     * One code for both, deliberately: the signal cannot tell the two apart, and the caller who set
     * the budget can. `deadline.ts` remembers which, and the UI asks it.
     */
    | 'ABORTED';

export interface ProjectFailure {
    ok: false;
    code: ProjectFailureCode;
    message: string;
}

/** An image whose bytes are still only in the browser, and the bytes themselves. */
export interface PendingUpload {
    image: AtlasImage;
    file: File;
}

/**
 * What a tab knows about the file it is writing over.
 *
 * `savedAt` is the version this tab last read or wrote. The server compares it with the file and
 * refuses when they differ, which is what keeps a stale tab from writing over work it never saw —
 * another tab's save, an edit by hand, a sync client.
 */
export interface ProjectSaveRequest {
    /** The `savedAt` of the record this tab last read or wrote. Empty for a project never saved. */
    savedAt: string;
    /**
     * Copy every asset whose `path` is absolute into the folder, and rewrite it to be relative.
     *
     * A flag rather than a list, because the server can see which assets those are for itself: the
     * tab would only be repeating the record back. Nothing crosses the wire either way — the files
     * are already on disk.
     */
    collect?: boolean | undefined;
    /**
     * The files to delete, named exactly as the panel showed them.
     *
     * A list rather than a `prune` flag, so that what is deleted is what the user ticked. The server
     * bounds it to `assets/`, and deletes nothing the record being written still refers to.
     */
    removeAssets?: string[] | undefined;
    /**
     * Write over a file that changed on disk anyway.
     *
     * Only ever set after the user was told the file had changed and chose this tab's version over
     * it. Never as a retry: a retry that skips the check is the one way a save can lose the work the
     * check exists to protect.
     */
    force?: boolean | undefined;
}

/** An asset a save copied into the folder, and where it came from. */
export interface CollectedAsset {
    hash: string;
    /** Absolute, and outside the folder — the file it was copied from. */
    from: string;
    /** Relative to the root, inside `assets/` — the file it is now. */
    path: string;
}

export interface SavedProject {
    /** The record as written: a different `root`, a fresh `savedAt`, collected paths rewritten. */
    record: AtlasProjectRecord;
    /** The files `collect` copied in, so the tab does not have to assume it happened. */
    collected: CollectedAsset[];
    /** Only the removal paths that were really there; the caller asked for the rest. */
    removed: string[];
}

/**
 * How the app reaches projects. Injected by the entry point rather than imported.
 *
 * `upload` takes one image at a time on purpose. The design says batches and gives the reasons —
 * progress, and no 128 MB request body — and one image per request satisfies both while making
 * every refusal about exactly one thing: a save where image 27 hashes wrong still writes the other
 * ninety-nine. A batch size is a knob for later, and it is a knob on this side.
 */
export interface ProjectSource {
    open(
        path: string,
        signal?: AbortSignal,
    ): Promise<{ ok: true; project: OpenedProject } | ProjectFailure>;

    upload(
        token: string,
        pending: PendingUpload,
        signal?: AbortSignal,
    ): Promise<
        { ok: true; path: string; mtime: number } | ProjectFailure
    >;

    save(
        token: string,
        record: AtlasProjectRecord,
        request: ProjectSaveRequest,
        signal?: AbortSignal,
    ): Promise<{ ok: true; saved: SavedProject } | ProjectFailure>;

    /**
     * Give the token back on the way out.
     *
     * Deliberately `void`: it is sent with `sendBeacon` while the page is going away, and nothing
     * can be reported to a page that is no longer there. The route behind it never fails anyway.
     */
    close(token: string): void;
}
