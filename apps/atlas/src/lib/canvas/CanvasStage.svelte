<script lang="ts">
    import {
        Background,
        Controls,
        MiniMap,
        SvelteFlow,
        useStore,
        useSvelteFlow,
    } from "@xyflow/svelte";
    import type { Connection, Node } from "@xyflow/svelte";
    import { untrack } from "svelte";
    import {
        type AtlasBatch,
        type ProjectViewport,
        type SkippedFile,
        createId,
    } from "../../domain";
    import { t } from "../i18n/index.svelte";
    import ArrowMarkers from "./ArrowMarkers.svelte";
    import { canConnect, canReconnect } from "./connections";
    import DerivedEdge from "./DerivedEdge.svelte";
    import GenerationNode from "./GenerationNode.svelte";
    import { ingestFiles, seenHashes } from "./ingest";
    import { carriesFolder } from "./carries-folder";
    import { releaseBatches } from "./assets";
    import { batchTone } from "./issues";
    import {
        CARD_HALF_HEIGHT,
        CARD_HALF_WIDTH,
        NODE_SPACING,
        clearShift,
    } from "./placement";
    import {
        EDGE_TYPE_DERIVED,
        NODE_TYPE_GENERATION,
        type AtlasEdge,
        type AtlasNode,
        type AtlasNodeData,
        type AtlasSelection,
    } from "./types";

    interface Props {
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        onskipped: (files: SkippedFile[]) => void;
        onselect: (selection: AtlasSelection | null) => void;
        /**
         * Whether the keyboard may delete the selected node.
         *
         * Off while the comparison window is open: its two keys are bound to `window` and its guard
         * spares only inputs, textareas, selects and contenteditable elements, and the window is none
         * of those — so a `Delete` aimed at nothing would take the node being looked at with it.
         */
        canDelete?: boolean;
    }

    let {
        nodes = $bindable([]),
        edges = $bindable([]),
        onskipped,
        onselect,
        canDelete = true,
    }: Props = $props();

    const nodeTypes = { [NODE_TYPE_GENERATION]: GenerationNode };
    const edgeTypes = { [EDGE_TYPE_DERIVED]: DerivedEdge };
    const flow = useSvelteFlow<AtlasNode>();
    /**
     * Wrapped in `$derived` on purpose, exactly as `useSvelteFlow` does it
     * internally: `<SvelteFlow>` replaces the store on the provider when it
     * mounts, so a plain `useStore()` call captures an instance nothing ever
     * updates again and the zoom below would sit at 1 forever.
     */
    const store = $derived(useStore<AtlasNode>());

    /**
     * The viewport scales everything inside it, so handles and edges shrink as you
     * zoom out — a 7px dot and a 1px line stop being visible. Publish the inverse
     * here, once, as inherited custom properties, rather than having every node and
     * edge read the zoom for itself.
     *
     * The edge counter is unbounded above so a line keeps its width all the way out.
     * The handle's is capped, because past a point a dot that keeps its screen size
     * starts to dominate the card it sits on.
     */
    const HANDLE_SCALE_LIMIT = 4;
    const zoom = $derived(store.viewport.zoom > 0 ? store.viewport.zoom : 1);
    const edgeCounter = $derived(Math.max(1, 1 / zoom));
    const handleScale = $derived(
        Math.min(HANDLE_SCALE_LIMIT, Math.max(1, 1 / zoom)),
    );
    /** dragenter/dragleave fire for every child element, so count depth. */
    let dragDepth = $state(0);
    let busy = $state(false);
    /** Measured canvas size, and the node the sidebar is showing. */
    let stageWidth = $state(0);
    let stageHeight = $state(0);
    let selectedNodeId = $state<string | null>(null);

    /** Breathing room kept between a revealed node and the canvas edge. */
    const VIEW_MARGIN = 24;

    /**
     * Keep the selected node visible.
     *
     * Opening the inspector narrows this canvas by its width, and Svelte Flow
     * leaves the viewport transform alone when its container resizes — so a node
     * that sat near the right edge simply ends up outside the visible area. Pan
     * the smallest amount that brings it back, and only when it needs it.
     *
     * Reading the viewport is deliberately untracked: `setViewport` writes it,
     * and tracking it would make this effect re-run against its own result. Only
     * the canvas size and the selection should trigger it.
     */
    $effect(() => {
        const width = stageWidth;
        const height = stageHeight;
        const nodeId = selectedNodeId;

        untrack(() => {
            if (!nodeId || width === 0 || height === 0) return;

            const internal = flow.getInternalNode(nodeId);
            if (!internal) return;

            const { x, y, zoom } = flow.getViewport();
            const { width: nodeWidth = 0, height: nodeHeight = 0 } =
                internal.measured;
            const left = internal.internals.positionAbsolute.x * zoom + x;
            const top = internal.internals.positionAbsolute.y * zoom + y;
            const right = left + nodeWidth * zoom;
            const bottom = top + nodeHeight * zoom;

            // A node wider than the canvas cannot be revealed; don't fight it.
            if (right - left > width - VIEW_MARGIN * 2) return;

            let dx = 0;
            let dy = 0;
            if (right > width - VIEW_MARGIN) dx = width - VIEW_MARGIN - right;
            else if (left < VIEW_MARGIN) dx = VIEW_MARGIN - left;
            if (bottom > height - VIEW_MARGIN)
                dy = height - VIEW_MARGIN - bottom;
            else if (top < VIEW_MARGIN) dy = VIEW_MARGIN - top;

            if (dx !== 0 || dy !== 0) {
                void flow.setViewport(
                    { x: x + dx, y: y + dy, zoom },
                    {
                        duration: 180,
                    },
                );
            }
        });
    });

    /**
     * One minimap square per node. A turning point takes the fill, because that
     * is the thing worth spotting while zoomed out and a thin outline was not
     * enough to find it; otherwise the fill carries the batch's worst tone.
     */
    function minimapNodeColor(node: Node): string {
        const { batch, pivot } = node.data as AtlasNodeData;
        if (pivot) return "var(--pivot)";
        switch (batchTone(batch)) {
            case "danger":
                return "var(--danger)";
            case "warn":
                return "var(--warn)";
            default:
                return "var(--edge)";
        }
    }

    /**
     * The outline carries health, so the two facts stay independent: a turning
     * point that also failed to parse is teal *and* ringed in amber.
     *
     * The width stays at the library's default because `nodeStrokeWidth` only
     * takes a number, not a function — unmarked nodes return a transparent
     * stroke instead, which is invisible at any width.
     */
    function minimapNodeStroke(node: Node): string {
        const { batch } = node.data as AtlasNodeData;
        switch (batchTone(batch)) {
            case "danger":
                return "var(--danger)";
            case "warn":
                return "var(--warn)";
            default:
                return "transparent";
        }
    }

    /**
     * Releasing image object URLs on deletion.
     *
     * Keyboard deletion lives inside the library: `KeyHandler` collects the
     * selected elements and calls `deleteElements`, which fires this callback at
     * the very end. Batches own their images' object URLs, so this is the only
     * hook that can hand them back when a node goes away without `clear()`.
     */
    function handleDelete({ nodes: removed }: { nodes: AtlasNode[] }) {
        releaseBatches(removed.map((node) => node.data.batch));
    }

    /**
     * Put these batches on the canvas, near `origin` (in graph coordinates).
     *
     * Shared by both doors. A drop lands nodes under the cursor and an imported directory
     * lands them in the middle of what the user is looking at, but the rule about not
     * landing on top of an existing card is the same rule.
     */
    function placeBatches(
        batches: AtlasBatch[],
        origin: { x: number; y: number },
    ): void {
        if (batches.length === 0) return;

        const wanted = batches.map((_, index) => ({
            x: origin.x - CARD_HALF_WIDTH + index * NODE_SPACING,
            y: origin.y - CARD_HALF_HEIGHT + index * 16,
        }));

        // Nothing about the graph should decide where a *new* node goes, but
        // landing it on an existing card loses the drop silently.
        const shift = clearShift(
            wanted,
            nodes.map((node) => node.position),
        );

        const created = batches.map((batch, index): AtlasNode => {
            const spot = wanted[index] ?? origin;
            return {
                id: createId("node"),
                type: NODE_TYPE_GENERATION,
                position: {
                    x: spot.x + shift.x,
                    y: spot.y + shift.y,
                },
                data: { batch },
            };
        });

        nodes = [...nodes, ...created];
    }

    /**
     * Add batches that came from somewhere other than a drop — today, a directory the
     * server read.
     *
     * Called from outside through `bind:this`, and that is deliberate: placing a node needs
     * the viewport transform, which only lives in here, and the app is the half that knows
     * how to ask a server. Neither should have to learn the other's business.
     */
    export function addBatches(batches: AtlasBatch[]): void {
        const { x, y, zoom } = flow.getViewport();
        // The inverse of the transform the pan above reads: a graph coordinate maps to
        // `graph * zoom + viewport`, so the middle of the stage maps back the other way.
        // At a zoom of 0 there is no canvas to place anything on.
        if (zoom === 0) return;

        placeBatches(batches, {
            x: (stageWidth / 2 - x) / zoom,
            y: (stageHeight / 2 - y) / zoom,
        });
    }

    /**
     * Replace the canvas with a project's graph, at the positions it was written with.
     *
     * Not `addBatches`: a project is not more images, it is a different atlas, so the graph is
     * replaced rather than added to. The positions come from the record instead of from wherever
     * the viewport happens to be looking — coming back to a journal the way it was left is the
     * whole point of writing one down.
     *
     * The viewport is written straight after the nodes, with no wait between them. That was a guess
     * when this was written — "setting it while the nodes are still arriving leaves Svelte Flow
     * measuring an empty canvas" — and the guess did not survive being tested: removing the wait
     * changes nothing the browser lane can see. `agent-patterns/svelte-flow.md` has the measurement.
     */
    export function showProject(
        graph: {
            nodes: AtlasNode[];
            edges: AtlasEdge[];
            viewport: ProjectViewport;
        },
        focusNode?: string,
    ): void {
        nodes = graph.nodes;
        edges = graph.edges;
        selectedNodeId = null;
        void flow.setViewport(graph.viewport);
        if (focusNode !== undefined) {
            selectedNodeId = focusNode;
            store.addSelectedNodes([focusNode]);
        }
    }

    /**
     * Where the viewport is looking, for a save to write down.
     *
     * A project remembers where the user was, and only this half knows the transform — the same
     * reason every other placement call lives in here.
     */
    export function viewport(): ProjectViewport {
        const { x, y, zoom } = flow.getViewport();
        return { x, y, zoom };
    }

    async function handleDrop(event: DragEvent) {
        event.preventDefault();
        dragDepth = 0;

        // **Everything the event can hand over is taken here, in one synchronous breath**, because a
        // drag's data is readable only while the drop is being handled: an `await` before this and the
        // files come back empty. That is the shape of the mistake §4 warns about twice, and it was made
        // here — reading `files` after the folder question below. The item's *handle* is the same kind
        // of thing: the call is made now, and awaited after this line.
        const files = Array.from(event.dataTransfer?.files ?? []);
        const items = [...(event.dataTransfer?.items ?? [])];

        // **One drag, one door** (§4): a drag that carries a folder belongs to the shell's door, and the
        // canvas steps aside for it. The question has to be asked of the item's handle — `kind` says
        // `"file"` for a folder too — and asking it is what stops a dropped project folder from being
        // read as pictures and reported as a file that "is not an image".
        if (await carriesFolder(items)) return;

        if (files.length === 0) return;

        // Where the cursor is now, in graph coordinates, so nodes land under it.
        const origin = flow.screenToFlowPosition({
            x: event.clientX,
            y: event.clientY,
        });

        busy = true;
        try {
            const existing = nodes.map((node) => node.data.batch);
            const { batches, skipped } = await ingestFiles(
                files,
                seenHashes(existing),
            );

            placeBatches(batches, origin);
            if (skipped.length > 0) onskipped(skipped);
        } finally {
            busy = false;
        }
    }

    /**
     * Decide what a new connection becomes.
     *
     * This — not `onconnect` — is the hook that shapes the edge. The library
     * adds the edge itself from the raw connection before firing `onconnect`
     * (see Handle.svelte: `store.addEdge(edge); store.onconnect?.(connection)`),
     * so an edge created in `onconnect` arrives with no `type` and silently
     * falls back to the built-in bezier edge. Returning `false` cancels.
     */
    function handleBeforeConnect(connection: Connection): AtlasEdge | false {
        const { source, target } = connection;
        // The library types both ends as optional, but a connection that reaches
        // here came from a drag between two handles.
        if (!source || !target) return false;
        if (!canConnect(source, target, edges)) return false;

        return {
            id: createId("edge"),
            type: EDGE_TYPE_DERIVED,
            source,
            target,
            data: { note: "" },
        };
    }

    function handleBeforeReconnect(next: AtlasEdge): AtlasEdge | false {
        if (!canReconnect(next, edges)) return false;
        return { ...next, type: EDGE_TYPE_DERIVED };
    }

    /**
     * Selection comes from Svelte Flow rather than being tracked separately, so
     * the sidebar and the graph highlight can never disagree about what is
     * selected — including when the selection is cleared by clicking the pane.
     */
    function handleSelectionChange({
        nodes: selectedNodes,
        edges: selectedEdges,
    }: {
        nodes: AtlasNode[];
        edges: AtlasEdge[];
    }) {
        const node = selectedNodes[0];
        selectedNodeId = node?.id ?? null;
        if (node) {
            onselect({ kind: "node", id: node.id });
            return;
        }
        const edge = selectedEdges[0];
        onselect(edge ? { kind: "edge", id: edge.id } : null);
    }
</script>

<div
    class="stage"
    role="region"
    aria-label={t("canvas.drop")}
    class:dragging={dragDepth > 0}
    style:--atlas-edge-counter={edgeCounter}
    style:--atlas-handle-scale={handleScale}
    bind:clientWidth={stageWidth}
    bind:clientHeight={stageHeight}
    ondragenter={(event) => {
        event.preventDefault();
        dragDepth += 1;
    }}
    ondragover={(event) => event.preventDefault()}
    ondragleave={() => {
        dragDepth = Math.max(0, dragDepth - 1);
    }}
    ondrop={handleDrop}
>
    <SvelteFlow
        bind:nodes
        bind:edges
        {nodeTypes}
        {edgeTypes}
        minZoom={0.1}
        maxZoom={2}
        /* Not the default, despite the prop's "@default 'system'" annotation:
           the store tests `colorMode === 'system'` and an absent prop falls
           through to `?? 'light'`, so leaving it off pins the whole flow — the
           controls included — to light colours on a dark theme. */
        colorMode="system"
        onbeforeconnect={handleBeforeConnect}
        onbeforereconnect={handleBeforeReconnect}
        onselectionchange={handleSelectionChange}
        ondelete={handleDelete}
        /* React Flow's prop is `deleteKeyCode`; here it is `deleteKey`, and the
           default is Backspace alone. Both keys are wanted: on a Mac the key
           labelled Delete sends Backspace, on a PC it sends Delete. Keystrokes in
           the note fields are ignored (`isInputDOMNode`), so this cannot eat a
           character instead of the node. `null` turns both off — see `canDelete`. */
        deleteKey={canDelete ? ["Backspace", "Delete"] : null}
    >
        <Background />
        <Controls />
        <MiniMap
            nodeColor={minimapNodeColor}
            nodeStrokeColor={minimapNodeStroke}
        />
    </SvelteFlow>

    {#if nodes.length === 0 && !busy}
        <div class="overlay empty">
            <p class="empty-title">{t("canvas.drop")}</p>
            <p class="empty-hint">{t("canvas.dropHint")}</p>
        </div>
    {/if}

    {#if nodes.length >= 2 && edges.length === 0}
        <div class="hint">{t("edge.hint")}</div>
    {/if}

    {#if busy}
        <div class="overlay busy">{t("canvas.parsing")}</div>
    {/if}

    <ArrowMarkers />
</div>

<style>
    .stage {
        position: relative;
        width: 100%;
        height: 100%;
    }

    .stage.dragging::after {
        content: "";
        position: absolute;
        inset: 8px;
        border: 2px dashed var(--accent);
        border-radius: 12px;
        background: var(--accent-soft);
        pointer-events: none;
        z-index: 10;
    }

    .overlay {
        position: absolute;
        inset: 0;
        display: grid;
        place-content: center;
        text-align: center;
        gap: 6px;
        pointer-events: none;
    }

    .empty-title {
        margin: 0;
        font-size: 18px;
        font-weight: 600;
        color: var(--text);
    }

    .empty-hint {
        margin: 0;
        color: var(--text-dim);
    }

    .busy {
        background: color-mix(in srgb, var(--bg) 65%, transparent);
        color: var(--text-dim);
    }

    .hint {
        position: absolute;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        padding: 5px 12px;
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--surface);
        box-shadow: var(--shadow);
        color: var(--text-dim);
        font-size: 12px;
        pointer-events: none;
    }
</style>
