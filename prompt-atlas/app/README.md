# prompt-atlas-app — the front end

Svelte 5 in runes, Vite, and Svelte Flow for the canvas.

```bash
bun run dev          # the dev server, and nothing behind it
bun run test         # the logic lane
bun run test:browser # the lane that can see layout, and press buttons
bun run check        # svelte-check, the node config's typecheck, and the build
```

**There is no backend and no `/api` to proxy.** The tool reads and writes the files themselves through
the browser's File System Access API, behind one interface — `src/lib/fsa/surface.ts`, which is the
only place a handle is described and `browser.ts` the only module that touches `showDirectoryPicker`.
A second implementation of that interface lives in `tests/fake-fs.ts`, which is what lets both test
lanes run with no disk at all.

The design is `../docs/local-files.md` (where the bytes live and who may write them) and
`../docs/fsa-checklist.md` holds the checks only a real browser can run — the pickers and drops are
native, so no driver can reach them.
