import { Elysia, status, t } from "elysia";
import {
    findAsset,
    writeAssets,
    type UploadedAsset,
    type UploadResult,
} from "./asset";
import { ScanError, scanDirectory } from "./scan";
import { openProject, type OpenProblem } from "./open";
import { saveProject, type SaveProblem } from "./save";
import { closeSession, findSession } from "./sessions";

/** The largest single image this server will take. */
const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;

/**
 * What each way a save can be refused means in HTTP.
 *
 * The record's own refusals are `422`: the request is understood and its content is not usable,
 * which is the same answer a bad scan body gets. A removal list that left `assets/` is `403` —
 * the request asked for something the server will not do at all, rather than something it tried
 * and could not. And a file that has changed under the tab is `409`, like a token with no project
 * behind it: the request is fine, the state is not what the caller thinks it is.
 *
 * `as const satisfies` rather than a plain `Record<…, number>` annotation, and that is load-bearing
 * rather than decorative: a `number`-typed lookup hands Elysia a status it cannot narrow, and the
 * response union it infers collapses — Eden then types `.data` as the *refusal* arm, so every field
 * a caller reaches for is missing. `import/scan` never hit this because its status comes from a
 * ternary, which is already a union of two literals.
 */
const SAVE_REFUSALS = {
    NOT_A_PROJECT: 422,
    VERSION_TOO_NEW: 422,
    MALFORMED: 422,
    PATH_OUTSIDE_ROOT: 403,
    PROJECT_CHANGED_ON_DISK: 409,
} as const satisfies Record<SaveProblem, number>;

/**
 * What each way an open can be refused means in HTTP.
 *
 * The record's own refusals are `422`, the same answer a bad save body gets. A project whose
 * folder has gone is `410`: the file is right there, and what it points at is not — the same
 * distinction `GET /asset/<hash>` draws between a hash never registered and bytes that have since
 * disappeared, which is also the case the app has a remedy for. Literal statuses for the reason
 * given on the map above.
 */
const OPEN_REFUSALS = {
    NOT_A_PROJECT: 422,
    VERSION_TOO_NEW: 422,
    MALFORMED: 422,
    ROOT_MISSING: 410,
} as const satisfies Record<OpenProblem, number>;

/**
 * The bytes of one uploaded file.
 *
 * Deliberately lenient: `Buffer.from(…, "base64")` ignores what it cannot read instead of
 * throwing. That is the behaviour wanted here — bad input becomes wrong bytes, and the hash
 * check inside `writeAsset` is what refuses them, with a code that says which asset was wrong. A
 * strict decoder would turn the same input into a 500, which says nothing about anything.
 */
function decode(bytes: string): Uint8Array<ArrayBuffer> {
    // Copied rather than passed along: a `Buffer` is a `Uint8Array<ArrayBufferLike>`, which the
    // hasher refuses.
    return new Uint8Array(Buffer.from(bytes, "base64"));
}

/**
 * This tool's routes, carrying no prefix of their own.
 *
 * The absent prefix is a decision, not an omission. Eden builds a client's path out of its
 * property chain, so the chain mirrors whatever prefix the routes carry: a `/api` here
 * makes every call read `client.api.import.scan`, and it would read
 * `client.api.atlas.import.scan` once the tools' backends are merged into one server.
 * Leaving the routes prefix-free leaves the chain clean, and lets whoever runs the server
 * decide which segment the tool answers under.
 *
 * Separate from the listener for a second reason: `App` below is what the app imports —
 * as a type only — to get a typed client, and nothing in this file listens.
 */
export const routes = new Elysia().post(
    "/import/scan",
    async ({ body }) => {
        try {
            return await scanDirectory(body.dir, {
                recursive: body.recursive ?? true,
            });
        } catch (error) {
            if (error instanceof ScanError) {
                const code = error.code === "DIR_TOO_LARGE" ? 413 : 422;
                return status(code, { code: error.code, message: error.message });
            }
            throw error;
        }
    },
    {
        body: t.Object({
            /** A directory on the machine the server runs on. */
            dir: t.String(),
            recursive: t.Optional(t.Boolean()),
        }),
    },
)
    .post(
        "/assets",
        async ({ body }) => {
            // The token, never a path: it is what decides where these bytes go, and it can only
            // name a project this server opened itself.
            const session = findSession(body.token);
            if (session === undefined) {
                return status(409, {
                    code: "PROJECT_NOT_OPEN",
                    message: "no project is open for this token",
                });
            }

            const writable: UploadedAsset[] = [];
            const refused: UploadResult[] = [];

            for (const file of body.files) {
                const bytes = decode(file.bytes);
                if (bytes.byteLength > MAX_UPLOAD_BYTES) {
                    // Refused before the write rather than by it: how big a request may be is not
                    // something the writer has an opinion about, and the file never reaches disk.
                    refused.push({
                        ok: false,
                        hash: file.hash,
                        code: "BODY_TOO_LARGE",
                    });
                    continue;
                }
                writable.push({ name: file.name, hash: file.hash, bytes });
            }

            // Every result carries the hash it is about, so a caller matches results to what it
            // sent by hash rather than by position — which is what lets the refusals above sit
            // in one list and the writes in another.
            return { files: [...refused, ...(await writeAssets(session.root, writable))] };
        },
        {
            body: t.Object({
                /** Handed out by `open`, kept in the tab, and the only thing naming the project. */
                token: t.String(),
                files: t.Array(
                    t.Object({
                        /** The file's own name: shown to the user, and the stem of the name on disk. */
                        name: t.String(),
                        /** SHA-256, computed by the browser. Checked here, never trusted. */
                        hash: t.String(),
                        /**
                         * The bytes, base64. **JSON is the only body this server reads**, and that
                         * is load-bearing rather than stylistic: a body that is not JSON is refused
                         * before any handler runs, which is one of the two things that keep a
                         * foreign page from reaching these routes at all. Accepting form data — or
                         * answering a CORS preflight — would give it a way in, and writes are where
                         * that would matter.
                         */
                        bytes: t.String(),
                    }),
                ),
            }),
        },
    )
    .post(
        "/project/open",
        async ({ body }) => {
            const opened = await openProject(body.path);
            if (!opened.ok) {
                return status(OPEN_REFUSALS[opened.code], {
                    code: opened.code,
                    message: opened.message,
                });
            }

            // The record, what each of its assets turned out to be, what is in `assets/` right
            // now, and the token that addresses all of it from here on.
            return opened.opened;
        },
        {
            body: t.Object({
                /**
                 * A project file, the folder holding one, or a folder that does not exist yet —
                 * which is how a project with no file is started.
                 */
                path: t.String(),
            }),
        },
    )
    .post(
        "/project/save",
        async ({ body }) => {
            const session = findSession(body.token);
            if (session === undefined) {
                return status(409, {
                    code: "PROJECT_NOT_OPEN",
                    message: "no project is open for this token",
                });
            }

            const saved = await saveProject(session, body);
            if (!saved.ok) {
                return status(SAVE_REFUSALS[saved.code], {
                    code: saved.code,
                    message: saved.message,
                });
            }

            // The record as written, plus the two things the caller cannot see for itself: what
            // was copied into the folder, and which of the files it asked to remove were there.
            return saved;
        },
        {
            body: t.Object({
                /** Handed out by `open`. It is what decides which file this lands in. */
                token: t.String(),
                /**
                 * The record to write.
                 *
                 * `t.Unknown()` on purpose: a schema here would refuse a record from a later
                 * version before anything could say why. The reader `open` puts a file through is
                 * what checks this, and it names the field that is wrong.
                 */
                record: t.Unknown(),
                /** The `savedAt` this tab last saw. Absent only for a project never saved. */
                savedAt: t.Optional(t.String()),
                /** Write over a file that changed on disk, after the user was told it had. */
                force: t.Optional(t.Boolean()),
                /** Copy every asset that lives outside the folder into it. */
                collect: t.Optional(t.Boolean()),
                /** The exact paths the user confirmed for deletion, as the app showed them. */
                removeAssets: t.Optional(t.Array(t.String())),
            }),
        },
    )
    .post(
        "/project/close",
        ({ body }) => {
            // Idempotent, and it never fails. A page on its way out may send this twice, and a
            // token that was already given back is not an error to report to a closing tab — it
            // is the state the caller wanted. So the answer states what is true *after* the call
            // rather than what the call did, and that is the same thing either way.
            closeSession(body.token);
            return { open: false };
        },
        {
            body: t.Object({
                /**
                 * The token to give back.
                 *
                 * A token this server never issued is not a problem: nothing is released, and
                 * nothing has to be. The route is sent by `sendBeacon` while a page is going
                 * away, which is also why it is the one route whose answer nobody reads.
                 */
                token: t.String(),
            }),
        },
    )
    .get(
        "/asset/:hash",
        async ({ params }) => {
            const found = await findAsset(params.hash);
            if (!found.ok) {
                return status(found.code === "ASSET_UNKNOWN" ? 404 : 410, {
                    code: found.code,
                    message: `no bytes for ${params.hash}`,
                });
            }

            // The hash *is* the content address, so these bytes cannot change: the
            // browser may keep them as long as it likes and never ask again.
            return new Response(found.file, {
                headers: {
                    "cache-control": "public, max-age=31536000, immutable",
                },
            });
        },
        { params: t.Object({ hash: t.String() }) },
    );

/** What the app imports, as a type only. Prefix-free, so its client chain is too. */
export type App = typeof routes;

/**
 * The segment this tool answers under.
 *
 * A tool owns its own segment, so that standing alone here and being composed with the
 * other tools in one backend later put it in the same place.
 */
export const NAMESPACE = "/api/atlas";

/**
 * How long a connection may sit saying nothing before the runtime closes it, in seconds.
 *
 * Elysia's Bun adapter defaults to **30**, and that default is a trap for the routes here, which do
 * unbounded work: `open` reads and parses every asset a project names, `save` can copy a folder's
 * worth of files, and `scan` walks a directory. The design's own worst case is a 5000-file scan at
 * the 10.6 ms/image it measured, which is about 53 seconds — past the ceiling.
 *
 * Measured, with a throwaway probe that slept 45 seconds in a handler: the connection is closed at
 * **32.7 s**, and what a caller sees is a **503** — the same thing a *refused* connection produces,
 * so an app that says "the backend is not running" when it gets one is telling the truth in one case
 * and a lie in the other. Raising the ceiling is what stops the lie from ever being told; the client
 * takes its own timeout below this, so its message wins when something really is stuck.
 *
 * Exported because it is the *tool's* knowledge — which of its routes can be slow — while the knob
 * itself belongs to whoever runs the server. A tool started on its own passes it in `index.ts`; a
 * root server composing several tools can read each one's and take the largest.
 */
export const IDLE_TIMEOUT = 120;

/**
 * The routes as they are actually served.
 *
 * `.use` applies the prefix to the plugin's routes without disturbing the plugin, so
 * `routes` above keeps its own paths and its own type. Measured: with a prefixed instance
 * using the routes, the prefixed path answers and the routes still answer their own.
 */
export const server = new Elysia({ prefix: NAMESPACE }).use(routes);
