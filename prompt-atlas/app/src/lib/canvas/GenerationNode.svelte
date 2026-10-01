<script lang="ts">
    import { Handle, Position } from "@xyflow/svelte";
    import type { NodeProps } from "@xyflow/svelte";
    import { softwareLabels } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";
    import { formatSeeds } from "./ingest";
    import { issueDetail, issueLabel, issueTone } from "./issues";
    import type { AtlasNode } from "./types";

    let { data, selected }: NodeProps<AtlasNode> = $props();

    const batch = $derived(data.batch);
    const cover = $derived(batch.images[0]);
    const seeds = $derived(
        batch.images
            .map((image) => image.seed)
            .filter((seed): seed is number => seed !== undefined),
    );
    const softwareLabel = $derived(
        batch.software ? softwareLabels[batch.software] : undefined,
    );
</script>

<article class="card" class:selected>
    <Handle type="target" position={Position.Left} class="atlas-handle" />
    <Handle type="source" position={Position.Right} class="atlas-handle" />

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
            {#if seeds.length > 0}
                <span class="seeds"
                    >{t("node.seedRange", { seeds: formatSeeds(seeds) })}</span
                >
            {/if}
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
        width: 200px;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 10px;
        overflow: hidden;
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

    :global(.svelte-flow__handle.atlas-handle:hover) {
        background: var(--accent);
        border-color: var(--accent);
    }

    .cover {
        display: block;
        width: 100%;
        height: 200px;
        object-fit: cover;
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

    .seeds {
        font-family: var(--mono);
        font-size: 11px;
        color: var(--text-dim);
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
</style>
