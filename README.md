# sdtoolbox

A personal toolbox for AI image generation, built on [Bun](https://bun.com).
Every tool lives in its own workspace package under `prompt-atlas/`, so they can
share the parsing code without sharing a UI.

One tool so far.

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

Nothing is saved yet: closing the tab loses the atlas. Persistence is designed
but not built — the `*.atlas.json` format, how assets are collected, and what is
stored versus re-parsed are in `prompt-atlas/docs/persistence.md`.

### prompt-atlas-server — the backend

Reserved for saving and loading atlases. Not built yet: it is still the Elysia
starter, and nothing in the app talks to it.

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

- `TODO.md` — what is left to build, and the order it is worth building it in.
- `AGENTS.md` — how this repo is meant to be worked on: workspace layout,
  conventions, and where the vendored repositories are.
- `agent-patterns/` — notes on dependencies whose behaviour is not obvious from
  their public API and cost real time to establish. Read the relevant one before
  writing code against that dependency.
- `docs/api-wiring.md` — how a tool's app and its server are joined, and what to
  watch for. Meant to be reused when the next tool is built.
- `prompt-atlas/docs/` — design notes for a tool, starting with persistence.
- `repos/` — external repositories vendored with `git subtree`, read-only.
