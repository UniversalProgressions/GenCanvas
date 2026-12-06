# Which image stands for a node

> **2026-12-05** — covers are unaffected by the move to central storage and the merge into SD
> Toolbox (`central-storage.md`, `../../docs/platform/structure.md`). The server/lane references
> below are the record of the 2026-10-03 era; the cover rule itself — a hash in the Atlas node
> record — still stands.

The canvas card shows one image per node. Today that image is whichever one happens to be **first** in
the batch, and "first" is an accident of the order the files were read in — not a choice anybody made.
This is the decision to let the user make it.

It is small on screen and not small in the file: the choice has to be written down, so this document is
mostly about the project record, and about the one rule the record was missing.

**Built 2026-10-03** (`15bca6c`, `2db5261`), and building it confirmed the two things this document
predicted rather than discovered afterwards.

The first is the server's reader: with its one line removed, the **server** lane fails while the app's
own `recordFromGraph → graphFromProject` test passes. That is the door that drops what it has never
heard of, seen happening, and it is why the test for it lives in the server lane rather than beside the
conversions it looks like it belongs to.

> **2026-10-03 — that test moved, and the lane it names is gone.** `parseRecord` left the server in
> stage 1 of the cutover and its reader's tests came with it (`app/tests/logic/record.test.ts`), and
> `prompt-atlas/server` itself was deleted in stage 4. The finding above is kept because the reason
> still holds — the reader is the door that drops what it has never heard of, which is why its test
> sits beside the reader rather than beside the conversions.

The second is the cost of four places agreeing: five of the seven mutations behind the browser
assertions are one-line changes to a single call site, each of which makes exactly one assertion fail.
A pin that only the card honoured would have looked finished.

What the document got wrong, and the build had to fix: nothing in the design, but three of the fixtures
written for it. Images that all shared one hash (so "the second image" was not distinguishable), a
picker asserted as if it rendered once rather than once per half, and a card asserted through an
`<img>`'s `src` in a lane with no server — where the bytes 404 and the picture becomes the placeholder
that carries the same name in its `title`. The last one is asserted on that name now, which is the claim
either way.

## 1. The need

A batch is one recipe run several times (`persistence.md` §5): the images differ by seed, and one of them
is usually the one that shows what the node *is*. The four seeds of one run are not four equally good
answers, and the card cannot show four — so it shows the one the user would pick.

The panel already has everything needed to choose: the filmstrip across a node's images, and a picture big
enough to judge by. What is missing is a way to say "this one".

## 2. What is stored, and where

One optional field on the record's node, next to `note` and `pivot`:

```jsonc
{
  "id": "n_7",
  "x": 240, "y": 80,
  "note": "first try at the dress",
  "pivot": true,
  "images": ["b98…", "c00…", "1e4…", "497…"],
  "cover": "c00…"        // ← the new field: an asset hash, or absent
}
```

**A hash, not an index.** `images` is the frozen list the user's grouping produced, and an index into it
would be a promise about that list's order — the kind of promise that breaks the first time something
reorders it. A hash is already the identity of an image everywhere else in a project: it is what a node
refers to, what the asset table is keyed by, and what duplicate detection uses.

**Absent means what happens today.** No field, no pin, first image: every project file that exists
now opens exactly as it does now, and nothing has to be migrated.

## 3. The rule the record was missing

Found while writing this, and it is worth writing down before the change that needs it: **the repository
had no rule at all** for when `PROJECT_VERSION` must be bumped. What it had was two observable behaviours
in `server/src/project.ts` — a file whose `version` is *newer* is refused before its fields are read
(`VERSION_TOO_NEW`, because a later format's fields may legitimately look wrong to this code), and
unknown keys in a record are **ignored rather than refused** (a record is somebody's journal, so a parser
that guesses about a half-understood one is how a journal loses a node).

Those two behaviours decide this case, once stated as a rule:

| The change | Version | What an older build does |
| --- | --- | --- |
| An **optional** field it does not know, whose absence the file still means exactly what it meant | no bump | drops it, and reads everything else — the record loses a *pin*, not a node |
| A change to what an **existing** field means, or a new field the file cannot be read without | bump | refuses the whole file by name, which is the honest failure |

`cover` is the first row. The second row is the reason the rule is written as "what the file *means*"
rather than "how big the change is": the cost of a wrong bump is that a user with two machines cannot
open their own journal on the older one at all.

The rule lives in `persistence.md`; this document does not repeat it.

## 4. Five doors, not one

A field only survives a round trip if every door it passes knows about it, and there are more doors than
the app's own code makes obvious. Measured, not assumed — `parseRecord`'s `node()` reader rebuilds a node
**from the keys it names and drops the rest**, so a field the app writes and the server does not know about
is lost at the *next save*: the user pins a cover, saves, reopens, and it is gone.

| Door | File |
| --- | --- |
| The record's type | `shared/src/atlas/project.ts` — `ProjectNode` |
| The reader that rebuilds it from disk **and from a save request** | `server/src/project.ts` — `node()` |
| The canvas's own node data | `app/src/lib/canvas/types.ts` — `AtlasNodeData` |
| Writing a record from the graph | `app/src/lib/project.ts` — `recordFromGraph` |
| Rebuilding the graph from a record | `app/src/lib/project.ts` — `graphFromProject` |

Five edits in three packages, and the only test that proves them all is a **full round trip**:
`graph → record → parseRecord → graph`. A test that goes straight from `recordFromGraph` to
`graphFromProject` never runs the server's reader, which is the door that drops things quietly — so it
would pass while the feature was broken.

## 5. Everywhere a node is represented by an image

There are six places in the app that pick an image out of a batch to stand for something, and they do not
all want the same answer. Four are about the node's **identity** and must follow the pin; two are about
the image the user is **looking at** and must not.

| Site | Today | With a pin |
| --- | --- | --- |
| The canvas card's cover (`GenerationNode.svelte`) | first image | **the cover** |
| The sidebar's context rows — the neighbour's name (`NodeDetails.svelte`) | first image's file name | **the cover's file name** |
| `EdgeDetails`' from → to buttons | first image's file name | **the cover's file name** |
| The comparison window's node picker (`CompareWindow.svelte`) | first image's file name | **the cover's file name** |
| The panel's own picture (`NodeDetails.svelte`) | the remembered index, first as a fallback | unchanged — this is the image you are looking at |
| The comparison window's half (`CompareWindow.svelte`) | the slot's index, first as a fallback | unchanged — same reason |

One function answers the first four, so they cannot drift: a node whose card shows one picture and whose
name in the sidebar is another picture's file name is worse than no pin at all.

## 6. The control

On the panel's picture, where the choice is being made: a button under the main image — **"use this image
as the cover"** — and a small mark on the thumbnail of whichever image is the cover, so the answer is
visible without clicking anything.

- **Absent when there is nothing to choose:** a batch of one image has no cover problem, and a control
  that cannot change anything is noise.
- **Disabled, not absent, when the image on screen is already the cover** — so the state is visible as a
  state rather than as a missing button.
- **No separate "unpin".** Unpinning would mean "back to first", and pinning the first image means the
  same thing; a second control for one outcome is a second way to be confused.

Deliberately **not** in the filmstrip: clicking a thumbnail already means "show me this one", and making
the same click also mean "and pin it" would make looking at an image a decision about the node.

## 7. What a cover is not

- **Not a reordering.** `images` stays exactly as it is; only the mark moves. A batch's order is the
  record's, and nothing here changes it.
- **Not which image the panel shows.** Looking at the third seed and pinning the second one is a normal
  thing to do, and the pin must not yank the picture out from under the cursor.
- **Not a thumbnail.** The card keeps using the full-size image (`prompt-atlas/TODO.md`, "things to remember": covers
  use the full-size image, and the next move if that ever costs too much is thumbnails, which is a
  different and larger decision).
- **Not a grouping decision.** A batch is still "every parameter the same except the seed"; the pin
  chooses among the images a batch already has and can never move one across batches.

## 8. Verification

Each row is a claim and the mutation it has to catch, in this repository's usual form: the assertion is
written first, then the code is broken on purpose to see that the assertion is what fails.

| Assertion | The mutation it has to catch |
| --- | --- |
| A pinned cover is what the card shows | reading `batch.images[0]` in `GenerationNode` |
| It survives `graph → record → parseRecord → graph` | omitting the server's `node()` reader — the door that drops it silently |
| A record whose cover is a hash its `images` does not contain falls back to the first image | trusting an untrusted field, which is how a card ends up empty |
| The card, the sidebar row, the edge ends and the picker all name the same image | fixing only the card, so the four identity sites disagree |
| The button is absent for a batch of one, and disabled on the image that is already the cover | a control that is always there, or always enabled |

## 9. Decisions of record

| Decision | |
| --- | --- |
| The cover is one optional field on the record's node, holding an **asset hash** | Confirmed 2026-10-03 — an index would promise something about `images`' order that nothing else promises |
| The version is **not** bumped | Confirmed 2026-10-03 — and it is what produced the missing rule in §3, now in `persistence.md` |
| Absent means the first image, exactly as today | Confirmed 2026-10-03 — every existing file opens unchanged |
| All four identity sites follow the pin, through one shared function | Confirmed 2026-10-03 — a pin the sidebar disagrees with is worse than none |
| The control is a button under the panel's picture, with a mark on the cover's thumbnail | Confirmed 2026-10-03 — where the choice is being made, and visible without clicking |
| No unpin control | Confirmed 2026-10-03 — pinning the first image is the same outcome |
| A batch of one image gets no control at all | Confirmed 2026-10-03 — nothing can change |

## 10. Still open

- Whether the mark on the cover's thumbnail should also be reachable from the canvas card (a click that
  pins without opening the panel). Not needed for the feature, and the card is already a click target.
- Whether a *pivot* node's cover should be treated differently anywhere. No, on the face of it — a pivot
  is a note about the graph, not about the images — but it is the kind of thing worth writing down rather
  than assuming.
