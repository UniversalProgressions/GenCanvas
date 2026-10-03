import { resolve } from "node:path";

/**
 * The projects this server currently has open.
 *
 * A tab calls `open` once and keeps the token it is given in memory; every later call sends
 * that token instead of a path. That is what makes a write addressable at all — the server can
 * only ever write into a folder it opened itself, so no request can name the path it acts on.
 *
 * One token per call, even for a folder that is already open, and `isOpen` reports rather than
 * refuses. Two tabs on one project is something people do; a hard lock would be worse than the
 * problem it solves, because a crash leaves a stale session behind and locking someone out of
 * their own file is not acceptable. `save` is where lost work is actually prevented, by
 * comparing against the file on disk. Two consequences worth knowing, both measured in the
 * design rather than discovered later: a token lives only in the tab that asked for it, so a
 * reload abandons one and the next `open` may report `alreadyOpen` about a tab that is gone —
 * and since it is a warning and not a lock, that costs nothing.
 *
 * What is deliberately *not* kept here: the record, and the `savedAt` it was opened at. The tab
 * sends the record to `save`, and the disk check re-reads the file; a remembered copy would be a
 * second source of truth, and the one that could be written back over a newer file.
 */

export interface ProjectSession {
    /** Opaque, and the credential for every call that acts on this project. */
    token: string;
    /** The project's folder: absolute, and the base its relative asset paths live under. */
    root: string;
    /**
     * The project file itself, absolute.
     *
     * Stored rather than derived from `root` by a naming rule, because `open` accepts a file
     * and a project file may be named anything.
     */
    file: string;
}

const sessions = new Map<string, ProjectSession>();

/** Open a project, and hand back the token that addresses it from here on. */
export function openSession(root: string, file: string): ProjectSession {
    const session: ProjectSession = {
        token: crypto.randomUUID(),
        // Resolved, so a trailing slash or a `.` cannot make one folder look like two — which
        // would hide an `alreadyOpen` from the very tab it is about.
        root: resolve(root),
        file: resolve(file),
    };

    sessions.set(session.token, session);
    return session;
}

/** The session a token addresses, or undefined when this server never issued it. */
export function findSession(token: string): ProjectSession | undefined {
    return sessions.get(token);
}

/**
 * Whether this folder is already open somewhere.
 *
 * A walk over a handful of tabs rather than an index by root: the index would be a second thing
 * to keep true, and nothing here is big enough to earn that.
 */
export function isOpen(root: string): boolean {
    const wanted = resolve(root);
    for (const session of sessions.values()) {
        if (session.root === wanted) return true;
    }
    return false;
}

/**
 * Forget a token.
 *
 * Best effort on the caller's side — a tab releases on `beforeunload`, and a tab that dies
 * never does — because what a leftover session costs is a warning.
 */
export function closeSession(token: string): void {
    sessions.delete(token);
}
