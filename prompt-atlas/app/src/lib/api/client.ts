import { treaty } from "@elysiajs/eden";
import type { App } from "prompt-atlas-server";
import { API_PREFIX } from "./prefix";

/**
 * The typed client for the server's API.
 *
 * The base is a path on the page's own origin, so the Vite proxy decides where `/api`
 * really lives and there is no second URL to keep in step. Calls read `client.import.scan`
 * rather than `client.api.import.scan`: the chain is the route, and the segment is the
 * base.
 *
 * Eden carries the JSON calls and their types. The bytes behind a cover stay a plain URL,
 * built from the asset hash — the client is no help there, and pretending otherwise would
 * mean pulling every cover through JavaScript.
 *
 * This module is the only one in `src/` allowed to import the server, and
 * `tsconfig.guard.json` excludes it for that reason. Nothing else may import it: a single
 * `import` from here would drag `bun-types` back into the guard's program and disarm it
 * silently. The constant it needs lives in `./prefix` for exactly that reason.
 */
export const client = treaty<App>(API_PREFIX);
