<script lang="ts">
    import { Handle, Position, useStore } from "@xyflow/svelte";
    import type { NodeProps } from "@xyflow/svelte";
    import { softwareLabels } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";
    import { issueDetail, issueLabel, issueTone } from "./issues";
    import type { AtlasNode } from "./types";

    let { data, selected }: NodeProps<AtlasNode> = $props();

    const store = useStore();

    /**
     * Handles live inside the zoomed viewport, so their grab area shrinks on
     * screen as you zoom out. Counter-scale it by the current zoom — clamped, so
     * a zoomed-out graph does not end up with grab areas piled on top of each
     * other — while the visible dot keeps its size.
     */
    const GRAB_LIMIT = 3;
    const grabScale = $derived(
        Math.min(GRAB_LIMIT, Math.max(1, 1 / store.viewport.zoom)),
    );

    const batch = $derived(data.batch);
    const cover = $derived(batch.images[0]);
    const softwareLabel = $derived(
        batch.software ? softwareLabels[batch.software] : undefined,
    );
    const note = $derived(data.note?.trim() ?? "");
</script>

<article
    class="card"
    class:selected
    class:pivot={data.pivot}
    style:--atlas-handle-grab={grabScale}
>
    <Handle type="target" position={Position.Left} class="atlas-handle" />
    <Handle type="source" position={Position.Right} class="atlas-handle" />

    {#if data.pivot || note}
        <div class="marks">
            {#if data.pivot}
                <span class="mark pivot" title={t("inspector.pivot")}>
                    <svg viewBox="0 0 16 16" width="11" height="11">
                        <path
                            d="M3 13V7.5A3.5 3.5 0 0 1 6.5 4h5M9.5 1.5 12 4l-2.5 2.5"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.7"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        />
                    </svg>
                </span>
            {/if}
            {#if note}
                <!-- The note itself is the tooltip: the card stays light, but
                     the text is one hover away instead of two clicks. -->
                <span class="mark note" title={note}>
                    <svg viewBox="0 0 16 16" width="11" height="11">
                        <path
                            d="M3.5 4.5h9M3.5 8h9M3.5 11.5h5"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.7"
                            stroke-linecap="round"
                        />
                    </svg>
                </span>
            {/if}
        </div>
    {/if}

    {#if cover}
        <img
            class="cover"
            src={cover.objectUrl}
            alt={cover.fileName}
            title={cover.fileName}
            draggable="false"
        />
    {/if}

    <div class="meta">
        <div class="row">
            <span class="count">
                {t("node.imageCount", { count: batch.images.length })}
            </span>
        </div>

        {#if softwareLabel || batch.issues.length > 0}
            <div class="row">
                {#if softwareLabel}
                    <span class="badge software">{softwareLabel}</span>
                {/if}
                {#each batch.issues as issue (issue.code)}
                    <span
                        class="badge {issueTone(issue)}"
                        title={issueDetail(issue)}
                    >
                        {issueLabel(issue)}
                    </span>
                {/each}
            </div>
        {/if}
    </div>
</article>

<style>
    .card {
        position: relative;
        width: 200px;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 10px;
        /*
         * Deliberately NOT `overflow: hidden`: the connection handles sit on the
         * card's edges and translate half their width outside it, so clipping
         * here leaves only a sliver of each handle hit-testable and dragging a
         * connection becomes a pixel-hunt. The cover rounds its own corners
         * instead, which is all the clipping was for.
         */
        box-shadow: var(--shadow);
        transition: border-color 0.15s ease;
    }
    .card.selected {
        border-color: var(--accent);
        box-shadow:
            0 0 0 2px var(--accent-soft),
            var(--shadow);
    }

    /*
     * A turning point has to be findable while zoomed out, so it gets its own
     * colour rather than another thin outline. The border and the tinted footer
     * carry it; selection keeps its purple ring, and the rule below keeps the
     * border teal so a selected pivot still reads as a pivot.
     */
    .card.pivot {
        border-color: var(--pivot);
    }

    .card.pivot.selected {
        border-color: var(--pivot);
        /* Pivots keep the teal border even while selected, so selection needs a
           ring strong enough to read against it — the soft one alone disappears. */
        box-shadow:
            0 0 0 2px var(--accent),
            var(--shadow);
    }

    .card.pivot .meta {
        background: var(--pivot-soft);
    }

    /*
     * The handle element belongs to the <Handle> child component, so it does not
     * carry this component's scope class — it has to be styled globally, with
     * the library class included so the override actually wins.
     */
    :global(.svelte-flow__handle.atlas-handle) {
        width: 7px;
        height: 7px;
        background: var(--surface);
        border: 1.5px solid var(--edge);
        transition:
            background 0.15s ease,
            border-color 0.15s ease;
    }

    /*
     * The visible dot stays small, but the grab area does not have to shrink with
     * it. A pseudo-element rather than a child element on purpose: it hit-tests
     * as the handle itself, whereas a child would become the event target and the
     * library's connection logic would no longer see the handle.
     */
    :global(.svelte-flow__handle.atlas-handle)::before {
        content: "";
        position: absolute;
        inset: -5px;
        border-radius: 50%;
        transform: scale(var(--atlas-handle-grab, 1));
    }

    :global(.svelte-flow__handle.atlas-handle:hover) {
        background: var(--accent);
        border-color: var(--accent);
    }

    .cover {
        display: block;
        width: 100%;
        height: 200px;
        object-fit: cover;
        /* 9px = the card's 10px radius less its 1px border. */
        border-radius: 9px 9px 0 0;
        background: var(--surface-2);
        user-select: none;
    }

    .meta {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px;
        border-top: 1px solid var(--border);
    }

    .row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }

    .count {
        font-weight: 600;
    }

    .badge {
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 11px;
        line-height: 1.6;
        white-space: nowrap;
        cursor: help;
    }

    .badge.software {
        background: var(--accent-soft);
        color: var(--accent);
    }

    .badge.neutral {
        background: var(--surface-2);
        color: var(--text-dim);
    }

    .badge.warn {
        background: var(--warn-soft);
        color: var(--warn);
    }

    .badge.danger {
        background: var(--danger-soft);
        color: var(--danger);
    }

    .marks {
        position: absolute;
        top: 6px;
        right: 6px;
        display: flex;
        gap: 4px;
    }

    .mark {
        display: grid;
        place-items: center;
        width: 18px;
        height: 18px;
        border-radius: 5px;
        /* Sits over an arbitrary cover image, so it needs its own surface. */
        background: color-mix(in srgb, var(--surface) 82%, transparent);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    }

    .mark.pivot {
        color: var(--pivot);
    }

    .mark.note {
        color: var(--text-dim);
    }
</style>
