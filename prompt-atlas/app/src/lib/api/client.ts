import { treaty } from "@elysiajs/eden";
import type { App } from "prompt-atlas-server";

/**
 * Where this tool's API lives, relative to whatever origin served the page.
 *
 * The server's routes deliberately carry no prefix — that is what keeps the property chain
 * below clean — so the segment is named here instead, once, for everything that has to
 * spell a URL: this client, `displayUrl()` for covers, and the test that drives the real
 * routes. It has to match the server's namespace, and the test is what notices if they
 * stop agreeing.
 */
export const API_PREFIX = "/api/atlas";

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
 */
export const client = treaty<App>(API_PREFIX);
