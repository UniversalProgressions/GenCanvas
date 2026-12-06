import { playwright } from '@vitest/browser-playwright'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [svelte()],
  test: {
    include: ['tests/**/*.test.ts'],
    browser: {
      enabled: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
      // Same reason as `prompt-atlas/app/vitest.browser.config.ts`: the root gate has to
      // pass on a machine with no display. Omitting this launched a headed Chromium, which
      // fails with "Missing X server or $DISPLAY" on CI and on a headless dev box.
      headless: true,
    },
  },
})
