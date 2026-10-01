<script lang="ts">
    import { SvelteFlowProvider } from "@xyflow/svelte";
    import type { SkippedFile } from "prompt-atlas-shared";
    import CanvasStage from "./CanvasStage.svelte";
    import type { AtlasNode } from "./types";

    interface Props {
        nodes: AtlasNode[];
        onskipped: (files: SkippedFile[]) => void;
    }

    let { nodes = $bindable([]), onskipped }: Props = $props();
</script>

<!--
  The provider publishes the Svelte Flow store into context, which is what lets
  CanvasStage call `useSvelteFlow()` even though the drop handler has to live on
  an element *outside* `<SvelteFlow>` (the library's props have no drop events).
-->
<SvelteFlowProvider>
    <CanvasStage bind:nodes {onskipped} />
</SvelteFlowProvider>
