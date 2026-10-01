# AGENTS.md

## Project

`sdtoolbox` — a personal AI image-generation toolbox built on Bun. Tools live
side by side as Bun workspace packages under `prompt-atlas/`.

### Workspace layout

| Path | Package | Stack |
| --- | --- | --- |
| `prompt-atlas/app` | `prompt-atlas-app` | Svelte 5 + Vite 8 + Svelte Flow |
| `prompt-atlas/server` | `prompt-atlas-server` | Elysia on Bun |
| `prompt-atlas/shared` | `prompt-atlas-shared` | Shared TypeScript, consumed by both |

`prompt-atlas` is a graph-based exploration journal for prompt and
Stable Diffusion parameter tuning: dropped images become nodes, and the
parameter changes between them are recorded along the edges.

## Dependencies with a pattern file

Some dependencies in this project have behaviour that is not obvious from their
public API, and that cost real time to establish. Each has a note in
`agent-patterns/` — read the relevant one **before** writing code against that
dependency.

| Dependency | Read first | Covers |
| --- | --- | --- |
| `@enslo/sd-metadata` | `agent-patterns/sd-metadata.md` | Where each tool family stores metadata; the published-vs-vendored API gap; the deliberate AVIF gap |
| `@xyflow/svelte` (Svelte Flow) | `agent-patterns/svelte-flow.md` | Creation hooks vs notifications, delete/cleanup and theme props whose documented defaults are wrong, viewport behaviour on resize |


## Vendored Repositories

This project vendors external repositories under `repos/` using `git subtree`.

- Use vendored repositories as **read-only reference material** when working with
  related libraries.
- Prefer examples and patterns from the vendored source code over generated
  guesses or web search results.
- **Do not edit files under `repos/`** unless explicitly asked.
- **Do not import from `repos/`** — application code should keep importing from
  normal package dependencies.

`repos/` is excluded from VS Code search, file watching, and auto-import (see
`.vscode/settings.json`). When exploring it with search tools, include ignored
files explicitly.

To update a vendored repository:

```bash
git subtree pull --prefix=repos/sd-metadata https://github.com/enslo/sd-metadata.git main --squash
```

### `repos/sd-metadata`

Vendored `@enslo/sd-metadata` — reads and writes generation metadata embedded in
AI-generated images (AUTOMATIC1111, ComfyUI, the Forge family, SD.Next, NovelAI,
and more).

- Treat `repos/sd-metadata/packages/core/` as the source of truth for behaviour.
- The `lite` package is vendored for reference only and is **not** used here.
