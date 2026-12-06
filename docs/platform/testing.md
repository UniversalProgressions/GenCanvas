# Testing: lanes, timing, and waiting rules

**Status: test-wait refactor 2026-12-06.** This note records the current browser-test strategy and the
conventions that keep it fast. It supplements the command list in `AGENTS.md`.

## Lanes

| Lane | Command | Kind |
| --- | --- | --- |
| Atlas logic | `bun run atlas:check` / `cd apps/atlas && bun run test` | Vitest, Node |
| Server + platform | `cd apps/server && bun test` | Bun, SQLite scratch DB |
| Root logic/server | `bun run test` | Atlas Vitest + server |
| Manga browser | `bun run manga:test` | Bun + Playwright, one Vite/server |
| Cross-tool E2E | `bun run cross-tool:test` | Playwright, server + Atlas + Manga |
| All checks | `bun run check` | svelte-check + production builds + server tsc |

On 2026-12-06 the Manga browser suite was reduced from ~95 s to ~27 s and cross-tool from ~15 s to
~10 s without changing the framework. The main change was replacing fixed sleeps with conditions.

## Waiting rules

- **Do not add `page.waitForTimeout`.** If a test needs to wait, wait for the actual signal:
  - save/upload: `waitForResponse` for the PUT/POST plus `[data-save-state="saved"]`;
  - navigation/render: `[data-render-ready="true"]` and the project/page attribute;
  - dialogs: `locator.waitFor({ state: 'detached' })`;
  - downloads: `waitForEvent('download')`;
  - autosave timers: `page.clock` and fast-forward, not real sleeps.
- The Manga header carries `data-save-state` (`clean|dirty|saving|autosaving|saved`) and
  `data-project-id`. `PageCanvas` carries `data-render-ready` and `data-page-id`. These are
  production-visible state attributes first and test hooks second; keep them accurate.
- Wait for an API response when the next assertion reads server state. Waiting for the UI badge alone
  is not enough for a save that has not reached the server.
- For operations that are genuinely local (Fabric render, Studio layer build), expose a state
  attribute or dispatch a render event rather than sleeping.
- Fixed sleeps that remain are deliberate: the IndexedDB Studio-draft debounce (1.2 s) and the fake
  clock's 150 ms history coalescing in the autosave test.

## Current timings and remaining work

`bun run manga:test` is 30 tests in a single serial file sharing one page/server (~27 s);
`bun run cross-tool:test` is 3 tests (~10 s). `bun run check` is ~32 s, mostly the three app builds,
and `bun run test` is ~3 s.

If more speed is needed, the next step is Playwright Test with independent projects and parallel
workers; that is a test-architecture refactor, not a missing wait. Vitest Browser Mode is not a
substitute for these multi-page E2E flows.
