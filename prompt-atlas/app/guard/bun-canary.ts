/**
 * A tripwire for the guard itself, not for the app.
 *
 * `tsconfig.guard.json` keeps `Bun` undeclared for everything under `src/` by excluding the
 * one module that imports the server. That arrangement can be undone without failing
 * anything: let a single covered file import `lib/api/client`, and the excluded module comes
 * back through the import graph, `bun-types` comes with it, and `Bun` is a global again —
 * while both svelte-check runs stay green, because the guard has no rule left to break.
 * Measured once by accident, when `assets.ts` needed a string from that module.
 *
 * `@ts-expect-error` is the tripwire. It fails when there is *no* error below it, so this
 * line only satisfies the compiler while `Bun` is genuinely undeclared. If it ever reports
 * an unused directive, the guard has been disarmed — and this file is the only thing that
 * would say so.
 */
// @ts-expect-error — there is no Bun global here, and that is the point of this program
export const bun: unknown = Bun;
