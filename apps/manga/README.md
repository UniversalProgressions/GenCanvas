# @gencanvas/manga

The Manga frontend: Tailwind 4.3.x, Fabric.js page layout (pages, panels, one image per panel,
image transforms) and page-level undo/autosave. Drawing and AI generation happen outside GenCanvas
(Krita / Krita AI Diffusion); GenCanvas manages the page composition and image assets.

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

Features: page presets/layouts, panel geometry/vertex/knife, blank-panel templates/random split/
merge, drag-drop and clipboard image upload, image transforms, PNG/CBZ/PDF export. There is no
Cell Workspace, layer editor, brush system, text/bubble editor, font upload or AI generation UI.

## Browser test

```bash
bunx playwright install chromium
bun run test
# or: PLAYWRIGHT_BROWSERS_PATH=../../data/pw bun run test
```

The test starts an isolated SQLite server (`3107`) and Vite (`5187`).

## Cross-tool URL

The Manga link manager can create/link/open Atlas projects and the Styles panel opens Atlas nodes
with a URL such as `http://127.0.0.1:5173/?project=<id>&node=<nodeId>`.

## PWA

Production builds register a Workbox service worker and precache the app shell. API calls are
network-only; this is an installable/offline-shell slice, not offline editing.
