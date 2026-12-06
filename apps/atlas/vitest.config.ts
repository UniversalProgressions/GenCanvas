import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

/**
 * The app's logic, in Node — no browser needed.
 *
 * The Svelte plugin is here despite nothing being rendered: several app modules
 * use runes, and without the compiler `$state` is just an undefined identifier,
 * so importing them throws before a single assertion runs.
 *
 * The browser lane lives in `vitest.browser.config.ts`. Two files rather than one
 * config with projects, because a single-environment config is the well-trodden
 * path and neither lane needs anything the other has.
 */
export default defineConfig({
  plugins: [svelte()],
  test: {
    environment: 'node',
    include: ['tests/logic/**/*.test.ts'],
  },
});
