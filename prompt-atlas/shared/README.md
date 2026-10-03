# prompt-atlas-shared

Not a tool. What the app and the server both need: metadata parsing, parameter diffing,
prompt-tag diffing, batch grouping, and the shapes a project file stores.

Plain TypeScript, no build step, no framework — it is the part meant to outlive any particular UI.
`bun run test` and `bun run check` run here, and `index.ts` is the whole public surface: nothing else
in the package is exported, so what the other two packages may reach is a list you can read.
