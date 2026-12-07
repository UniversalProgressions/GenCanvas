# Looking at the images

How a node's images are shown, and how two nodes' images are put next to each other.
`persistence.md` is about what is on disk; this is about what is on screen, and it keeps the same
bias: the numbers are the design, and anything that cannot be measured is not a decision yet.

## 1. Two needs, and one of them is already half-served

| The need | Today |
| --- | --- |
| Look at the images in one node — the four seeds of one batch, full frame | 44×44 thumbnails in the sidebar, `object-fit: cover`, so even the thumbnails are **cropped** |
| Put one node's images beside a neighbour's, to see the difference | Nothing. The sidebar lists the neighbours, and clicking one selects the **edge** — the text diff |

So the first need is missing *size*, not information: switching and per-image facts already work, and
the parameters are batch-level for a reason (a batch **is** "every parameter the same except the
seed", `persistence.md` §5). The second need is missing a second picture and a way to look at both.

## 2. The window

One surface for both needs: an overlay over the canvas, because the canvas is the thing being
compared *from* and covering it costs nothing — the graph is one `Esc` away.

**Built 2026-10-03** (`6e006a4`, `a25b168`). The arithmetic is a pure module with its own tests and the
window is a component that owns its slots, its indices and its transforms; the shell decides only that
it is open and which two nodes it starts on, and it is the shell because covering the canvas is what
turns the canvas's delete keys off. Two things the browser lane found that the CSS did not say: a flex
column *shrinks* its items, so forty thumbnails were being squeezed into the column's own height instead
of scrolling it; and `inset: 0` made the window exactly as wide as the viewport, which in that lane is
414px — seven pixels per picture. It now has a content-driven minimum width and scrolls below it, which
is what the rest of this app already does.

```
┌──────┬────────────────────────┬─────────┬────────────────────────┬──────┐
│ ▢    │  node A's name          │  note   │  node B's name         │  ▢   │
│ ▢    │                 ×1.4    │  for    │                 ×2.0   │  ▢   │
│ ▣ ←  │      ┌──────────┐       │  this   │       ┌──────────┐     │  → ▢ │
│ ▢    │      │  image   │       │  edge   │       │  image   │     │  ▢   │
│ ▢    │      └──────────┘       │         │       └──────────┘     │  ▢   │
│      │  Anima_00003.png · 8123 │  + the  │  Anima_00007.png · 4471│      │
│      │                        │  param  │                        │      │
│      │                        │  diff   │                        │      │
└──────┴────────────────────────┴─────────┴────────────────────────┴──────┘
        zoom 不同 · [同步]
```

**Each half carries its own column, on its outer edge.** Two reasons, and they agree: the two images
end up adjacent across the middle column, so the eye crosses the shortest distance between them; and
the column of the half you are *not* looking at never moves.

**The column holds every image in that node's batch** — the same set the sidebar's filmstrip holds —
and clicking one switches that half. It scrolls when a batch is long.

**One image is still shown as a column of one.** It costs a few pixels and it answers a question the
window would otherwise not answer (how many images is this node?), and it keeps the two halves from
changing shape as nodes are swapped.

## 3. Which images, and which way round

Each half is a **slot**: a node, an image index, and a transform. The slots are equal — either side
can hold any node, and **both can hold the same node**, which is the most direct answer to "show me
these four seeds": open one node on the left, pick a seed, then the same node on the right and pick
another.

Deliberately **no pairing across the two sides**: two nodes are different recipes, so image *i* of one
and image *i* of the other have no shared meaning, and any automatic pairing would be a claim the app
cannot support. The pairing is the one the user makes.

## 4. Two transforms, and three things that keep it honest

**Each half zooms and pans on its own.** That is the request, and it is the more useful half of the
pair: one side can hold the composition while the other holds a hand, or a face, or a texture.

It also breaks the first rule of visual comparison — *the only difference you see should be the
image's* — because a pane that is scaled differently makes "more detail" ambiguous with "more zoom".
Three things are therefore part of the feature, not options:

1. **A zoom readout in each half, always visible.** A shared transform would *hide* the mismatch
   below rather than fix it, and a readout is what makes the independent one honest. It is also the way
   back: clicking it returns that half to the fitted size, because a pan that has pushed the picture out
   of the box is otherwise unrecoverable.
2. **A line that says the two scales differ**, when they do. Deliberately not in `--warn`: that colour
   means "this file has a problem", and this is not that.
3. **One click to copy the focused half's transform onto the other**, for when the question *is*
   "are these the same".

The mismatch that a readout exposes is worth stating, because it already exists:

> Even with two equal boxes, `object-fit: contain` gives different *effective* scale to different
> aspect ratios. A 1024×1024 and a 1024×1536 in the same box are not at the same pixels-per-source-
> pixel, whatever the boxes say.

So "same size" was never "same scale" — independent zoom does not introduce the problem, it stops
pretending it away. If a later step wants true optical equality, it needs the intrinsic dimensions and
a `scale` readout that says "1 screen pixel = 1 source pixel"; that is a different, larger decision.

### Where a gesture goes

| Gesture | Over the image | Over a column | Over the middle | Over the backdrop |
| --- | --- | --- | --- | --- |
| Wheel | zooms that half | scrolls that column | nothing | nothing |
| Drag | pans that half | scrolls the column | nothing | nothing |

"Nothing" means **nothing reaches the canvas**: the canvas zooms on wheel and pans on drag with the
library's defaults (`CanvasStage` sets neither `zoomOnScroll` nor `panOnScroll`), so an overlay that
did not stop these events would move the graph behind it. This is one of the things the browser lane
has to pin.

## 5. Keys, and the one trap that matters

- The **focused half** takes the arrows: `←`/`→` step that half's image column. Focus follows a click
  or a keystroke into the half, and the focused half wears the same 1px accent ring a selected card
  does — one language for "this is the thing you are acting on".
- `Esc` closes the window.
- **While the window is open, the canvas's delete keys are off** (`deleteKey={null}`). The library's
  guard only spares input, textarea, select and contenteditable elements, and none of this window is
  one of those: a `Delete` aimed at nothing would otherwise delete the node being looked at.

Two facts about those keys were measured while building the sidebar's image (`971c7bb`), and both
apply here:

- **The library's arrows are bound to its own `NodeSelection` element, not to the window.** So a
  focusable surface elsewhere on the page cannot move a node with `←`/`→`, and neither `←`/`→` needs
  `Esc`-style ownership handling. It is asserted anyway — the sidebar's test compares the node's
  transform before and after pressing them — because "cannot" is how a canvas starts moving one node
  at a time.
- **`Delete` is bound to the window**, which is why the sidebar's picture stops those two keys at
  itself. That is the same guard this window needs, and it is worth doing in both places rather than
  relying on one of them.

## 6. The middle column

It is the diff between the two batches, which is `compareParams` — the same function the edges already
use. That function needs no edge, which is what lets the window work for **any** pair of nodes:

- two nodes that really are joined → the edge's note (why the change was made) above the summary;
- any other pair → the summary alone;
- several edges between the same pair → the summary alone. Which edge's note to show is not a question
  with an obvious answer yet, and this is the one place the window would have to guess (§10).

## 7. What came first: the placeholder

**Built 2026-10-03** (`c9fda73`, `e8bc339`). `AssetView` renders an image, or — when nobody can fetch
its bytes — a surface with an outlined glyph, filling the same box the picture would have. It is told
by two things: the mark `open`'s own report leaves behind for an asset it called `missing`, and an
`<img>` that fails to load what it was pointed at. The two call sites are the card's cover and the
sidebar's filmstrip, and both are asserted in the browser lane.

This document used to say the browser's broken-image glyph was playing the part of a "placeholder".
At 44 px, with an issue badge beside it, that was survivable. At the size of the window below it would
not have been, and that is the whole reason this was a prerequisite rather than a detail.

**Before this: the single image, in the sidebar.** Independent of everything above, and **built
2026-10-03** (`971c7bb`, `a8d007e`): the active image is shown at the panel's own width — 316 px
measured, in a square box, `contain` — with the filmstrip below it to switch it, `←`/`→` on the focused
picture, and the index remembered per node by the shell. The panel keys on the node id, so that index
used to die on every selection.

Two things it settled that this document then inherited: `AssetView` takes `fit` from its caller
(`cover` for a frame the graph sized, `contain` for one that exists to be looked at), and the two keys
in §5 were measured rather than assumed.

## 8. Verification

The correctness of this feature is geometry and event ownership, so it is asserted in the browser
lane, and every assertion is mutation-checked — the way the handle's hit area and the always-1px edge
were:

| Assertion | The mutation it has to catch |
| --- | --- |
| The two panes are the same box, and each image is fully visible | `object-fit: cover`; unequal flex basis |
| Wheel over the overlay leaves the canvas viewport untouched | not stopping the wheel event |
| `Delete` with the window open does not remove the node | leaving `deleteKey` at its default |
| The column switches that half and only that half | wiring both columns to one index |
| The same node in both halves, with different images | a slot keyed by node id |
| Sync copies the focused transform | copying it the other way, or copying the index with it |

**Built 2026-10-03** (`94e576f`), with two rows more than the table above — the entry's two buttons, and
the column's own scrolling — and all of them mutation-checked by breaking the component and watching
exactly one assertion fail.

Three came back empty on the first pass, and the reasons are the part worth keeping:

- **two were the fixtures' fault.** The "column switches that half" test only clicked the *left* column,
  which is the one a window with a single shared index gets right by accident; and the "same node twice"
  test left the shell's index map empty, so a slot that read that map instead of its own index fell back
  to the same answer. Both fixtures now include the thing the mistake would show up in.
- **one was the mutation's fault.** "Unequal flex basis" cannot move anything in a viewport where both
  halves are pinned at their minimum width, so it was replaced by an unequal minimum — and the assertion
  failed, which is what says the assertion was fine and the mutation was aimed at a rule that could not
  speak in that environment.

Two rows also say less than they look like they say, and are written down that way rather than believed:
"each image is fully visible" reads `object-fit`, which catches the `cover` it names but would pass a
`contain` picture of the wrong aspect ratio; and the canvas row is a guard rather than a target, because
the overlay is a sibling of the canvas and no plausible edit to the wheel handler can move its viewport.
What the wheel mutations *do* hit is the page scrolling underneath the window, asserted directly through
`defaultPrevented` — the precise question, and one that does not depend on the viewport being short.

## 9. Decisions of record

| Decision | |
| --- | --- |
| The entry is the neighbour row in the sidebar's context list | Confirmed 2026-10-03 — the neighbours are already there, with their diff summary |
| Either half can hold any node, and both halves can hold the same node | Confirmed 2026-10-03 |
| Each half zooms and pans independently, with a readout, a mismatch line and a one-click sync | Confirmed 2026-10-03 — a shared transform would hide a mismatch that already exists |
| Each half carries its image column on its **outer** edge | Confirmed 2026-10-03 — the images end up adjacent, and the far column never moves |
| A column of one image is still a column | Confirmed 2026-10-03 — it shows the batch size and keeps the layout stable |
| No pairing across the halves | Confirmed 2026-10-03 — image *i* of two different recipes has no shared meaning |
| The canvas's delete keys are off while the window is open | Confirmed 2026-10-03 — the library's input guard does not cover this window |
| Pinning a cover (which image represents a node on the canvas) is a separate decision | Confirmed 2026-10-03 — it changes the project file, so it gets its own step and its own reasoning; designed and built in `covers.md` |
| `←`/`→` wraps at the ends of a column | Confirmed 2026-10-03 — the list is short and both ends are in sight, decided while building the sidebar's image |
| The overlay is dismissed by `Esc` alone; a click on the backdrop does nothing | Confirmed 2026-10-03 — a click is easy to do by accident, and what it costs is the position of two transforms |
| The window has a content-driven minimum width and scrolls below it | Confirmed 2026-10-03 — measured: following a 414px viewport gave each picture 7px |

## 10. Still open

- Which edge's note to show when several edges join the same pair of nodes.
- There is no focus trap, so Tab can leave the window and reach the header behind it. What makes that
  safe today is that `Esc` is bound to `window` and the canvas's delete keys are off while the window is
  up; a trap would be the tidier answer and is not needed for the two problems it would otherwise cause.
- True optical equality (pixels-per-source-pixel) — see §4; not needed for this feature, and larger.
