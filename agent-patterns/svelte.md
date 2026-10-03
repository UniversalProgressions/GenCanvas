# Svelte 5 (runes) — two traps

Svelte is a dependency like any other here, and two of its behaviours are invisible in the code they
break. Both were found on 2026-10-03 by pressing buttons in a real browser, after a green test lane had
said the same paths were fine. Read this before writing runes or `bind:` against them.

- Package: `svelte` 5.57.1 in `prompt-atlas/app`, and the same in `sd-manga-editor/app`.

## Trap 1: `$state` deep-proxies, so identity is not conserved

`$state({ folder })` returns a **proxy**, and reading `.folder` gives a proxy of the handle inside it.
Everything that closes over that object's internals keeps working — listing a folder, reading a file,
writing one — and only the calls that have to **recognise the object** fail.

In this app the call that recognises it is `move()`'s destination: `lib/fsa/browser.ts` keeps a
`WeakMap` from the handle it hands out to the browser's own object, and a proxy is a different key, so
`rawOf` throws `… is not a handle from this module`. The symptom is the first save into a real folder
failing with exactly that sentence in a notice, while every save in the browser lane passed — that
lane's folder had no `move()` at all, so the rename never happened and nothing ever asked.

> [!IMPORTANT]
> **Anything that is an identity rather than data goes in `$state.raw`, never `$state`.** A
> `FileSystemHandle`, a wrapper holding one, a DOM node. The sites today are `project` and `recent` in
> `lib/project-session.svelte.ts`, `confirming` in `App.svelte`, and the graph arrays in `App.svelte`
> (`nodes`, `edges` — which carry `File`-backed batches). A fifth one that is not raw is a failure with
> no obvious cause. Reactivity for these comes from **reassignment**, which is what they already do:
> an open, a save and a release each replace the object whole.

The same rule explains the browser lane's folder: `tests/browser/project-ui.test.ts` builds it with
`fakeFs({ move: true })` because every browser this app runs in has `move()`. A fake that answers for
the *convenient* path rather than the real one cannot see a bug that lives in the difference.

## Trap 2: `bind:x` writes *after* the `onx` handlers for the same event

`inspector/CollapsibleDump.svelte` read the bound `open` state inside its `ontoggle`, and Svelte writes
that state from the *same* `toggle` event **after** the handler returns — so the handler always saw
`open === false`, returned early, and the inspector's two heavy sections said "nothing to show" for as
long as they stayed open.

> [!IMPORTANT]
> **Read the element's own property, not the bound state**: `(event.currentTarget as
> HTMLDetailsElement).open`. It is the live value; the state is one write behind.

Two things about how it was found, because both are the reason it survived: the old test asserted the
panel's note was non-empty, which the idle phase satisfies, and no test that does not *press the
button* could see it. An assertion about the panel existing is not an assertion that its contents
loaded.
