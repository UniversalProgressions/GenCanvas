import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

/**
 * The lane that can answer what Node cannot: real layout, real hit tests, real
 * CSS. Every bug this app has had lived exactly there — connection handles
 * clipped by `overflow: hidden`, the note field losing focus, handles and edges
 * shrinking to nothing when zoomed out — and none of them are reproducible
 * without a layout engine, which is why a jsdom-style environment would have
 * caught none of them.
 *
 * Needs Playwright's *own* Chromium, not a system one:
 *   bunx playwright install --with-deps chromium
 */
export default defineConfig({
  plugins: [svelte()],
  test: {
    include: ['tests/browser/**/*.test.ts'],
    setupFiles: ['./tests/browser/setup.ts'],
    browser: {
      enabled: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
      headless: true,
    },
  },
});
