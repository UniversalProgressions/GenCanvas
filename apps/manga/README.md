# @gencanvas/manga

The Manga frontend: Tailwind 4.3.x, Fabric.js page layout (pages, panels, images, layers), and
a modal Panel Studio (panel-internal paint/model/text/bubble layers, raster brush/eraser,
dirty-exit prompt); save/reopen and PNG export.

```bash
# server first (from the repo root)
bun run db:migrate
bun run dev:server

# Manga app, on 127.0.0.1:5174; Vite proxies /api
bun run dev:manga
```

The server URL can be overridden for development:

```bash
VITE_API_TARGET=http://127.0.0.1:3001 bun run dev -- --port 5175
```

M2 core is in place: Fabric page layout, Panel Studio, panel layers, raster brush/eraser, layer
history, inline CJK text, current-page PNG / all-pages CBZ / all-pages PDF export (DPI/bleed options) and Forge model paint, with a browser smoke test. Advanced typography and
brushes/tones/effects are M3. The old `sd-manga-editor/app` FSA prototype is retired and kept as historical source.

## Browser test

```bash
bunx playwright install chromium
bun run test
# or: PLAYWRIGHT_BROWSERS_PATH=../../data/pw bun run test
```

The test starts an isolated SQLite server (`3107`) and Vite (`5187`); it does not need Forge. Set
`PLAYWRIGHT_BROWSERS_PATH` if Chromium is installed outside the default cache.

## Cross-tool URL

The Manga link manager can create/link/open Atlas projects and the Styles panel opens Atlas nodes
with a URL such as
`http://127.0.0.1:5173/?project=<id>&node=<nodeId>`. Override the Atlas origin with:

```bash
VITE_ATLAS_URL=http://127.0.0.1:5173 bun run dev
```

## PWA

Production builds register a Workbox service worker and precache the app shell. API calls are
intentionally network-only; this is an installable/offline-shell slice, not offline editing.

## Performance

```bash
bun run perf:fabric
```

Headless Fabric baseline for a 20-page / 180-panel / 816-layer project. See
`../docs/platform/performance-browser.md`.
