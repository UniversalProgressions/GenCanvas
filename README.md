# sdtoolbox

A personal toolbox for AI image generation, built on [Bun](https://bun.com).
Tools live in workspace packages; each tool can share code without sharing a UI.

One implemented tool so far. The Svelte app under `sd-manga-editor/app/` is
currently a File System Access API prototype; its eventual package layout and
production feature scope are still open.

## Tools

### prompt-atlas — a graph-based exploration journal

Drop in the images you generate and they become nodes on a canvas. Draw an edge
between two nodes and the parameters that changed between them are written along
it. The point is not to browse a folder of renders, but to keep the reasoning:
which direction was tried, from what, and why — so a thread found three weeks ago
can be picked up again.

| | |
| --- | --- |
| Drop images in | Metadata is read straight out of the file. PNG, JPEG and WebP, as written by ComfyUI, AUTOMATIC1111 / Forge, SD.Next, NovelAI and others. |
| Nodes | A drop is grouped into batches: images that share every parameter except the seed. A batch is one generation run, and one node. |
| Edges | The diff between two nodes — scalar parameters and added or removed prompt tags — drawn on the edge itself. |
| Notes | On a node: why it exists, which is the only place a starting point or a dead end can explain itself. On an edge: why this change. |
| Turning points | A node can be marked as where a new direction begins, rather than a tweak of what came before. Shown on the card and on the minimap. |
| Issues | Files with no readable parameters, unsupported formats, or a batch that cannot be verified are badged rather than quietly dropped. |
| Projects | `New`, `Open…` and `Save` in the header. A project is a `*.atlas.json` beside the images it uses; reopening one restores the nodes, the edges, the notes and where the viewport was looking. Images that have no copy beside the file yet travel with the save. |
| Tidying | `Tidy…` answers four questions about the files behind the canvas — which have no location yet, which live outside the folder, which of `assets/` nothing refers to, and which are recorded but gone — as a live diff. Copying the outside ones in and deleting the unreferenced ones are decisions for the next save, not actions of their own. |
| Back to it | The projects this browser has opened are offered under the field, so a reload has somewhere to start from. The list lives in the browser rather than on the server, and a project whose folder has moved is offered the folder the file is in. |
| Looking at an image | The sidebar shows the batch's active image at the panel's own width, with `←`/`→` through the batch, and remembers which image of which node you were looking at. |
| Comparing two | A window over the canvas: two equal halves, each carrying its image column on its **outer** edge and its own zoom and pan, the parameter diff between them, and the edge's note when the two nodes are joined. Either half can hold any node — including the same one twice, which is the direct way to put four seeds side by side. |
| Covers | Which image stands for a node. Pin any image of a batch from the panel and the card, the sidebar's context rows, the ends of every edge and the comparison window all name that node by it. |

Saving and opening are one call in two directions. A **relative** path is a name under the server's
projects root (`~/atlas-projects/`, or `ATLAS_PROJECTS_ROOT`); an **absolute** one is wherever you
point. A name that does not exist yet starts a new project, and nothing is written until the first
save. The header also says which call is running, with a way to stop it.

The two rules that keep it from losing work: a save lands where the **token** from `open` says, so
no request can name a path to write to; and a save is refused rather than allowed to write over a
file that another tab — or another program — has changed since it was read. Both are decisions with
reasoning behind them, in `prompt-atlas/docs/persistence.md`.

### prompt-atlas-server — the backend

Reads and writes projects on the machine the server runs on: scanning a directory, reading and
hashing the images a project references, taking the bytes of images that exist only in the browser,
and writing the `*.atlas.json` itself. Elysia on Bun, reached through Eden typed from the routes
themselves.

### prompt-atlas-shared — shared code

Not a tool. The metadata parsing, parameter diffing, prompt-tag diffing and
batch grouping that the app and the server both need. Plain TypeScript, no build
step, no framework — it is the part that is meant to outlive any particular UI.

## Getting started

Bun is the only requirement to run the app. The browser tests additionally need
Playwright's own Chromium:

```bash
bun install
bunx playwright install --with-deps chromium
```

Run the app:

```bash
cd prompt-atlas/app && bun run dev
```

Run everything — four test lanes, three typechecks and the app's build, from the root:

```bash
bun run test
bun run check
```

The `run` matters. `bun test` is Bun's own runner and ignores the `test` script, so it
cannot run the app's lanes, which need Vitest — the logic lane reads runes, which only
exist after the Svelte compiler has been through the file, and the browser lane needs a
browser. Both `bunfig.toml` files keep it from trying and reporting failures that are not
failures.

## Repository notes

- `prompt-atlas/TODO.md` — what is left to build, and the order it is worth building it in.
- `AGENTS.md` — how this repo is meant to be worked on: workspace layout,
  conventions, and where the vendored repositories are.
- `agent-patterns/` — notes on dependencies whose behaviour is not obvious from
  their public API and cost real time to establish. Read the relevant one before
  writing code against that dependency.
- `docs/api-wiring.md` — how a tool's app and its server are joined, and what to
  watch for. Meant to be reused when the next tool is built.
- `prompt-atlas/docs/` — design notes for a tool: what is on disk (`persistence.md`),
  looking at the images (`comparison.md`), and which image stands for a node (`covers.md`).
- `repos/` — external repositories vendored with `git subtree`, read-only.
- `research/manga-editor-source-anatomy/` — source-level analysis of upstream
  Manga Editor Desu, separate from any future project or package design.
- `research/manga-editor-rebuild-discussion.md` — evolving notes on the
  reimplementation direction; decisions and the first implementation entry
  point remain open.
- `sd-manga-editor/app/` — initial Svelte/Vite app and localhost file-system
  access prototype; run instructions are in its README.
