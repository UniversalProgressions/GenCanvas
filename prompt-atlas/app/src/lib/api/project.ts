import type { Treaty } from '@elysiajs/eden';
import type { App } from 'prompt-atlas-server';
import type { AtlasProjectRecord } from 'prompt-atlas-shared';
import { toBase64 } from '../base64';
import { isAbort } from '../deadline';
import type {
    OpenedProject,
    PendingUpload,
    ProjectFailure,
    ProjectFailureCode,
    ProjectSource,
} from '../project-source';
import { client } from './client';
import { API_PREFIX } from './prefix';

/**
 * The four ways the app reaches a project, through Eden.
 *
 * This module is the boundary: it is compiled in the program that may import the server's types,
 * and everything it hands back is expressed in types from `project-source.ts` instead. That is what
 * keeps `project.ts`, the canvas and the components out of a program where `Bun` is declared but
 * the browser does not have it.
 *
 * The responses are Eden's own inference rather than hand-written copies — a second description of
 * a route's answer is a second thing to keep in step, and the first time it drifts the browser finds
 * out at runtime.
 */
export type OpenAnswer = Treaty.Data<typeof client.project.open.post>;
export type SaveAnswer = Treaty.Data<typeof client.project.save.post>;
export type UploadAnswer = Treaty.Data<typeof client.assets.post>;

/**
 * The codes a route can refuse with.
 *
 * An allow-list rather than a cast: the value arrives over the wire, and a code this side has never
 * heard of should read as a failed request rather than as a case the UI believes it can explain.
 * `REQUEST_FAILED` and `UNREACHABLE` are deliberately absent — they are this side's own words for a
 * call that never got an answer.
 */
const REFUSALS: readonly string[] = [
    'NOT_A_PROJECT',
    'VERSION_TOO_NEW',
    'MALFORMED',
    'ROOT_MISSING',
    'PATH_OUTSIDE_ROOT',
    'PROJECT_CHANGED_ON_DISK',
    'NOT_AN_IMAGE',
    'HASH_MISMATCH',
    'BODY_TOO_LARGE',
    'PROJECT_NOT_OPEN',
];

export function projectSourceOn(api: Treaty.Create<App>): ProjectSource {
    return {
        open: async (path, signal) => {
            let answer;
            try {
                answer = await api.project.open.post(
                    { path },
                    // `?? null` rather than the bare value: `RequestInit.signal` is
                    // `AbortSignal | null`, and `exactOptionalPropertyTypes` will not let an
                    // `undefined` stand in for "no signal".
                    { fetch: { signal: signal ?? null } },
                );
            } catch (cause) {
                if (signal?.aborted === true || isAbort(cause)) return aborted();
                return unreachable(cause);
            }

            // The abort is checked before the error, not after: an aborted fetch is one of the
            // failures Eden wraps into an error object, and reporting that as `UNREACHABLE` would
            // say "the backend is not running" about a call the user stopped.
            if (signal?.aborted === true) return aborted();
            if (answer.error) return refused(answer.error);
            return { ok: true, project: projectFrom(answer.data) };
        },

        upload: async (token, pending, signal) => {
            let bytes: Uint8Array<ArrayBuffer>;
            try {
                // Nothing has been uploaded yet, so this is the first time these bytes are read.
                bytes = new Uint8Array(await pending.file.arrayBuffer());
            } catch (cause) {
                return { ok: false, code: 'REQUEST_FAILED', message: String(cause) };
            }

            let answer;
            try {
                // One image per request. The design asks for batches, giving progress and a
                // bounded body as the reasons; one at a time gives both and makes every refusal
                // about exactly one thing, so image 27 hashing wrong cannot cost the other
                // ninety-nine.
                answer = await api.assets.post(
                    {
                        token,
                        files: [
                            {
                                name: pending.image.asset.name,
                                hash: pending.image.asset.hash,
                                bytes: toBase64(bytes),
                            },
                        ],
                    },
                    { fetch: { signal: signal ?? null } },
                );
            } catch (cause) {
                if (signal?.aborted === true || isAbort(cause)) return aborted();
                return unreachable(cause);
            }

            if (signal?.aborted === true) return aborted();
            if (answer.error) return refused(answer.error);

            // Matched by hash, which is what the route promises — an index would make this side
            // depend on the server keeping its order.
            const written = answer.data.files.find(
                (file) => file.hash === pending.image.asset.hash,
            );

            if (written === undefined) {
                return {
                    ok: false,
                    code: 'REQUEST_FAILED',
                    message: `no answer for ${pending.image.asset.name}`,
                };
            }
            if (!written.ok) {
                return {
                    ok: false,
                    code: written.code,
                    message: `${pending.image.asset.name}: ${written.code}`,
                };
            }

            return { ok: true, path: written.path, mtime: written.mtime };
        },

        save: async (token, record, request, signal) => {
            let answer;
            try {
                answer = await api.project.save.post(
                    {
                        token,
                        record,
                        savedAt: request.savedAt,
                        collect: request.collect === true,
                        removeAssets: request.removeAssets ?? [],
                        // Sent as a boolean either way rather than left out when false: a body that
                        // never mentions the flag is one the reader has to go and check, and this
                        // is the field that decides whether a write skips the disk check.
                        force: request.force === true,
                    },
                    { fetch: { signal: signal ?? null } },
                );
            } catch (cause) {
                if (signal?.aborted === true || isAbort(cause)) return aborted();
                return unreachable(cause);
            }

            if (signal?.aborted === true) return aborted();
            if (answer.error) return refused(answer.error);
            // The record as written, which is what the tab keeps as the baseline for the next
            // save: its `savedAt` is the server's, and a collected path may have been rewritten.
            // The other two members are the half the tab cannot see for itself: which files moved
            // into the folder, and which of the ones it asked to remove were there.
            return {
                ok: true,
                saved: {
                    record: recordFrom(answer.data.record),
                    collected: answer.data.collected,
                    removed: answer.data.removed,
                },
            };
        },

        close: (token) => {
            // `sendBeacon` on the way out: the one call whose answer nobody can read, fired while
            // the page is going away. The body is a `Blob` typed as JSON on purpose — the server
            // takes JSON and nothing else, and a beacon is exactly the kind of request that could
            // otherwise slip a form body past a route that writes files.
            navigator.sendBeacon(
                `${API_PREFIX}/project/close`,
                new Blob([JSON.stringify({ token })], {
                    type: 'application/json',
                }),
            );
        },
    };
}

/** The app's own source. A factory above it, so a test can hand it an in-process client. */
export const projectSource = projectSourceOn(client);

function projectFrom(answer: OpenAnswer): OpenedProject {
    return {
        token: answer.token,
        record: recordFrom(answer.record),
        images: answer.assets.map((asset) => ({
            hash: asset.hash,
            state: asset.state,
            note: asset.detail,
            digest: asset.digest,
        })),
        files: answer.files,
        alreadyOpen: answer.alreadyOpen,
    };
}

/**
 * The record as the wire carries it, which is not always how Elysia hands it over.
 *
 * Measured, in `tests/logic/project-api.test.ts`: a route's response goes through Elysia's
 * normalization, and a string shaped like a date-time arrives as a `Date`. The bytes on the wire are
 * the same either way, so a browser never sees the difference — but the type here says `string`, and
 * this is where that promise is kept true rather than assumed. Both `open` and `save` come through
 * it for the same reason, and the tests compare the record against the file on disk, which is what
 * would notice if another field ever grew the same treatment.
 *
 * An `unknown` local rather than a cast: the type says this cannot happen, and the check has to run
 * anyway because it demonstrably does.
 */
function recordFrom(record: AtlasProjectRecord): AtlasProjectRecord {
    const savedAt: unknown = record.savedAt;
    return {
        ...record,
        savedAt:
            savedAt instanceof Date ? savedAt.toISOString() : record.savedAt,
    };
}

/** Stopped, by the user or by its deadline. Which one is not visible from inside a call. */
function aborted(): ProjectFailure {
    return { ok: false, code: 'ABORTED', message: 'stopped' };
}

/** A refused connection, rather than a refusal. There is no health route by design. */
function unreachable(cause: unknown): ProjectFailure {
    return { ok: false, code: 'UNREACHABLE', message: String(cause) };
}

/**
 * An error from Eden, which is either a refusal or no answer at all.
 *
 * `status <= 0` was the obvious test and it is wrong. Measured in `tests/logic/project-api.test.ts`:
 * a connection that never happened comes back as **503** — not as a thrown error, and not as zero —
 * so a `try`/`catch` around the call leaves `UNREACHABLE` as dead code and an offline backend reads
 * as a refusal. 503 is also what the status means, and no route here returns it, which is what makes
 * it the one status that can be read as "nothing answered".
 */
function refused(error: { status: number; value: unknown }): ProjectFailure {
    if (error.status === 503) return unreachable(error.value);
    return refusal(error.value, error.status);
}

/** The `{code, message}` a route refuses with, whatever status carried it. */
function refusal(value: unknown, status: number): ProjectFailure {
    // Fallbacks first, so every branch below only has to narrow. The status is in the message
    // because it is the one fact a refusal this side cannot name still has: a 422 from a schema and
    // a 500 from a crash both arrive as a shape nobody here recognises.
    const fallback: ProjectFailure = {
        ok: false,
        code: 'REQUEST_FAILED',
        message: `HTTP ${status}`,
    };
    if (value === null || typeof value !== 'object' || !('code' in value)) {
        return fallback;
    }

    const { code, message } = value as { code: unknown; message: unknown };
    if (typeof code !== 'string' || !REFUSALS.includes(code)) return fallback;

    return {
        ok: false,
        code: code as ProjectFailureCode,
        message: typeof message === 'string' ? message : '',
    };
}
