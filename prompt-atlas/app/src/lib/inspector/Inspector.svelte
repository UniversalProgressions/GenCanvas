<script lang="ts">
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "../canvas/types";
    import EdgeDetails from "./EdgeDetails.svelte";
    import NodeDetails from "./NodeDetails.svelte";

    interface Props {
        selection: AtlasSelection;
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        onselect: (selection: AtlasSelection | null) => void;
        onnote: (edgeId: string, note: string) => void;
        ondelete: (edgeId: string) => void;
    }

    let { selection, nodes, edges, onselect, onnote, ondelete }: Props =
        $props();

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
            <NodeDetails {node} {nodes} {edges} {onselect} />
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
