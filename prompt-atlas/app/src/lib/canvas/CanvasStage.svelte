<script lang="ts">
    import {
        Background,
        Controls,
        MiniMap,
        SvelteFlow,
        useSvelteFlow,
    } from "@xyflow/svelte";
    import type { Edge } from "@xyflow/svelte";
    import { type SkippedFile, createId } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";
    import GenerationNode from "./GenerationNode.svelte";
    import { ingestFiles, seenHashes } from "./ingest";
    import { NODE_TYPE_GENERATION, type AtlasNode } from "./types";

    interface Props {
        nodes: AtlasNode[];
        onskipped: (files: SkippedFile[]) => void;
    }

    let { nodes = $bindable([]), onskipped }: Props = $props();

    const nodeTypes = { [NODE_TYPE_GENERATION]: GenerationNode };
    const flow = useSvelteFlow<AtlasNode>();

    let edges = $state<Edge[]>([]);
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
    <SvelteFlow bind:nodes bind:edges {nodeTypes} minZoom={0.1} maxZoom={2}>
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

    {#if busy}
        <div class="overlay busy">{t("canvas.parsing")}</div>
    {/if}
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
</style>
