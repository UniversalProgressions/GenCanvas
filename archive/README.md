# Archived FSA prototypes

These are the pre-merge File System Access applications, kept for history and reference only:

- `prompt-atlas-app/` — the old Prompt Atlas FSA editor;
- `sd-manga-editor-app/` — the old Manga Editor FSA prototype.

They are **not** workspaces, are not built by the root lanes, and must not be imported from.
The active apps are under `apps/atlas` and `apps/manga`; legacy Atlas folders are read by
`apps/server/src/import/atlas.ts` and the FSA import path in `apps/atlas`.

Their `node_modules/` and build output are intentionally not tracked.
