<script lang="ts">
    import { type GenerationParams, flattenParams } from "prompt-atlas-shared";

    interface Props {
        params?: GenerationParams;
    }

    let { params }: Props = $props();

    /**
     * Excluded because they do not describe the batch as a whole: the prompts get
     * their own tag-by-tag sections, and `sampling.seed` is precisely the one
     * parameter that differs between the images of a batch.
     */
    const BATCH_LEVEL_EXCLUSIONS: ReadonlySet<string> = new Set([
        "prompt",
        "negativePrompt",
        "sampling.seed",
    ]);

    const rows = $derived(
        flattenParams(params).filter(
            (row) =>
                row.value !== undefined && !BATCH_LEVEL_EXCLUSIONS.has(row.key),
        ),
    );
</script>

{#if rows.length > 0}
    <dl>
        {#each rows as row (row.key)}
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
        {/each}
    </dl>
{/if}

<style>
    dl {
        display: grid;
        grid-template-columns: minmax(88px, auto) 1fr;
        gap: 3px 10px;
        margin: 0;
    }

    dt {
        color: var(--text-dim);
        overflow-wrap: anywhere;
    }

    dd {
        margin: 0;
        font-family: var(--mono);
        font-size: 12px;
        overflow-wrap: anywhere;
    }
</style>
