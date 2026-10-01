<script lang="ts">
    import { SvelteFlowProvider } from "@xyflow/svelte";
    import type { SkippedFile } from "prompt-atlas-shared";
    import CanvasStage from "./CanvasStage.svelte";
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "./types";

    interface Props {
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        onskipped: (files: SkippedFile[]) => void;
        onselect: (selection: AtlasSelection | null) => void;
    }

    let {
        nodes = $bindable([]),
        edges = $bindable([]),
        onskipped,
        onselect,
    }: Props = $props();
</script>

<!--
  The provider publishes the Svelte Flow store into context, which is what lets
  CanvasStage call `useSvelteFlow()` even though the drop handler has to live on
  an element *outside* `<SvelteFlow>` (the library's props have no drop events).
-->
<SvelteFlowProvider>
    <CanvasStage bind:nodes bind:edges {onskipped} {onselect} />
</SvelteFlowProvider>
