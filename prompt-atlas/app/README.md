# prompt-atlas-app — the front end

Svelte 5 in runes, Vite, and Svelte Flow for the canvas.

```bash
bun run dev          # the dev server, with /api proxied to the API port
bun run test         # the logic lane
bun run test:browser # the lane that can see layout, and press buttons
bun run check        # two svelte-check passes, plus the build
```

Three passes because of `check`, and the third is the interesting one: `tsconfig.app.json` allows the
one module that imports the server's types (`src/lib/api/`), and `tsconfig.guard.json` is that config
without it, so the rest of `src/` still compiles in a program where Bun's globals are undeclared. An
accidental import from the rest of the app is what the canary under `guard/` is for. Everything above
the API layer is written against an injected interface instead — `project-source.ts`,
`directory-source.ts` — which is also what lets both test lanes run with no server at all.

The reasoning is in `../../docs/api-wiring.md`, which is written to be reused by the next tool.
