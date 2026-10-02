import { Elysia, status, t } from "elysia";
import { findAsset } from "./asset";
import { ScanError, scanDirectory } from "./scan";

/**
 * The API.
 *
 * This file is separate from the listener for one reason: `App` below is what the app
 * imports — as a type only — to get a typed client. Nothing here listens, so importing
 * it has no side effects.
 */
export const app = new Elysia({ prefix: "/api" }).post(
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

export type App = typeof app;
