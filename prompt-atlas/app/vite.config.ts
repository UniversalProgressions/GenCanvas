import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

/**
 * What is left of the dev-server wiring: a proxy for `/api`.
 *
 * **The app does not call it any more.** Every byte the tool reads comes from a folder the user
 * handed it (`local-files.md` §6), so nothing in `src/` asks for `/api`, and this is kept only
 * because `prompt-atlas/server` is still in the tree and still developed beside the app. It goes
 * when the server does — stage 4 of `TODO.md`.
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
  },
})
