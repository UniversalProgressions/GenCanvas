# @xyflow/svelte — usage patterns

Practical reference for the graph canvas in `prompt-atlas/app`.
Source of truth: `prompt-atlas/app/node_modules/@xyflow/svelte/dist/` — the
shipped build, which is what actually runs. The vendored docs and the JSDoc are
secondary and, in at least one place below, wrong.

- Package: `@xyflow/svelte` 1.7.0
- Owns the canvas, nodes, edges, viewport, selection and the built-in keyboard
  shortcuts. We own node/edge rendering, the drag/drop, and the diff logic.

> [!IMPORTANT]
> **Two JSDoc annotations in this package are lies, and both cost time:**
> `colorMode` is documented `@default 'system'` but is `'light'` at runtime, and
> there is no `deleteKeyCode` prop (it is `deleteKey`). Verify against
> `dist/`, never against the comment. Both are covered below.

## Where things are

| What | File |
| --- | --- |
| Props + type surface | `dist/lib/container/SvelteFlow/types.d.ts` |
| The container element and its class list | `dist/lib/container/SvelteFlow/Wrapper.svelte` |
| Store, defaults, `colorMode`, `fitViewQueued` | `dist/lib/store/initial-store.svelte.js` |
| `useSvelteFlow()` API | `dist/lib/hooks/useSvelteFlow.svelte.d.ts` |
| Keyboard deletion | `dist/lib/components/KeyHandler/KeyHandler.svelte` |
| Minimap | `dist/lib/plugins/Minimap/` |
| All default styles and `--xy-*` variables | `dist/style.css` |

## Trap: a card that clips its own handles

`Handle` sits **on** the node's edge and translates half its width outside it. A
custom node with `overflow: hidden` — the natural thing to write when the cover
image should follow the card's rounded corners — therefore clips that half away,
and only the inner ~3px of a 7px handle stays hit-testable. Symptoms: starting a
connection is a pixel-hunt, and a near-miss does not fail cleanly — it falls
through to the node's drag handler and *moves the node* instead. Easy to
misread as "connecting is broken".

Round the child that needed the clipping (here the cover image, `9px` = the
card's `10px` radius less its `1px` border) and let the card overflow.

Check it by hit-testing rather than by eye — `elementFromPoint` across the
handle's box, which should come back as the handle for every column:

```js
const h = document.querySelector('.svelte-flow__handle.source');
const r = h.getBoundingClientRect();
let hit = 0;
for (let dx = 0.5; dx < r.width; dx += 1) {
  if (document.elementFromPoint(r.x + dx, r.y + r.height / 2) === h) hit += 1;
}
// 3/7 before the fix, 7/7 after.
```

## Trap: `onconnect` is a notification, not the creation hook

`Handle.svelte` does `store.addEdge(edge); store.onconnect?.(connection)` — the
library has already added the edge by the time your handler runs, so an edge
created in `onconnect` has no `type` and silently falls back to the built-in
bezier edge.

Use **`onbeforeconnect`**, which returns `EdgeType | Connection | false | void |
null`. Give the function an explicit return type, or the `type` literal widens to
`string` and no longer satisfies the edge type.

## Trap: `ondelete` is the only cleanup hook, and it does fire for the keyboard

Deletion is not a prop you handle by watching the node array.

`KeyHandler` reads the selected elements off the store and calls
`deleteElements()`, which mutates `store.nodes`/`store.edges` and **then** calls
`store.ondelete?.(...)`. `store.ondelete` is `$derived` from the `ondelete` prop,
so the prop catches keyboard deletion, `deleteElements()` calls, and anything
else that removes elements — but *not* replacing the bound arrays yourself.

The keyboard prop is **`deleteKey`** (default `'Backspace'`). `Delete` is not
bound. There is no `deleteKeyCode`.

## Trap: `fitView` never runs on its own

`fitViewQueued = signals.props.fitView ?? false`, and the container-resize path
does not re-fit. So when the layout narrows the canvas — a sidebar opening, a
window resize — the viewport transform is left exactly as it was, and nodes near
the right edge are simply clipped. Clipped nodes cannot be clicked, so they can
never be re-selected by mouse; the app has to pan on the user's behalf.

`useSvelteFlow()` has **no `panBy`**. Read `getViewport()` and write
`setViewport({ x, y, zoom }, { duration })`. See `canvas/CanvasStage.svelte` for
the minimal-pan implementation used here.

## Trap: `colorMode` defaults to `'light'`, not `'system'`

```js
colorMode = $derived(
  signals.props.colorMode === 'system'
    ? (this._prefersDark.current ? 'dark' : 'light')
    : (signals.props.colorMode ?? 'light'),   // <- taken when the prop is absent
);
```

Leaving the prop off does **not** mean "follow the system": `undefined !==
'system'`, so it takes the `?? 'light'` branch. `Wrapper.svelte` then writes that
straight into the class list —
`class={['svelte-flow', 'svelte-flow__container', colorMode, className]}` — so
`.svelte-flow.dark` never matches and every `--xy-*-default` stays at its light
value.

Pass `colorMode="system"` (or `"dark"`) explicitly. `_prefersDark` is a
`svelte/reactivity` `MediaQuery`, so it does track changes live once the prop is
set; the problem is purely that the default is not what the JSDoc claims.

Consequence of getting this wrong is not cosmetic: the controls inherit our text
colour (`--xy-controls-button-color-default: inherit`) while their background
stays `#fefefe`, so in a dark theme the zoom and fit-view icons render
near-white on white and effectively disappear.

## Trap: `useStore()` must be wrapped in `$derived`

```js
// The library's own useSvelteFlow does this, and the reason is not stylistic:
const store = $derived(useStore());
```

`useStore()` returns `storeContext.getStore()`, read **once** at call time — but
`<SvelteFlow>` calls `providerContext.setStore(...)` as it mounts, replacing the
instance on the provider. A plain `const store = useStore()` therefore captures
the store that existed before the flow did, and every read from it is frozen at
its initial value. `viewport` stays `{ x: 0, y: 0, zoom: 1 }` forever, with no
error and nothing in the console.

This is easy to miss because `useSvelteFlow()` keeps working — it re-reads the
store through its own `$derived`, so `getViewport()` and friends see the live one.
Symptom to recognise: something derived from the zoom silently never changes.

## Theming: three tiers, and some variables are dead

Every style token resolves as:

```
var(--xy-x-props,  var(--xy-x,  var(--xy-x-default)))
   ^ prop            ^ ours       ^ library, dark variants behind .svelte-flow.dark
```

Set the **middle tier** and it wins over both defaults, while still losing to a
prop if we ever pass one — and because `var()` resolves at use, one declaration
in `:root` follows the dark block for free. That is how the minimap is themed in
`app/src/app.css`.

**Not every variable is reachable.** `<MiniMap>` passes `nodeStrokeColor`
(default `'transparent'`) and `nodeStrokeWidth` (default `2`) down to
`MinimapNode`, which applies them as *inline* styles on the `<rect>` — inline
beats any CSS, so `--xy-minimap-node-stroke-color` and
`--xy-minimap-node-stroke-width` can never take effect. Passing `nodeColor` makes
`--xy-minimap-node-background-color` dead for the same reason. Prefer the
function props for per-node colour.

`nodeColor` / `nodeStrokeColor` / `nodeClass` are typed against the base `Node`
(not your node type), so read your own data back out of `node.data`.

## Context: a component cannot read what it provides

Drag/drop has nowhere to attach: `SvelteFlow` has no drop-event props, so it goes
on a wrapper element. But `useSvelteFlow()` reads context, and a component cannot
read context it provides itself — hence the two-component split
(`AtlasCanvas.svelte` provides, `CanvasStage.svelte` consumes).

## Other verified details

- `nodes` / `edges` are two-way bindable, and the library **reassigns** them
  rather than mutating in place. Store them with `$state.raw`.
- `useNodesData(id)` is reactive (it reads `nodeLookup`) but captures the ids
  once. Fine for edges, whose endpoints only change with `EdgeReconnectAnchor`,
  which we do not enable.
- `markerEnd: MarkerType.ArrowClosed` produced `url(#arrowclosed)` with no
  matching `<marker>` in the document. Own the defs —
  see `canvas/ArrowMarkers.svelte`.
- `<EdgeLabel>` renders nothing when `.svelte-flow__edge-labels` is not in the
  DOM at the moment its portal action runs; the portal gives up silently and
  never retries. `<foreignObject>` produced no element either. Draw edge labels
  as plain SVG inside the edge's `<g>`.
- `Node<NodeData>` requires an implicit index signature, so declare your node
  data as a `type` alias. An `interface` will not satisfy it.
- Replacing `nodes` and then calling `setViewport` in the same turn is enough —
  **no wait for a tick in between.** Measured while adding the project restore:
  deleting the wait changes nothing the browser lane can see, so the version
  *with* the wait was a guess, and it had a confident reason written next to it
  ("Svelte Flow would measure an empty canvas") that nobody had checked. The
  viewport is a store write and lands with the same flush as the bound array;
  what nothing here checks is *when* either applies, because nothing depends on
  it. The note is here rather than in the component because the thing worth
  remembering is *not* to add the wait back.
