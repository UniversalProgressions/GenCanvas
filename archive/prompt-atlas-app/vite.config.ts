import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// https://vite.dev/config/
//
// No `server.proxy` any more: it pointed `/api` at `prompt-atlas/server`, and both are gone. Every
// byte this app reads comes from a folder the user handed it — `docs/archive/local-files.md` §6 — so there
// is nothing left for a proxy to carry, and the question §9 leaves is what a *static* root serves
// rather than how a second Elysia is mounted.
export default defineConfig({
  plugins: [svelte()],
})
