# AGENTS.md

## Project

`sdtoolbox` — a personal AI image-generation toolbox built on Bun. Tools live
side by side as Bun workspace packages at the repository root.

### Workspace layout

| Path | Package | Stack |
| --- | --- | --- |
| `prompt-atlas/app` | `prompt-atlas-app` | Svelte 5 + Vite 8 + Svelte Flow |
| `sd-manga-editor/app` | `sd-manga-editor-app` | Svelte 5 + Vite 8; currently an FSA prototype |

`prompt-atlas` is a graph-based exploration journal for prompt and
Stable Diffusion parameter tuning: dropped images become nodes, and the
parameter changes between them are recorded along the edges. It is a pure front end — it reads and
writes projects through the browser's File System Access API, and **has no server**; the one it used
to have was deleted on 2026-10-03 (`prompt-atlas/docs/local-files.md` is the design that replaced it).

## Toolchain

- **Two TypeScript compilers, and only one of them runs anything.** `tsc` 7 (the native compiler) is
  hoisted at the root; **the app stays on 6.x**, because `svelte-check` refuses 7 and prints the
  arrangement it supports, and `sd-manga-editor/app` uses the same line. Aligning the app on 7 has been
  tried once already and reverted. Since the fold, **nothing typechecks with 7** — the two packages
  that did were `shared` and `server`, and both are gone — so what is left of that half of the
  arrangement is the root's `typescript: ^7` peer and its `tsconfig.json`. They are kept for the next
  tool that wants a Bun-side TypeScript; an install of a compiler nobody runs is what would bring the
  decision forward.
- That split had two consequences while the app imported the *server's* types (Eden did) —
  **Elysia installing once per TypeScript version**, and **Bun's globals entering the app's
  program** so `Bun.*` typechecked in app code and failed in the browser. Both went with the
  server and the `elysia` path that worked around them. They are traps 2 and 3 in
  `docs/api-wiring.md`, which is still the reference to read before wiring a new tool's app to its
  server — read them there, not here, because they are about composing an app with a server rather
  than about this repo.
- All the packages run the same strictness, including `exactOptionalPropertyTypes`. The
  convention that follows: types a **parser** builds declare `?: T | undefined` (see the
  comment in `prompt-atlas/app/src/domain/metadata/types.ts`), while **options** objects stay
  strict and the call site is what changes.
- Commands: `bun run test` and `bun run check` from the root run all three test lanes, both
  typechecks and the app's build. The `run` matters — bare `bun test` is Bun's runner and
  the app's lanes need Vitest; the two `bunfig.toml` files scope it. `prompt-atlas/TODO.md` holds what is left to build, `docs/api-wiring.md` how an app and a server are
  joined, and the design documents in `prompt-atlas/docs/` hold the reasoning: `persistence.md` for
  what is on disk (superseded in part by `local-files.md`, as its own note says), `comparison.md` for
  looking at the images, and `covers.md` for which image stands for a node.
  `prompt-atlas/docs/local-files.md` is the design of the tool as it now is — where the bytes live and
  who may write them, with no backend — and its companion `fsa-checklist.md` holds the checks that
  only a real browser can run, including the measurements still owed.

## Dependencies with a pattern file

Some dependencies in this project have behaviour that is not obvious from their
public API, and that cost real time to establish. Each has a note in
`agent-patterns/` — read the relevant one **before** writing code against that
dependency.

| Dependency | Read first | Covers |
| --- | --- | --- |
| `@enslo/sd-metadata` | `agent-patterns/sd-metadata.md` | Where each tool family stores metadata; the published-vs-vendored API gap; the deliberate AVIF gap |
| `@xyflow/svelte` (Svelte Flow) | `agent-patterns/svelte-flow.md` | Creation hooks vs notifications, delete/cleanup and theme props whose documented defaults are wrong, viewport behaviour on resize |
| `svelte` (runes) | `agent-patterns/svelte.md` | `$state` deep-proxies, so a handle stored in it is no longer the object the surface registered — `$state.raw` for anything that is an identity; `bind:x` writes after the `onx` handlers for the same event |

## Agent skills

`.agents/skills/` holds installed agent skills — the reference material for the
libraries they cover, currently Elysia, which is kept for a tool that has a
server (Prompt Atlas no longer does). `skills-lock.json` pins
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
