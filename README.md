# GenCanvas

> Formerly **SD Toolbox**. The repository directory and on-disk `sdtoolbox-*` formats keep their old names for compatibility.

A personal toolbox for AI image generation, built on [Bun](https://bun.com).
**Prompt Atlas** and **Manga Editor** are one product — **GenCanvas** — with two separate
frontends and one shared backend. Both editors are image-heavy, so they do not share a browser
document; they share the platform underneath.

> **Status, 2026-12-06.** Phase 1b is in place (annotations, Styles, vocabulary, legacy import/export,
> FSA retirement, Manga M1). Manga M2/M3 is in place: a Fabric.js page layout plus a modal
> per-panel editor with panel-internal paint/model/text/bubble layers, raster brush/eraser,
> dirty-exit prompt, inline CJK text editing, polygon panels with a vertex editor and straight-line
> knife split, two-layer autosave, CJK-aware text layout with auto-fit/shadow, vertical punctuation and
> custom-font embedding/subsetting, parameterized screentone/speed-line effects, a stabilized brush, PNG/CBZ/PDF
> export, automated browser coverage including full lifecycle E2E, and a Forge Classic img2img
> proxy, project deletion, and a storage inventory/retention/deep-GC panel. Tilt brushes, more brush engines, exact
CSS-textarea typing line breaks and PWA/offline remain.
>
> Design: [`structure.md`](docs/platform/structure.md) · [`central-storage.md`](docs/platform/central-storage.md) ·
> [`backups.md`](docs/platform/backups.md) · [`style-annotations.md`](docs/atlas/style-annotations.md) ·
> [`vocabulary.md`](docs/vocabulary.md) · [`manga/rebuild.md`](docs/manga/rebuild.md) ·
> [`manga/panel-studio.md`](docs/manga/panel-studio.md) · [`manga/forge-paint.md`](docs/manga/forge-paint.md) · [`performance-baseline.md`](docs/platform/performance-baseline.md) · [`performance-browser.md`](docs/platform/performance-browser.md) · [`paint-provider.md`](docs/platform/paint-provider.md) · [`rendering-engine.md`](docs/manga/rendering-engine.md) · [`panel-geometry-upgrade.md`](docs/manga/panel-geometry-upgrade.md).

## Packages

| Path | Package | Stack |
| --- | --- | --- |
| `apps/atlas` | `@gencanvas/atlas` | Svelte 5 + Vite 8 + Svelte Flow; project graph, annotations, Styles |
| `apps/manga` | `@gencanvas/manga` | Svelte 5 + Vite 8 + Tailwind 4.3.x; Fabric.js page layout + Panel Studio |
| `apps/server` | `@gencanvas/server` | Bun + Elysia 1.x + SQLite (`bun:sqlite`); one process, one migration history |
| `packages/shared` | `@gencanvas/shared` | Atlas/Manga documents, DTOs, tag normalization |
| `packages/web-common` | `@gencanvas/web-common` | Eden typed API client |

A project has `kind = 'atlas' | 'manga'`. Atlas is the graph journal: nodes, edges, parameter
diffs, notes, covers and style annotations. Manga is pages, panels, panel-internal layers and
text/bubbles. Manga can link the Atlas explorations it used.

## Atlas

The Atlas app is a project list, create/open, the existing Svelte Flow canvas and inspector, image
drops, asset upload, save/reopen, node style annotations and the global Styles search. The server
owns the SQLite file and assembles `.atlas.json`; there is no document JSON column.

- **Annotations**: one per project/node, with note, prompt excerpt, tags and subjects; detached
  annotations are preserved in snapshots and reattach when a node returns. The **归档标注**
  management view lists detached annotations and can restore one onto a current node or delete it.
- **Styles search**: free text + exact tags AND, facets, per-project counts, open a result's project
  and node.
- **Edges**: draw a note/diff edge between nodes; select an edge to reveal source/target reconnect
  anchors. Reconnecting keeps the same guard as creating an edge (no self-links or duplicate pairs).
- **Vocabulary**: merged Danbooru + e621 CSV import; tags, aliases, categories, source and provenance.
- **Legacy**: read-only FSA import of an old `.atlas.json` folder; zip export with document,
  annotations and assets.
- **Recovery**: every Atlas save/delete/annotation mutation writes a project JSON snapshot under
  `BACKUP_DIR/<projectId>/`; 20 retained; restore with `project:restore`.

## Manga

`apps/manga` is a separate Tailwind frontend:

- Fabric.js page layout: pages, polygon panels (rectangle by default), images, panel layers and
  text/bubbles; drag/resize a panel, double-click or use **编辑分格** to open the Studio. **顶点编辑**
  moves/adds/deletes vertices with snapping; **刀具切分** cuts a selected panel with a straight line.
- Panel Studio: dark modal per-panel editor (flat editing + shared read-only composited preview); page
  预览支持适应/100%，并 rasterizes through the same renderer with panel-internal layers:
  - base image with pan/zoom, rotation, horizontal/vertical flip, source crop and monochrome/filter presets (warm/cool/contrast/soft/threshold/posterize/invert/duotone);
  - paint/model raster layers, text and speech bubbles;
  - Krita-like brush toolbar and layer stack; raster brush/eraser with size/color/opacity/hardness
  and a 0–0.9 stabilizer, parameterized screentone/speed-line layers, reference layers,
  groups/masks, layer opacity/blend modes and undo/redo;
  - text/bubbles support horizontal/vertical writing, several bubble shapes, presets, optional tails
  and a freehand custom outline with live preview; they are visible on the page but excluded from the model input by default
    (`includeInModel` opt-in);
  - dirty-exit prompt with **保存并退出 / 不保存退出**;
  - model paint: paint a mask with prompt/negative/denoise/steps/CFG, send the panel composite + mask to the server, which forwards to
    Forge Classic `/sdapi/v1/img2img`; the result becomes a new model layer.
- Export: current page PNG, all pages as CBZ (`ComicInfo.xml` + page PNGs), or all pages as PDF
  (DPI 72/150/300 and bleed mm options; assembly runs in a Web Worker).
- Page sidebar: thumbnails, drag-and-drop reordering, duplicate/delete page, duplicate/delete/split panel (adjustable ratio),
  insert-after-current, page size presets (Manga/B5/A4/Webtoon), layout templates (single/2×2/3×3/4-koma/wide-bottom),
  save/page/delete shortcuts, page-level undo/redo, two-layer autosave (700 ms local draft plus a
  10 s-idle / 30 s-max content-deduplicated server save), and IndexedDB Panel Studio drafts with
  recovery on reopen.
- Cross-tool: link Atlas projects from a Manga project; the shared `web-common` Styles panel
  searches Atlas annotations.
- PWA shell: installable manifest + Workbox service worker caches the app shell; API requests stay
  network-only. Offline editing is not enabled yet.
  A new Atlas exploration can be created from the link panel; `VITE_ATLAS_URL` points at the Atlas
  dev origin (default `http://127.0.0.1:5173`); Atlas shows “Used in” backlinks and opens the Manga
  project.
- Forge Classic is vendored at `repos/sd-webui-forge-classic` for reference. The bridge never calls
  Forge from the browser; credentials stay in the server environment.

Forge configuration (`apps/server` env / `.env`). If Forge runs on Windows and the server runs in
WSL2, do **not** use `--listen` (it binds 0.0.0.0). Keep Forge on Windows loopback and install the
verified portproxy with `scripts/windows-forge-portproxy.ps1`; `scripts/wsl-forge-env.sh`
(already sourced by `~/.bashrc`) exports the WSL-side URL. Details: `docs/manga/forge-paint.md`.

```text
# Linux/Windows same host:
FORGE_API_URL=http://127.0.0.1:7860
# WSL2 with Windows Forge: FORGE_API_URL=http://<windows-host-ip>:7860
FORGE_API_AUTH=              # optional user:password
FORGE_TIMEOUT_MS=600000

# verify /sdapi/v1/img2img is exposed
bun run forge:check
```

Forge must run with `--api`; `--api-auth` and `--cors-allow-origins` are only needed for direct
browser access or password protection. Our server proxy avoids CORS.

## Run

```bash
bun install

# server
bun run db:migrate
bun run dev:server        # 127.0.0.1:3000

# Atlas (Vite proxies /api)
bun run dev:atlas         # 127.0.0.1:5173

# Manga
bun run dev:manga         # 127.0.0.1:5174
```

The default database is `data/sdtoolbox.sqlite`; `DATABASE_PATH`, `ASSET_DIR` and `BACKUP_DIR`
override it. Copy `.env.example` to `.env` when overriding.

One-time / quarterly vocabulary import:

```bash
bun run vocab:import
```

Recovery:

```bash
bun run project:export-all
bun run project:restore --file "$PWD/backups/projects/<id>/<snapshot>.json"
bun run project:verify --hash
bun run backup:external --to <external-folder>
bun run project:import --root <old-projects-folder>            # dry-run
bun run project:import --root <old-projects-folder> --write    # import
```

## Checks

```bash
bun run test   # Atlas logic lane + server integration tests
bun run check  # Atlas, server and Manga checks/builds
cd apps/manga && bun run test  # Panel Studio browser smoke (needs Playwright Chromium)
```

`apps/atlas` has 319 logic tests; `apps/server` has 8 integration tests covering Atlas and Manga
round-trips, annotations/search, vocabulary, zip export and snapshot restore. The retired old FSA
apps (`archive/prompt-atlas-app`, `archive/sd-manga-editor-app`) are kept as historical source and are not root
workspaces.

## Repository notes

- `apps/atlas`, `apps/manga`, `apps/server`, `packages/shared`, `packages/web-common` — the product.
- `repos/sd-webui-forge-classic` — vendored Forge Classic for the model-paint API; read-only.
- `scripts/` — WSL↔Windows Forge bridge (portproxy + `FORGE_API_URL` helper); see `scripts/README.md`.
- `docs/platform/` — platform/storage/backup/structure; `docs/atlas/` — Atlas design; `docs/manga/` — Manga design; `docs/vocabulary.md` — vocabulary.
- `TODO.md` — phases; `docs/archive/` — historical FSA notes.
- `AGENTS.md` — repository conventions, toolchain traps and vendored repositories.
- `agent-patterns/` — non-obvious dependency behaviour; read before code against that dependency.
- `research/manga-editor-*` — upstream Manga Editor research, not architecture.

## License

GenCanvas is licensed under the **GNU Affero General Public License v3.0**. See [LICENSE](LICENSE).

Vendored reference checkouts under `repos/` are git submodules and retain their own licenses
(GPL-3.0, AGPL-3.0 and MIT); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
[docs/platform/vendored.md](docs/platform/vendored.md). They are read-only reference material, not
imported by the application.
