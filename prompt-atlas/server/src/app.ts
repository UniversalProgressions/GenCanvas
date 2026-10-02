import { Elysia, status, t } from "elysia";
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
);

export type App = typeof app;
