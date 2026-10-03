import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

/**
 * Where `/api` really lives while Vite is serving the app.
 *
 * The app asks its own origin for everything — covers as `<img src>`, JSON calls
 * through the typed client — so in development that origin has to be able to answer.
 * The proxy is what makes it true, and it is why the app carries no host to configure
 * and no build-time constant that differs between a dev run and a served build.
 *
 * The port follows the same `PORT` the server reads, so changing one moves both.
 */
const apiPort = process.env.PORT ?? '3000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte()],
  server: {
    proxy: {
      '/api': { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },  resolve: {
    alias: {
      /*
       * The server is a *types-only* dependency of the app, and this is what enforces it.
       *
       * `lib/api/client.ts` imports `App` from it, and a type is erased long before the
       * bundler sees anything — so types keep resolving while a *value* import cannot be
       * resolved at all, and the build stops:
       *
       *     [UNLOADABLE_DEPENDENCY] Could not load .../prompt-atlas-server-is-a-types-only-...
       *          │
       *      119 │ import { routes } from "prompt-atlas-server";
       *
       * That check has to be the build, because nothing earlier notices. Measured: with a
       * value import added, both svelte-check configs report zero errors — the file is
       * allowed to import the server — and the build *succeeds* if this alias is absent,
       * simply putting Elysia in the browser bundle: 309 kB of JavaScript becoming 601 kB.
       * A check that passes silently is worse than none.
       *
       * The point of the path is that it does not exist.
       *
       * `vitest.config.ts` is a separate file and does not carry this alias, which is how
       * the client test can still drive the real server in-process.
       */
      'prompt-atlas-server': '/prompt-atlas-server-is-a-types-only-dependency',
    },
  },})
