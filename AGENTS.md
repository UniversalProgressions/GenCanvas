# AGENTS.md

## Project

`sdtoolbox` — a personal AI image-generation toolbox built on Bun. Tools live
side by side as Bun workspace packages at the repository root.

### Workspace layout

| Path | Package | Stack |
| --- | --- | --- |
| `prompt-atlas/app` | `prompt-atlas-app` | Svelte 5 + Vite 8 + Svelte Flow |
| `prompt-atlas/server` | `prompt-atlas-server` | Elysia on Bun |
| `prompt-atlas/shared` | `prompt-atlas-shared` | Shared TypeScript, consumed by both |
| `sd-manga-editor/app` | `sd-manga-editor-app` | Svelte 5 + Vite 8; currently an FSA prototype |

`prompt-atlas` is a graph-based exploration journal for prompt and
Stable Diffusion parameter tuning: dropped images become nodes, and the
parameter changes between them are recorded along the edges.

## Toolchain

- **Two TypeScript compilers, on purpose.** `tsc` 7 (the native compiler) is hoisted at
  the root and runs the CLI checks for `shared`, `server` and the root. **The app stays on
  6.x**, because `svelte-check` refuses 7 and prints the arrangement it supports. The
  initial `sd-manga-editor/app` package also uses this Svelte-supported TypeScript line. Aligning
  the app on 7 has been tried once already and reverted.
- That split has two consequences when the app imports the server's types (Eden does).
  **Elysia installs twice**, because it declares `typescript` as an optional peer and Bun
  makes one install per TypeScript version; `app/tsconfig.app.json` maps `elysia` to the
  server's copy so the app's program holds only one. And **Bun globals enter the app's
  program**, because Elysia's types reference `bun-types` — so `Bun.*` typechecks in app
  code and fails in the browser. Both are written up in `docs/api-wiring.md`, which is
  the reference to read before wiring a new tool's app to its server.
- **The app's `check` therefore runs two configs.** The ordinary one, and
  `app/tsconfig.guard.json`, which is the same minus the one module allowed to import the
  server — so the rest of `src/` is still compiled in a program where `Bun` is undeclared.
  An `import` of `lib/api/client` from app code disarms that guard without failing
  anything; the canary under `app/guard/` is what notices.
- All three packages run the same strictness, including `exactOptionalPropertyTypes`. The
  convention that follows: types a **parser** builds declare `?: T | undefined` (see the
  comment in `prompt-atlas/shared/src/metadata/types.ts`), while **options** objects stay
  strict and the call site is what changes.
- Commands: `bun run test` and `bun run check` from the root run all four test lanes, all
  three typechecks (the app's being two `svelte-check` passes) and the app's build, which is
  what catches a runtime import of the server. The `run` matters — bare `bun test` is Bun's
  runner and cannot run the app's lanes, which need Vitest; the two `bunfig.toml` files scope
  it. `prompt-atlas/TODO.md` holds what is left to build, `docs/api-wiring.md` how an app and a server are
  joined, and the design documents in `prompt-atlas/docs/` hold the reasoning: `persistence.md` for
  what is on disk, `comparison.md` for looking at the images, and `covers.md` for which image stands
  for a node. `prompt-atlas/docs/local-files.md` is the one document about a tool with **no** server —
  the File System Access design being built on the `dev` branch — and its companion
  `fsa-checklist.md` holds the checks that only a real browser can run, including the measurements
  still owed.

## Dependencies with a pattern file

Some dependencies in this project have behaviour that is not obvious from their
public API, and that cost real time to establish. Each has a note in
`agent-patterns/` — read the relevant one **before** writing code against that
dependency.

| Dependency | Read first | Covers |
| --- | --- | --- |
| `@enslo/sd-metadata` | `agent-patterns/sd-metadata.md` | Where each tool family stores metadata; the published-vs-vendored API gap; the deliberate AVIF gap |
| `@xyflow/svelte` (Svelte Flow) | `agent-patterns/svelte-flow.md` | Creation hooks vs notifications, delete/cleanup and theme props whose documented defaults are wrong, viewport behaviour on resize |

## Agent skills

`.agents/skills/` holds installed agent skills — the reference material for the
libraries they cover, currently Elysia for the server. `skills-lock.json` pins
the source repository and the hash each one was installed from. Both are
committed on purpose; treat the contents as reference rather than editable
source, the same way as `repos/`.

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

The upstream Manga Editor Desu source is vendored at `repos/manga-editor-desu`.
Its reverse-engineering notes live in `research/manga-editor-source-anatomy/`;
this is research material, not a project workspace or package.
Open reimplementation discussions are tracked separately in
`research/manga-editor-rebuild-discussion.md`; do not treat undecided options
there as settled architecture.

### `repos/sd-metadata`

Vendored `@enslo/sd-metadata` — reads and writes generation metadata embedded in
AI-generated images (AUTOMATIC1111, ComfyUI, the Forge family, SD.Next, NovelAI,
and more).

- Treat `repos/sd-metadata/packages/core/` as the source of truth for behaviour.
- The `lite` package is vendored for reference only and is **not** used here.
