import type { AtlasBatch, SkippedFile } from "prompt-atlas-shared";

/**
 * What one directory import turned into, or why it turned into nothing.
 *
 * The contract lives here, apart from the code that talks to the server, because both sides
 * need it and only one of them is allowed to know a server exists: `App.svelte` renders the
 * outcome, `lib/api/directory.ts` produces it. Nothing in this file mentions the backend,
 * which is what keeps it — and the shell that renders it — inside the guard
 * (`app/tsconfig.guard.json`).
 */
export type DirectoryImport =
    | { ok: true; batches: AtlasBatch[]; skipped: SkippedFile[] }
    | DirectoryImportFailure;

export type DirectoryImportFailure = {
    ok: false;
    code: DirectoryImportCode;
    /** The server's own words when it had any; nothing to show but the name otherwise. */
    message: string;
};

export type DirectoryImportCode =
    | "DIR_UNREADABLE"
    | "DIR_TOO_LARGE"
    | "REQUEST_FAILED"
    /** Nothing answered at all, which is a different thing from being refused. */
    | "UNREACHABLE"
    /**
     * Stopped by the user, or by its deadline.
     *
     * One code for both for the reason `deadline.ts` gives: a call that received a signal can only
     * say that it was aborted, and whoever set the budget is the one who knows which of the two it
     * was. A scan can be as slow as anything else here — the design's own worst case is about 53
     * seconds — so it gets a budget too.
     */
    | "ABORTED";

/**
 * How this app asks for a directory.
 *
 * Injected at the entry point rather than imported by the shell. The first reason is
 * testability — a test can hand the app a directory with no server behind it. The second is
 * the one that decided it: the shell must not import the module that imports the server, or
 * the excluded module comes back through the import graph and the guard stops guarding.
 */
export type DirectorySource = (
    dir: string,
    alreadySeen: ReadonlySet<string>,
    /** Aborts the call. Optional, so a source that never looks at it still satisfies the contract. */
    signal?: AbortSignal,
) => Promise<DirectoryImport>;
