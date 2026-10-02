import { Elysia, status, t } from "elysia";
import { findAsset } from "./asset";
import { ScanError, scanDirectory } from "./scan";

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
 * The routes as they are actually served.
 *
 * `.use` applies the prefix to the plugin's routes without disturbing the plugin, so
 * `routes` above keeps its own paths and its own type. Measured: with a prefixed instance
 * using the routes, the prefixed path answers and the routes still answer their own.
 */
export const server = new Elysia({ prefix: NAMESPACE }).use(routes);
