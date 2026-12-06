<script lang="ts">
    import { SvelteFlowProvider } from "@xyflow/svelte";
    import type {
        AtlasBatch,
        ProjectViewport,
        SkippedFile,
    } from "../../domain";
    import CanvasStage from "./CanvasStage.svelte";
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "./types";

    interface Props {
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        onskipped: (files: SkippedFile[]) => void;
        onselect: (selection: AtlasSelection | null) => void;
        /** Forwarded to the stage, which is where the deleting keys are bound. */
        canDelete?: boolean;
    }

    let {
        nodes = $bindable([]),
        edges = $bindable([]),
        onskipped,
        onselect,
        canDelete = true,
    }: Props = $props();

    let stage = $state<ReturnType<typeof CanvasStage>>();

    /**
     * Batches that came from outside the canvas, forwarded to the stage.
     *
     * It passes through here rather than being handled here because the two halves have to
     * stay apart: the stage is the only place that knows what the viewport is looking at,
     * and the app is the only place that knows how to reach the server.
     */
    export function addBatches(batches: AtlasBatch[]): void {
        stage?.addBatches(batches);
    }

    /**
     * Replace the canvas with a project's graph, at the positions it was written with.
     *
     * Forwarded for the same reason `addBatches` is: the stage is the only half that knows what
     * the viewport is looking at.
     */
    export function showProject(
        graph: {
            nodes: AtlasNode[];
            edges: AtlasEdge[];
            viewport: ProjectViewport;
        },
        focusNode?: string,
    ): void {
        stage?.showProject(graph, focusNode);
    }

    /** Where the viewport is looking. Forwarded for the same reason the two above are. */
    export function viewport(): ProjectViewport {
        return stage?.viewport() ?? { x: 0, y: 0, zoom: 1 };
    }
</script>

<!--
  The provider publishes the Svelte Flow store into context, which is what lets
  CanvasStage call `useSvelteFlow()` even though the drop handler has to live on
  an element *outside* `<SvelteFlow>` (the library's props have no drop events).
-->
<SvelteFlowProvider>
    <CanvasStage
        bind:this={stage}
        bind:nodes
        bind:edges
        {onskipped}
        {onselect}
        {canDelete}
    />
</SvelteFlowProvider>
