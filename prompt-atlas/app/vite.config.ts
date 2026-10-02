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
  },
})
