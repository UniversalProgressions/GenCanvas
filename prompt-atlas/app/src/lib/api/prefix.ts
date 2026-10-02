/**
 * Where this tool's API lives, relative to whatever origin served the page.
 *
 * Deliberately not in `./client`, and deliberately not re-exported from it. Importing that
 * module pulls in the server's `App` type, which pulls in Elysia, which pulls `bun-types`
 * into the program — and a program holding `bun-types` no longer rejects `Bun.file()` in
 * browser code. `tsconfig.guard.json` keeps that rejection for the rest of the app by
 * excluding `./client`, and one import of a string from there would put the module back and
 * disarm the guard while failing nothing. A three-line file is cheap insurance against
 * that.
 *
 * It has to match the server's namespace, and the client test is what notices if the two
 * stop agreeing.
 */
export const API_PREFIX = "/api/atlas";
