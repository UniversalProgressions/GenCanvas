<script lang="ts">
    import {
        BaseEdge,
        EdgeReconnectAnchor,
        getBezierPath,
        useStore,
    } from "@xyflow/svelte";
    import type { EdgeProps } from "@xyflow/svelte";
    import { compareParams } from "../../domain";
    import {
        estimateTextWidth,
        shortenNote,
        summarizeComparisonFitting,
        truncateToWidth,
    } from "./comparison";
    import { arrowMarkerUrl } from "./markers";
    import type { AtlasEdge, AtlasNode } from "./types";

    let {
        id,
        source,
        target,
        sourceX,
        sourceY,
        targetX,
        targetY,
        sourcePosition,
        targetPosition,
        selected,
        data,
    }: EdgeProps<AtlasEdge> = $props();

    /**
     * Read the connected nodes straight from the store rather than storing a copy
     * of the diff on the edge: the label can then never disagree with the nodes.
     *
     * Look the endpoints up through the store rather than capturing `useNodesData`
     * once: reconnecting an edge changes its source/target and the label must follow.
     */
    const store = useStore<AtlasNode>();
    const from = $derived(store.nodes.find((node) => node.id === source));
    const to = $derived(store.nodes.find((node) => node.id === target));

    const comparison = $derived(
        compareParams(
            from?.data.batch.params,
            to?.data.batch.params,
        ),
    );

    /** The step that *arrived* at a turning point is the jump worth following. */
    const intoPivot = $derived(to?.data.pivot === true);

    const [path, labelX, labelY] = $derived(
        getBezierPath({
            sourceX,
            sourceY,
            sourcePosition,
            targetX,
            targetY,
            targetPosition,
        }),
    );

    /**
     * Stroke widths are user units, which the viewport scales, so an edge fades to
     * a hairline at low zoom. `--atlas-edge-counter` is the compensation published
     * by the canvas; the arrowheads follow it because their markers are sized in
     * stroke-width units rather than user space.
     */
    const stroke = $derived.by(() => {
        const width = selected ? 2 : 1;
        const colour = selected
            ? "var(--accent)"
            : intoPivot
              ? "var(--pivot)"
              : "var(--edge)";
        return `stroke: ${colour}; stroke-width: calc(${width}px * var(--atlas-edge-counter, 1))`;
    });

    const NOTE_FONT = 11;
    const DIFF_FONT = 10;
    const MAX_TEXT_WIDTH = 236;
    const PADDING_X = 9;

    const lines = $derived.by(() => {
        const noteText = data?.note?.trim() ? shortenNote(data.note) : "";
        const note = noteText
            ? truncateToWidth(noteText, MAX_TEXT_WIDTH, NOTE_FONT)
            : "";
        const diff = summarizeComparisonFitting(
            comparison,
            MAX_TEXT_WIDTH,
            DIFF_FONT,
        );
        return {
            note,
            diff,
            width: Math.max(
                88,
                Math.max(
                    estimateTextWidth(note, NOTE_FONT),
                    estimateTextWidth(diff, DIFF_FONT),
                ) +
                    PADDING_X * 2,
            ),
            height: note ? 38 : 22,
        };
    });
</script>

<BaseEdge {id} {path} markerEnd={arrowMarkerUrl(selected)} style={stroke} />

{#if selected}
    <EdgeReconnectAnchor
        type="source"
        position={{ x: sourceX, y: sourceY }}
        size={14}
    />
    <EdgeReconnectAnchor
        type="target"
        position={{ x: targetX, y: targetY }}
        size={14}
    />
{/if}

<!--
  Drawn as SVG rather than HTML on purpose. The two HTML options both failed
  here: `<EdgeLabel>` portals into `.svelte-flow__edge-labels` and gives up
  silently when that container is not in the DOM yet, and `<foreignObject>`
  produced no element at all. Rect + text has no such failure mode.
-->
<g
    class="label"
    transform="translate({labelX - lines.width / 2}, {labelY -
        lines.height / 2})"
>
    <rect
        class="bg"
        class:selected
        width={lines.width}
        height={lines.height}
        rx="7"
    />
    {#if lines.note}
        <text
            class="note"
            x={lines.width / 2}
            y="14"
            text-anchor="middle"
            dominant-baseline="middle">{lines.note}</text
        >
    {/if}
    <text
        class="diff"
        x={lines.width / 2}
        y={lines.note ? 28 : 11}
        text-anchor="middle"
        dominant-baseline="middle">{lines.diff}</text
    >
</g>

<style>
    .label {
        pointer-events: all;
        cursor: pointer;
        user-select: none;
    }

    .bg {
        fill: var(--surface);
        stroke: var(--border);
        stroke-width: 1;
    }

    .bg.selected {
        stroke: var(--accent);
        stroke-width: 2;
    }

    .note {
        font-family: var(--sans);
        font-size: 11px;
        font-weight: 600;
        fill: var(--text);
    }

    .diff {
        font-family: var(--mono);
        font-size: 10px;
        fill: var(--text-dim);
    }
</style>
