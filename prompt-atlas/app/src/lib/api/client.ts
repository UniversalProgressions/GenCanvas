import { treaty } from "@elysiajs/eden";
import type { App } from "prompt-atlas-server";

/**
 * The typed client for the server's API.
 *
 * Addressed without a host, so a call goes to the origin the page came from and the
 * Vite proxy decides where `/api` really lives. That is the same road `<img src>`
 * takes, which is why there is no second URL to keep in step with the first.
 *
 * Eden carries the JSON calls and their types. The bytes behind a cover stay a plain
 * URL, built from the asset hash — the client is no help there, and pretending
 * otherwise would mean pulling every cover through JavaScript.
 */
export const client = treaty<App>("");
