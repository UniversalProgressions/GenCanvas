<script lang="ts">
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "../canvas/types";
    import EdgeDetails from "./EdgeDetails.svelte";
    import NodeDetails from "./NodeDetails.svelte";

    interface Props {
        selection: AtlasSelection;
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        /** Which image of the selected node's batch is on screen. Held by the shell: see below. */
        imageIndex: number;
        onimageindex: (index: number) => void;
        onselect: (selection: AtlasSelection | null) => void;
        /** Put the selected node beside another one, in the comparison window. */
        oncompare: (nodeId: string) => void;
        /** The note on an edge: why this step changed. */
        onnote: (edgeId: string, note: string) => void;
        /** The note on a node itself: why it exists. */
        onnodenote: (nodeId: string, note: string) => void;
        onpivot: (nodeId: string, pivot: boolean) => void;
        /** Pin one of a node's images as its cover: the image the card and the sidebar name it by. */
        oncover: (nodeId: string, hash: string) => void;
        ondelete: (edgeId: string) => void;
        /** The node itself, along with every edge that touched it. */
        onnodedelete: (nodeId: string) => void;
    }

    let {
        selection,
        nodes,
        edges,
        imageIndex,
        onimageindex,
        onselect,
        oncompare,
        onnote,
        onnodenote,
        onpivot,
        oncover,
        ondelete,
        onnodedelete,
    }: Props = $props();
    /**
     * Resolved from the live arrays rather than stored: if the selected element is
     * deleted (with the keyboard, say), the sidebar simply disappears instead of
     * showing stale data.
     */
    const node = $derived(
        selection.kind === "node"
            ? nodes.find((item) => item.id === selection.id)
            : undefined,
    );
    const edge = $derived(
        selection.kind === "edge"
            ? edges.find((item) => item.id === selection.id)
            : undefined,
    );
</script>

{#if edge}
    {#key edge.id}
        <aside class="inspector">
            <EdgeDetails
                {edge}
                {nodes}
                {onselect}
                onnote={(note) => onnote(edge.id, note)}
                ondelete={() => ondelete(edge.id)}
            />
        </aside>
    {/key}
{:else if node}
    {#key node.id}
        <aside class="inspector">
            <NodeDetails
                {node}
                {nodes}
                {edges}
                {imageIndex}
                {onimageindex}
                {onselect}
                {oncompare}
                onnote={(note) => onnodenote(node.id, note)}
                onpivot={(pivot) => onpivot(node.id, pivot)}
                oncover={(hash) => oncover(node.id, hash)}
                ondelete={() => onnodedelete(node.id)}
            />
        </aside>
    {/key}
{/if}

<style>
    .inspector {
        flex: none;
        width: 340px;
        display: flex;
        flex-direction: column;
        gap: 14px;
        padding: 12px;
        overflow-y: auto;
        background: var(--surface);
        border-left: 1px solid var(--border);
        font-size: 12px;
    }
</style>
