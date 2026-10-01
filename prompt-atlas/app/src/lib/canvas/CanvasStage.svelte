<script lang="ts">
    import {
        Background,
        Controls,
        MiniMap,
        SvelteFlow,
        useSvelteFlow,
    } from "@xyflow/svelte";
    import type { Connection } from "@xyflow/svelte";
    import {
        type SkippedFile,
        compareParams,
        createId,
    } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";
    import ArrowMarkers from "./ArrowMarkers.svelte";
    import DerivedEdge from "./DerivedEdge.svelte";
    import EdgeInspector from "./EdgeInspector.svelte";
    import GenerationNode from "./GenerationNode.svelte";
    import { ingestFiles, seenHashes } from "./ingest";
    import {
        EDGE_TYPE_DERIVED,
        NODE_TYPE_GENERATION,
        type AtlasEdge,
        type AtlasNode,
    } from "./types";

    interface Props {
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        onskipped: (files: SkippedFile[]) => void;
    }

    let {
        nodes = $bindable([]),
        edges = $bindable([]),
        onskipped,
    }: Props = $props();

    const nodeTypes = { [NODE_TYPE_GENERATION]: GenerationNode };
    const edgeTypes = { [EDGE_TYPE_DERIVED]: DerivedEdge };
    const flow = useSvelteFlow<AtlasNode>();

    let selectedEdgeId = $state<string | null>(null);
    /** dragenter/dragleave fire for every child element, so count depth. */
    let dragDepth = $state(0);
    let busy = $state(false);

    const NODE_SPACING = 232;
    const CARD_HALF_WIDTH = 100;
    const CARD_HALF_HEIGHT = 120;

    async function handleDrop(event: DragEvent) {
        event.preventDefault();
        dragDepth = 0;

        const files = Array.from(event.dataTransfer?.files ?? []);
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

            const created = batches.map(
                (batch, index): AtlasNode => ({
                    id: createId("node"),
                    type: NODE_TYPE_GENERATION,
                    position: {
                        x: origin.x - CARD_HALF_WIDTH + index * NODE_SPACING,
                        y: origin.y - CARD_HALF_HEIGHT + index * 16,
                    },
                    data: { batch },
                }),
            );

            nodes = [...nodes, ...created];
            if (skipped.length > 0) onskipped(skipped);
        } finally {
            busy = false;
        }
    }

    /**
     * Everything the inspector needs, derived from the selected edge. `null`
     * means "nothing selected", so the panel and the selection state cannot
     * disagree about what is being edited.
     */
    const inspector = $derived.by(() => {
        const edge = edges.find((candidate) => candidate.id === selectedEdgeId);
        if (!edge) return null;

        const from = nodes.find((node) => node.id === edge.source);
        const to = nodes.find((node) => node.id === edge.target);
        if (!from || !to) return null;

        return {
            edgeId: edge.id,
            fromName: from.data.batch.images[0]?.fileName ?? "?",
            toName: to.data.batch.images[0]?.fileName ?? "?",
            comparison: compareParams(
                from.data.batch.params,
                to.data.batch.params,
            ),
            note: edge.data?.note ?? "",
        };
    });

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
        // A node cannot be a step of exploring itself.
        if (!source || !target || source === target) return false;

        // Re-connecting the same pair would stack two identical edges on top of
        // each other; the existing one is already visible between the nodes.
        const exists = edges.some(
            (edge) => edge.source === source && edge.target === target,
        );
        if (exists) return false;

        return {
            id: createId("edge"),
            type: EDGE_TYPE_DERIVED,
            source,
            target,
            data: { note: "" },
        };
    }

    function handleEdgeClick({ edge }: { edge: AtlasEdge }) {
        selectedEdgeId = edge.id;
    }

    function handlePaneClick() {
        selectedEdgeId = null;
    }

    function handleNote(edgeId: string, note: string) {
        edges = edges.map((edge) =>
            edge.id === edgeId
                ? { ...edge, data: { ...edge.data, note } }
                : edge,
        );
    }

    function handleDeleteEdge(edgeId: string) {
        edges = edges.filter((edge) => edge.id !== edgeId);
        selectedEdgeId = null;
    }
</script>

<div
    class="stage"
    role="region"
    aria-label={t("canvas.drop")}
    class:dragging={dragDepth > 0}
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
        onbeforeconnect={handleBeforeConnect}
        onedgeclick={handleEdgeClick}
        onpaneclick={handlePaneClick}
    >
        <Background />
        <Controls />
        <MiniMap />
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

    {#if inspector}
        {@const edgeId = inspector.edgeId}
        <EdgeInspector
            fromName={inspector.fromName}
            toName={inspector.toName}
            comparison={inspector.comparison}
            note={inspector.note}
            onnote={(note) => handleNote(edgeId, note)}
            ondelete={() => handleDeleteEdge(edgeId)}
            onclose={() => (selectedEdgeId = null)}
        />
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
